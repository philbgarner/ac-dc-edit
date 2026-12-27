import { describe, expect, it } from "vitest";
import type { AtlasSource, TextureAtlasJson } from "atomic-core";
import type { PlacedObject } from "../model/types";
import { asciiSource, RoguelikeSource, BLANK_SPRITE, swayTile, collectAttributes, isNoSprite, isItemBandName, bakeFamily, isRotationBaked, isRoguelikeMirrored, isRoguelikeRotated, itemBrushesFor, rotatedNamesNeeded, ITEM_BRUSHES, itemBrushes, placeholderSpriteNames, rotatedItemBrushes, rotatedLayout, rotatedSprite, spriteForObject, spriteForPlacedItem, withPlacedItemSprites } from "./placeholderAtlas";
import { AXE_EXTENDED_SPRITE, AXE_MID_SPRITE } from "../traps/registry";
import { createLevel } from "../model/ops";
import type { ItemDef } from "../model/types";

/** The item and tile art is not in the repository; these tests need its frame names. */
const noArt = Object.keys(ITEM_BRUSHES).length === 0;

/** A minimal, valid-shaped atlas frame, with the pixel editor's non-standard `attributes` extra. */
function frame(attributes?: Record<string, string | number | boolean>): TextureAtlasJson["frames"][string] {
  return {
    frame: { x: 0, y: 0, w: 16, h: 16 },
    rotated: false,
    trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w: 16, h: 16 },
    sourceSize: { w: 16, h: 16 },
    pivot: { x: 0.5, y: 0.5 },
    ...(attributes ? { attributes } : {}),
  } as TextureAtlasJson["frames"][string];
}

function source(frames: Record<string, TextureAtlasJson["frames"][string]>): AtlasSource {
  return { imageUrl: "data:image/png;base64,", atlasJson: { frames, meta: { image: "x.png", size: { w: 16, h: 16 }, scale: 1 } } };
}

describe("collectAttributes", () => {
  it("collects each frame's attributes, keyed by sprite name", () => {
    const sources = [source({ goblin: frame({ facing: "left" }), rat: frame({ facing: "right" }) })];
    expect(collectAttributes(sources)).toEqual({ goblin: { facing: "left" }, rat: { facing: "right" } });
  });

  it("a frame with no attributes maps to an empty object, not absent", () => {
    const sources = [source({ plain: frame() })];
    const attrs = collectAttributes(sources);
    expect(attrs.plain).toEqual({});
  });

  it("merges frames from multiple sources", () => {
    const sources = [source({ a: frame({ facing: "left" }) }), source({ b: frame({ facing: "right" }) })];
    expect(collectAttributes(sources)).toEqual({ a: { facing: "left" }, b: { facing: "right" } });
  });

  it("a later source wins on a name collision, same as loadMultiAtlas packing the frames themselves", () => {
    const sources = [source({ goblin: frame({ facing: "left" }) }), source({ goblin: frame({ facing: "right" }) })];
    expect(collectAttributes(sources).goblin).toEqual({ facing: "right" });
  });

  it("a later source's frame with no attributes clears an earlier one's, not just leaves it", () => {
    const sources = [source({ goblin: frame({ facing: "left" }) }), source({ goblin: frame() })];
    expect(collectAttributes(sources).goblin).toEqual({});
  });

  it("returns {} for no sources", () => {
    expect(collectAttributes([])).toEqual({});
  });
});

describe("spriteForObject player start (party sprite)", () => {
  const start = (props: Record<string, unknown>): PlacedObject => ({ id: "p", kind: "playerStart", x: 1, z: 1, props });

  it("the editor marker is the Sprite when set, else the placeholder", () => {
    expect(spriteForObject(start({ sprite: "ascii/064" }), undefined, undefined, { editor: true })).toBe("ascii/064");
    expect(spriteForObject(start({ sprite: "" }), undefined, undefined, { editor: true })).toBe("SB_PLAYER_START");
    expect(spriteForObject(start({}), undefined, undefined, { editor: true })).toBe("SB_PLAYER_START");
  });

  it("the hurt and dead sprites don't change it", () => {
    const extra = { hurtSprite: "ascii/033", deadSprite: "ascii/043", hurtThreshold: 0.3 };
    expect(spriteForObject(start({ sprite: "ascii/064", ...extra }), undefined, undefined, { editor: true })).toBe("ascii/064");
    expect(spriteForObject(start(extra), undefined, undefined, { editor: true })).toBe("SB_PLAYER_START");
  });
});

