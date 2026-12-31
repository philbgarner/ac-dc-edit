import { referencedItemIds } from "./levelFile";
import { describe, expect, it } from "vitest";
import { layeredCue } from "../audio/testing/studioCue";
import { levelStems } from "./music";
import { EditorStore } from "./store";
import { PALETTE } from "../palette";
import { brushFootprint, cellIndex, createCells, createProject, floodCells, rectCells } from "./ops";
import type { GeneratedLevel } from "./roomGraph";
import type { LevelGraph } from "./types";
import type { Proposal } from "../llm/proposal";
import { addIdea, currentVersion, draftOf, newSession, pickIdea, stepVersion } from "../llm/furnishSession";
import type { FurnishReply } from "../llm/furnish";
import { paramEdit } from "../traps/registry";
import { ITEM_FRAME_NAMES } from "./quality";

/** The item and tile art is not in the repository; these tests need its frame names. */
const noArt = ITEM_FRAME_NAMES.length === 0;

function fresh() {
  const p = createProject();
  const store = new EditorStore(p);
  return { store, level: p.levels[0] };
}

const openCount = (s: EditorStore) => s.level.cells.solid.reduce((n, v) => n + (v ? 0 : 1), 0);

describe("painting is confined to the selection", () => {
  it("brush strokes only touch selected cells, and undo as one step", () => {
    const { store, level } = fresh();
    store.setSelection(rectCells({ x: 10, z: 10 }, { x: 11, z: 11 }));
    store.updateBrush({ mode: "dig", size: 5 });
    store.beginStroke("stroke");
    store.paintCells(brushFootprint(10, 10, 5, "square"));
    store.paintCells(brushFootprint(20, 20, 5, "square")); // entirely outside
    store.endStroke();
    expect(openCount(store)).toBe(4);
    expect(level.cells.solid[cellIndex(level, 9, 10)]).toBe(1);
    expect(level.cells.solid[cellIndex(level, 11, 11)]).toBe(0);
    store.undo();
    expect(openCount(store)).toBe(0);
  });

  it("works with lasso-style (non-rectangular) selections and rect fills", () => {
    const { store } = fresh();
    const lshape = [...rectCells({ x: 0, z: 0 }, { x: 5, z: 0 }), ...rectCells({ x: 0, z: 1 }, { x: 0, z: 5 })];
    store.setSelection(lshape);
    store.paintCells(rectCells({ x: 0, z: 0 }, { x: 5, z: 5 }));
    expect(openCount(store)).toBe(lshape.length);
  });

  it("flood fill stops at the selection edge", () => {
    const { store, level } = fresh();
    store.paintCells(rectCells({ x: 2, z: 2 }, { x: 12, z: 12 })); // one open area, no selection yet
    expect(openCount(store)).toBe(121);
    store.setSelection(rectCells({ x: 4, z: 4 }, { x: 6, z: 6 }));
    expect(floodCells(level, { x: 5, z: 5 }, store.selectionMask)).toHaveLength(9);
    expect(floodCells(level, { x: 10, z: 10 }, store.selectionMask)).toHaveLength(0); // started outside
    store.updateBrush({ mode: "floor", floorH: { enabled: true, value: 2 } });
    store.paintCells(floodCells(level, { x: 5, z: 5 }, store.selectionMask));
    expect(level.cells.floorH[cellIndex(level, 5, 5)]).toBe(2);
    expect(level.cells.floorH[cellIndex(level, 3, 3)]).toBe(0);
  });

  it("deselecting lifts the restriction; switching level clears it", () => {
    const { store } = fresh();
    store.setSelection([{ x: 1, z: 1 }]);
    expect(store.selectionMask).not.toBeNull();
    store.setSelection([]);
    expect(store.selectionMask).toBeNull();
    store.paintCells(brushFootprint(10, 10, 3, "square"));
    expect(openCount(store)).toBe(9);

    store.setSelection([{ x: 1, z: 1 }]);
    store.addLevel("L2", 16, 16);
    expect(store.selectionMask).toBeNull();
  });
});

describe("place tool copies the selected object", () => {
  it("copies props, facing and offsets (not links) to the clicked cell; with nothing selected it places defaults", () => {
    const { store } = fresh();
    store.place = { kind: "trap", trapType: "axeBlade" };
    store.placeObject(3, 3);
    const axe = store.selectedObject!;
    store.updateObject(axe.id, { facing: 2, offsetY: 0.25, props: { ...axe.props, damage: "3d10", anchor: "floor" } });
    store.placeObject(6, 4);
    const copy = store.selectedObject!;
    expect(copy.id).not.toBe(axe.id);
    expect(copy).toMatchObject({ kind: "trap", trapType: "axeBlade", x: 6, z: 4, facing: 2, offsetY: 0.25 });
    expect(copy.props).toEqual(store.level.objects.find((o) => o.id === axe.id)!.props);
    expect(copy.props).not.toBe(axe.props);
    store.selectObject(null);
    store.placeObject(8, 8);
    expect(store.selectedObject!.props.damage).toBe("1d8");
  });

  it("moves a copied tripwire's end node with it", () => {
    const { store } = fresh();
    store.place = { kind: "trap", trapType: "tripwire" };
    store.placeObject(2, 2, { x: 5, z: 2 });
    store.placeObject(2, 6);
    expect(store.selectedObject).toMatchObject({ x: 2, z: 6, to: { x: 5, z: 6 } });
  });
});

describe("brush palette", () => {
  it("clones a brush next to the original and loads the copy", () => {
    const { store } = fresh();
    const src = store.project.brushes[0];
    store.cloneBrush(src.id);
    const copy = store.project.brushes[1];
    expect(copy.id).not.toBe(src.id);
    expect(copy.name).toBe(`${src.name} copy`);
    expect({ ...copy, id: src.id, name: src.name }).toEqual(src);
    expect(store.brush.id).toBe(copy.id);
  });
});

describe("two-node footprints", () => {
  it("places a tripwire from start to end with facing along the drag, as one undo step", () => {
    const { store, level } = fresh();
    store.place = { kind: "trap", trapType: "tripwire" };
    store.placeObject(5, 5, { x: 9, z: 6 });
    const o = level.objects[level.objects.length - 1];
    expect([o.x, o.z, o.to, o.facing]).toEqual([5, 5, { x: 9, z: 6 }, 1]);
    expect(o.area).toBeUndefined();
    store.undo();
    expect(level.objects.some((k) => k.id === o.id)).toBe(false);
  });

  it("areas fill the rectangle between their nodes, and node edits reshape them", () => {
    const { store, level } = fresh();
    store.place = { kind: "trap", trapType: "pit" };
    store.placeObject(4, 4, { x: 6, z: 2 });
    const o = level.objects[level.objects.length - 1];
    expect(o.facing).toBe(1); // dx 2 beats dz -2 on ties → east
    expect(o.area!.length).toBe(8); // 3×3 minus the start cell
    expect(store.nodeAt(6, 2)).toEqual({ object: o, node: "end" });
    store.setSpan(o.id, { x: 4, z: 4 }, { x: 4, z: 1 });
    expect([o.to, o.facing, o.area!.length]).toEqual([{ x: 4, z: 1 }, 0, 3]);
    store.undo();
    expect(level.objects.find((k) => k.id === o.id)!.to).toEqual({ x: 6, z: 2 });
  });

  it("a start node doesn't steal clicks from an object stacked on top of it", () => {
    const { store } = fresh();
    store.place = { kind: "trap", trapType: "tripwire" };
    store.placeObject(5, 5, { x: 8, z: 5 });
    const wire = store.level.objects[store.level.objects.length - 1];
    store.place = { kind: "trap", trapType: "lever" };
    store.selectObject(null); // as picking it in the palette does
    store.placeObject(5, 5);
    store.selectObject(null);
    expect(store.nodeAt(5, 5)).toBeNull();
    store.selectObject(wire.id);
    expect(store.nodeAt(5, 5)?.node).toBe("start");
  });
});

describe("brush palette", () => {
  it("renames a palette brush and the loaded working copy; blank names are ignored", () => {
    const { store } = fresh();
    const id = store.project.brushes[0].id;
    store.loadBrush(id);
    store.renameBrush(id, "Crypt floor");
    expect(store.project.brushes[0].name).toBe("Crypt floor");
    expect(store.brush.name).toBe("Crypt floor");
    store.renameBrush(id, "");
    expect(store.project.brushes[0].name).toBe("Crypt floor");
  });
});

describe("updateObjectPropsOn", () => {
  it("edits an object on a level that isn't the active one, and undoes", () => {
    const { store, level } = fresh();
    level.objects.push({ id: "g", kind: "monster", x: 1, z: 1, props: { armourClass: 7, type: "goblin" } });
    const other = store.addLevel("Other", 8, 8);
    expect(store.level.id).toBe(other.id);
    expect(store.updateObjectPropsOn(level.id, "g", { armourClass: 2 })).toBe(true);
    expect(level.objects[0].props).toEqual({ armourClass: 2, type: "goblin" });
    store.undo();
    expect(level.objects[0].props).toEqual({ armourClass: 7, type: "goblin" });
    store.redo();
    expect(level.objects[0].props.armourClass).toBe(2);
    expect(store.updateObjectPropsOn(level.id, "nope", { a: 1 })).toBe(false);
    expect(store.updateObjectPropsOn("nope", "g", { a: 1 })).toBe(false);
  });
});

describe("applySpriteToMatching", () => {
  const deco = (id: string, type: string, name: string, sprite = "") => ({ id, kind: "decoration" as const, x: 1, z: 1, props: { type, name, sprite } });

  it("copies the sprite onto every other same-type object on the level, as one undo step", () => {
    const { store, level } = fresh();
    level.objects.push(deco("a", "rubble", "refuse mound", "tiles/light0/broken"), deco("b", "rubble", "x"), deco("c", "rubble", "y"), deco("d", "table", "refuse mound"));
    level.objects.push({ id: "m", kind: "monster", x: 2, z: 2, props: { type: "rubble", sprite: "" } });
    expect(store.applySpriteToMatching("a", "type")).toBe(2);
    expect(level.objects.map((o) => o.props.sprite)).toEqual(["tiles/light0/broken", "tiles/light0/broken", "tiles/light0/broken", "", ""]);
    store.undo();
    expect(level.objects.map((o) => o.props.sprite)).toEqual(["tiles/light0/broken", "", "", "", ""]);
  });

  it("matches by name too, and does nothing without matches", () => {
    const { store, level } = fresh();
    level.objects.push(deco("a", "rubble", "refuse mound", "s1"), deco("b", "table", "refuse mound"), deco("c", "rubble", ""));
    expect(store.applySpriteToMatching("a", "name")).toBe(1);
    expect(level.objects[1].props.sprite).toBe("s1");
    expect(store.applySpriteToMatching("c", "name")).toBe(0);
  });

  it("stairs match on direction; doors copy every sprite field to every door", () => {
    const { store, level } = fresh();
    level.objects.push(
      { id: "s1", kind: "stairs", x: 1, z: 1, props: { direction: "down", sprite: "down-art" } },
      { id: "s2", kind: "stairs", x: 2, z: 1, props: { direction: "down", sprite: "" } },
      { id: "s3", kind: "stairs", x: 3, z: 1, props: { direction: "up", sprite: "" } },
      { id: "d1", kind: "trap", trapType: "door", x: 4, z: 1, props: { frame: "f", pane: "p", lockedPane: "lp" } },
      { id: "d2", kind: "trap", trapType: "door", x: 5, z: 1, props: { frame: "", pane: "", lockedPane: "" } },
      { id: "l1", kind: "trap", trapType: "lever", x: 6, z: 1, props: {} },
    );
    expect(store.applySpriteToMatching("s1", "type")).toBe(1);
    expect(level.objects.find((o) => o.id === "s2")!.props.sprite).toBe("down-art");
    expect(level.objects.find((o) => o.id === "s3")!.props.sprite).toBe("");
    expect(store.applySpriteToMatching("d1", "type")).toBe(1);
    expect(level.objects.find((o) => o.id === "d2")!.props).toMatchObject({ frame: "f", pane: "p", lockedPane: "lp" });
    expect(level.objects.find((o) => o.id === "l1")!.props).toEqual({});
  });
});

