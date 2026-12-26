/**
 * Trap particle effects: turns the simulator's `fx` events (see TrapFx in
 * src/traps/simulate.ts) into atomic-core particle emitters. Colours are
 * ramps of fixed hex colours (brightest first), matched to the level's palette by
 * hue (rampsFor), so the particles stay inside the level palette.
 * Shared by the editor preview and the standalone runtime (via session.ts).
 */
import type { DungeonRenderer, EmitterHandle, ParticleEmitterSpec, ParticlePoint, ParticleVec } from "atomic-core";
import { NEUTRAL_CHROMA, nearestHue, nearestIn, oklchOf } from "../palette";
import { FACING_STEP, type TrapFx } from "../traps/simulate";
import type { CellRef, Facing } from "../model/types";

/** Colour ramps by name, as designed. Exported for tests. */
export const FX_RAMPS = {
  poison: ["#81dd36", "#4fac1c", "#217b53", "#4e4f4f"],
  sleep: ["#cb60a7", "#5b2a70"],
  mist: ["#ffffff", "#bcd0fb", "#8398a4"],
  acid: ["#faee20", "#81dd36", "#767f31", "#4e4f4f"],
  flame: ["#faee20", "#d55614", "#971d1d", "#3f3c38"],
  spray: ["#767f31", "#3f3c38"],
  frost: ["#ffffff", "#bcd0fb", "#44bfdc", "#4883ff"],
  lightning: ["#ffffff", "#faee20", "#bcd0fb", "#4153d8"],
  arrow: ["#e9b282", "#ce894b", "#763c24"],
  dust: ["#e9b282", "#ce894b", "#8398a4", "#4e4f4f"],
  rubble: ["#6a646d", "#4e4f4f"],
  flash: ["#ffffff", "#faee20", "#bcd0fb", "#8398a4"],
  paralysis: ["#44bfdc", "#4153d8", "#5b2a70"],
  fear: ["#ce3d48", "#971d1d", "#3f3c38"],
  teleport: ["#bcd0fb", "#4153d8", "#5b2a70"],
  metal: ["#8398a4", "#6a646d"],
  blood: ["#ce3d48", "#971d1d", "#3f3c38"],
  charm: ["#ffffff", "#cb60a7", "#5b2a70"],
} as const;

type RampName = keyof typeof FX_RAMPS;

/** Colour ramps by name (what fxSpecs / impactSpecs read). */
export type FxRamps = { readonly [K in RampName]: readonly string[] };

const rampCache = new WeakMap<readonly string[], FxRamps>();

/** Ramp colours with less chroma than this are pale or grey: matched by plain colour distance, not hue. */
const PALE_CHROMA = 0.08;
/** A palette colour whose hue is further off than this (degrees) is another colour: green gas shouldn't turn red. */
const MAX_HUE_GAP = 40;

/**
 * FX_RAMPS with every entry matched to a colour of `palette`: nearestHue; nearestIn for pale and grey
 * entries, and where the palette has no colour of a similar hue. Cached by palette identity, so pass the
 * same array to reuse it.
 */
export function rampsFor(palette: readonly string[]): FxRamps {
  const hit = rampCache.get(palette);
  if (hit) return hit;
  const match = (c: string) => {
    const want = oklchOf(c);
    if (want.C < PALE_CHROMA) return nearestIn(palette, c);
    const near = nearestHue(palette, c);
    const got = oklchOf(near);
    const gap = Math.abs(got.H - want.H);
    return got.C >= NEUTRAL_CHROMA && Math.min(gap, 360 - gap) <= MAX_HUE_GAP ? near : nearestIn(palette, c);
  };
  const out = Object.fromEntries(
    Object.entries(FX_RAMPS).map(([name, r]) => [name, r.map(match)]),
  ) as unknown as FxRamps;
  rampCache.set(palette, out);
  return out;
}

const PROJECTILE_RAMP: Record<string, RampName> = { fireball: "flame", frost: "frost", lightning: "lightning", acid: "acid", arrow: "arrow" };
const GLYPH_RAMP: Record<string, RampName> = { sleep: "sleep", paralysis: "paralysis", fear: "fear", teleport: "teleport" };
const GAS_RAMP: Record<string, RampName> = { poison: "poison", sleep: "sleep", mist: "mist", acid: "acid" };

/** Point on the given wall edge of a cell (in cell units, as ParticlePoint expects: +0.5 is added). */
function wallEdge(c: CellRef, facing: Facing, y = 0.5): ParticlePoint {
  const s = FACING_STEP[facing]!;
  return { x: c.x + s.x * 0.5, z: c.z + s.z * 0.5, y };
}

