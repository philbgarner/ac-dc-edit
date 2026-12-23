import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { spriteForTrap } from "../engine/placeholderAtlas";
import { DEFAULT_DROPPED_FURNITURE } from "./registry";
import {
  droppedFurnitureOf, dropsFurniture, FALLING_BLOCK_PLACEHOLDER, isLinkTarget, isSealPieceId, leavesDebris, sealCantReopen, sealBlockIdOf,
  sealPieceBlock, sealPieceFor, sealPieceId, sealPieceIndex, sealPieceOf, usesPlaceholderPiece,
} from "./sealPiece";

const furniture = (over: Record<string, unknown> = {}) => ({ ...structuredClone(DEFAULT_DROPPED_FURNITURE), ...over });
const block = (props: Record<string, unknown> = {}, over: Partial<PlacedObject> = {}): PlacedObject =>
  ({ id: "blk", kind: "trap", trapType: "fallingBlock", x: 3, z: 4, props: { furniture: furniture(), ...props }, ...over });

describe("droppedFurnitureOf", () => {
  it("is the furniture props, or null for None, a missing key, a non-object or anything but a falling block", () => {
    const f = furniture({ name: "Crate" });
    expect(droppedFurnitureOf(block({ furniture: f }))).toBe(f);
    expect(droppedFurnitureOf(block({ furniture: null }))).toBeNull();
    expect(droppedFurnitureOf({ kind: "trap", trapType: "fallingBlock", props: {} })).toBeNull();
    expect(droppedFurnitureOf(block({ furniture: "crate" }))).toBeNull();
    expect(droppedFurnitureOf(block({ furniture: 3 }))).toBeNull();
    expect(droppedFurnitureOf(block({ furniture: [f] }))).toBeNull();
    expect(droppedFurnitureOf(block({}, { trapType: "pit" }))).toBeNull();
    expect(droppedFurnitureOf(block({}, { kind: "decoration" }))).toBeNull();
    expect(dropsFurniture(block())).toBe(true);
    expect(dropsFurniture(block({ furniture: null }))).toBe(false);
  });
});

describe("sealPieceOf", () => {
  it("is null when the block drops no furniture", () => {
    expect(sealPieceOf(block({ furniture: null }))).toBeNull();
    expect(sealPieceOf(block({}, { trapType: "pit" }))).toBeNull();
  });

  it("copies every furniture prop, with the block's cell, facing and scale", () => {
    const f = furniture({
      name: "Crate", type: "crate", sprite: "crate", display: "floor", rotate: "180", blocksMove: false, trapDestroyer: true,
      destructible: true, hp: 3, damagedSprite: "crate_d", destroyedSprite: "crate_x", dropItemIds: ["potion"], sway: true, swayHops: 2,
      artFacing: "left", notes: "hi",
    });
    const p = sealPieceOf(block({ furniture: f, sprite: "rock", rotate: "90" }, { scale: 2, facing: 1 }))!;
    expect(p).toEqual({ id: "blk~seal", kind: "decoration", x: 3, z: 4, facing: 1, scale: 2, props: f });
    expect(p.props).not.toBe(f); // a copy
    expect(p.props.dropItemIds).not.toBe(f.dropItemIds);
  });

  it("keeps the furniture's fixedFacing and takes the block's facing", () => {
    const p = sealPieceOf(block({ furniture: furniture({ fixedFacing: true }) }, { facing: 3 }))!;
    expect(p.props.fixedFacing).toBe(true);
    expect(p.facing).toBe(3);
  });

  it("numbers its id: piece 1 is ~seal, piece 2 is ~seal2", () => {
    expect(sealPieceOf(block())!.id).toBe("blk~seal");
    expect(sealPieceOf(block(), 2)!.id).toBe("blk~seal2");
    expect(sealPieceOf(block(), 13)!.id).toBe("blk~seal13");
  });

  it("clamps HP to 1–999", () => {
    expect(sealPieceOf(block({ furniture: furniture({ hp: 5000 }) }))!.props.hp).toBe(999);
    expect(sealPieceOf(block({ furniture: furniture({ hp: -3 }) }))!.props.hp).toBe(1);
    expect(sealPieceOf(block({ furniture: furniture({ hp: "9" }) }))!.props.hp).toBe(1);
    expect(sealPieceOf(block({ furniture: furniture({ hp: 4.6 }) }))!.props.hp).toBe(5);
  });

  it("sprite: its own, else the trap's with its rotate, else the placeholder; null stays none", () => {
    expect(sealPieceOf(block({ furniture: furniture({ sprite: " boulder " }), sprite: "rock", rotate: "90" }))!.props)
      .toMatchObject({ sprite: "boulder", rotate: "0" }); // its own sprite isn't turned like the trap's
    expect(sealPieceOf(block({ sprite: "rock", rotate: "90" }))!.props).toMatchObject({ sprite: "rock", rotate: "90" });
    // The furniture's own Rotate wins over the trap's when it reuses the trap's sprite.
    expect(sealPieceOf(block({ furniture: furniture({ sprite: "", rotate: "270" }), sprite: "rock", rotate: "0" }))!.props)
      .toMatchObject({ sprite: "rock", rotate: "270" });
    expect(sealPieceOf(block())!.props.sprite).toBe(FALLING_BLOCK_PLACEHOLDER);
    expect(sealPieceOf(block({ sprite: null }))!.props.sprite).toBe(FALLING_BLOCK_PLACEHOLDER);
    expect(FALLING_BLOCK_PLACEHOLDER).toBe(spriteForTrap("fallingBlock"));
    expect(sealPieceOf(block({ furniture: furniture({ sprite: null }), sprite: "rock" }))!.props.sprite).toBeNull();
  });

  it("usesPlaceholderPiece: only while both the furniture's and the trap's sprite are blank", () => {
    expect(usesPlaceholderPiece(block())).toBe(true);
    expect(usesPlaceholderPiece(block({ sprite: "rock" }))).toBe(false);
    expect(usesPlaceholderPiece(block({ furniture: furniture({ sprite: "crate" }) }))).toBe(false);
    expect(usesPlaceholderPiece(block({ furniture: furniture({ sprite: null }) }))).toBe(false);
    expect(usesPlaceholderPiece(block({ furniture: null }))).toBe(false);
  });
});