describe("applyScaleToMatching", () => {
  it("copies the scale by type or name to those that have one, as one undo step", () => {
    const { store, level } = fresh();
    const deco = (id: string, type: string, name: string, more: object = {}) => ({ id, kind: "decoration" as const, x: 1, z: 1, props: { type, name, display: "billboard" }, ...more });
    level.objects.push(deco("a", "urn", "Old urn", { scale: 0.5 }), deco("b", "urn", ""), deco("c", "urn", "", { scale: 2 }), deco("d", "table", "Old urn"));
    level.objects.push({ ...deco("wall", "urn", ""), props: { type: "urn", name: "", display: "wall" } });
    const scales = () => level.objects.map((o) => o.scale);
    expect(store.applyScaleToMatching("a", "type")).toBe(2);
    expect(scales()).toEqual([0.5, 0.5, 0.5, undefined, undefined]);
    store.undo();
    expect(scales()).toEqual([0.5, undefined, 2, undefined, undefined]);
    expect(store.applyScaleToMatching("a", "name")).toBe(1);
    expect(scales()).toEqual([0.5, undefined, 2, 0.5, undefined]);
    // One never scaled gives its 100%.
    expect(store.applyScaleToMatching("b", "type")).toBe(2);
    expect(scales()).toEqual([1, undefined, 1, 0.5, undefined]);
    expect(store.applyScaleToMatching("b", "name")).toBe(0);
    expect(store.applyScaleToMatching("wall", "type")).toBe(0);
  });
});

describe("music", () => {
  const cue = layeredCue("studio");
  const file = { assets: cue.stems.map((s) => ({ id: s.assetId!, file: s.assetId! })), cues: [cue] };
  const audio = new Map(cue.stems.map((s, i) => [s.assetId!, new Uint8Array([1, i])]));
  const NAMES = cue.stems.map((s) => s.assetId!);

  it("the first piece imported is the default, and a level's choice is undone from Silence to the default", () => {
    const { store, level } = fresh();
    const [a] = store.importMusic(file, audio);
    const [b] = store.importMusic(file, audio);
    expect(store.project.music!.cues.map((m) => m.cue.id)).toEqual([a, b]);
    expect(store.project.music!.defaultCue).toBe(a);
    expect(store.project.sounds!.map((s) => s.name)).toEqual(NAMES);
    store.setLevelMusic(level.id, null);
    store.setLevelMusic(level.id, b);
    store.setLevelMusic(level.id, "gone"); // the default
    expect(store.level).not.toHaveProperty("music");
    const seen = [];
    for (let i = 0; i < 3; i++) { store.undo(); seen.push(store.level.music); }
    expect(seen).toEqual([b, null, undefined]);
    expect(store.level).not.toHaveProperty("music");
    store.redo();
    expect(store.level.music).toBeNull();
  });

  it("what a level plays of its piece is undone, waits while another piece plays, and goes with the piece", () => {
    const { store, level } = fresh();
    const [a] = store.importMusic(file, audio);
    const [b] = store.importMusic(file, audio);
    store.setLevelStems(level.id, ["a2", "gone", "pad"]);
    expect(store.level.musicPick).toEqual({ cue: a, stems: ["pad", "a2"] });
    store.undo();
    expect(store.level).not.toHaveProperty("musicPick");
    store.redo();
    store.setLevelMusic(level.id, b);
    expect(levelStems(store.project.music, store.level)).toBeNull();
    store.setLevelMusic(level.id, undefined);
    expect(levelStems(store.project.music, store.level)).toEqual(["pad", "a2"]);
    store.setLevelStems(level.id, []);
    expect(store.level).not.toHaveProperty("musicPick");
    store.setLevelStems(level.id, ["pad"]);
    store.removeMusicCue(a);
    expect(store.level).not.toHaveProperty("musicPick");
  });

  it("a refused file changes nothing", () => {
    const store = new EditorStore();
    expect(store.importMusic(file, new Map())).toEqual([]);
    expect(store.status).toContain("pad.ogg is empty");
    expect(store.importMusic(file, audio, "gone")).toEqual([]);
    expect(store.project).not.toHaveProperty("music");
    expect(store.project).not.toHaveProperty("sounds");
  });

  it("updates, replaces and changes the default", () => {
    const store = new EditorStore();
    const [a] = store.importMusic(file, audio);
    const piece = () => store.project.music!.cues[0];
    store.updateMusicCue(a, { name: "Crypt", credits: "By me", battle: "s4" });
    expect(piece()).toMatchObject({ cue: { id: a, name: "Crypt" }, credits: "By me", battle: "s4" });
    expect(store.importMusic(file, audio, a)).toEqual([a]);
    expect(piece()).toMatchObject({ cue: { id: a, name: "My music" }, credits: "By me", battle: "s4" });
    store.updateMusicCue(a, { battleAlone: true });
    expect(piece()).toMatchObject({ battle: "s4", battleAlone: true });
    store.updateMusicCue(a, { battleAlone: false });
    expect(piece()).not.toHaveProperty("battleAlone");
    const when = [{ area: "3", hp: 0.3 }, { area: "4", tokens: "tide=high" }];
    store.updateMusicCue(a, { when });
    store.updateMusicCue(a, { credits: "Me" });
    expect(piece().when).toEqual(when);
    store.updateMusicCue(a, { when: [] });
    store.updateMusicCue(a, { name: " ", credits: " ", battle: null });
    expect(piece()).toEqual({ cue: piece().cue });
    expect(piece().cue.name).toBe("My music");
    store.setDefaultMusic(null);
    expect(store.project.music).not.toHaveProperty("defaultCue");
    store.setDefaultMusic(a);
    expect(store.project.music!.defaultCue).toBe(a);
  });

  it("deleting a piece takes the sounds only it uses, the default and the levels' choice", () => {
    const { store, level } = fresh();
    const [a] = store.importMusic(file, audio);
    store.setSfx("step", { sound: "a1.ogg" });
    store.setLevelMusic(level.id, a);
    expect(store.soundsOnlyIn(a)).toEqual(NAMES.filter((n) => n !== "a1.ogg"));
    store.removeMusicCue(a);
    expect(store.project).not.toHaveProperty("music");
    expect(store.level).not.toHaveProperty("music");
    expect(store.project.sounds!.map((s) => s.name)).toEqual(["a1.ogg"]);
  });
});

describe("sound effects", () => {
  it("setSfx sets, cleans and removes, and leaves the sound files' array alone", () => {
    const store = new EditorStore();
    store.addSound({ name: "a.ogg", data: "data:audio/ogg;base64,AQI=" }, false);
    const files = store.project.sounds;
    store.setSfx("step", { sound: "a.ogg", volume: 9, range: 3 });
    const first = store.project.sfx;
    expect(first).toEqual({ step: { sound: "a.ogg", volume: 2 } });
    store.setSfx("blocked", { sound: "a.ogg" });
    expect(store.project.sfx).not.toBe(first);
    store.setSfx("step", null);
    expect(store.project.sfx).toEqual({ blocked: { sound: "a.ogg" } });
    store.setSfx("blocked", { sound: "" });
    expect(store.project).not.toHaveProperty("sfx");
    expect(store.project.sounds).toBe(files);
  });
  it("setObjectSounds is one undo step, and nothing left takes the prop away", () => {
    const { store, level } = fresh();
    level.objects.push({ id: "d", kind: "trap", trapType: "door", x: 1, z: 1, props: { name: "x" } });
    const props = () => level.objects.find((o) => o.id === "d")!.props;
    store.setObjectSounds("d", { doorOpen: { sound: "a.ogg" } });
    expect(props()).toEqual({ name: "x", sounds: { doorOpen: { sound: "a.ogg" } } });
    for (const none of [undefined, {}]) {
      store.setObjectSounds("d", none);
      expect(props()).not.toHaveProperty("sounds");
      store.undo();
      expect(props().sounds).toEqual({ doorOpen: { sound: "a.ogg" } });
    }
    store.undo();
    expect(props()).toEqual({ name: "x" });
  });
  it("applySoundsToMatching gives a copy, or none, to the others of its type", () => {
    const { store, level } = fresh();
    const deco = (id: string, type: string, props: object = {}) => ({ id, kind: "decoration" as const, x: 1, z: 1, props: { type, name: "", ...props } });
    level.objects.push(deco("a", "torch", { sounds: { ambient: { sound: "fire.ogg" } } }), deco("b", "torch"), deco("c", "torch", { sounds: { lightOff: { sound: "x.ogg" } } }), deco("t", "table"));
    const sounds = () => level.objects.map((o) => o.props.sounds);
    const fire = { ambient: { sound: "fire.ogg" } };
    expect(store.applySoundsToMatching("a", "type")).toBe(2);
    expect(sounds()).toEqual([fire, fire, fire, undefined]);
    expect(level.objects[1].props.sounds).not.toBe(level.objects[0].props.sounds);
    store.undo();
    expect(sounds()).toEqual([fire, undefined, { lightOff: { sound: "x.ogg" } }, undefined]);
    expect(store.applySoundsToMatching("b", "type")).toBe(2);
    expect(level.objects.some((o) => "sounds" in o.props)).toBe(false);
    expect(store.applySoundsToMatching("t", "type")).toBe(0);
  });
});

describe("itemUsage", () => {
  it("counts loot slots and placed Item objects", () => {
    const { store, level } = fresh();
    level.objects.push(
      { id: "c", kind: "loot", x: 1, z: 1, props: { itemIds: ["item_a", "item_a", "item_b"] } },
      { id: "i1", kind: "item", x: 2, z: 2, props: { itemId: "item_a" } },
      { id: "i2", kind: "item", x: 3, z: 3, props: { itemId: "" } },
    );
    expect(store.itemUsage("item_a")).toBe(3);
    expect(store.itemUsage("item_b")).toBe(1);
    expect(store.itemUsage("item_c")).toBe(0);
  });
});

describe("atlas items and level depth", () => {
  it.skipIf(noArt)("addAtlasItems adds only entries whose sprite and id are unused, as one change", () => {
    const { store } = fresh();
    expect(store.missingAtlasItems()).toEqual([]);
    expect(store.addAtlasItems()).toBe(0);
    const all = store.project.items.length;
    const vase = store.project.items.find((i) => i.id === "item_0030_ceramic_vase")!;
    const bars = store.project.items.find((i) => i.name === "gold bars")!;
    store.removeItem(vase.id);
    store.removeItem("item_0250_gold_key");
    // A hand-made item using bars' sprite under another id keeps bars out; one reusing an id keeps that entry out.
    store.removeItem(bars.id);
    store.addItem({ id: "mine", name: "my bars", sprite: bars.sprite });
    store.addItem({ id: "item_0250_gold_key", name: "my key", sprite: "" });
    let changes = 0;
    store.subscribe(() => changes++);
    expect(store.addAtlasItems()).toBe(1);
    expect(changes).toBe(1);
    // -vase -key -bars +mine +my key, then +vase back.
    expect(store.project.items).toHaveLength(all);
    expect(store.project.items[store.project.items.length - 1]).toEqual(vase);
    expect(store.project.items.filter((i) => i.sprite === bars.sprite).map((i) => i.id)).toEqual(["mine"]);
  });

  it("setLevelDepth sets a valid depth, ignores bad ones and clears with undefined", () => {
    const { store, level } = fresh();
    store.setLevelDepth(level.id, 4);
    expect(level.depth).toBe(4);
    store.setLevelDepth(level.id, 0);
    store.setLevelDepth(level.id, 3.5);
    expect(level.depth).toBe(4);
    store.setLevelDepth(level.id, undefined);
    expect(level).not.toHaveProperty("depth");
  });
});