describe("spriteForObject blade frames", () => {
  const blade = (props: Record<string, unknown>, trapType = "axeBlade"): PlacedObject => ({ id: "b", kind: "trap", trapType, x: 0, z: 0, props });

  it("frame 0 / none is the sprite, else the placeholder", () => {
    expect(spriteForObject(blade({ sprite: "art/closed" }))).toBe("art/closed");
    expect(spriteForObject(blade({ sprite: "art/closed" }), undefined, 0)).toBe("art/closed");
    expect(spriteForObject(blade({}), undefined, 0, { editor: true })).toBe("SB_TRAP_axeBlade");
  });

  it("a blade with no at-rest sprite is blank in play, a marker in the editor", () => {
    for (const t of ["axeBlade", "serratedDisc"]) {
      expect(spriteForObject(blade({}, t))).toBe(BLANK_SPRITE);
      expect(spriteForObject(blade({}, t), undefined, 0)).toBe(BLANK_SPRITE);
      expect(spriteForObject(blade({}, t), undefined, undefined, { editor: true })).toBe(`SB_TRAP_${t}`);
    }
    expect(BLANK_SPRITE).toBe("SB_BLANK");
    expect(spriteForObject({ id: "d", kind: "trap", trapType: "darts", x: 0, z: 0, props: {} })).toBe("SB_TRAP_darts");
  });

  it("SB_BLANK is in the placeholder sprite list", () => {
    expect(placeholderSpriteNames()).toContain("SB_BLANK");
  });

  it("frames 1 and 2 use their sprites, else their placeholders", () => {
    const named = blade({ midSprite: "art/mid", extendedSprite: "art/full" });
    expect(spriteForObject(named, undefined, 1)).toBe("art/mid");
    expect(spriteForObject(named, undefined, 2)).toBe("art/full");
    expect(spriteForObject(blade({}), undefined, 1)).toBe("tiles/light0/axe_left");
    expect(spriteForObject(blade({}), undefined, 2)).toBe("tiles/light0/axe_mid");
    expect(spriteForObject(blade({ midSprite: "", extendedSprite: "" }), undefined, 1)).toBe("tiles/light0/axe_left");
    expect(spriteForObject(blade({}, "serratedDisc"), undefined, 1)).toBe("SB_TRAP_serratedDisc_full");
    expect(spriteForObject(blade({}, "serratedDisc"), undefined, 2)).toBe("SB_TRAP_serratedDisc_full");
  });

  it("the disc shows its extended sprite on the 1/3 frames too (an old saved midSprite is ignored)", () => {
    const disc = blade({ midSprite: "art/mid", extendedSprite: "art/full" }, "serratedDisc");
    expect(spriteForObject(disc, undefined, 1)).toBe("art/full");
    expect(spriteForObject(disc, undefined, 2)).toBe("art/full");
    expect(placeholderSpriteNames()).not.toContain("SB_TRAP_serratedDisc_mid");
  });

  it("falls back to the plain sprite when only that is set (disc); the axe keeps its default frames", () => {
    expect(spriteForObject(blade({ sprite: "art/closed" }, "serratedDisc"), undefined, 1)).toBe("art/closed");
    expect(spriteForObject(blade({ sprite: "art/closed" }, "serratedDisc"), undefined, 2)).toBe("art/closed");
    expect(spriteForObject(blade({ sprite: "art/closed" }), undefined, 1)).toBe("tiles/light0/axe_left");
    expect(spriteForObject(blade({ sprite: "art/closed" }), undefined, 2)).toBe("tiles/light0/axe_mid");
  });

  it("ignores frames for other objects", () => {
    expect(spriteForObject({ id: "d", kind: "trap", trapType: "darts", x: 0, z: 0, props: {} }, undefined, 1)).toBe("SB_TRAP_darts");
  });
});

