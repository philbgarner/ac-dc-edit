/**
 * Session-only prop edits for the preview debugger. The preview session gets cloned levels from
 * here instead of the store's live ones, so tweaking an object's props never leaks into the
 * project; "Save to project" writes a value back explicitly (store.updateObjectPropsOn), after
 * which it no longer counts as overridden. Pure: no React, no store.
 */
import type { Level, PlacedObject } from "../../model/types";

/** Props that only change how an object looks: the level must be rebuilt to see them. */
export const VISUAL_PROP_KEYS: ReadonlySet<string> = new Set([
  "sprite", "openedSprite", "display", "sway", "swayHops", "artFacing", "frame", "pane", "lockedPane", "openPane", "slide", "hidden", "type",
  "midSprite", "extendedSprite", "brokenSprite", "onSprite", "pressedSprite", "anchor", "slideDirection", "rotate", "slotRotate", "effects", "tint", "tintStrength", "deathEffect",
  "light", "lightColour", "lightBrightness", "lightRadius",
]);

export interface PropOverride {
  levelId: string;
  objectId: string;
  key: string;
  /** The session's value. */
  value: unknown;
  /** The project's value (undefined = the key isn't set there). */
  original: unknown;
}

export interface PropOverlay {
  /** The session's copy of a level (cloned on first use, then kept for the whole preview). */
  level(id: string): Level | undefined;
  /** Change one prop on the session's copy. Throws for an unknown level or object. */
  setProp(levelId: string, objectId: string, key: string, value: unknown): void;
  /** Does the session's value differ from the project's? */
  isOverridden(levelId: string, objectId: string, key: string): boolean;
  /** Every overridden key of one object. */
  overriddenKeys(levelId: string, objectId: string): string[];
  /** Back to the project's value: one key, or every overridden key of the object. Returns the keys reverted. */
  revert(levelId: string, objectId: string, key?: string): string[];
  /** Everything that differs from the project, in level then object order. */
  overrides(): PropOverride[];
  /** A visual prop changed since the last clearRebuild(): the level view is stale. */
  readonly needsRebuild: boolean;
  clearRebuild(): void;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function createPropOverlay(source: (id: string) => Level | undefined): PropOverlay {
  const clones = new Map<string, Level>();
  let needsRebuild = false;

  const level = (id: string) => {
    let l = clones.get(id);
    if (l) return l;
    const src = source(id);
    if (!src) return undefined;
    l = structuredClone(src);
    clones.set(id, l);
    return l;
  };
  const objectIn = (l: Level | undefined, id: string): PlacedObject | undefined => l?.objects.find((o) => o.id === id);
  const sourceObject = (levelId: string, id: string) => objectIn(source(levelId), id);

  const isOverridden = (levelId: string, objectId: string, key: string) => {
    const o = objectIn(clones.get(levelId), objectId);
    if (!o) return false;
    const src = sourceObject(levelId, objectId);
    if (!src) return has(o.props, key);
    if (has(o.props, key) !== has(src.props, key)) return true;
    return !same(o.props[key], src.props[key]);
  };

  const overriddenKeys = (levelId: string, objectId: string) => {
    const o = objectIn(clones.get(levelId), objectId);
    if (!o) return [];
    const src = sourceObject(levelId, objectId);
    const keys = new Set([...Object.keys(o.props), ...Object.keys(src?.props ?? {})]);
    return [...keys].filter((k) => isOverridden(levelId, objectId, k));
  };

  return {
    level,
    setProp(levelId, objectId, key, value) {
      const o = objectIn(level(levelId), objectId);
      if (!o) throw new Error(`No object "${objectId}" on level "${levelId}"`);
      o.props[key] = structuredClone(value);
      if (VISUAL_PROP_KEYS.has(key)) needsRebuild = true;
    },
    isOverridden,
    overriddenKeys,
    revert(levelId, objectId, key) {
      const o = objectIn(clones.get(levelId), objectId);
      if (!o) return [];
      const src = sourceObject(levelId, objectId);
      const keys = key === undefined ? overriddenKeys(levelId, objectId) : isOverridden(levelId, objectId, key) ? [key] : [];
      for (const k of keys) {
        if (src && has(src.props, k)) o.props[k] = structuredClone(src.props[k]);
        else delete o.props[k];
        if (VISUAL_PROP_KEYS.has(k)) needsRebuild = true;
      }
      return keys;
    },
    overrides() {
      const out: PropOverride[] = [];
      for (const [levelId, l] of clones) {
        for (const o of l.objects) {
          for (const key of overriddenKeys(levelId, o.id))
            out.push({ levelId, objectId: o.id, key, value: o.props[key], original: sourceObject(levelId, o.id)?.props[key] });
        }
      }
      return out;
    },
    get needsRebuild() { return needsRebuild; },
    clearRebuild() { needsRebuild = false; },
  };
}