describe("applySpriteToMatching with no sprite", () => {
  it("copies null (not the default) and undo restores", () => {
    const { store, level } = fresh();
    level.objects.push(
      { id: "a", kind: "decoration", x: 1, z: 1, props: { type: "rubble", name: "", sprite: null } },
      { id: "b", kind: "decoration", x: 2, z: 1, props: { type: "rubble", name: "", sprite: "x" } },
    );
    expect(store.applySpriteToMatching("a", "type")).toBe(1);
    expect(level.objects[1].props.sprite).toBeNull();
    store.undo();
    expect(level.objects[1].props.sprite).toBe("x");
    store.redo();
    expect(level.objects[1].props.sprite).toBeNull();
  });

  it("setting a prop to null survives undo and redo", () => {
    const { store, level } = fresh();
    level.objects.push({ id: "a", kind: "decoration", x: 1, z: 1, props: { sprite: "x" } });
    store.updateProps("a", { sprite: null });
    expect(level.objects[0].props.sprite).toBeNull();
    store.undo();
    expect(level.objects[0].props.sprite).toBe("x");
    store.redo();
    expect(level.objects[0].props.sprite).toBeNull();
  });
});

describe("checkpoints in the editor", () => {
  const withObjects = () => {
    const { store, level } = fresh();
    level.objects.push(
      { id: "cp", kind: "trap", trapType: "checkpoint", x: 3, z: 3, facing: 1, props: { name: "Shrine", range: 2 } },
      { id: "plate", kind: "trap", trapType: "pressurePlate", x: 4, z: 3, props: {} },
      { id: "alarm", kind: "trap", trapType: "alarm", x: 5, z: 3, props: {} },
    );
    return { store, level };
  };
  it("addLink refuses a checkpoint at either end", () => {
    const { store, level } = withObjects();
    store.addLink("plate", "cp");
    expect(store.status).toBe("Checkpoints can't be linked");
    store.addLink("cp", "alarm");
    expect(level.links).toEqual([]);
    store.addLink("plate", "alarm");
    expect(level.links).toHaveLength(1);
  });
  it("lists checkpoints and starts a preview at one", () => {
    const { store, level } = withObjects();
    const [row] = store.checkpoints();
    expect(row).toMatchObject({ levelId: level.id, id: "cp", name: "Shrine", x: 3, z: 3, facing: 1 });
    store.startPreviewAt(row!);
    expect(store.preview).toEqual({ levelId: level.id, x: 3, z: 3, facing: 1 });
  });
});

describe("rest point links", () => {
  const withObjects = () => {
    const { store, level } = fresh();
    level.objects.push(
      { id: "rp", kind: "trap", trapType: "restPoint", x: 3, z: 3, props: {} },
      { id: "plate", kind: "trap", trapType: "pressurePlate", x: 4, z: 3, props: {} },
      { id: "gob", kind: "monster", x: 6, z: 3, props: { type: "goblin", dormant: "absent" } },
      { id: "orc", kind: "monster", x: 7, z: 3, props: { type: "orc", dormant: "no" } },
    );
    return { store, level };
  };
  it("nothing links into a rest point; it links only to monsters", () => {
    const { store, level } = withObjects();
    store.addLink("plate", "rp");
    expect(store.status).toBe("Nothing links into a rest point");
    store.addLink("rp", "plate");
    expect(store.status).toBe("A rest point links only to monsters (its ambush templates)");
    expect(level.links).toEqual([]);
  });
  it("links a monster once as activate/any, warning when it isn't Dormant", () => {
    const { store, level } = withObjects();
    store.addLink("rp", "gob", "open", "enter");
    expect(store.status).toBe("Linked as ambush monster");
    expect(level.links).toEqual([expect.objectContaining({ from: "rp", to: "gob", action: "activate", event: "any" })]);
    store.addLink("rp", "gob", "close", "leave");
    expect(store.status).toBe("Already linked");
    store.addLinkAfter("rp", "gob");
    expect(level.links).toHaveLength(1);
    store.addLink("rp", "orc");
    expect(store.status).toBe("Linked: set it Dormant so it can be copied");
    expect(level.links).toHaveLength(2);
  });
  it("updateLink ignores event and action on a rest point's link", () => {
    const { store, level } = withObjects();
    store.addLink("rp", "gob");
    const id = level.links[0].id;
    store.updateLink(id, { event: "enter", action: "open" });
    expect(level.links[0]).toMatchObject({ action: "activate", event: "any" });
  });
});

describe("per-link trigger events", () => {
  const scene = () => {
    const { store, level } = fresh();
    level.objects.push(
      { id: "plate", kind: "trap", trapType: "pressurePlate", x: 4, z: 3, props: {} },
      { id: "lever", kind: "trap", trapType: "lever", x: 6, z: 3, facing: 0, props: {} },
      { id: "door", kind: "trap", trapType: "door", x: 5, z: 3, props: {} },
    );
    return { store, level };
  };
  const pairs = (level: { links: { from: string; to: string; event?: string; action: string }[] }) => level.links.map((k) => `${k.from}>${k.to} ${k.event}: ${k.action}`);

  it("adds a second link to the same target with another event, and refuses an exact duplicate", () => {
    const { store, level } = scene();
    store.addLink("plate", "door", "open", "enter");
    expect(store.status).toBe("Linked");
    store.addLink("plate", "door", "close", "leave");
    expect(store.status).toBe("Linked");
    store.addLink("plate", "door", "open", "enter");
    expect(store.status).toBe("Already linked");
    store.addLink("plate", "door", "close", "enter"); // same event, other action: allowed
    expect(pairs(level)).toEqual(["plate>door enter: open", "plate>door leave: close", "plate>door enter: close"]);
  });

  it("applies the linkEvent default; an event the source doesn't offer falls back to any", () => {
    const { store, level } = scene();
    store.linkEvent = "leave";
    store.linkAction = "close";
    store.addLink("plate", "door");
    store.addLink("lever", "door");
    expect(store.status).toBe("Linked (any: lever has no leave)");
    expect(pairs(level)).toEqual(["plate>door leave: close", "lever>door any: close"]);
    // A per-object legacy event is offered while one of the source's links carries it.
    level.links.push({ id: "old", from: "plate", to: "lever", action: "activate", event: "interact" });
    store.addLink("plate", "door", "open", "interact");
    expect(level.links[level.links.length - 1]).toMatchObject({ event: "interact", action: "open" });
  });

  it("updateLink refuses an edit that makes a duplicate", () => {
    const { store, level } = scene();
    store.addLink("plate", "door", "open", "enter");
    store.addLink("plate", "door", "close", "leave");
    const second = level.links[1]!;
    store.updateLink(second.id, { event: "enter", action: "open" });
    expect(store.status).toBe("Already linked");
    expect(pairs(level)).toEqual(["plate>door enter: open", "plate>door leave: close"]);
    store.updateLink(second.id, { action: "toggle" });
    expect(pairs(level)).toEqual(["plate>door enter: open", "plate>door leave: toggle"]);
  });

  it("addLinkAfter picks the next unused event and the opposite action; one undo removes it", () => {
    const { store, level } = scene();
    store.addLink("plate", "door", "open", "enter");
    store.addLinkAfter("plate", "door");
    expect(pairs(level)).toEqual(["plate>door enter: open", "plate>door any: close"]);
    store.addLinkAfter("plate", "door");
    expect(pairs(level)[2]).toBe("plate>door leave: open");
    store.undo();
    expect(level.links).toHaveLength(2);
    store.addLinkAfter("plate", "door");
    expect(pairs(level)[2]).toBe("plate>door leave: open");
    // Every event used: "any" again; with the opposite action (close) that is an exact duplicate.
    store.addLinkAfter("plate", "door");
    expect(store.status).toBe("Already linked");
    expect(level.links).toHaveLength(3);
  });

  it("removing one of two links to the same target keeps the other", () => {
    const { store, level } = scene();
    store.addLink("plate", "door", "open", "enter");
    store.addLink("plate", "door", "close", "leave");
    store.removeLink(level.links[0]!.id);
    expect(pairs(level)).toEqual(["plate>door leave: close"]);
  });
});

describe("links into logic gates", () => {
  const scene = () => {
    const { store, level } = fresh();
    level.objects.push(
      { id: "plate", kind: "trap", trapType: "pressurePlate", x: 4, z: 3, props: {} },
      { id: "lever", kind: "trap", trapType: "lever", x: 6, z: 3, facing: 0, props: {} },
      { id: "g", kind: "trap", trapType: "gateAnd", x: 1, z: 1, props: {} },
    );
    return { store, level };
  };

  it("addLink into a gate saves any/activate whatever the defaults, and refuses a second link from the same source", () => {
    const { store, level } = scene();
    store.linkEvent = "leave";
    store.linkAction = "close";
    store.addLink("plate", "g");
    expect(store.status).toBe("Linked as input");
    store.addLink("lever", "g", "open", "off");
    expect(level.links.map((k) => [k.from, k.to, k.event, k.action])).toEqual([["plate", "g", "any", "activate"], ["lever", "g", "any", "activate"]]);
    store.addLink("plate", "g", "toggle", "enter");
    expect(store.status).toBe("Already an input");
    expect(level.links).toHaveLength(2);
  });

  it("addLinkAfter into a gate is refused; updateLink keeps an input's event and action", () => {
    const { store, level } = scene();
    store.addLink("plate", "g");
    store.addLinkAfter("plate", "g");
    expect(store.status).toBe("A source is one input");
    expect(level.links).toHaveLength(1);
    store.updateLink(level.links[0]!.id, { event: "enter", action: "open" });
    expect(level.links[0]).toMatchObject({ event: "any", action: "activate" });
  });

  it("removeLinks drops several links in one undo step", () => {
    const { store, level } = scene();
    store.addLink("plate", "g");
    level.links.push({ id: "dup", from: "plate", to: "g", action: "open", event: "enter" }); // a hand-edited duplicate
    store.removeLinks(level.links.filter((k) => k.from === "plate").map((k) => k.id));
    expect(level.links).toEqual([]);
    store.undo();
    expect(level.links).toHaveLength(2);
  });
});

describe("level default textures", () => {
  it("sets, clears (removing the empty object), undoes and redoes", () => {
    const { store, level } = fresh();
    const before = store.revsOf(level.id).cells;
    store.setLevelDefaultTexture(level.id, "wallTile", "w");
    store.setLevelDefaultTexture(level.id, "floorTile", "f");
    expect(level.defaultTextures).toEqual({ wallTile: "w", floorTile: "f" });
    expect(store.revsOf(level.id).cells).toBeGreaterThan(before);
    store.setLevelDefaultTexture(level.id, "wallTile", undefined);
    expect(level.defaultTextures).toEqual({ floorTile: "f" });
    store.setLevelDefaultTexture(level.id, "floorTile", undefined);
    expect(level).not.toHaveProperty("defaultTextures");
    store.undo();
    expect(level.defaultTextures).toEqual({ floorTile: "f" });
    store.undo();
    expect(level.defaultTextures).toEqual({ wallTile: "w", floorTile: "f" });
    store.redo();
    expect(level.defaultTextures).toEqual({ floorTile: "f" });
  });
  it("ignores invalid names", () => {
    const { store, level } = fresh();
    store.setLevelDefaultTexture(level.id, "wallTile", "");
    store.setLevelDefaultTexture(level.id, "wallTile", "x".repeat(200));
    expect(level).not.toHaveProperty("defaultTextures");
  });
});