describe("piece ids", () => {
  it("round trip between a block id and its numbered piece ids", () => {
    expect(sealPieceId("obj_1")).toBe("obj_1~seal");
    expect(sealPieceId("obj_1", 1)).toBe("obj_1~seal");
    expect(sealPieceId("obj_1", 2)).toBe("obj_1~seal2");
    expect(isSealPieceId("obj_1~seal")).toBe(true);
    expect(isSealPieceId("obj_1~seal2")).toBe(true);
    expect(isSealPieceId("obj_1~seal10")).toBe(true);
    expect(isSealPieceId("obj_1")).toBe(false);
    expect(isSealPieceId("~seal")).toBe(false);
    expect(sealBlockIdOf("obj_1~seal")).toBe("obj_1");
    expect(sealBlockIdOf("obj_1~seal7")).toBe("obj_1");
    expect(sealBlockIdOf("obj_1")).toBeUndefined();
    expect(sealPieceIndex("obj_1~seal")).toBe(1);
    expect(sealPieceIndex("obj_1~seal2")).toBe(2);
    expect(sealPieceIndex("obj_1~seal10")).toBe(10);
  });

  it("rejects ~seal1, ~seal0, ~seal02 and ~sealx", () => {
    for (const id of ["obj_1~seal1", "obj_1~seal0", "obj_1~seal02", "obj_1~sealx", "obj_1~seal2x", "obj_1~seal-2"]) {
      expect(sealPieceIndex(id)).toBeUndefined();
      expect(isSealPieceId(id)).toBe(false);
      expect(sealBlockIdOf(id)).toBeUndefined();
    }
  });

  it("sealPieceBlock / sealPieceFor find the owning block only while it drops furniture", () => {
    const b = block();
    expect(sealPieceBlock({ objects: [b] }, "blk~seal")).toBe(b);
    expect(sealPieceBlock({ objects: [b] }, "blk~seal3")).toBe(b);
    expect(sealPieceBlock({ objects: [b] }, "blk")).toBeUndefined();
    expect(sealPieceBlock({ objects: [block({ furniture: null })] }, "blk~seal")).toBeUndefined();
    expect(sealPieceBlock({ objects: [] }, "blk~seal")).toBeUndefined();
    expect(sealPieceFor({ objects: [b] }, "blk~seal3")?.id).toBe("blk~seal3");
    expect(sealPieceFor({ objects: [b] }, "blk~seal1")).toBeUndefined();
  });
});

describe("sealCantReopen", () => {
  const link = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, action: "activate" as const });
  it("is true only for blocking, indestructible dropped furniture on a block a link leads into", () => {
    const linked = { links: [link("lever", "blk")] };
    expect(isLinkTarget(linked, "blk")).toBe(true);
    expect(isLinkTarget({ links: [link("blk", "door")] }, "blk")).toBe(false);
    expect(sealCantReopen(linked, block())).toBe(true);
    expect(sealCantReopen(linked, block({ furniture: furniture({ destructible: true }) }))).toBe(false);
    expect(sealCantReopen(linked, block({ furniture: furniture({ blocksMove: false }) }))).toBe(false);
    expect(sealCantReopen(linked, block({ furniture: null }))).toBe(false);
    expect(sealCantReopen({ links: [] }, block())).toBe(false);
    expect(sealCantReopen({ links: [link("blk", "door")] }, block())).toBe(false); // outgoing only
  });
});

describe("leavesDebris", () => {
  it("is true only for a non-empty destroyedSprite string", () => {
    expect(leavesDebris({ destroyedSprite: "crate_x" })).toBe(true);
    expect(leavesDebris({ destroyedSprite: "" })).toBe(false);
    expect(leavesDebris({ destroyedSprite: null })).toBe(false);
    expect(leavesDebris({})).toBe(false);
    expect(leavesDebris({ destroyedSprite: 3 })).toBe(false);
    expect(leavesDebris({ destroyedSprite: ["crate_x"] })).toBe(false);
  });
});
