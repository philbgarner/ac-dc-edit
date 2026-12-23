/**
 * Per-level record of when each blade trap fired, turned into frame changes as turns pass.
 * Session-internal and pure (no atomic-core): the session applies the returned frames to the
 * live level. Frames follow the session's turn counter only.
 */
import { bladeFrame, bladeRetracting, discPhase, type BladeFrame } from "../traps/bladeAnim";

export interface BladeFrameChange {
  id: string;
  frame: BladeFrame;
  /** Draw the frame mirrored horizontally (the retracting 1/3-extended frame). */
  flipped: boolean;
  /** A serrated disc: frame 1 means half out; this says whether it is spinning (false once stopped). Absent on other blades. */
  spinning?: boolean;
}

export interface BladeAnimator {
  /**
   * A blade fired on `turn`; it shows frame 1 right away (the caller applies the returned change).
   * Refiring restarts. Every other firing swings the other way: which 1/3 frame is mirrored
   * alternates (the last one on the 1st, 3rd... swing, the first one on the 2nd, 4th...).
   * With `spinTurns` (the serrated disc) it instead shows half out and spinning (frame 1, spinning) for
   * turns `turn`..`turn + spinTurns`, half out and stopped for one turn, then frame 0.
   */
  fire(id: string, turn: number, spinTurns?: number): BladeFrameChange;
  /** Frames that changed since the last call, for `turn`. Blades back at frame 0 are dropped after reporting. */
  tick(turn: number): BladeFrameChange[];
  /** Is this blade mid-swing (fired and not yet back to its recessed frame)? */
  swinging(id: string): boolean;
  /** Stop animating one blade (it broke); no further frame changes are reported for it. */
  cancel(id: string): void;
  /** Forget everything, swing directions included (level load, restart). */
  clear(): void;
}

export function createBladeAnimator(): BladeAnimator {
  /** id -> firing turn and the frame last reported for it. */
  const active = new Map<string, { firedTurn: number; shown: BladeFrame; flipped: boolean; reverse: boolean; spinTurns?: number; spinning?: boolean }>();
  /** id -> times fired; odd counts swing the other way. Kept after a swing ends. */
  const swings = new Map<string, number>();
  /** Mirrored on the way back (forward swing) or on the way out (reverse swing); frames 0 and 2 never are. */
  const mirrored = (firedTurn: number, turn: number, reverse: boolean) =>
    bladeFrame(firedTurn, turn) === 1 && bladeRetracting(firedTurn, turn) !== reverse;
  return {
    fire(id, turn, spinTurns) {
      if (spinTurns !== undefined) {
        active.set(id, { firedTurn: turn, shown: 1, flipped: false, reverse: false, spinTurns, spinning: true });
        return { id, frame: 1, flipped: false, spinning: true };
      }
      const n = swings.get(id) ?? 0;
      swings.set(id, n + 1);
      const reverse = n % 2 === 1;
      const flipped = mirrored(turn, turn, reverse);
      active.set(id, { firedTurn: turn, shown: 1, flipped, reverse });
      return { id, frame: 1, flipped };
    },
    tick(turn) {
      const out: BladeFrameChange[] = [];
      for (const [id, a] of [...active]) {
        if (a.spinTurns !== undefined) {
          const phase = discPhase(a.firedTurn, turn, a.spinTurns);
          const frame: BladeFrame = phase === "recessed" ? 0 : 1;
          const spinning = phase === "spinning";
          if (frame !== a.shown || spinning !== a.spinning) {
            out.push({ id, frame, flipped: false, spinning });
            a.shown = frame;
            a.spinning = spinning;
          }
          if (frame === 0) active.delete(id);
          continue;
        }
        const frame = bladeFrame(a.firedTurn, turn);
        const flipped = mirrored(a.firedTurn, turn, a.reverse);
        if (frame !== a.shown || flipped !== a.flipped) {
          out.push({ id, frame, flipped });
          a.shown = frame;
          a.flipped = flipped;
        }
        if (frame === 0) active.delete(id);
      }
      return out;
    },
    swinging: (id) => active.has(id),
    cancel(id) {
      active.delete(id);
    },
    clear() {
      active.clear();
      swings.clear();
    },
  };
}