describe("isRoguelikeMirrored", () => {
  it("mirrors the axe frames at every light level, and not wall/floor tiles", () => {
    for (const l of [0, 1, 2, 3]) {
      expect(isRoguelikeMirrored(`tiles/light${l}/axe_mid`)).toBe(true);
      expect(isRoguelikeMirrored(`tiles/light${l}/axe_left`)).toBe(true);
    }
    expect(isRoguelikeMirrored("tiles/light0/brick_wall_stone")).toBe(false);
    expect(isRoguelikeMirrored("tiles/light0/spiked_ball")).toBe(false);
  });
});

describe("spriteForObject broken blades", () => {
  const blade = (props: Record<string, unknown>, trapType = "axeBlade"): PlacedObject => ({ id: "b", kind: "trap", trapType, x: 0, z: 0, props });
  const broken = { broken: true };

  it("uses the broken sprite when set, else the recessed look", () => {
    expect(spriteForObject(blade({ sprite: "art/closed", brokenSprite: "art/wreck" }), undefined, undefined, broken)).toBe("art/wreck");
    expect(spriteForObject(blade({ sprite: "art/closed", brokenSprite: "" }), undefined, undefined, broken)).toBe("art/closed");
    expect(spriteForObject(blade({ brokenSprite: "" }), undefined, undefined, broken)).toBe(BLANK_SPRITE);
  });

  it("the editor and non-blades ignore it", () => {
    expect(spriteForObject(blade({ brokenSprite: "art/wreck" }), undefined, undefined, { editor: true, broken: true })).toBe("SB_TRAP_axeBlade");
    const dart: PlacedObject = { id: "d", kind: "trap", trapType: "darts", x: 0, z: 0, props: { brokenSprite: "art/wreck" } };
    expect(spriteForObject(dart, undefined, undefined, broken)).toBe("SB_TRAP_darts");
  });
});

describe("baked sprite rotations", () => {
  const frames = {
    a: { frame: { x: 0, y: 0, w: 16, h: 32 }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: 16, h: 32 }, sourceSize: { w: 16, h: 32 }, pivot: { x: 0.5, y: 1 } },
    b: { frame: { x: 16, y: 0, w: 8, h: 8 }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: 8, h: 8 }, sourceSize: { w: 8, h: 8 } },
  } as unknown as TextureAtlasJson["frames"];

  it("names each copy <name>~rot<deg>, swaps width/height on quarter turns and turns the pivot", () => {
    const r90 = rotatedLayout(frames, 90, () => true);
    expect(Object.keys(r90.frames)).toEqual(["a~rot90", "b~rot90"]);
    expect(r90.frames["a~rot90"].frame).toMatchObject({ w: 32, h: 16 });
    expect(r90.frames["a~rot90"].pivot).toEqual({ x: 0, y: 0.5 }); // bottom-centre turns to left-middle
    expect(rotatedLayout(frames, 180, () => true).frames["a~rot180"].frame).toMatchObject({ w: 16, h: 32 });
    expect(rotatedLayout(frames, 270, () => true).frames["a~rot270"].pivot).toEqual({ x: 1, y: 0.5 });
  });

  it("only keeps the frames asked for, in non-overlapping cells", () => {
    const r = rotatedLayout(frames, 90, (n) => n === "b");
    expect(Object.keys(r.frames)).toEqual(["b~rot90"]);
    const both = rotatedLayout(frames, 90, () => true);
    const [p, q] = both.draws;
    expect(p.x !== q.x || p.y !== q.y).toBe(true);
    expect(both.size.w).toBeGreaterThanOrEqual(Math.max(p.x + p.w, q.x + q.w));
  });

  it("rotatedSprite falls back to the unrotated sprite when the atlas lacks the copy", () => {
    const has = (n: string) => n === "spk~rot90";
    expect(rotatedSprite("spk", 90, has)).toBe("spk~rot90");
    expect(rotatedSprite("spk", 180, has)).toBe("spk");
    expect(rotatedSprite("spk", 0, has)).toBe("spk");
  });

  it("never rotates the blank frame, even if the atlas has a copy", () => {
    expect(rotatedSprite(BLANK_SPRITE, 90, () => true)).toBe(BLANK_SPRITE);
    expect(isRotationBaked(BLANK_SPRITE)).toBe(false);
  });

  it("always bakes placeholders (except blank) and the spike/sawblade art; other sheet frames only on demand", () => {
    expect(placeholderSpriteNames().filter((n) => !isRotationBaked(n))).toEqual([BLANK_SPRITE]);
    expect(isRoguelikeRotated("tiles/light2/spikes")).toBe(true);
    expect(isRoguelikeRotated("tiles/light0/spiked_ball")).toBe(false);
  });

  it("bakeFamily groups a sheet frame's light levels, and leaves other names alone", () => {
    expect(["tiles/light0/x", "tiles/light3/x", "items/light2/a b", "items/a b", "SB_MONSTER"].map(bakeFamily)).toEqual(["tiles/x", "tiles/x", "items/a b", "items/a b", "SB_MONSTER"]);
  });
});