describe("cell tops in the store", () => {
  it("a level's top default can be None (null), a texture or unset; null is refused for other surfaces", () => {
    const { store, level } = fresh();
    store.setLevelDefaultTexture(level.id, "topTile", null);
    expect(level.defaultTextures).toEqual({ topTile: null });
    store.setLevelDefaultTexture(level.id, "topTile", "lid");
    expect(level.defaultTextures).toEqual({ topTile: "lid" });
    store.undo();
    expect(level.defaultTextures).toEqual({ topTile: null });
    store.setLevelDefaultTexture(level.id, "topTile", undefined);
    expect(level).not.toHaveProperty("defaultTextures");
    store.setLevelDefaultTexture(level.id, "wallTile", null);
    expect(level).not.toHaveProperty("defaultTextures");
  });

  it("eyedrop picks up the top (255 = None) and its turn on solid and open cells", () => {
    const { store, level } = fresh();
    store.paintCells(rectCells({ x: 2, z: 2 }, { x: 4, z: 4 }));
    store.project.tiles.push(["moss"]);
    level.cells.topTile[cellIndex(level, 3, 3)] = store.project.tiles.length;
    level.cells.topRot[cellIndex(level, 3, 3)] = 2;
    level.cells.topTile[cellIndex(level, 1, 3)] = 255;
    store.eyedrop(3, 3);
    expect(store.brush.topTile).toEqual({ enabled: true, value: ["moss"] });
    expect(store.brush.topRot).toEqual({ enabled: true, value: 2 });
    store.eyedrop(1, 3);
    expect(store.brush.topTile).toEqual({ enabled: true, value: null });
    expect(store.brush.topRot).toEqual({ enabled: true, value: 0 });
    store.eyedrop(0, 0);
    expect(store.brush.topTile).toEqual({ enabled: true, value: [] });
  });

  it("showTops starts off and isn't saved", () => {
    const { store } = fresh();
    expect(store.showTops).toBe(false);
    store.showTops = true;
    expect(JSON.stringify(store.project)).not.toMatch(/showTops/);
  });
});

describe("level ambient light", () => {
  it("sets, clears, undoes and redoes, and rebuilds the preview", () => {
    const { store, level } = fresh();
    const rev = store.revsOf(level.id).cells;
    store.setLevelAmbient(level.id, 0);
    expect(level.ambientLight).toBe(0);
    expect(store.revsOf(level.id).cells).toBeGreaterThan(rev);
    store.setLevelAmbient(level.id, 0); // no change: no undo step
    store.undo();
    expect(level).not.toHaveProperty("ambientLight");
    store.redo();
    expect(level.ambientLight).toBe(0);
    store.setLevelAmbient(level.id, 1);
    expect(level).not.toHaveProperty("ambientLight");
    store.undo();
    expect(level.ambientLight).toBe(0);
  });
});

describe("level background", () => {
  it("sets, clears, undoes and redoes; no-ops when unchanged", () => {
    const { store, level } = fresh();
    const rev = store.revsOf(level.id).cells;
    store.setLevelBackground(level.id, PALETTE[1]);
    expect(level.background).toBe(PALETTE[1]);
    expect(store.revsOf(level.id).cells).toBeGreaterThan(rev);
    store.setLevelBackground(level.id, PALETTE[1]);
    store.undo();
    expect(level).not.toHaveProperty("background");
    store.redo();
    expect(level.background).toBe(PALETTE[1]);
    store.setLevelBackground(level.id, undefined);
    expect(level).not.toHaveProperty("background");
    store.undo();
    expect(level.background).toBe(PALETTE[1]);
    store.undo();
    expect(level).not.toHaveProperty("background");
    store.undo();
    expect(level).not.toHaveProperty("background");
  });
  it("treats the default colour as unset, keeps custom hex and ignores junk", () => {
    const { store, level } = fresh();
    store.setLevelBackground(level.id, "#000000");
    store.setLevelBackground(level.id, "red");
    expect(level).not.toHaveProperty("background");
    store.setLevelBackground(level.id, "#123456");
    expect(level.background).toBe("#123456");
    store.setLevelBackground(level.id, PALETTE[0]);
    expect(level).not.toHaveProperty("background");
  });
});

describe("cell rotation", () => {
  it("eyedrop loads the rotations: floor and ceiling on open cells, wall on solid cells", () => {
    const { store, level } = fresh();
    store.paintCells(rectCells({ x: 2, z: 2 }, { x: 4, z: 4 }));
    level.cells.floorRot[cellIndex(level, 3, 3)] = 1;
    level.cells.ceilRot[cellIndex(level, 3, 3)] = 2;
    level.cells.wallRot[cellIndex(level, 1, 3)] = 3;
    store.eyedrop(3, 3);
    expect(store.brush.floorRot).toEqual({ enabled: true, value: 1 });
    expect(store.brush.ceilRot).toEqual({ enabled: true, value: 2 });
    expect(store.brush.wallRot).toEqual({ enabled: false, value: 0 });
    store.eyedrop(1, 3);
    expect(store.brush.wallRot).toEqual({ enabled: true, value: 3 });
    expect(store.brush.floorRot?.enabled).toBe(false);
    expect(store.brush.ceilRot?.enabled).toBe(false);
  });

  it("a 'random' stroke keeps a cell's first turn when the brush passes over it again; a new stroke rerolls", () => {
    const { store, level } = fresh();
    const area = rectCells({ x: 1, z: 1 }, { x: 12, z: 12 });
    store.paintCells(area);
    store.updateBrush({ mode: "floor", floorRot: { enabled: true, value: "random" } });
    store.beginStroke("stroke");
    store.paintCells(rectCells({ x: 1, z: 1 }, { x: 8, z: 8 }));
    const first = Array.from(level.cells.floorRot);
    store.paintCells(rectCells({ x: 4, z: 4 }, { x: 12, z: 12 })); // overlaps the first dab
    for (const { x, z } of rectCells({ x: 4, z: 4 }, { x: 8, z: 8 })) expect(level.cells.floorRot[cellIndex(level, x, z)]).toBe(first[cellIndex(level, x, z)]);
    store.endStroke();
    const afterStroke = Array.from(level.cells.floorRot);
    store.beginStroke("stroke");
    store.paintCells(area);
    store.endStroke();
    expect(Array.from(level.cells.floorRot)).not.toEqual(afterStroke);
  });
});

