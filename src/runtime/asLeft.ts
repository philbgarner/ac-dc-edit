import type { Level, PlacedObject } from "../model/types";
import { isPlacedLight } from "../model/lights";
import { spriteForObject } from "../engine/placeholderAtlas";
import type { Simulator } from "../traps/simulate";
import { dormantOf } from "../traps/registry";
import { droppedFurnitureOf, leavesDebris, sealPieceId, sealPieceIndex, sealPieceOf } from "../traps/sealPiece";
import { furnitureLook } from "../traps/furnitureLook";
import { withPositions, type Positions } from "./push";

/** A sprite prop's atlas name, or "" when unset (blank, null "none" or not a string). */
export const spriteProp = (v: unknown): string => (typeof v === "string" ? v : "");

/** The sim methods withPieces and droppedPieces read. */
export type PieceSim = Pick<Simulator, "stateOf" | "furnitureState" | "pieceIds">;

/**
 * Piece objects of the pieces a block still has, per block object (a level edit or rebuild makes new
 * block objects, which drops the cache; each call keeps only the block's current pieces, so it stays
 * as small as the level). Shared across calls: callers must not mutate the pieces.
 */
const pieceCache = new WeakMap<PlacedObject, Map<string, PlacedObject>>();

/**
 * The level plus every piece its falling blocks have dropped that is still there: standing pieces,
 * and destroyed ones (debris, which asLeft draws or leaves out like any destroyed furniture). A
 * piece the sim has forgotten (removed by a debugger, or gone with no debris; see Simulator.pieceIds)
 * is left out. Pieces stand on their block's cell: apply live positions
 * (push.ts withPositions) afterwards. A host that pushes furniture itself passes this level to
 * pushableAt / planPush / trapDestroyerAt so pieces can be pushed and break blades.
 * `withoutNewest`: blocks whose newest piece isn't shown yet (the party's push-aside move is pending).
 */
export function withPieces(level: Level, sim: PieceSim, withoutNewest?: ReadonlySet<string>): Level {
  const pieces = droppedPieces(level, sim, withoutNewest);
  return pieces.length ? { ...level, objects: [...level.objects, ...pieces] } : level;
}

/**
 * Just the pieces withPieces adds (at their block's cell). Only the pieces the sim still has
 * (`pieceIds`) are visited. The objects are cached across calls: don't mutate them.
 */
export function droppedPieces(level: Level, sim: PieceSim, withoutNewest?: ReadonlySet<string>): PlacedObject[] {
  const pieces: PlacedObject[] = [];
  for (const o of level.objects) {
    if (!droppedFurnitureOf(o)) continue;
    const ids = sim.pieceIds(o.id);
    const old = pieceCache.get(o);
    if (!ids.length) {
      if (old) pieceCache.delete(o);
      continue;
    }
    const cache = new Map<string, PlacedObject>();
    pieceCache.set(o, cache);
    const newest = withoutNewest?.has(o.id) ? sealPieceId(o.id, sim.stateOf(o.id)?.pieces ?? 0) : undefined;
    for (const id of ids) {
      const n = sealPieceIndex(id);
      const piece = old?.get(id) ?? (n === undefined ? null : sealPieceOf(o, n));
      if (!piece) continue;
      cache.set(id, piece);
      if (id !== newest && sim.furnitureState(id)) pieces.push(piece);
    }
  }
  return pieces;
}

/**
 * The level as an earlier visit left it: slain monsters and removed NPCs stay gone and living ones (and NPCs) stand where they
 * stopped (a dormant "absent" monster isn't there until released; an "inert" one is drawn without
 * idle sway), looted containers stay open, levers stay put, dispelled illusory walls stay gone, and
 * destroyed furniture shows its destroyed sprite (no longer blocking) or is gone; damaged furniture
 * shows its low HP or damaged sprite (see traps/furnitureLook). Every piece a falling block has dropped (synthetic decorations, see
 * traps/sealPiece and withPieces) is added and drawn the same way. `positions`: where pushed
 * furniture stands now, pieces included. (Items on the floor are added by the session.)
 */
export function asLeft(level: Level, sim: Simulator, opts: { withoutPieces?: ReadonlySet<string>; positions?: Positions } = {}): Level {
  // `withoutPieces`: blocks whose newest piece mustn't be drawn yet (the party's push-aside move is still pending).
  const all = withPieces(level, sim, opts.withoutPieces);
  return {
    ...level,
    objects: (opts.positions ? withPositions(all, opts.positions) : all).objects
      .filter((o) => {
        const ms = o.kind === "monster" ? sim.monsterState(o.id) : undefined;
        if (o.kind === "npc" && !sim.npcState(o.id)) return false;
        return !ms?.dead && !(ms?.dormant && dormantOf(o) === "absent");
      })
      .filter((o) => !(sim.furnitureState(o.id)?.destroyed && !leavesDebris(o.props)))
      .map((o) => {
        // An NPC stands where it last ambled to.
        const ns = o.kind === "npc" ? sim.npcState(o.id) : undefined;
        if (ns) return ns.x !== o.x || ns.z !== o.z ? { ...o, x: ns.x, z: ns.z } : o;
        const fs = o.kind === "decoration" ? sim.furnitureState(o.id) : undefined;
        const look = fs && furnitureLook(o.props, fs);
        if (fs?.destroyed) return { ...o, props: { ...o.props, sprite: look?.sprite ?? "", blocksMove: false, destroyed: true } };
        if (look?.sprite) return { ...o, props: { ...o.props, sprite: look.sprite } };
        const ms = o.kind === "monster" ? sim.monsterState(o.id) : undefined;
        // An inert dormant monster stands frozen: no idle sway until it is released.
        const still = ms?.dormant ? { ...o, props: { ...o.props, sway: false } } : o;
        if (ms && (ms.x !== o.x || ms.z !== o.z)) return { ...still, x: ms.x, z: ms.z };
        if (still !== o) return still;
        if (sim.lootState(o.id)?.opened) return { ...o, props: { ...o.props, sprite: spriteForObject(o, true) } };
        if (o.trapType === "lever") return { ...o, props: { ...o.props, startsOn: !!sim.stateOf(o.id)?.on } };
        if (isPlacedLight(o)) return { ...o, props: { ...o.props, lightStartsOn: !!sim.stateOf(o.id)?.on } };
        // An illusory wall keeps its look (a revisit, a rebuild or a restored checkpoint): opened stays
        // open, re-hidden stays a solid wall (see traps/illusion's illusionLook).
        const wall = o.trapType === "illusoryWall" ? sim.stateOf(o.id) : undefined;
        if (wall) {
          const enabled = wall.enabled !== (o.props.startsEnabled !== false);
          const revealed = !!wall.illusionRevealed !== (o.props.startsRevealed === true);
          if (enabled || revealed)
            return { ...o, props: { ...o.props, ...(enabled ? { startsEnabled: wall.enabled } : {}), ...(revealed ? { startsRevealed: !!wall.illusionRevealed } : {}) } };
        }
        return o;
      }),
  };
}