describe("rotatedNamesNeeded", () => {
  const o = (kind: PlacedObject["kind"], props: Record<string, unknown>, extra: Partial<PlacedObject> = {}): PlacedObject => ({ id: "o" + Math.random(), kind, x: 1, z: 1, props, ...extra });

  it("lists the sprite and degree of billboards with Rotate, ignoring Rotate 0 and surface displays", () => {
    const need = rotatedNamesNeeded([
      o("monster", { sprite: "tiles/light0/orc", rotate: "90" }),
      o("monster", { sprite: "tiles/light0/bat", rotate: "0" }),
      o("decoration", { sprite: "tiles/light0/rug", rotate: "180", display: "floor" }),
      o("stairs", { rotate: "270" }),
    ]);
    expect(need).toEqual([
      { name: "SB_STAIRS_DOWN", deg: 270 },
      { name: "tiles/light0/orc", deg: 90 },
    ]);
  });

  it("includes alternate looks and the editor placeholder, skips none and blank, and de-duplicates", () => {
    const chest = o("loot", { sprite: "art/chest", openedSprite: "art/open", rotate: "90" });
    const need = rotatedNamesNeeded([chest, { ...chest, id: "again" }, o("loot", { sprite: null, rotate: "90" })]);
    expect(need.map((n) => n.name)).toEqual(["SB_LOOT", "SB_LOOT_OPEN", "art/chest", "art/open"]);
    expect(need.every((n) => n.deg === 90)).toBe(true);
    expect(rotatedNamesNeeded([o("monster", { sprite: null, rotate: "90" })]).map((n) => n.name)).toEqual(["SB_MONSTER"]); // editor marker only
  });

  it("bakes the damaged, destroyed and low HP sprites of rotated destructible billboards (and pieces), not others", () => {
    const art = { damagedSprite: "art/d", destroyedSprite: "art/x", lowHpSprite: "art/l" };
    const names = (objs: PlacedObject[]) => rotatedNamesNeeded(objs).map((n) => n.name);
    const crate = o("decoration", { sprite: "art/c", rotate: "90", destructible: true, ...art });
    expect(names([crate])).toEqual(expect.arrayContaining(["art/c", "art/d", "art/x", "art/l"]));
    expect(rotatedNamesNeeded([crate]).every((n) => n.deg === 90)).toBe(true);
    expect(names([o("decoration", { sprite: "art/c", rotate: "90", ...art })])).not.toContain("art/l");
    expect(names([o("decoration", { sprite: "art/c", rotate: "0", destructible: true, ...art })])).not.toContain("art/l");
    const blk = o("trap", { display: "floor", furniture: { sprite: "art/p", rotate: "90", display: "billboard", destructible: true, ...art } }, { trapType: "fallingBlock" });
    expect(names([blk])).toEqual(expect.arrayContaining(["art/p", "art/d", "art/x", "art/l"]));
  });

  it("bakes a falling block's dropped furniture sprite when it is a rotated billboard", () => {
    const blk = (furniture: unknown, props: Record<string, unknown> = {}) => o("trap", { display: "floor", furniture, ...props }, { trapType: "fallingBlock" });
    expect(rotatedNamesNeeded([blk({ sprite: "art/crate", rotate: "90", display: "billboard" })])).toContainEqual({ name: "art/crate", deg: 90 });
    expect(rotatedNamesNeeded([blk({ sprite: "art/crate", rotate: "0", display: "billboard" })])).toEqual([]);
    expect(rotatedNamesNeeded([blk(null, { rotate: "90" })])).toEqual([]);
  });

  it("bakes a wall checkpoint's rotated sprite (it falls back to a billboard when its wall is open), not a wall lever's", () => {
    const cp = rotatedNamesNeeded([o("trap", { sprite: "art/shrine", display: "wall", rotate: "90" }, { trapType: "checkpoint" })]);
    expect(cp).toContainEqual({ name: "art/shrine", deg: 90 });
    expect(rotatedNamesNeeded([o("trap", { sprite: "art/lv", display: "wall", rotate: "90" }, { trapType: "lever" })])).toEqual([]);
  });

  it("covers a blade's frames, a lever's on look and a billboard button's pressed look", () => {
    const spikes = rotatedNamesNeeded([o("trap", { sprite: "art/hole", extendedSprite: "art/out", rotate: "180" }, { trapType: "spikes" })]).map((n) => n.name);
    expect(spikes).toContain("art/out");
    const lever = rotatedNamesNeeded([o("trap", { display: "billboard", rotate: "90" }, { trapType: "lever" })]).map((n) => n.name);
    expect(lever).toEqual(expect.arrayContaining(["SB_TRAP_lever", "SB_TRAP_lever_on"]));
  });
});

