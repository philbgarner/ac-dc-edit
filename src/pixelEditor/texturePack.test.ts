import { describe, expect, it } from "vitest";
import { addAtlasTiles, addTileCopies, allTransparent, emptyPack, frameBump, greyHeights, removeTile, removeTiles, restoreTile, restoreTiles, uniqueName } from "./texturePack";
import { packShelves } from "./packing";
import { spriteForObject } from "../engine/placeholderAtlas";
import { PALETTE } from "../palette";
import type { TileDraft } from "./types";

const tile = (name: string): TileDraft => ({ id: name, name, width: 16, height: 16, canvas: {} as HTMLCanvasElement, attributes: [] });

describe("texture pack helpers", () => {
  it("new packs default to VGA 16 with placeholder roles, or use the given palette", () => {
    const p = emptyPack();
    expect(p.palette).toEqual([...PALETTE]);
    expect(p.roles).toEqual({ wallTile: "", floorTile: "", ceilTile: "", topTile: "" });
    const given = ["#123456", "#abcdef"];
    const q = emptyPack(given);
    expect(q.palette).toEqual(given);
    expect(q.palette).not.toBe(given);
  });

  it("uniqueName strips extensions/odd chars and avoids collisions", () => {
    const p = { ...emptyPack(), tiles: [tile("pasted"), tile("pasted-2"), tile("brick")] };
    expect(uniqueName(p, "pasted")).toBe("pasted-3");
    expect(uniqueName(p, "brick.png")).toBe("brick-2");
    expect(uniqueName(p, "my wall!.PNG")).toBe("my_wall_");
    expect(uniqueName(p, "")).toBe("tile");
  });

  it("shelf packing keeps tiles from overlapping", () => {
    const { rects } = packShelves([16, 32, 8, 16, 64].map((s, i) => ({ id: String(i), width: s, height: s })));
    for (const a of rects)
      for (const b of rects)
        if (a !== b) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  });

  it("objects use an explicit atlas sprite when set, else their placeholder", () => {
    expect(spriteForObject({ id: "m", kind: "monster", x: 0, z: 0, props: {} })).toBe("SB_MONSTER");
    expect(spriteForObject({ id: "m", kind: "monster", x: 0, z: 0, props: { sprite: "goblin_1" } })).toBe("goblin_1");
    expect(spriteForObject({ id: "t", kind: "trap", trapType: "darts", x: 0, z: 0, props: {} })).toBe("SB_TRAP_darts");
  });
});

describe("adding an atlas", () => {
  const names = (p: { tiles: TileDraft[] }) => p.tiles.map((t) => t.name);

  it("keeps names with slashes, drops image extensions and numbers taken names", () => {
    const p = { ...emptyPack(), tiles: [tile("a/brick")] };
    expect(names(addAtlasTiles(p, [tile("a/brick"), tile("tiles/light0/wall"), tile("door.png"), tile("v1.5")]))).toEqual(
      ["a/brick", "a/brick-2", "tiles/light0/wall", "door", "v1.5"]);
  });

  it("gives an empty pack the atlas's roles under the new names; other packs keep theirs", () => {
    const roles = { wallTile: "a/wall", floorTile: "floor.png", ceilTile: "missing" };
    const tiles = [tile("a/wall"), tile("floor.png")];
    expect(addAtlasTiles(emptyPack(), tiles, roles).roles).toEqual({ wallTile: "a/wall", floorTile: "floor", ceilTile: "", topTile: "" });
    const p = { ...emptyPack(), tiles: [tile("mine")], roles: { wallTile: "mine", floorTile: "", ceilTile: "" } };
    expect(addAtlasTiles(p, tiles, roles).roles).toEqual(p.roles);
  });
});

describe("deleting a tile and putting it back", () => {
  const p = { ...emptyPack(), tiles: [tile("a"), tile("b"), tile("c")], roles: { wallTile: "b", floorTile: "a", ceilTile: "b", topTile: "" } };

  it("clears its roles, and undoes to the same pack", () => {
    const r = removeTile(p, "b")!;
    expect(r.pack.tiles.map((t) => t.id)).toEqual(["a", "c"]);
    expect(r.pack.roles).toEqual({ wallTile: "", floorTile: "a", ceilTile: "", topTile: "" });
    expect(restoreTile(r.pack, r.deleted)).toEqual(p);
    expect(removeTile(p, "nope")).toBeNull();
  });

  it("deletes several at once, and undoes to the same pack in any order", () => {
    for (const ids of [["a", "c"], ["c", "a"], ["b", "nope", "a", "c"]]) {
      const r = removeTiles(p, ids);
      expect(r.pack.tiles.map((t) => t.id)).toEqual(["a", "b", "c"].filter((id) => !ids.includes(id)));
      expect(restoreTiles(r.pack, r.deleted)).toEqual(p);
    }
  });

  it("doesn't take back a name or a role that is in use by then", () => {
    const r = removeTile(p, "b")!;
    const later = { ...r.pack, tiles: [...r.pack.tiles, { ...tile("b"), id: "new" }], roles: { ...r.pack.roles, wallTile: "c" } };
    const back = restoreTile(later, r.deleted);
    expect(back.tiles.map((t) => t.name)).toEqual(["a", "b-2", "c", "b"]);
    expect(back.roles).toEqual({ wallTile: "c", floorTile: "a", ceilTile: "b-2", topTile: "" });
  });
});

describe("copying tiles into a pack", () => {
  it("adds them at the end, numbers taken names and leaves the pack's own tiles and roles alone", () => {
    const p = { ...emptyPack(), tiles: [tile("a/wall")], roles: { wallTile: "a/wall", floorTile: "", ceilTile: "" } };
    const r = addTileCopies(p, [tile("a/wall"), tile("door")], (t) => ({ ...t, id: `copy ${t.id}` }));
    expect(r.pack.tiles.map((t) => [t.id, t.name])).toEqual([["a/wall", "a/wall"], ["copy a/wall", "a/wall-2"], ["copy door", "door"]]);
    expect(r.renamed).toBe(1);
    expect(r.pack.roles).toEqual(p.roles);
    expect(p.tiles).toHaveLength(1);
  });
});

describe("texture pack heights (pure parts)", () => {
  it("frameBump reads a numeric bump, clamped; anything else is undefined", () => {
    expect(frameBump({ bump: 2 })).toBe(2);
    expect(frameBump({ bump: 0.3 })).toBe(0.25);
    expect(frameBump({ bump: 9 })).toBe(4);
    expect(frameBump({ bump: NaN })).toBe(1);
    expect(frameBump({ bump: "2" })).toBeUndefined();
    expect(frameBump({})).toBeUndefined();
    expect(frameBump(null)).toBeUndefined();
  });

  it("allTransparent is true only when every alpha is 0", () => {
    expect(allTransparent([255, 255, 255, 0, 9, 9, 9, 0])).toBe(true);
    expect(allTransparent([0, 0, 0, 0, 0, 0, 0, 1])).toBe(false);
  });

  it("greyHeights turns pixels grey with binary alpha", () => {
    const d = new Uint8ClampedArray([255, 0, 0, 200, 0, 255, 0, 127, 10, 20, 30, 128]);
    greyHeights(d);
    expect(Array.from(d)).toEqual([76, 76, 76, 255, 150, 150, 150, 0, 18, 18, 18, 255]);
  });
});