describe("multi-selection", () => {
  type Kind = "decoration" | "monster" | "loot" | "item" | "trap";
  const put = (store: EditorStore, id: string, kind: Kind, x: number, z: number, extra: Record<string, unknown> = {}) => {
    store.level.objects.push({ id, kind, x, z, facing: 0, props: {}, ...extra });
  };

  it("selectObjects replaces, adds and toggles; selectedObjectId is only set for exactly one", () => {
    const { store } = fresh();
    for (const id of ["a", "b", "c"]) put(store, id, "decoration", 1, 1);
    expect(store.selectedObjectId).toBeNull();
    store.selectObjects(["a", "b"]);
    expect(store.selectedObjectIds).toEqual(["a", "b"]);
    expect(store.selectedObjectId).toBeNull();
    expect(store.selectedObject).toBeUndefined();
    store.selectObjects(["a", "c"], "add");
    expect(store.selectedObjectIds).toEqual(["b", "a", "c"]); // re-added a moves to the end
    expect(store.primaryObject?.id).toBe("c");
    store.selectObjects(["b", "c"], "toggle");
    expect(store.selectedObjectIds).toEqual(["a"]);
    expect(store.selectedObjectId).toBe("a");
    store.selectObjects(["b"], "toggle");
    expect(store.selectedObjectIds).toEqual(["a", "b"]);
    store.selectObject("c");
    expect(store.selectedObjectIds).toEqual(["c"]);
    store.selectObject(null);
    expect(store.selectedObjectIds).toEqual([]);
  });

  it("undo keeps the surviving ids selected", () => {
    const { store } = fresh();
    put(store, "a", "decoration", 1, 1);
    store.place = { kind: "monster" };
    store.selectObject(null);
    store.placeObject(4, 4);
    const m = store.selectedObjectId!;
    store.selectObjects(["a", m]);
    store.undo(); // removes the monster
    expect(store.selectedObjectIds).toEqual(["a"]);
  });

  it("a variant edit writes the damage type too, and one undo restores both", () => {
    const { store, level } = fresh();
    put(store, "a", "trap", 1, 1, { trapType: "gas", props: { gas: "poison", damageType: "poison" } });
    put(store, "b", "trap", 2, 1, { trapType: "gas", props: { gas: "sleep", damageType: "poison" } });
    const both = () => level.objects.map((o) => [o.props.gas, o.props.damageType]);
    const before = both();
    store.updateProps("a", paramEdit("gas", "gas", "acid"));
    expect(both()[0]).toEqual(["acid", "acid"]);
    store.undo();
    expect(both()).toEqual(before);
    store.updatePropsMany(["a", "b"], paramEdit("gas", "gas", "acid"));
    expect(both()).toEqual([["acid", "acid"], ["acid", "acid"]]);
    store.undo();
    expect(both()).toEqual(before);
  });

  it("updatePropsMany and updateObjectsMany are one history step each", () => {
    const { store, level } = fresh();
    put(store, "a", "trap", 1, 1, { trapType: "spikes", props: { damage: "1d4" } });
    put(store, "b", "trap", 2, 1, { trapType: "spikes", props: { damage: "2d4" } });
    store.updatePropsMany(["a", "b"], { damage: "3d6" });
    expect(level.objects.map((o) => o.props.damage)).toEqual(["3d6", "3d6"]);
    store.updateObjectsMany(["a", "b"], { facing: 2 });
    expect(level.objects.map((o) => o.facing)).toEqual([2, 2]);
    store.undo();
    expect(level.objects.map((o) => o.facing)).toEqual([0, 0]);
    store.undo();
    expect(level.objects.map((o) => o.props.damage)).toEqual(["1d4", "2d4"]);
  });

  it("deleteObjects removes links touching any deleted object, as one undo step", () => {
    const { store, level } = fresh();
    for (const id of ["a", "b", "c"]) put(store, id, "trap", 1, 1, { trapType: "pressurePlate" });
    level.links = [
      { id: "l1", from: "a", to: "c", action: "activate" },
      { id: "l2", from: "c", to: "b", action: "activate" },
      { id: "l3", from: "c", to: "c", action: "activate" },
    ];
    store.selectObjects(["a", "b", "c"]);
    store.deleteObjects(["a", "b"]);
    expect(level.objects.map((o) => o.id)).toEqual(["c"]);
    expect(level.links.map((l) => l.id)).toEqual(["l3"]);
    expect(store.selectedObjectIds).toEqual(["c"]);
    store.undo();
    expect(level.objects).toHaveLength(3);
    expect(level.links).toHaveLength(3);
  });

  it("moveObjects shifts spans' area and end node, and clamps at the edge", () => {
    const { store, level } = fresh();
    put(store, "d", "decoration", 3, 3);
    put(store, "g", "trap", 5, 5, { trapType: "pit", to: { x: 6, z: 6 }, area: [{ x: 6, z: 5 }, { x: 5, z: 6 }, { x: 6, z: 6 }] });
    store.moveObjects(["d", "g"], 2, 1);
    const g = level.objects[1];
    expect([level.objects[0].x, level.objects[0].z, g.x, g.z]).toEqual([5, 4, 7, 6]);
    expect(g.to).toEqual({ x: 8, z: 7 });
    expect(g.area).toEqual([{ x: 8, z: 6 }, { x: 7, z: 7 }, { x: 8, z: 7 }]);
    store.moveObjects(["d", "g"], -100, 0); // clamped so d reaches x 0
    expect([level.objects[0].x, g.x]).toEqual([0, 2]);
    const steps = store.history.canUndo;
    store.moveObjects(["d", "g"], -1, 0); // blocked: no step
    expect(level.objects[0].x).toBe(0);
    expect(steps).toBe(true);
    store.undo();
    expect([level.objects[0].x, level.objects[1].x]).toEqual([5, 7]);
  });

  it("rotateObjects turns everything but items", () => {
    const { store, level } = fresh();
    put(store, "d", "decoration", 1, 1, { facing: 3 });
    put(store, "i", "item", 1, 1, { facing: undefined });
    put(store, "m", "monster", 2, 1);
    store.rotateObjects(["d", "i", "m"]);
    expect(level.objects.map((o) => o.facing)).toEqual([0, undefined, 1]);
  });

  it("copy with objects selected (no cell selection) fills the object clipboard; paste adds linked copies as one undo step", () => {
    const { store, level } = fresh();
    put(store, "p", "trap", 2, 2, { trapType: "pressurePlate" });
    put(store, "s", "trap", 3, 2, { trapType: "spikes" });
    put(store, "x", "trap", 9, 9, { trapType: "spikes" });
    level.links = [
      { id: "l1", from: "p", to: "s", action: "activate", event: "leave" },
      { id: "l2", from: "p", to: "x", action: "activate" },
    ];
    store.selectObjects(["p", "s"]);
    expect(store.copy()).toBe(true);
    expect(store.pasteKind).toBe("objects");
    expect(store.clipboard).toBeNull();
    store.startPaste();
    expect(store.pasting).toBe(true);
    store.pasteAt(10, 4);
    expect(store.pasting).toBe(false);
    expect(level.objects).toHaveLength(5);
    const [cp, cs] = level.objects.slice(3);
    expect([cp.x, cp.z, cs.x, cs.z]).toEqual([10, 4, 11, 4]);
    expect(store.selectedObjectIds).toEqual([cp.id, cs.id]);
    expect(level.links).toHaveLength(3);
    expect(level.links[2]).toMatchObject({ from: cp.id, to: cs.id, action: "activate", event: "leave" });
    store.undo();
    expect(level.objects).toHaveLength(3);
    expect(level.links).toHaveLength(2);
  });

  it("copy with a cell selection still fills the region clipboard, and paste follows the last copy", () => {
    const { store } = fresh();
    put(store, "a", "decoration", 2, 2);
    store.selectObject("a");
    store.setSelection(rectCells({ x: 1, z: 1 }, { x: 3, z: 3 }));
    expect(store.copy()).toBe(true);
    expect(store.pasteKind).toBe("cells");
    expect(store.clipboard).not.toBeNull();
    expect(store.objectClipboard).toBeNull();
    store.setSelection([]);
    store.copy();
    expect(store.pasteKind).toBe("objects");
  });

  it("cut with objects selected copies then deletes them", () => {
    const { store, level } = fresh();
    put(store, "a", "decoration", 2, 2);
    put(store, "b", "decoration", 3, 2);
    store.selectObjects(["a", "b"]);
    store.cut();
    expect(level.objects).toHaveLength(0);
    expect(store.objectClipboard?.objects).toHaveLength(2);
  });

  it("cut leaves a selected player start in place, since it isn't copied", () => {
    const { store, level } = fresh();
    level.objects.push({ id: "ps", kind: "playerStart", x: 1, z: 1, facing: 0, props: {} });
    put(store, "a", "decoration", 2, 2);
    store.selectObjects(["ps", "a"]);
    store.cut();
    expect(level.objects.map((o) => o.id)).toEqual(["ps"]);
    expect(store.objectClipboard?.objects).toHaveLength(1);
  });

  it("placeObject with 2+ selected stamps the group around the primary object at the clicked cell", () => {
    const { store, level } = fresh();
    put(store, "p", "trap", 2, 2, { trapType: "pressurePlate" });
    put(store, "s", "trap", 4, 3, { trapType: "spikes" });
    level.links = [{ id: "l1", from: "p", to: "s", action: "activate" }];
    store.selectObjects(["p", "s"]); // s is the primary
    store.placeObject(10, 10);
    expect(level.objects).toHaveLength(4);
    const [cp, cs] = level.objects.slice(2);
    expect([cs.x, cs.z, cp.x, cp.z]).toEqual([10, 10, 8, 9]);
    expect(level.links[1]).toMatchObject({ from: cp.id, to: cs.id });
    expect(store.selectedObjectIds).toEqual([cp.id, cs.id]);
    store.undo();
    expect(level.objects).toHaveLength(2);
  });

  it("hiding a chip drops hidden objects from the selection, and lookups skip them", () => {
    const { store } = fresh();
    try {
      put(store, "d", "decoration", 5, 5);
      put(store, "m", "monster", 5, 5);
      put(store, "w", "trap", 7, 7, { trapType: "tripwire", to: { x: 9, z: 7 } });
      store.selectObjects(["d", "m"]);
      expect(store.objectAt(5, 5)?.id).toBe("m");
      expect(store.nodeAt(9, 7)?.object.id).toBe("w");
      store.setChipHidden("monsters", true);
      expect(store.chipRev).toBe(1);
      expect(store.selectedObjectIds).toEqual(["d"]);
      expect(store.objectsAt(5, 5).map((o) => o.id)).toEqual(["d"]);
      expect(store.objectAt(5, 5)?.id).toBe("d");
      store.setChipHidden("triggers", true);
      expect(store.nodeAt(9, 7)).toBeNull();
      expect(store.nodeAt(7, 7)).toBeNull();
      store.hideAllChips();
      expect(store.objectAt(5, 5)).toBeUndefined();
      expect(store.selectedObjectIds).toEqual([]);
      store.showAllChips();
      expect(store.objectsAt(5, 5).map((o) => o.id)).toEqual(["d", "m"]);
    } finally {
      store.showAllChips();
    }
  });

  it("hiding a chip cancels an armed levelCell pick", () => {
    const { store } = fresh();
    try {
      put(store, "st", "decoration", 1, 1);
      store.beginPick("st", "destination");
      store.setChipHidden("loot", true);
      expect(store.pickTarget).toBeNull();
    } finally {
      store.showAllChips();
    }
  });
});

describe("stacked cell picker", () => {
  const put = (store: EditorStore, id: string, kind: "decoration" | "monster" | "loot", x = 3, z = 3) => {
    store.level.objects.push({ id, kind, x, z, facing: 0, props: {} });
  };
  const order = (s: EditorStore) => s.level.objects.map((o) => o.id);

  it("objectAt is the last object on the cell; the picker list is top first and skips chip-hidden kinds", () => {
    const { store } = fresh();
    put(store, "a", "decoration");
    put(store, "m", "monster");
    put(store, "c", "decoration");
    expect(store.objectAt(3, 3)?.id).toBe("c");
    expect(store.stackTopFirst(3, 3).map((o) => o.id)).toEqual(["c", "m", "a"]);
    store.setChipHidden("monsters", true);
    try {
      expect(store.stackTopFirst(3, 3).map((o) => o.id)).toEqual(["c", "a"]);
    } finally {
      store.showAllChips();
    }
  });

  it("sendToTop makes the object the top, keeps the selection, and undoes and redoes as one step", () => {
    const { store } = fresh();
    for (const id of ["a", "b", "c"]) put(store, id, "decoration");
    store.selectObject("a");
    store.sendToTop("a");
    expect(order(store)).toEqual(["b", "c", "a"]);
    expect(store.objectAt(3, 3)?.id).toBe("a");
    expect(store.selectedObjectId).toBe("a");
    store.undo();
    expect(order(store)).toEqual(["a", "b", "c"]);
    store.redo();
    expect(order(store)).toEqual(["b", "c", "a"]);
  });

  it("sendToTop still moves an object when a chip-hidden object sits above it", () => {
    const { store } = fresh();
    put(store, "a", "decoration");
    put(store, "m", "monster");
    store.setChipHidden("monsters", true);
    try {
      expect(store.stackTopFirst(3, 3).map((o) => o.id)).toEqual(["a"]);
      store.sendToTop("a");
      expect(order(store)).toEqual(["m", "a"]);
    } finally {
      store.showAllChips();
    }
  });

  it("sendToTop on an object already on top adds no history entry", () => {
    const { store } = fresh();
    put(store, "a", "decoration");
    put(store, "b", "decoration");
    store.sendToTop("b");
    expect(order(store)).toEqual(["a", "b"]);
    store.undo(); // nothing of ours to undo: it would pop an earlier step or nothing
    expect(order(store)).toEqual(["a", "b"]);
  });

  it("nodeAt grabs a tripwire start node after the tripwire is sent to top", () => {
    const { store } = fresh();
    store.place = { kind: "trap", trapType: "tripwire" };
    store.placeObject(5, 5, { x: 8, z: 5 });
    const wire = store.level.objects[store.level.objects.length - 1];
    put(store, "d", "decoration", 5, 5);
    store.selectObject(null);
    expect(store.nodeAt(5, 5)).toBeNull();
    store.sendToTop(wire.id);
    expect(store.nodeAt(5, 5)?.node).toBe("start");
  });
});