describe("item sheet light bands", () => {
  it("itemBrushes maps each base item frame to itself (no band copies: lighting is shaded), ignoring other names", () => {
    expect(itemBrushes(["items/0010 gold coin", "tiles/light0/flagstones", "SB_ITEM_coins", "items/light2/0010 gold coin"])).toEqual({
      "items/0010 gold coin": ["items/0010 gold coin"],
    });
  });

  it("rotatedItemBrushes maps each turned item frame to itself", () => {
    const b = rotatedItemBrushes(["items/0010 gold coin", "tiles/light0/flagstones"]);
    expect(Object.keys(b)).toEqual(["items/0010 gold coin~rot90", "items/0010 gold coin~rot180", "items/0010 gold coin~rot270"]);
    expect(b["items/0010 gold coin~rot90"]).toEqual(["items/0010 gold coin~rot90"]);
    // Only the turned items the atlas has all copies of are listed.
    expect(Object.keys(rotatedItemBrushes(["items/0010 gold coin"], (n) => n.endsWith("~rot90")))).toEqual(["items/0010 gold coin~rot90"]);
    expect(itemBrushesFor({ packed: { getByName: () => undefined } } as never)).toEqual(ITEM_BRUSHES);
  });

  it.skipIf(noArt)("ITEM_BRUSHES covers the bundled sheet (coins included); band names are recognised", () => {
    expect(ITEM_BRUSHES["items/0600 pile of gold coins"]).toHaveLength(4);
    expect(Object.keys(ITEM_BRUSHES).every((k) => k.startsWith("items/") && !isItemBandName(k))).toBe(true);
    expect(isItemBandName("items/light3/0010 gold coin")).toBe(true);
    expect(isItemBandName("items/0010 gold coin")).toBe(false);
  });
});

describe("placed Item sprites", () => {
  const potion: ItemDef = { id: "p", name: "Potion", sprite: "items/potion", kind: "consumable", valueTier: 1, slots: 1 };
  const byId = (id: string) => (id === "p" ? potion : undefined);
  const has = (n: string) => n.startsWith("items/") || n.startsWith("SB_");
  const obj = (props: Record<string, unknown>): PlacedObject => ({ id: "o", kind: "item", x: 1, z: 1, props });

  it("own sprite, else the def's, else the coin sprite for its gold, else the kind placeholder", () => {
    expect(spriteForPlacedItem(obj({ itemId: "p", sprite: "items/other" }), byId, has)).toBe("items/other");
    expect(spriteForPlacedItem(obj({ itemId: "p", sprite: "" }), byId, has)).toBe("items/potion");
    expect(spriteForPlacedItem(obj({ itemId: "", gold: 50 }), byId, has)).toBe("items/0030 few gold coins");
    expect(spriteForPlacedItem(obj({ itemId: "", gold: 50 }), byId, () => true, { bands: [{ upTo: 49, sprite: "few" }], lots: "heap" })).toBe("heap");
    expect(spriteForPlacedItem(obj({ itemId: "gone" }), byId, has)).toBe("SB_ITEM_treasure");
    expect(spriteForPlacedItem(obj({ itemId: "", gold: 50 }), byId, () => false)).toBe("SB_ITEM_coins");
    expect(spriteForObject(obj({ itemId: "" }))).toBe("SB_ITEM_coins");
    expect(spriteForObject(obj({ itemId: "p" }))).toBe("SB_ITEM_treasure");
  });

  it("withPlacedItemSprites fills placed Items' sprite props and leaves other levels alone", () => {
    const level = createLevel("L", 4, 4);
    expect(withPlacedItemSprites(level, byId, has)).toBe(level);
    level.objects = [obj({ itemId: "p", sprite: "" })];
    const drawn = withPlacedItemSprites(level, byId, has);
    expect(drawn.objects[0]!.props.sprite).toBe("items/potion");
    expect(level.objects[0]!.props.sprite).toBe("");
  });
});