/** A short bright burst on one cell (impacts, flashes, glyphs). */
function burst(cells: CellRef[], colors: string[], count: number, opts: Partial<ParticleEmitterSpec> = {}): ParticleEmitterSpec {
  return {
    cells, burst: count, spread: 0.3, height: [0.35, 0.65], lifetime: [0.2, 0.5],
    jitter: 2.5, drag: 3, size: [0.04, 0.07], colors, emissive: true, ...opts,
  };
}

/**
 * Emitter specs for an effect. Lingering effects (fx.turns set) run until the
 * player stops them; projectiles move along a path and need impactSpecs() on
 * arrival.
 */
export function fxSpecs(fx: TrapFx, ramps: FxRamps = FX_RAMPS): ParticleEmitterSpec[] {
  const [kind, variant = ""] = fx.preset.split(":");
  const n = Math.max(1, fx.cells.length);
  switch (kind) {
    case "gasPuff":
      // A gas trap going off: a one-shot puff out of its cell (the session draws the cloud as gasCloud).
      return [{
        cells: fx.cells, burst: 60, height: [0, 0.6], lifetime: [1.0, 1.8], velocity: { y: 0.3 },
        jitter: { x: 0.8, y: 0.2, z: 0.8 }, drag: 0.8, size: [0.05, 0.09], colors: [...ramps[GAS_RAMP[variant] ?? "poison"]],
      }];
    case "gasCloud": {
      // The drifting cloud: one emitter per density band, denser gas drawing more particles per cell.
      const bands: [CellRef[], number][] = [[[], 8], [[], 16], [[], 30]];
      fx.cells.forEach((c, i) => {
        const d = fx.density?.[i] ?? 1;
        bands[d < 0.35 ? 0 : d < 0.7 ? 1 : 2]![0].push(c);
      });
      return bands.filter(([cs]) => cs.length).map(([cs, perCell]) => ({
        cells: cs, rate: Math.min(240, perCell * cs.length), height: [0, 0.6], lifetime: [1.2, 2.2], velocity: { y: 0.15 },
        jitter: { x: 0.25, y: 0.1, z: 0.25 }, drag: 0.5, size: [0.05, 0.09], colors: [...ramps[GAS_RAMP[variant] ?? "poison"]],
      }));
    }
    case "spray":
      return [{
        cells: fx.cells, burst: 60, spread: 0.6, height: [0.6, 0.9], lifetime: [0.4, 0.8],
        velocity: { y: 0.5 }, jitter: 1.2, gravity: 3, size: 0.04, colors: [...ramps.spray],
      }];
    case "flameWall":
      return [{
        cells: fx.cells, rate: Math.min(240, 60 * n), spread: 0.9, height: [0, 0.15], lifetime: [0.4, 0.9],
        velocity: { y: 1.2 }, jitter: { x: 0.15, y: 0.4, z: 0.15 }, gravity: -0.5,
        size: [0.05, 0.1], colors: [...ramps.flame], emissive: true,
      }];
    case "flash":
      return [burst(fx.cells, [...ramps.flash], 120, { lifetime: [0.2, 0.5] })];
    case "hit":
      // A melee blow landing on a monster.
      return [burst(fx.cells, [...ramps.blood], 40, { height: [0.4, 0.7], gravity: 4, drag: 1.5 })];
    case "poison":
      // A poisoned monster (a thrown bottle of poison, and each poison tick): green drops that fall.
      return [burst(fx.cells, [...ramps.poison], 18, { height: [0.4, 0.7], jitter: 0.7, gravity: 5, drag: 1, lifetime: [0.4, 0.8], emissive: false })];
    case "charm":
      // A charmed monster (a thrown philter of love): small pink sparks rising round its head.
      return [burst(fx.cells, [...ramps.charm], 20, { height: [0.6, 0.85], jitter: 0.4, drag: 1, velocity: { y: 0.6 }, gravity: -0.4, size: [0.025, 0.045], lifetime: [0.6, 1.1] })];
    case "dust":
      return [
        { cells: fx.cells, burst: 50, spread: 0.9, height: [0, 0.1], lifetime: [0.6, 1.2], velocity: { y: 0.3 },
          jitter: { x: 0.8, y: 0.3, z: 0.8 }, drag: 2, gravity: 0.3, size: [0.05, 0.1], colors: [...ramps.dust] },
        { cells: fx.cells, burst: 15, spread: 0.8, height: [0.9, 1], lifetime: [0.3, 0.5], gravity: 6,
          size: 0.06, colors: [...ramps.rubble] },
      ];
    case "glyph": {
      if (variant === "fireball") return [burst(fx.cells, [...ramps.flame], 150, { jitter: 2, drag: 2, lifetime: [0.3, 0.7], height: [0.2, 0.6] })];
      if (variant === "lightning") return [burst(fx.cells, [...ramps.lightning], 60, { jitter: 3, drag: 4, lifetime: [0.15, 0.35] })];
      return [{
        cells: fx.cells, burst: 60, rate: 40, duration: 1, spread: 0.8, height: [0, 0.3], lifetime: [1, 1.6],
        velocity: { y: 0.4 }, jitter: 0.3, size: [0.03, 0.06], colors: [...ramps[GLYPH_RAMP[variant] ?? "teleport"]], emissive: true,
      }];
    }
    case "spell": {
      // A bolt from the middle of the caster's cell; impactSpecs() bursts it on arrival.
      if (!fx.from || !fx.to) return [];
      return [{
        path: { from: { ...fx.from, y: 0.5 }, to: { ...fx.to, y: 0.5 }, speed: 10 },
        rate: 90, spread: 0.06, lifetime: [0.12, 0.3], jitter: 0.2, size: [0.04, 0.07], colors: [...ramps[SPELL_RAMP[variant] ?? "teleport"]], emissive: true,
      }];
    }
    case "shot": {
      // A monster's shot, flat and fast from the middle of its cell to the party's.
      if (!fx.from || !fx.to) return [];
      return [{
        path: { from: { ...fx.from, y: 0.5 }, to: { ...fx.to, y: 0.5 }, speed: 12 },
        rate: 90, spread: 0.02, lifetime: [0.05, 0.12], size: [0.03, 0.05],
        colors: [...ramps[variant === "piercing" ? "arrow" : SPELL_RAMP[variant] ?? "teleport"]], emissive: !PLAIN_SHOTS.has(variant),
      }];
    }
    case "darts": {
      const c = fx.cells[0];
      if (!c) return [];
      const f = (fx.facing ?? 0) as Facing;
      const wall = ((f + 2) % 4) as Facing; // the wall the trap is mounted on, opposite its facing
      // Three darts at different heights, from the trap's wall to the far side of the last cell they reach.
      return [0.45, 0.55, 0.65].map((y) => ({
        path: { from: wallEdge(c, wall, y), to: wallEdge(fx.to ?? c, f, y), speed: 12 },
        rate: 120, spread: 0.02, lifetime: [0.05, 0.12] as [number, number], size: 0.03, colors: [...ramps.metal],
      }));
    }
    case "projectile": {
      const c = fx.cells[0];
      if (!c) return [];
      const arrow = variant === "arrow";
      const to = fx.to ?? c;
      return [{
        path: { from: wallEdge(fx.from ?? c, (((fx.facing ?? 0) + 2) % 4) as Facing), to: { x: to.x, z: to.z, y: 0.5 }, speed: arrow ? 12 : 6 },
        rate: arrow ? 60 : 80, spread: arrow ? 0.02 : 0.08, lifetime: arrow ? [0.05, 0.1] : [0.15, 0.35],
        jitter: arrow ? 0 : 0.2, size: arrow ? 0.03 : [0.05, 0.08],
        colors: [...ramps[PROJECTILE_RAMP[variant] ?? "flame"]], emissive: !arrow,
      }];
    }
    default:
      return [];
  }
}