describe("level colour palette", () => {
  const tripwire = (id: string, lineColor: string) => ({ id, kind: "trap" as const, trapType: "tripwire", x: 2, z: 2, props: { lineColor } });

  it("a new level has the VGA palette, and addRoom picks from the level palette", () => {
    const { store, level } = fresh();
    expect(level.palette).toEqual([...PALETTE]);
    expect(store.activePalette).toEqual([...PALETTE]);
    const l2 = store.addLevel("Two", 8, 8);
    expect(l2.palette).toEqual([...PALETTE]);
    store.setActiveLevel(level.id);
    store.setLevelPalette(level.id, ["#111111", "#222222"]);
    const room = store.newRoom();
    expect(room.color).toBe(room.id % 2 === 1 ? "#222222" : "#111111");
  });

  it("setLevelPalette recolours, and one undo restores the palette and the colours", () => {
    const { store, level } = fresh();
    store.setLevelBackground(level.id, "#aa0000");
    level.rooms[1] = { id: 1, name: "R", type: "none", color: "#00aa00" };
    level.objects.push(tripwire("tw", "#0000aa"), tripwire("tw2", "#123456"));
    const rev = store.revsOf(level.id);
    const cells = rev.cells, objects = rev.objects;
    store.setLevelPalette(level.id, ["#000000", "#ff0000", "#00ff00", "#0000ff"]);
    expect(level.background).toBe("#ff0000");
    expect(level.rooms[1]!.color).toBe("#00ff00");
    expect(level.objects.find((o) => o.id === "tw")!.props.lineColor).toBe("#0000ff");
    expect(level.objects.find((o) => o.id === "tw2")!.props.lineColor).toBe("#123456");
    expect(rev.cells).toBeGreaterThan(cells);
    expect(rev.objects).toBeGreaterThan(objects);
    store.undo();
    expect(level.palette).toEqual([...PALETTE]);
    expect(level.background).toBe("#aa0000");
    expect(level.rooms[1]!.color).toBe("#00aa00");
    expect(level.objects.find((o) => o.id === "tw")!.props.lineColor).toBe("#0000aa");
    store.redo();
    expect(level.palette).toEqual(["#000000", "#ff0000", "#00ff00", "#0000ff"]);
    expect(level.background).toBe("#ff0000");
  });

  it("ignores an empty or invalid palette", () => {
    const { store, level } = fresh();
    store.setLevelPalette(level.id, []);
    store.setLevelPalette(level.id, ["nope"]);
    expect(level.palette).toEqual([...PALETTE]);
    expect(store.history.canUndo).toBe(false);
  });

  it("editPaletteSwatch follows exact uses, and merges into an existing colour", () => {
    const { store, level } = fresh();
    store.setLevelBackground(level.id, "#aa0000");
    store.editPaletteSwatch(level.id, 4, "#FF0000");
    expect(level.palette![4]).toBe("#ff0000");
    expect(level.background).toBe("#ff0000");
    store.editPaletteSwatch(level.id, 4, "#ffffff");
    expect(level.palette).toHaveLength(15);
    expect(level.palette).not.toContain("#ff0000");
    expect(level.background).toBe("#ffffff");
  });

  it("removePaletteColour snaps uses and won't remove the last colour", () => {
    const { store, level } = fresh();
    store.setLevelBackground(level.id, "#aa0000");
    store.removePaletteColour(level.id, 4);
    expect(level.palette).not.toContain("#aa0000");
    expect(level.background).toBe("#aa5500");
    store.setLevelPalette(level.id, ["#123456"]);
    store.removePaletteColour(level.id, 0);
    expect(level.palette).toEqual(["#123456"]);
  });

  it("addPaletteColour ignores duplicates and caps at 255", () => {
    const { store, level } = fresh();
    store.addPaletteColour(level.id, "#AA0000");
    expect(level.palette).toHaveLength(16);
    store.addPaletteColour(level.id, "#123456");
    expect(level.palette).toHaveLength(17);
    const full = Array.from({ length: 255 }, (_, i) => `#0000${i.toString(16).padStart(2, "0")}`);
    store.setLevelPalette(level.id, full);
    store.addPaletteColour(level.id, "#ffffff");
    expect(level.palette).toHaveLength(255);
  });

  it("resetLevelPalette goes back to VGA 16", () => {
    const { store, level } = fresh();
    store.setLevelPalette(level.id, ["#123456"]);
    store.resetLevelPalette(level.id);
    expect(level.palette).toEqual([...PALETTE]);
  });

  it("applyPaletteToAllLevels recolours each level from its own palette; one undo and one redo cover every level", () => {
    const { store, level } = fresh();
    const two = store.addLevel("Two", 8, 8);
    store.setLevelPalette(two.id, ["#c0c0c0", "#00aa00"]);
    store.setLevelBackground(two.id, "#c0c0c0");
    store.setLevelBackground(level.id, "#aaaaaa");
    store.setActiveLevel(level.id);
    store.applyPaletteToAllLevels(["#000000", "#ffffff", "#00aa00"]);
    expect(level.palette).toEqual(["#000000", "#ffffff", "#00aa00"]);
    expect(two.palette).toEqual(["#000000", "#ffffff", "#00aa00"]);
    expect(level.background).toBe("#ffffff");
    expect(two.background).toBe("#ffffff");
    store.undo();
    expect(level.palette).toEqual([...PALETTE]);
    expect(two.palette).toEqual(["#c0c0c0", "#00aa00"]);
    expect(level.background).toBe("#aaaaaa");
    expect(two.background).toBe("#c0c0c0");
    store.redo();
    expect(level.background).toBe("#ffffff");
    expect(two.background).toBe("#ffffff");
  });

  it("deleting a level drops it from a grouped patch", () => {
    const { store, level } = fresh();
    const two = store.addLevel("Two", 8, 8);
    store.setActiveLevel(level.id);
    store.applyPaletteToAllLevels(["#ffffff"]);
    store.deleteLevel(level.id);
    expect(two.palette).toEqual(["#ffffff"]);
    store.undo();
    expect(two.palette).toEqual([...PALETTE]);
    expect(store.history.canUndo).toBe(false);
  });
});

describe("generated levels (addLevel with a GeneratedLevel)", () => {
  // A 6x4 level: room 1 is x 1..2, room 2 is x 3..4, both on rows 1..2; the rest is rock.
  function generated(): GeneratedLevel {
    const cells = createCells(6, 4);
    for (const [x, z, r] of [[1, 1, 1], [2, 1, 1], [1, 2, 1], [2, 2, 1], [3, 1, 2], [4, 1, 2], [3, 2, 2], [4, 2, 2]]) {
      cells.solid[z * 6 + x] = 0;
      cells.roomId[z * 6 + x] = r;
    }
    const graph: LevelGraph = {
      generator: "bsp", seed: 9, options: {},
      rooms: [
        { id: 1, kind: "room", rect: { x: 1, z: 1, w: 2, h: 2 }, connections: [2] },
        { id: 2, kind: "room", rect: { x: 3, z: 1, w: 2, h: 2 }, connections: [1] },
      ],
      startRoomId: 1, endRoomId: 2,
    };
    return {
      cells,
      rooms: { 1: { id: 1, name: "Room 1", type: "none", color: "#0000aa" }, 2: { id: 2, name: "Room 2", type: "none", color: "#00aa00" } },
      graph, startCell: { x: 1, z: 1 }, startFacing: 1, stairsCell: { x: 4, z: 2 },
    };
  }

  it("takes the new level's palette and textures along with the generated cells", () => {
    const { store } = fresh();
    const g = generated();
    const l = store.addLevel("Gen", 6, 4, g, { palette: ["#000000", "#ff0000"], defaultTextures: { wallTile: "w" } });
    expect(l.cells).toBe(g.cells);
    expect(l.palette).toEqual(["#000000", "#ff0000"]);
    expect(l.defaultTextures).toEqual({ wallTile: "w" });
  });

  it("places a player start (and sets startLevelId) and down-stairs when no level has a start", () => {
    const { store } = fresh();
    const l = store.addLevel("Gen", 6, 4, generated());
    expect(store.level).toBe(l);
    expect(l.graph?.seed).toBe(9);
    expect(l.cells.solid[1 * 6 + 1]).toBe(0);
    expect(Object.keys(l.rooms)).toEqual(["1", "2"]);
    const start = l.objects.find((o) => o.kind === "playerStart")!;
    expect(start).toMatchObject({ x: 1, z: 1, facing: 1 });
    expect(store.project.startLevelId).toBe(l.id);
    const stairs = l.objects.find((o) => o.kind === "stairs")!;
    expect(stairs).toMatchObject({ x: 4, z: 2, facing: 0 });
    expect(stairs.props.direction).toBe("down");
    expect(store.status).toBe('Generated "Gen": 2 rooms');
  });
  it("skips the player start, with a status note, when another level has one", () => {
    const { store, level } = fresh();
    level.objects.push({ id: "ps", kind: "playerStart", x: 0, z: 0, facing: 0, props: {} });
    store.project.startLevelId = level.id;
    const l = store.addLevel("Gen", 6, 4, generated());
    expect(l.objects.map((o) => o.kind)).toEqual(["stairs"]);
    expect(store.project.startLevelId).toBe(level.id);
    expect(store.status).toBe(`Generated "Gen": 2 rooms (player start not placed: "${level.name}" has one)`);
  });
  it("notes a level with no open cells", () => {
    const { store } = fresh();
    const l = store.addLevel("Gen", 6, 4, { ...generated(), startCell: null, stairsCell: null });
    expect(l.objects).toEqual([]);
    expect(store.status).toBe('Generated "Gen": 2 rooms (no open cells)');
  });
  it("without a GeneratedLevel it adds an empty level as before", () => {
    const { store } = fresh();
    const before = store.status;
    const l = store.addLevel("Plain", 8, 8);
    expect(l.graph).toBeUndefined();
    expect(l.objects).toEqual([]);
    expect(Object.keys(l.rooms)).toEqual([]);
    expect(l.cells.solid.every((v) => v === 1)).toBe(true);
    expect(store.status).toBe(before);
  });
  it("deleting a room clears its cells and prunes the graph as one undo step (Patch.graph undoes and redoes)", () => {
    const { store } = fresh();
    const l = store.addLevel("Gen", 6, 4, generated());
    store.removeRoom(2);
    expect(l.rooms[2]).toBeUndefined();
    expect(l.cells.roomId[1 * 6 + 3]).toBe(0);
    expect(l.graph!.rooms.map((n) => n.id)).toEqual([1]);
    expect(l.graph!.rooms[0].connections).toEqual([]);
    expect(l.graph!.endRoomId).toBe(0);
    store.undo();
    expect(l.rooms[2]).toBeTruthy();
    expect(l.cells.roomId[1 * 6 + 3]).toBe(2);
    expect(l.graph!.rooms.map((n) => n.id)).toEqual([1, 2]);
    expect(l.graph!.endRoomId).toBe(2);
    store.redo();
    expect(l.graph!.rooms.map((n) => n.id)).toEqual([1]);
    // Deleting the last graph room deletes the graph; undo brings it back.
    store.removeRoom(1);
    expect(l.graph).toBeUndefined();
    expect("graph" in l).toBe(false);
    store.undo();
    expect(l.graph!.rooms.map((n) => n.id)).toEqual([1]);
  });
  it("deleting a room on a hand-made level still works and adds no graph", () => {
    const { store, level } = fresh();
    store.newRoom();
    const id = Number(Object.keys(level.rooms)[0]);
    store.removeRoom(id);
    expect(level.rooms[id]).toBeUndefined();
    expect(level.graph).toBeUndefined();
    store.undo();
    expect(level.rooms[id]).toBeTruthy();
  });
  it("sets the selection to a room as one undo step: open cells only, taken from other rooms, the room's own kept", () => {
    const { store } = fresh();
    const l = store.addLevel("Gen", 6, 4, generated());
    const at = (x: number, z: number) => l.cells.roomId[z * 6 + x];
    // The top row is rock; of row 1, x 2 is room 1's and x 3 is room 2's.
    store.setSelection([{ x: 2, z: 0 }, { x: 3, z: 0 }, { x: 2, z: 1 }, { x: 3, z: 1 }]);
    store.setSelectionToRoom(1);
    expect([at(2, 0), at(3, 0), at(2, 1), at(3, 1)]).toEqual([0, 0, 1, 1]);
    expect([at(1, 2), at(3, 2)]).toEqual([1, 2]);
    expect(store.status).toBe("Set 1 cell to Room 1");
    expect(store.selection).toHaveLength(4);
    store.undo();
    expect(at(3, 1)).toBe(2);
    store.redo();
    expect(at(3, 1)).toBe(1);
  });
  it("setting a selection to a room changes nothing without open cells, a selection or the room", () => {
    const { store } = fresh();
    const l = store.addLevel("Gen", 6, 4, generated());
    const before = Array.from(l.cells.roomId);
    store.setSelectionToRoom(1);
    store.setSelection([{ x: 0, z: 0 }]);
    store.setSelectionToRoom(1);
    expect(store.status).toMatch(/all rock/);
    store.setSelection([{ x: 1, z: 1 }]);
    store.setSelectionToRoom(9);
    store.setSelectionToRoom(1);
    expect(store.status).toBe("The selection is already in Room 1");
    expect(Array.from(l.cells.roomId)).toEqual(before);
  });
});

