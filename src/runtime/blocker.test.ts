import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { PlacedObject } from "../model/types";
import { blockedBy, blockedText, blockerName, standingAt } from "./blocker";

const obj = (id: string, kind: PlacedObject["kind"], x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind, x, z, props });
const at = (objects: PlacedObject[]) => ({ ...createLevel("A", 8, 8), objects });

describe("standingAt", () => {
  it("finds a blocking decoration and blocking loot", () => {
    const level = at([obj("t", "decoration", 1, 1), obj("c", "loot", 2, 1)]);
    expect(standingAt(level, new Map(), 1, 1)?.id).toBe("t");
    expect(standingAt(level, new Map(), 2, 1)?.id).toBe("c");
    expect(standingAt(level, new Map(), 3, 1)).toBeNull();
  });

  it("skips walk-overs, destroyed and gone objects, monsters and NPCs", () => {
    const level = at([
      obj("a", "decoration", 1, 1, { blocksMove: false }),
      obj("b", "decoration", 1, 1, { destroyed: true }),
      obj("g", "decoration", 1, 1),
      obj("m", "monster", 1, 1),
      obj("n", "npc", 1, 1),
    ]);
    expect(standingAt(level, new Map(), 1, 1, (id) => id === "g")).toBeNull();
    expect(standingAt(level, new Map(), 1, 1)?.id).toBe("g");
  });

  it("follows live positions, not placed ones", () => {
    const level = at([obj("t", "decoration", 1, 1)]);
    const moved = new Map([["t", { x: 4, z: 4 }]]);
    expect(standingAt(level, moved, 1, 1)).toBeNull();
    expect(standingAt(level, moved, 4, 4)?.id).toBe("t");
  });
});

describe("names and lines", () => {
  it("says what kind of thing it is", () => {
    expect((["decoration", "loot", "monster", "npc"] as const).map((k) => blockedBy(obj("o", k, 0, 0))))
      .toEqual(["furniture", "chest", "monster", "npc"]);
  });

  it.each([
    ["decoration", { name: " Table " }, "Table", "The Table is in the way"],
    ["decoration", { type: "barrel" }, "barrel", "The barrel is in the way"],
    ["decoration", { name: "   " }, "furniture", "The furniture is in the way"],
    ["loot", {}, "chest", "The chest is in the way"],
    ["loot", { name: "Coffer" }, "Coffer", "The Coffer is in the way"],
    ["monster", { type: "goblin" }, "goblin", "The goblin is in the way"],
    ["monster", { type: "goblin", name: "grak" }, "grak", "Grak is in the way"],
    ["monster", { type: "goblin", name: "  " }, "goblin", "The goblin is in the way"],
    ["npc", { name: "Bob" }, "Bob", "Bob is in the way"],
  ] as const)("%s %o", (kind, props, name, text) => {
    const o = obj("o", kind, 0, 0, props);
    expect(blockerName(o)).toBe(name);
    expect(blockedText(o)).toBe(text);
  });
});