/** Shots that don't glow: arrows, thrown knives and stones. */
const PLAIN_SHOTS: ReadonlySet<string> = new Set(["piercing", "slashing", "bludgeoning"]);

/** Spell colours by damage type; "charm" for a charm, anything else (magic) the teleport blue. */
const SPELL_RAMP: Record<string, RampName> = {
  fire: "flame", cold: "frost", lightning: "lightning", acid: "acid", poison: "poison", charm: "charm", drowning: "frost",
  piercing: "metal", slashing: "metal", bludgeoning: "metal",
};

/** Unit drift vectors for TrapFx.direction (see FX_DIRECTIONS in the registry). */
const DIRECTION_VEC: Record<string, ParticleVec> = {
  up: { x: 0, y: 1, z: 0 }, down: { x: 0, y: -1, z: 0 },
  north: { x: 0, y: 0, z: -1 }, east: { x: 1, y: 0, z: 0 }, south: { x: 0, y: 0, z: 1 }, west: { x: -1, y: 0, z: 0 },
};

/** Drift speed (tiles/s) given to effects with no motion of their own (bursts) when a direction is set. */
const DEFAULT_DRIFT = 1;

/**
 * Apply a trap's particle settings to an emitter: `direction` re-aims its
 * velocity (keeping its speed), `speed` scales velocity, jitter, gravity and
 * flight speed. Path emitters (darts, projectiles) keep their aim.
 */