describe("LLM proposal (applyProposal)", () => {
  function withProposal() {
    const { store, level } = fresh();
    for (const x of [1, 2, 3]) level.cells.solid[1 * level.width + x] = 0;
    level.rooms[1] = { id: 1, name: "Room 1", type: "none", color: "#0000aa" };
    const proposal: Proposal = {
      levelId: level.id, source: "generate", title: "T", notes: "", warnings: [],
      rows: [
        {
          key: "r0", roomId: 1, label: "Gas vent", checked: true,
          objects: [
            { id: "plate", kind: "trap", x: 1, z: 1, facing: 0, trapType: "pressurePlate", props: {} },
            { id: "gas", kind: "trap", x: 1, z: 1, facing: 0, trapType: "gas", props: {} },
          ],
          links: [{ id: "lk", from: "plate", to: "gas", action: "activate", event: "enter" }],
        },
        { key: "r1", roomId: 1, label: "rat", checked: true, objects: [{ id: "rat", kind: "monster", x: 2, z: 1, facing: 0, props: {} }], links: [] },
      ],
      roomText: [{ roomId: 1, name: "Ossuary", type: "crypt", checked: true }],
    };
    store.setProposal(proposal);
    return { store, level };
  }

  it("keeps a locked door with its key, by row and by room", () => {
    const { store } = withProposal();
    store.setProposal({
      ...store.llmProposal!, roomText: [],
      rows: [
        { key: "k", roomId: 1, label: "Key", checked: true, objects: [], links: [] },
        { key: "d", roomId: 2, label: "Door", checked: true, objects: [], links: [], keyRow: "k" },
      ],
    });
    const checked = () => store.llmProposal!.rows.map((r) => r.checked);
    store.toggleProposalRow("k", false);
    expect(checked()).toEqual([false, false]);
    store.toggleProposalRow("d", true);
    expect(checked()).toEqual([true, true]);
    store.setProposalRoom(1, false);
    expect(checked()).toEqual([false, false]);
    store.setProposalRoom(2, true);
    expect(checked()).toEqual([true, true]);
  });

  it("undo removes placed copies; items added to the catalogue stay", () => {
    const { store, level } = withProposal();
    store.addItems([{ id: "cup", name: "cup", sprite: "", kind: "treasure", valueTier: 1, slots: 1 }]);
    store.llmProposal!.rows.push({ key: "i", roomId: 1, label: "Item: cup", checked: true, links: [], objects: [{ id: "c", kind: "item", x: 3, z: 1, facing: 0, props: { itemId: "cup" } }] });
    store.applyProposal();
    expect(level.objects.some((o) => o.id === "c")).toBe(true);
    store.undo();
    expect(level.objects).toEqual([]);
    expect(store.itemById("cup")).toBeTruthy();
  });

  it("applies as one undo step and clears the proposal", () => {
    const { store, level } = withProposal();
    store.toggleProposalRow("r1", false);
    store.applyProposal();
    expect(level.objects.map((o) => o.id)).toEqual(["plate", "gas"]);
    expect(level.links.map((l) => l.id)).toEqual(["lk"]);
    expect(level.rooms[1]).toMatchObject({ name: "Ossuary", type: "crypt" });
    expect(store.llmProposal).toBeNull();
    expect(store.status).toBe("Applied 1 additions, 1 room texts");
    store.undo();
    expect(level.objects).toEqual([]);
    expect(level.links).toEqual([]);
    expect(level.rooms[1].name).toBe("Room 1");
    expect(store.status).toBe("Undid prompt level: 1 additions");
  });

  it("refuses when another level is active", () => {
    const { store, level } = withProposal();
    store.addLevel("Other", 8, 8);
    store.applyProposal();
    expect(level.objects).toEqual([]);
    expect(store.llmProposal).not.toBeNull();
    expect(store.status).toBe("Switch to the proposal's level to apply it");
  });

  it("keeps the proposal when nothing applies", () => {
    const { store, level } = withProposal();
    store.setProposalRoom(1, false);
    store.applyProposal();
    expect(store.status).toBe("Nothing applied");
    level.cells.solid.fill(1);
    store.setProposalRoom(1, true);
    store.llmProposal!.roomText = [];
    store.applyProposal();
    expect(store.status).toMatch(/^Nothing applied: Gas vent \(Room 1\): a cell is now solid/);
    expect(store.llmProposal).not.toBeNull();
  });

  it("is cleared by deleting its level and by replacing the project", () => {
    const { store, level } = withProposal();
    store.addLevel("Other", 8, 8);
    store.deleteLevel(level.id);
    expect(store.llmProposal).toBeNull();
    const again = withProposal();
    again.store.replaceProject(createProject());
    expect(again.store.llmProposal).toBeNull();
  });

  it("discards with a status", () => {
    const { store } = withProposal();
    store.discardProposal();
    expect(store.llmProposal).toBeNull();
    expect(store.status).toBe("Discarded the proposal");
  });
});

describe("Furnish session", () => {
  const idea = (tag: string): FurnishReply => ({
    people: "", materials: "", warnings: [],
    items: [
      { id: `${tag}bed`, role: "rest", form: "bed", name: `${tag} bed`, count: 2, locked: false, on: true },
      { id: `${tag}chest`, role: "storage", form: "container", name: `${tag} chest`, count: 1, locked: false, on: true },
    ],
  });
  /** Two 7x5 rooms, each with an idea on show. */
  function furnished() {
    const { store, level } = fresh();
    for (const [id, x0] of [[1, 1], [2, 10]])
      for (let z = 1; z <= 5; z++) for (let x = x0; x < x0 + 7; x++) { const i = cellIndex(level, x, z); level.cells.solid[i] = 0; level.cells.roomId[i] = id; }
    level.rooms = { 1: { id: 1, name: "A", type: "bedroom", color: "#0000aa" }, 2: { id: 2, name: "B", type: "bedroom", color: "#00aa00" } };
    store.setFurnish(addIdea(addIdea(newSession(level, "t", 1, []), 1, idea("a")), 2, idea("b")));
    return { store, level };
  }
  const ghosts = (s: EditorStore) => s.llmProposal!.rows.flatMap((r) => r.objects.map((o) => ({ room: r.roomId, x: o.x, z: o.z })));

  it("draws its versions as the proposal, and closing clears it", () => {
    const { store } = furnished();
    expect(store.llmProposal).toMatchObject({ source: "furnish" });
    expect(ghosts(store)).toHaveLength(6);
    store.setFurnish(null);
    expect(store.llmProposal).toBeNull();
  });
  it("applies one room as one undo step where its ghosts were, and leaves the other's ghosts", () => {
    const { store, level } = furnished();
    const before = ghosts(store);
    store.applyFurnish([1]);
    expect(level.objects.map((o) => ({ room: 1, x: o.x, z: o.z }))).toEqual(before.filter((g) => g.room === 1));
    expect(ghosts(store)).toEqual(before.filter((g) => g.room === 2));
    expect(draftOf(store.furnish!, 1)!.applied).toBe(true);
    expect(store.status).toBe("Applied 2 additions");
    store.undo();
    expect(level.objects).toEqual([]);
    expect(store.status).toBe("Undid furnish: 2 additions");
    expect(draftOf(store.furnish!, 1)!.applied).toBe(true);
    expect(ghosts(store).every((g) => g.room === 2)).toBe(true);
    store.redo();
    expect(level.objects).toHaveLength(3);
  });
  it("can place a version again after Apply, undo and redo, always with new ids", () => {
    const { store, level } = furnished();
    store.applyFurnish([1, 2]);
    expect(level.objects).toHaveLength(6);
    store.setFurnish(pickIdea(store.furnish!, 1, 0)); // the same idea again, beside what is there
    const cells = new Set(level.objects.map((o) => `${o.x},${o.z}`));
    expect(ghosts(store)).toHaveLength(3);
    expect(ghosts(store).some((g) => cells.has(`${g.x},${g.z}`))).toBe(false);
    store.applyFurnish([1]);
    expect(level.objects).toHaveLength(9);
    expect(store.status).toBe("Applied 2 additions");
    store.undo();
    store.undo();
    store.redo();
    store.setFurnish(stepVersion(store.furnish!, 2, 0));
    store.applyFurnish([2]);
    expect(level.objects).toHaveLength(9);
    expect(new Set(level.objects.map((o) => o.id)).size).toBe(9);
  });
  it("moves or drops a ghost when a wall goes through it, at the end of the stroke", () => {
    const { store, level } = furnished();
    const g = ghosts(store)[0];
    store.updateBrush({ mode: "wall", size: 1 });
    store.beginStroke("wall");
    store.paintCells([{ x: g.x, z: g.z }]);
    store.endStroke();
    expect(level.cells.solid[cellIndex(level, g.x, g.z)]).toBe(1);
    expect(ghosts(store).some((h) => h.x === g.x && h.z === g.z)).toBe(false);
    store.undo();
    expect(ghosts(store)[0]).toEqual(g);
  });
  it("hides a deleted room until an undo brings it back, and closes with its level or project", () => {
    const { store, level } = furnished();
    store.removeRoom(1);
    expect(ghosts(store).every((g) => g.room === 2)).toBe(true);
    store.undo();
    expect(ghosts(store).some((g) => g.room === 1)).toBe(true);
    store.redo();
    store.addLevel("Other", 8, 8);
    store.applyFurnish([2]);
    expect(store.status).toBe("Switch to the proposal's level to apply it");
    store.deleteLevel(level.id);
    expect([store.furnish, store.llmProposal]).toEqual([null, null]);
    const again = furnished();
    again.store.replaceProject(createProject());
    expect([again.store.furnish, again.store.llmProposal]).toEqual([null, null]);
  });
  it("is never part of the project", () => {
    const { store } = furnished();
    expect(JSON.stringify(store.project)).not.toContain("a bed");
    expect(currentVersion(draftOf(store.furnish!, 1))!.items.some((i) => i.name === "a bed")).toBe(true);
  });

  describe("after From prompt…", () => {
    function withPending() {
      const { store, level } = fresh();
      for (let x = 1; x <= 4; x++) { level.cells.solid[level.width + x] = 0; level.cells.roomId[level.width + x] = 1; }
      level.rooms[1] = { id: 1, name: "A", type: "bedroom", color: "#0000aa" };
      const rat: Proposal = {
        levelId: level.id, source: "generate", title: "T", notes: "", warnings: [], roomText: [],
        rows: [{ key: "r", roomId: 1, label: "rat", checked: true, objects: [{ id: "rat", kind: "monster", x: 2, z: 1, props: {} }], links: [] }],
      };
      store.setProposal(rat, { levelId: level.id, theme: "salt miners", avoid: ["fire"], density: "rich", spriteNames: ["s"] });
      return { store, level };
    }
    const opened = { theme: "salt miners", avoid: ["fire"], density: "rich", spriteNames: ["s"], activeRoomId: 1 };

    it("opens with the theme once the proposal is applied or discarded", () => {
      for (const act of ["applyProposal", "discardProposal"] as const) {
        const { store } = withPending();
        expect(store.furnish).toBeNull();
        store[act]();
        expect(store.furnish).toMatchObject(opened);
        expect(store.pendingFurnish).toBeNull();
      }
    });
    it("waits for its level to be active, and goes with it", () => {
      const { store, level } = withPending();
      store.addLevel("Other", 8, 8);
      store.discardProposal();
      expect(store.furnish).toBeNull();
      store.setActiveLevel(level.id);
      expect(store.furnish).toMatchObject(opened);
      const gone = withPending();
      gone.store.addLevel("Other", 8, 8);
      gone.store.deleteLevel(gone.level.id);
      expect(gone.store.pendingFurnish).toBeNull();
    });
  });
});