describe("no sprite (null)", () => {
  const obj = (kind: PlacedObject["kind"], props: Record<string, unknown>, trapType?: string): PlacedObject => ({ id: "o", kind, trapType, x: 1, z: 1, props });

  it("isNoSprite is true only for null, not blank, missing or a name", () => {
    expect(isNoSprite(obj("decoration", { sprite: null }))).toBe(true);
    expect(isNoSprite(obj("decoration", { sprite: "" }))).toBe(false);
    expect(isNoSprite(obj("decoration", {}))).toBe(false);
    expect(isNoSprite(obj("decoration", { sprite: "a" }))).toBe(false);
    expect(isNoSprite(obj("loot", { openedSprite: null }), "openedSprite")).toBe(true);
  });

  it("a null sprite draws nothing in play and the placeholder in the editor; blank is still the placeholder", () => {
    for (const [kind, placeholder, trapType] of [["decoration", "SB_DECOR"], ["monster", "SB_MONSTER"], ["loot", "SB_LOOT"], ["stairs", "SB_STAIRS_DOWN"], ["trap", "SB_TRAP_pit", "pit"]] as const) {
      const none = obj(kind, { sprite: null }, trapType);
      expect(spriteForObject(none)).toBeNull();
      expect(spriteForObject(none, undefined, undefined, { editor: true })).toBe(placeholder);
      expect(spriteForObject(obj(kind, { sprite: "" }, trapType))).toBe(placeholder);
    }
  });

  it("blade frames: null mid/extended draws nothing, blank still falls back to the default art", () => {
    const axe = (props: Record<string, unknown>) => obj("trap", props, "axeBlade");
    expect(spriteForObject(axe({ midSprite: null }), undefined, 1)).toBeNull();
    expect(spriteForObject(axe({ extendedSprite: null }), undefined, 2)).toBeNull();
    expect(spriteForObject(axe({ midSprite: "", sprite: "slot" }), undefined, 1)).toBe(AXE_MID_SPRITE);
    expect(spriteForObject(axe({ extendedSprite: "" }), undefined, 2)).toBe(AXE_EXTENDED_SPRITE);
    const disc = (props: Record<string, unknown>) => obj("trap", props, "serratedDisc");
    expect(spriteForObject(disc({ extendedSprite: null }), undefined, 1)).toBeNull();
    expect(spriteForObject(disc({ extendedSprite: "" }), undefined, 2)).toBe("SB_TRAP_serratedDisc_full");
    expect(spriteForObject(disc({ extendedSprite: null }), undefined, 2, { editor: true })).toBe("SB_TRAP_serratedDisc_full");
  });

  it("a blade's null sprite draws no slot decal or blank frame in play; broken null draws nothing", () => {
    expect(spriteForObject(obj("trap", { sprite: null }, "axeBlade"), undefined, 0)).toBeNull();
    expect(spriteForObject(obj("trap", { sprite: "" }, "axeBlade"), undefined, 0)).toBe(BLANK_SPRITE);
    expect(spriteForObject(obj("trap", { brokenSprite: null }, "axeBlade"), undefined, undefined, { broken: true })).toBeNull();
    expect(spriteForObject(obj("trap", { brokenSprite: "x" }, "axeBlade"), undefined, undefined, { broken: true })).toBe("x");
  });

  it("second looks: null onSprite / openedSprite / pressedSprite draw nothing while active, the base look is unaffected", () => {
    const chest = obj("loot", { openedSprite: null });
    expect(spriteForObject(chest, true)).toBeNull();
    expect(spriteForObject(chest, false)).toBe("SB_LOOT");
    expect(spriteForObject(chest, true, undefined, { editor: true })).toBe("SB_LOOT_OPEN");
    expect(spriteForObject(obj("trap", { onSprite: null }, "lever"), true)).toBeNull();
    expect(spriteForObject(obj("trap", { pressedSprite: null }, "wallButton"), true)).toBeNull();
    expect(spriteForObject(obj("trap", { pressedSprite: null }, "wallButton"), false)).toBe("SB_TRAP_wallButton");
  });

  it("a tripwire with a blank or null sprite returns null in play (the line is drawn instead), not in the editor", () => {
    expect(spriteForObject(obj("trap", { sprite: "" }, "tripwire"))).toBeNull();
    expect(spriteForObject(obj("trap", { sprite: null }, "tripwire"))).toBeNull();
    expect(spriteForObject(obj("trap", { sprite: "wire" }, "tripwire"))).toBe("wire");
    expect(spriteForObject(obj("trap", { sprite: "  " }, "tripwire"))).toBeNull();
    expect(spriteForObject(obj("trap", { sprite: null }, "tripwire"), undefined, undefined, { editor: true })).toBe("SB_TRAP_tripwire");
  });

  it("placed Items: spriteForPlacedItem returns null, withPlacedItemSprites keeps null", () => {
    const has = () => true;
    const none = obj("item", { itemId: "", sprite: null });
    expect(spriteForPlacedItem(none, () => undefined, has)).toBeNull();
    expect(spriteForPlacedItem(obj("item", { itemId: "", sprite: "" }), () => undefined, has)).toBeTypeOf("string");
    const lv = createLevel("T", 4, 4);
    lv.objects = [none];
    expect(withPlacedItemSprites(lv, () => undefined, has).objects[0].props.sprite).toBeNull();
  });
});