export function tuneSpec(spec: ParticleEmitterSpec, fx: Pick<TrapFx, "direction" | "speed">): ParticleEmitterSpec {
  const k = fx.speed ?? 1;
  const dir = fx.direction ? DIRECTION_VEC[fx.direction] : undefined;
  if (k === 1 && !dir) return spec;
  const v = { x: spec.velocity?.x ?? 0, y: spec.velocity?.y ?? 0, z: spec.velocity?.z ?? 0 };
  if (dir && !spec.path) {
    const m = Math.hypot(v.x, v.y, v.z) || DEFAULT_DRIFT;
    v.x = dir.x * m;
    v.y = dir.y * m;
    v.z = dir.z * m;
  }
  const j = spec.jitter;
  return {
    ...spec,
    velocity: { x: v.x * k, y: v.y * k, z: v.z * k },
    ...(j === undefined ? {} : { jitter: typeof j === "number" ? j * k : { x: (j.x ?? 0) * k, y: (j.y ?? 0) * k, z: (j.z ?? 0) * k } }),
    ...(spec.gravity ? { gravity: spec.gravity * k } : {}),
    ...(spec.path ? { path: { ...spec.path, speed: spec.path.speed * k } } : {}),
  };
}

/** The burst when a projectile lands (at fx.to). */
export function impactSpecs(fx: TrapFx, ramps: FxRamps = FX_RAMPS): ParticleEmitterSpec[] {
  const [kind, variant = ""] = fx.preset.split(":");
  if (kind === "spell") return [burst(fx.cells, [...ramps[SPELL_RAMP[variant] ?? "teleport"]], 60 + 20 * fx.cells.length)];
  if (kind !== "projectile" || !fx.to) return [];
  if (variant === "arrow") return [burst([fx.to], [...ramps.dust], 10, { emissive: false, jitter: 0.8 })];
  return [burst([fx.to], [...ramps[PROJECTILE_RAMP[variant] ?? "flame"]], 80)];
}

export interface TrapFxPlayer {
  /** Start an effect. A lingering effect replaces any still running from the same source. */
  play(fx: TrapFx, sourceId: string | undefined, turn: number): void;
  /** Stop a lingering effect (its particles finish their lives). */
  stop(sourceId: string): void;
  /** Stop lingering effects whose turns are up. Call after each simulated turn. */
  tick(turn: number): void;
  /** Stop every lingering effect. */
  clear(): void;
  /** Match later effects' colours to this palette (lingering emitters keep theirs). */
  setPalette(palette: readonly string[]): void;
}

/** Plays trap effects on a level's renderer, in colours matched to `palette` (rampsFor). */
export function createTrapFx(renderer: Pick<DungeonRenderer, "addEmitter">, palette?: readonly string[]): TrapFxPlayer {
  let ramps: FxRamps = palette ? rampsFor(palette) : FX_RAMPS;
  const lingering = new Map<string, { handles: EmitterHandle[]; until: number }>();
  const stop = (id: string) => {
    lingering.get(id)?.handles.forEach((h) => h.stop());
    lingering.delete(id);
  };
  return {
    play(fx, sourceId, turn) {
      const impact = impactSpecs(fx, ramps).map((s) => tuneSpec(s, { speed: fx.speed }));
      const handles = fxSpecs(fx, ramps).map((s) => tuneSpec(s, fx)).map((spec, i) =>
        renderer.addEmitter(i === 0 && impact.length ? { ...spec, onArrive: () => impact.forEach((s) => renderer.addEmitter(s)) } : spec),
      );
      if (fx.turns === undefined || !sourceId) return;
      stop(sourceId);
      lingering.set(sourceId, { handles, until: fx.turns === 0 ? Infinity : turn + fx.turns });
    },
    stop,
    tick(turn) {
      for (const [id, e] of lingering) if (turn >= e.until) stop(id);
    },
    clear() {
      for (const id of [...lingering.keys()]) stop(id);
    },
    setPalette(p) {
      ramps = rampsFor(p);
    },
  };
}
