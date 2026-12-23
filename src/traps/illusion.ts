/**
 * The illusory wall's look: one rule shared by the simulator, the live level, the session and
 * asLeft. Pure (no DOM, no atomic-core, no simulator import).
 */
import type { Level, PlacedObject } from "../model/types";

/**
 * How an illusory wall shows: a solid textured wall ("wall": blocks sight; blocks movement per its
 * Blocks movement), a see-through barrier ("barrier": nothing drawn, sight and light pass, nobody can
 * enter) or open floor ("open").
 */
export type IllusionLook = "wall" | "barrier" | "open";

/** The slice of an illusory wall's runtime state its look reads (see ObjState). */
export interface IllusionState {
  enabled: boolean;
  illusionRevealed: boolean;
}

/** Does this illusory wall stop the party and monsters while it stands (Blocks movement, default on)? */
export function illusionBlocks(o: Pick<PlacedObject, "props">): boolean {
  return o.props.blocksMovement !== false;
}

/**
 * An illusory wall's look from its runtime state, or (no state) from its props: Starts enabled
 * (default on) and Starts revealed (default off). Disabled is always open floor; not revealed is a
 * wall; revealed is a barrier when it blocks movement, else open floor.
 */
export function illusionLook(o: Pick<PlacedObject, "props">, st?: Readonly<Partial<IllusionState>>): IllusionLook {
  const enabled = st ? st.enabled !== false : o.props.startsEnabled !== false;
  if (!enabled) return "open";
  const revealed = st ? st.illusionRevealed === true : o.props.startsRevealed === true;
  if (!revealed) return "wall";
  return illusionBlocks(o) ? "barrier" : "open";
}

/** The slice of an atlas the texture lookup needs (AtlasBundle has it). */
export interface TextureAtlas {
  packed: { getByName(name: string): unknown };
}

/**
 * The texture drawn on an illusory wall's faces: its Sprite (Wall texture), else the level's
 * default wall texture, else undefined (the texture pack's wall role). Blank, none (`null`) and
 * names missing from the atlas (when one is given) are skipped.
 */
export function illusionTexture(o: Pick<PlacedObject, "props">, level: Pick<Level, "defaultTextures">, atlas?: TextureAtlas): string | undefined {
  const ok = (v: unknown): v is string => typeof v === "string" && v !== "" && v !== "none" && (!atlas || !!atlas.packed.getByName(v));
  const own = o.props.sprite;
  if (ok(own)) return own;
  const d = level.defaultTextures?.wallTile;
  return ok(d) ? d : undefined;
}
