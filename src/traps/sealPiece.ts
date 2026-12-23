/**
 * The furniture pieces a falling block with Dropped furniture leaves in its cell, one per fall.
 * Each is a synthetic decoration owned by the block: never stored in `level.objects`, built from
 * the block's `furniture` prop (a placed decoration's props plus a name, see the registry's
 * DROPPED_FURNITURE_PARAMS), with a numbered id: `<blockId>~seal` for the first piece, then
 * `<blockId>~seal2`, `<blockId>~seal3`, …. Pure and framework-free.
 */
import type { Level, PlacedObject } from "../model/types";

/** Suffix that turns a falling block's id into its first piece's id. The editor's ids never contain `~`. */
export const SEAL_SUFFIX = "~seal";

/**
 * The falling block's own placeholder sprite (spriteForTrap("fallingBlock") in the placeholder
 * atlas; kept as a literal so the simulator doesn't import the atlas). Used when both the
 * furniture's sprite and the trap's sprite are blank.
 */
export const FALLING_BLOCK_PLACEHOLDER = "SB_TRAP_fallingBlock";

/** The props of a falling block's dropped furniture (a decoration's props plus `name`). */
export type DroppedFurniture = Record<string, unknown>;

/** The id of a falling block's `n`th piece (1 = `<blockId>~seal`, 2 = `<blockId>~seal2`, …). */
export const sealPieceId = (blockId: string, n = 1) => (n === 1 ? blockId + SEAL_SUFFIX : blockId + SEAL_SUFFIX + n);

const PIECE_ID = /^(.+)~seal(\d*)$/;

/** Which piece of its block this id is (1, 2, …), or undefined when it isn't a piece id. `~seal1`, `~seal0` and `~seal02` aren't. */
export function sealPieceIndex(id: string): number | undefined {
  if (typeof id !== "string") return undefined;
  const m = PIECE_ID.exec(id);
  if (!m) return undefined;
  if (m[2] === "") return 1;
  if (!/^[1-9]\d*$/.test(m[2])) return undefined;
  const n = Number(m[2]);
  return Number.isSafeInteger(n) && n >= 2 ? n : undefined;
}

/** Is this a falling block piece's id? */
export const isSealPieceId = (id: string) => sealPieceIndex(id) !== undefined;

/** The owning block's id for a piece id (undefined for any other id). */
export const sealBlockIdOf = (id: string): string | undefined => (isSealPieceId(id) ? PIECE_ID.exec(id)![1] : undefined);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/**
 * A falling block's Dropped furniture props, or null when it drops none: not a falling block, the
 * value is `null` (None), missing (old saves and hand-built levels) or not a plain object.
 */
export function droppedFurnitureOf(o: Pick<PlacedObject, "kind" | "trapType" | "props">): DroppedFurniture | null {
  if (o.kind !== "trap" || o.trapType !== "fallingBlock") return null;
  const f = o.props.furniture;
  return isPlainObject(f) ? f : null;
}

/** Does this object leave furniture in its cell when it falls (a falling block with Dropped furniture)? */
export const dropsFurniture = (o: Pick<PlacedObject, "kind" | "trapType" | "props">) => droppedFurnitureOf(o) !== null;

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Does destroyed furniture with these props leave debris (a `destroyedSprite` that is a non-empty
 * string)? Blank, `null` ("none") or not a string: it is gone once destroyed. The one definition
 * asLeft, the session's showFurniture and the simulator's forgetting of falling-block pieces share.
 */
export const leavesDebris = (props: Record<string, unknown>): boolean => typeof props.destroyedSprite === "string" && props.destroyedSprite !== "";

/** The piece's HP: the furniture's `hp` rounded and clamped to 1..999 (as for decorations), default 1. */
const pieceHp = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(999, Math.max(1, Math.round(v))) : 1);

/**
 * A falling block's `n`th piece, or null when it drops no furniture. Every furniture prop is
 * copied. Sprite: the furniture's own, else the trap's sprite (with its rotate unless the furniture has its own), else the falling
 * block placeholder; a `null` furniture sprite ("none") stays none. Facing and scale are the block's.
 */
export function sealPieceOf(block: PlacedObject, n = 1): PlacedObject | null {
  const f = droppedFurnitureOf(block);
  if (!f) return null;
  const props: Record<string, unknown> = { ...structuredClone(f), hp: pieceHp(f.hp) };
  if (f.sprite !== null) {
    const own = text(f.sprite);
    const trapSprite = text(block.props.sprite);
    if (own) props.sprite = own;
    else {
      props.sprite = trapSprite || FALLING_BLOCK_PLACEHOLDER;
      // Reusing the trap's sprite: keep its rotation so the look matches, unless the furniture sets its own.
      const ownRotate = typeof f.rotate === "string" && f.rotate !== "0";
      if (trapSprite && !ownRotate && typeof block.props.rotate === "string") props.rotate = block.props.rotate;
    }
  }
  const piece: PlacedObject = { id: sealPieceId(block.id, n), kind: "decoration", x: block.x, z: block.z, props };
  if (block.facing !== undefined) piece.facing = block.facing;
  if (block.scale !== undefined) piece.scale = block.scale;
  return piece;
}

/** The falling block (with Dropped furniture) that owns a piece id, if it is on the level. */
export function sealPieceBlock(level: Pick<Level, "objects">, id: string): PlacedObject | undefined {
  const blockId = sealBlockIdOf(id);
  if (blockId === undefined) return undefined;
  const b = level.objects.find((o) => o.id === blockId);
  return b && dropsFurniture(b) ? b : undefined;
}

/** The piece for any piece id (numbered), built from its block on the level; undefined for any other id. */
export function sealPieceFor(level: Pick<Level, "objects">, id: string): PlacedObject | undefined {
  const block = sealPieceBlock(level, id);
  return block ? sealPieceOf(block, sealPieceIndex(id)!) ?? undefined : undefined;
}

/** Does any link in the level lead into this object? */
export const isLinkTarget = (level: Pick<Level, "links">, id: string) => level.links.some((l) => l.to === id);

/**
 * A falling block whose dropped furniture blocks movement and is indestructible, and that a link
 * leads into: once it has fallen its cell can't be reopened (a link only re-fires it, crushing the
 * piece and dropping a fresh one). The Inspector warns about it.
 */
export function sealCantReopen(level: Pick<Level, "links">, block: PlacedObject): boolean {
  const f = droppedFurnitureOf(block);
  return !!f && f.blocksMove !== false && f.destructible !== true && isLinkTarget(level, block.id);
}

/** Both the dropped furniture's Sprite and the trap's Sprite are blank: the piece uses the placeholder sprite. */
export function usesPlaceholderPiece(block: PlacedObject): boolean {
  const f = droppedFurnitureOf(block);
  return !!f && f.sprite !== null && !text(f.sprite) && !text(block.props.sprite);
}
