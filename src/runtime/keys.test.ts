import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { createKeyring, doorKeyIds, doorTokenRequirements, matchingKey, tokenUnlocks } from "./keys";
import { defaultProps, getTrapType } from "../traps/registry";

const door = (props: Record<string, unknown>): PlacedObject =>
  ({ id: "d", kind: "trap", trapType: "door", x: 1, z: 1, props: { ...defaultProps(getTrapType("door")!.params), ...props } });

describe("door keys", () => {
  it("doors default to no keys", () => {
    expect(getTrapType("door")!.params.find((p) => p.key === "keyItemIds")?.default).toEqual([]);
    expect(doorKeyIds(door({}))).toEqual([]);
  });

  it("only doors have keys, and junk entries are ignored", () => {
    expect(doorKeyIds(door({ keyItemIds: ["a", 3, "b"] }))).toEqual(["a", "b"]);
    expect(doorKeyIds({ id: "l", kind: "loot", x: 0, z: 0, props: { keyItemIds: ["a"] } })).toEqual([]);
  });

  it("matches the first key the party holds", () => {
    const d = door({ keyItemIds: ["brass", "iron"] });
    expect(matchingKey(d, () => false)).toBeNull();
    expect(matchingKey(d, (id) => id === "iron")).toBe("iron");
    expect(matchingKey(d, () => true)).toBe("brass");
  });

  it("the keyring counts copies, so dropping one of two keeps the key", () => {
    const k = createKeyring();
    k.add(["iron", "iron", null]);
    k.remove(["iron"]);
    expect(k.holds("iron")).toBe(true);
    k.remove(["iron"]);
    expect(k.holds("iron")).toBe(false);
    k.add(["iron"]);
    k.clear();
    expect(k.holds("iron")).toBe(false);
  });
});

describe("door tokens", () => {
  const tokens: Record<string, string | number | boolean> = { red_key: true, gems: 3 };
  const get = (k: string) => tokens[k];

  it("a door unlocks when any keyTokens requirement holds", () => {
    expect(tokenUnlocks(door({ keyTokens: "red_key" }), get)).toBe("red_key");
    expect(tokenUnlocks(door({ keyTokens: "blue_key, gems>=3" }), get)).toBe("gems>=3");
    expect(tokenUnlocks(door({ keyTokens: "blue_key, gems>=4" }), get)).toBeNull();
    expect(tokenUnlocks(door({}), get)).toBeNull();
    expect(doorTokenRequirements(door({ keyTokens: "a, b=2" }))).toHaveLength(2);
  });

  it("a non-door gives nothing", () => {
    const plate: PlacedObject = { id: "p", kind: "trap", trapType: "pressurePlate", x: 0, z: 0, props: { keyTokens: "red_key" } };
    expect(tokenUnlocks(plate, get)).toBeNull();
    expect(doorTokenRequirements(plate)).toEqual([]);
  });
});