describe("the left column's tab", () => {
  const proposal = (levelId: string): Proposal => ({
    levelId, source: "generate", title: "T", notes: "", warnings: [], roomText: [],
    rows: [{ key: "r", roomId: 1, label: "rat", checked: true, objects: [{ id: "rat", kind: "monster", x: 2, z: 1, props: {} }], links: [] }],
  });
  const furnish = (levelId: string) => ({ levelId, theme: "t", avoid: [], density: "moderate" as const, spriteNames: [] });

  it("follows the paint tools and Place, and no other tool", () => {
    const { store } = fresh();
    for (const t of ["paint", "rectFill", "flood", "eyedropper"] as const) {
      store.setWorkspace("level");
      store.setTool(t);
      expect(store.layout.workspace).toBe("map");
      store.setWorkspace("level");
      store.setTool(t); // choosing it again shows its tab again
      expect(store.layout.workspace).toBe("map");
    }
    store.setTool("place");
    expect(store.layout.workspace).toBe("objects");
    store.setWorkspace("level");
    for (const t of ["marquee", "lasso", "select", "link"] as const) {
      store.setTool(t);
      expect(store.layout.workspace).toBe("level");
    }
  });

  it("shows Rooms once for a proposal, then stays where the user goes", () => {
    const { store, level } = fresh();
    store.setProposal(proposal(level.id));
    expect(store.layout.workspace).toBe("rooms");
    store.setWorkspace("map");
    store.toggleProposalRow("r", false);
    store.setProposal(null);
    expect(store.layout.workspace).toBe("map");
  });

  it("shows Rooms once for a Furnish session", () => {
    const { store, level } = fresh();
    store.openFurnish(furnish("gone"));
    expect(store.layout.workspace).toBe("map");
    store.openFurnish(furnish(level.id));
    expect(store.layout.workspace).toBe("rooms");
    store.setWorkspace("map");
    store.setFurnish({ ...store.furnish!, theme: "other" });
    expect(store.furnish!.theme).toBe("other");
    expect(store.layout.workspace).toBe("map");
  });

  it("stays for tools the editor sets itself, and for another project", () => {
    const { store } = fresh();
    store.setWorkspace("level");
    store.saveBrush("b");
    store.loadBrush(store.project.brushes[store.project.brushes.length - 1].id);
    store.eyedrop(1, 1);
    expect(store.layout.workspace).toBe("level");
    store.replaceProject(createProject());
    expect(store.layout.workspace).toBe("level");
  });

  it("remembers sections, Recent and the palette check without touching undo", () => {
    const { store } = fresh();
    const before = store.layout;
    store.setSectionOpen("objects.gates", true);
    store.noteRecent("monster");
    store.noteRecent("trap:spikes");
    store.noteRecent("monster");
    expect(store.layout).toMatchObject({ sections: { "objects.gates": true }, recent: ["monster", "trap:spikes"] });
    expect(before).toEqual({ workspace: "map", sections: {}, recent: [] });
    store.setPaletteCheck(true, 3);
    expect(store.paletteCheck).toEqual({ on: true, tolerance: 3 });
    expect(store.history.canUndo).toBe(false);
  });
});

describe("addLevel with new level settings", () => {
  it("sets the palette and textures as copies, with no undo step", () => {
    const { store } = fresh();
    const settings = { palette: ["#000000", "#ff0000"], defaultTextures: { wallTile: "w" } };
    const l = store.addLevel("A", 8, 8, undefined, settings);
    expect(l.palette).toEqual(settings.palette);
    expect(l.palette).not.toBe(settings.palette);
    expect(l.defaultTextures).toEqual(settings.defaultTextures);
    expect(l.defaultTextures).not.toBe(settings.defaultTextures);
    const count = store.project.levels.length;
    store.undo();
    expect(store.project.levels).toHaveLength(count);
    expect(l.palette).toEqual(["#000000", "#ff0000"]);
    expect(l.defaultTextures).toEqual({ wallTile: "w" });
  });

  it("leaves empty textures absent and gives VGA 16 for an empty or missing palette", () => {
    const { store } = fresh();
    for (const settings of [{ palette: [], defaultTextures: {} }, undefined]) {
      const l = store.addLevel("A", 8, 8, undefined, settings);
      expect(l.palette).toEqual([...PALETTE]);
      expect("defaultTextures" in l).toBe(false);
    }
  });
});

describe("addItems", () => {
  it("notifies once, adds no undo step, and does nothing when nothing is new", () => {
    const { store } = fresh();
    let calls = 0;
    store.subscribe(() => { calls++; });
    const cup = { id: "cup", name: "cup", sprite: "", kind: "treasure" as const, valueTier: 1 as const, slots: 1 };
    store.addItems([cup, { ...cup, id: "mug" }]);
    expect(calls).toBe(1);
    expect(store.itemById("mug")).toBeTruthy();
    expect(store.history.canUndo).toBe(false);
    store.addItems([]);
    store.addItems([cup]);
    expect(calls).toBe(1);
  });
});

describe("sky", () => {
  it("setLevelSky picks and clears, undoes and redoes, and ignores no change", () => {
    const { store, level } = fresh();
    const id = store.addSky("Dusk");
    store.setLevelSky(level.id, { skyId: id });
    store.setLevelSky(level.id, { skyWalls: 9 });
    expect(level).toMatchObject({ skyId: id, skyWalls: 4 });
    const cells = store.revsOf(level.id).cells;
    store.setLevelSky(level.id, { skyId: id, skyWalls: 4 });
    expect(store.revsOf(level.id).cells).toBe(cells);
    store.undo();
    expect(level).toMatchObject({ skyId: id });
    expect(level).not.toHaveProperty("skyWalls");
    expect(store.revsOf(level.id).cells).toBeGreaterThan(cells);
    store.undo();
    expect(level).not.toHaveProperty("skyId");
    expect(store.history.canUndo).toBe(false); // adding the sky isn't undoable
    store.redo();
    store.redo();
    expect(level).toMatchObject({ skyId: id, skyWalls: 4 });
    store.setLevelSky(level.id, { skyId: null, skyWalls: 0 });
    for (const k of ["skyId", "skyWalls"]) expect(level).not.toHaveProperty(k);
  });
  it("hiding the outer walls is one undo step and keeps the sky", () => {
    const { store, level } = fresh();
    store.setLevelSky(level.id, { skyWalls: 2 });
    store.setLevelSky(level.id, { hideOuterWalls: true });
    expect(level).toMatchObject({ skyWalls: 2, hideOuterWalls: true });
    store.setLevelSky(level.id, { skyWalls: 3 });
    expect(level.hideOuterWalls).toBe(true);
    store.undo();
    store.undo();
    expect(level).toMatchObject({ skyWalls: 2 });
    expect(level).not.toHaveProperty("hideOuterWalls");
    store.redo();
    store.setLevelSky(level.id, { hideOuterWalls: false });
    expect(level).not.toHaveProperty("hideOuterWalls");
  });
  it("rain is undoable, clamped, and its colour follows the palette", () => {
    const { store, level } = fresh();
    store.setLevelSky(level.id, { rain: { amount: 500, speed: 4, colour: "#aaaaaa" } });
    expect(level.rain).toEqual({ amount: 100, speed: 4, colour: "#aaaaaa" });
    store.setLevelPalette(level.id, ["#000000", "#bbbbbb"]);
    expect(level.rain!.colour).toBe("#bbbbbb");
    store.undo();
    expect(level.rain!.colour).toBe("#aaaaaa");
    store.setLevelSky(level.id, { rain: null });
    expect(level).not.toHaveProperty("rain");
    store.undo();
    store.undo();
    expect(level).not.toHaveProperty("rain");
  });
  it("setCeilingEverywhere is one undo step each way and leaves rock and other heights alone", () => {
    const { store, level } = fresh();
    level.cells.solid.fill(1);
    for (const i of [5, 6, 7]) level.cells.solid[i] = 0;
    level.cells.ceilH[6] = -2;
    store.setCeilingEverywhere(true);
    expect([...level.cells.ceilH.subarray(4, 9)]).toEqual([0, -128, -128, -128, 0]);
    store.undo();
    expect([...level.cells.ceilH.subarray(4, 9)]).toEqual([0, 0, -2, 0, 0]);
    level.cells.ceilH[5] = -128;
    level.cells.ceilH[8] = -128; // rock painted over a sky cell
    store.setCeilingEverywhere(false);
    expect([...level.cells.ceilH.subarray(4, 9)]).toEqual([0, 0, -2, 0, 0]);
  });
  it("addSky, updateSky and removeSky each make a new list", () => {
    const { store } = fresh();
    const lists: unknown[] = [store.project.skies];
    const next = () => { expect(lists).not.toContain(store.project.skies); lists.push(store.project.skies); };
    const a = store.addSky(" Dusk "); next();
    const b = store.addSky(""); next();
    expect(store.project.skies).toEqual([{ id: a, name: "Dusk", faces: {} }, { id: b, name: "Sky", faces: {} }]);
    store.updateSky(a, { faces: { px: "x" } }); next();
    store.updateSky(a, { name: "Dawn" }); next();
    expect(store.project.skies![0]).toEqual({ id: a, name: "Dawn", faces: { px: "x" } });
    store.removeSky(a); next();
    store.removeSky(b);
    expect(store.project).not.toHaveProperty("skies");
  });
  it("addSky stops at 16", () => {
    const { store } = fresh();
    for (let i = 0; i < 16; i++) expect(store.addSky("s")).not.toBe("");
    expect(store.addSky("s")).toBe("");
    expect(store.status).toMatch(/at most 16/);
  });
});

describe("showObject", () => {
  it("opens the object's level, shows its kind, selects it and centres the map on it", () => {
    const store = new EditorStore();
    const first = store.level;
    const second = store.addLevel("Second", 8, 8);
    second.objects.push({ id: "way", kind: "stairs", x: 3, z: 4, props: {} });
    store.setActiveLevel(first.id);
    store.setChipHidden("stairs", true);
    store.showObject(second.id, "way");
    expect(store.level).toBe(second);
    expect(store.selectedObjectId).toBe("way");
    expect(store.hiddenChips.has("stairs")).toBe(false);
    expect(store.focus).toEqual({ levelId: second.id, x: 3, z: 4 });
    store.showObject(first.id, "way");
    expect(store.level).toBe(second);
  });
});

describe("itemUsage of monster drops", () => {
  it("counts every mention, and ignores a list that isn't one", () => {
    const store = new EditorStore();
    store.project.levels[0].objects.push(
      { id: "m1", kind: "monster", x: 1, z: 1, props: { dropItemIds: ["item_a", "item_a", 3, "item_b"] } },
      { id: "m2", kind: "monster", x: 2, z: 1, props: { dropItemIds: "item_a" } },
    );
    expect(store.itemUsage("item_a")).toBe(2);
  });
  it("counts the item a monster casts from, and an exported level file takes it along", () => {
    const store = new EditorStore();
    const level = store.project.levels[0];
    level.objects.push({ id: "m1", kind: "monster", x: 1, z: 1, props: { castItemId: "item_a", dropItemIds: ["item_a"] } });
    expect(store.itemUsage("item_a")).toBe(2);
    expect(referencedItemIds(level)).toEqual(["item_a"]);
  });
});

describe("level max step", () => {
  it("sets, clears, undoes and redoes, and rebuilds the preview", () => {
    const { store, level } = fresh();
    const rev = store.revsOf(level.id).cells;
    store.setLevelMaxStep(level.id, 0);
    expect(level.maxStep).toBe(0);
    expect(store.revsOf(level.id).cells).toBeGreaterThan(rev);
    store.setLevelMaxStep(level.id, 0); // no change: no undo step
    store.undo();
    expect(level).not.toHaveProperty("maxStep");
    store.redo();
    expect(level.maxStep).toBe(0);
    store.setLevelMaxStep(level.id, undefined);
    expect(level).not.toHaveProperty("maxStep");
    store.undo();
    expect(level.maxStep).toBe(0);
  });
});

describe("sounds in the store", () => {
  const file = (name: string, data = "AQI=") => ({ name, data: `data:audio/ogg;base64,${data}` });
  it("adds a new list each time, replaces or numbers a namesake, and deletes", () => {
    const store = new EditorStore();
    expect(store.addSound(file("hi.ogg"), false)).toBe("hi.ogg");
    const first = store.project.sounds;
    expect(store.addSound(file("hi.ogg", "AwQ="), false)).toBe("hi-2.ogg");
    expect(store.project.sounds).not.toBe(first);
    expect(store.addSound(file("hi.ogg", "BQY="), true)).toBe("hi.ogg");
    expect(store.project.sounds).toEqual([file("hi.ogg", "BQY="), file("hi-2.ogg", "AwQ=")]);
    store.removeSound("hi.ogg");
    store.removeSound("hi-2.ogg");
    expect(store.project).not.toHaveProperty("sounds");
  });
  it("refuses an empty file, one that is too big, and a name that isn't a sound's", () => {
    const store = new EditorStore();
    for (const f of [file("a.ogg", ""), file("a.ogg", "A".repeat(6 * 1024 * 1024)), file("d/a.ogg"), file("a.txt")]) expect(store.addSound(f, false)).toBe("");
    expect(store.project).not.toHaveProperty("sounds");
  });
});
