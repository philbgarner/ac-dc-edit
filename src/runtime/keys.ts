/**
 * Keys for locked doors. A door's `keyItemIds` prop lists catalogue item ids
 * (ItemDef.id); carrying any one of them unlocks the door when the party walks
 * into it or uses it. Pure, so the runtime and tests share it.
 */
import type { PlacedObject } from "../model/types";
import { itemIdsOf } from "../model/items";
import { firstSatisfied, parseTokenRequirements, type TokenRequirement, type TokenValue } from "./tokens";

/** The item ids that unlock this door (empty for non-doors and doors with no keys). */
export function doorKeyIds(door: PlacedObject): string[] {
  if (door.kind !== "trap" || door.trapType !== "door") return [];
  return itemIdsOf({ itemIds: door.props.keyItemIds });
}

/** The first of the door's keys the party holds, or null. */
export function matchingKey(door: PlacedObject, holds: (defId: string) => boolean): string | null {
  return doorKeyIds(door).find((id) => holds(id)) ?? null;
}

/** A count of carried items by catalogue id (items with no defId are ignored). */
export interface Keyring {
  add(defIds: readonly (string | null | undefined)[]): void;
  remove(defIds: readonly (string | null | undefined)[]): void;
  holds(defId: string): boolean;
  clear(): void;
}

export function createKeyring(): Keyring {
  const held = new Map<string, number>();
  return {
    add(ids) {
      for (const id of ids) if (id) held.set(id, (held.get(id) ?? 0) + 1);
    },
    remove(ids) {
      for (const id of ids) {
        if (!id) continue;
        const n = (held.get(id) ?? 0) - 1;
        if (n > 0) held.set(id, n);
        else held.delete(id);
      }
    },
    holds: (id) => (held.get(id) ?? 0) > 0,
    clear: () => held.clear(),
  };
}

/** The door's "Opened by tokens" requirements (empty for non-doors). */
export function doorTokenRequirements(door: PlacedObject): TokenRequirement[] {
  if (door.kind !== "trap" || door.trapType !== "door") return [];
  return parseTokenRequirements(door.props.keyTokens).requirements;
}

/** The first of the door's token requirements that holds (its text), or null. Non-doors give null. */
export function tokenUnlocks(door: PlacedObject, getToken: (key: string) => TokenValue | undefined): string | null {
  return firstSatisfied(doorTokenRequirements(door), getToken)?.text ?? null;
}