describe("swayTile (idle sway mirrors, rotated or not)", () => {
  it("mirrors a plain tile with ~flipX and back", () => {
    expect(swayTile("SB_MONSTER", true)).toBe("SB_MONSTER~flipX");
    expect(swayTile("SB_MONSTER~flipX", false)).toBe("SB_MONSTER");
    expect(swayTile("SB_MONSTER", false)).toBe("SB_MONSTER");
  });
  it("mirrors a rotated tile as the mirrored sprite turned the other way, and back", () => {
    expect(swayTile("SB_MONSTER~rot90", true)).toBe("SB_MONSTER~flipX~rot270");
    expect(swayTile("SB_MONSTER~rot270", true)).toBe("SB_MONSTER~flipX~rot90");
    expect(swayTile("SB_MONSTER~rot180", true)).toBe("SB_MONSTER~flipX~rot180");
    expect(swayTile("SB_MONSTER~flipX~rot270", false)).toBe("SB_MONSTER~rot90");
    expect(swayTile("SB_MONSTER~flipX~rot270", true)).toBe("SB_MONSTER~flipX~rot270");
  });
});

describe("asciiSource", () => {
  it("offers the glyph frames and is a plain sprite source", () => {
    const { frames } = asciiSource().atlasJson;
    expect(frames["ascii/064"]).toBeTruthy();
    expect(Object.keys(frames)).toHaveLength(253);
  });
  it("is packed after the Roguelike sheet, so a later source's same name wins; glyph names collide with nothing", () => {
    const attrs = collectAttributes([RoguelikeSource(), asciiSource()]);
    expect(Object.keys(RoguelikeSource().atlasJson.frames).some((n) => n.startsWith("ascii/"))).toBe(false);
    expect(attrs["ascii/064"] ?? {}).toEqual({});
  });
  it("glyph rotations are made on demand through rotatedNamesNeeded", () => {
    expect(bakeFamily("ascii/064")).toBe("ascii/064");
    const { frames } = rotatedLayout(asciiSource().atlasJson.frames, 90, (n) => n === "ascii/064");
    expect(Object.keys(frames)).toEqual(["ascii/064~rot90"]); // on demand: only the glyph an object rotates
    expect(frames["ascii/064~rot90"].frame).toMatchObject({ w: 64, h: 64 });
    const obj: PlacedObject = { id: "g", kind: "decoration", x: 1, z: 1, props: { sprite: "ascii/064", rotate: "90" } };
    expect(rotatedNamesNeeded([obj])).toContainEqual({ name: "ascii/064", deg: 90 });
  });
});
