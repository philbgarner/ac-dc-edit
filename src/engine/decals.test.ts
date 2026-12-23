import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { PlacedObject } from "../model/types";
import { defaultProps, displayOf, paramsFor } from "../traps/registry";
import { spriteForObject } from "./placeholderAtlas";
import { decalFaces, objectsToPlacements } from "./liveLevel";

function obj(id: string, kind: PlacedObject["kind"], x: number, z: number, props: Record<string, unknown> = {}, trapType?: string, facing: 0 | 1 | 2 | 3 = 0): PlacedObject {
  return { id, kind, trapType, x, z, facing, props: { ...defaultProps(paramsFor(kind, trapType)), ...props } };
}
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}, facing: 0 | 1 | 2 | 3 = 0) =>
  obj(id, "trap", x, z, props, trapType, facing);

describe("display as", () => {
  it("defaults by type: wall-mounted on the wall, plates on the floor, the rest upright", () => {
    expect(displayOf(trap("l", "lever", 1, 1))).toBe("wall");
    expect(displayOf(trap("d", "darts", 1, 1))).toBe("wall");
    expect(displayOf(trap("p", "pressurePlate", 1, 1))).toBe("floor");
    expect(displayOf(trap("g", "glyph", 1, 1))).toBe("floor");
    expect(displayOf(trap("r", "illusionMonster", 1, 1))).toBe("billboard");
    expect(displayOf(obj("f", "decoration", 1, 1))).toBe("billboard");
    expect(displayOf(obj("c", "loot", 1, 1))).toBe("billboard");
    expect(displayOf(trap("door", "door", 1, 1))).toBe("billboard");
  });

  it("uses the object's own setting, and the default for older objects without one", () => {
    expect(displayOf(obj("f", "decoration", 1, 1, { display: "ceiling" }))).toBe("ceiling");
    expect(displayOf({ id: "old", kind: "trap", trapType: "lever", x: 0, z: 0, props: {} })).toBe("wall");
  });
});

describe("wall-displayed checkpoint", () => {
  it("draws on the mount wall over a solid cell, and as a billboard when it is open", () => {
    const lv = createLevel("T", 8, 8);
    for (let z = 2; z < 6; z++) for (let x = 2; x < 6; x++) lv.cells.solid[z * 8 + x] = 0;
    // Facing south at (3,2): mount cell (3,1) is solid, wall key faces north.
    const solid = trap("c1", "checkpoint", 3, 2, { display: "wall", sprite: "checkpoint" }, 2);
    // Facing north at (4,3): mount cell (4,4) is open.
    const open = trap("c2", "checkpoint", 4, 3, { display: "wall", sprite: "checkpoint" }, 0);
    lv.objects = [solid, open];
    const faces = decalFaces(lv, "preview");
    expect([...faces.wall.keys()]).toEqual(["3,2,north"]);
    expect(objectsToPlacements(lv, "preview").map((p) => p.id)).toEqual(["c2"]);
  });
});

describe("second looks", () => {
  it("levers show their on sprite when on (or set to start on)", () => {
    const lever = trap("l", "lever", 1, 1, { sprite: "lever_up", onSprite: "lever_down" });
    expect(spriteForObject(lever)).toBe("lever_up");
    expect(spriteForObject(lever, true)).toBe("lever_down");
    expect(spriteForObject({ ...lever, props: { ...lever.props, startsOn: true } })).toBe("lever_down");
    expect(spriteForObject({ ...lever, props: { ...lever.props, startsOn: true } }, false)).toBe("lever_up");
  });

  it("falls back to placeholders for blank sprites", () => {
    expect(spriteForObject(trap("l", "lever", 1, 1), true)).toBe("SB_TRAP_lever_on");
    expect(spriteForObject(trap("b", "wallButton", 1, 1), true)).toBe("SB_TRAP_wallButton_pressed");
    expect(spriteForObject(obj("c", "loot", 1, 1), true)).toBe("SB_LOOT_OPEN");
    expect(spriteForObject(trap("p", "pressurePlate", 1, 1), true)).toBe("SB_TRAP_pressurePlate"); // no second look
  });
});

describe("surface decals", () => {
  const level = () => {
    const l = createLevel("T", 8, 8);
    l.objects = [
      trap("lever", "lever", 2, 3, { sprite: "lever_up" }, 1),
      { ...trap("pit", "pit", 4, 4, { sprite: "pit_tile", hidden: false }), area: [{ x: 5, z: 4 }] },
      obj("lamp", "decoration", 6, 6, { sprite: "lamp", display: "ceiling" }, undefined, 2),
      obj("crate", "decoration", 1, 1),
      trap("secret", "pressurePlate", 3, 3, { hidden: true }),
    ];
    return l;
  };

  it("puts each object on its surface: wall by facing (upright, not turned by it), floor/ceiling over its footprint", () => {
    const f = decalFaces(level(), "preview");
    expect([...f.wall]).toEqual([["2,3,west", [{ tile: "lever_up", rotation: 0 }]]]);
    expect([...f.floor.keys()]).toEqual(["4,4", "5,4"]);
    expect(f.ceil.get("6,6")).toEqual([{ tile: "lamp", rotation: 2 }]);
  });

  it("skips billboards and (in the preview) hidden traps; the editor shows hidden ones", () => {
    expect(decalFaces(level(), "preview").floor.has("3,3")).toBe(false);
    expect(decalFaces(level(), "edit").floor.has("3,3")).toBe(true);
    expect(decalFaces(level(), "preview", true).floor.has("3,3")).toBe(true);
    expect(objectsToPlacements(level(), "preview").map((p) => p.id)).toEqual(["crate"]);
  });

  it("looks override an object's sprite (a flipped lever)", () => {
    expect(decalFaces(level(), "preview", false, new Map([["lever", "lever_down"]])).wall.get("2,3,west")![0].tile).toBe("lever_down");
  });

  it("stacks objects sharing a face", () => {
    const l = level();
    l.objects.push(trap("button", "wallButton", 2, 3, { sprite: "btn", hidden: false }, 1));
    expect(decalFaces(l, "preview").wall.get("2,3,west")!.map((d) => d.tile)).toEqual(["lever_up", "btn"]);
  });
});

describe("decal tint", () => {
  const lv = (props: Record<string, unknown>, display = "wall") => {
    const l = createLevel("T", 8, 8);
    l.objects = [obj("o", "decoration", 2, 3, { sprite: "art", display, ...props }, undefined, 1)];
    return l;
  };
  const faceOf = (l: ReturnType<typeof lv>, ...a: Parameters<typeof decalFaces> extends [unknown, unknown, ...infer R] ? R : never) => {
    const f = decalFaces(l, "preview", ...a);
    return [...f.wall.values(), ...f.floor.values(), ...f.ceil.values()][0][0];
  };

  it("puts the authored tint on wall, floor and ceiling faces", () => {
    for (const display of ["wall", "floor", "ceiling"]) {
      expect(faceOf(lv({ tint: "#FF0000", tintStrength: 0.5 }, display))).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    }
    expect(faceOf(lv({ tint: "#ff0000" }))).toMatchObject({ tint: "#ff0000", tintStrength: 1 });
  });

  it("leaves the keys off for untinted, white, strength 0 and malformed", () => {
    for (const props of [{}, { tint: "" }, { tint: "#ffffff" }, { tint: "#ff0000", tintStrength: 0 }, { tint: "red" }, { tint: "#f00" }]) {
      const f = faceOf(lv(props));
      expect("tint" in f).toBe(false);
      expect("tintStrength" in f).toBe(false);
    }
  });

  it("a runtime tint replaces the authored one; white or strength 0 un-tints", () => {
    const l = lv({ tint: "#ff0000" });
    const run = (tint: string, strength: number) => faceOf(l, false, new Map(), new Map([["o", { tint, strength }]]));
    expect(run("#00ff00", 0.4)).toMatchObject({ tint: "#00ff00", tintStrength: 0.4 });
    expect("tint" in run("#ffffff", 1)).toBe(false);
    expect("tint" in run("#00ff00", 0)).toBe(false);
    expect(faceOf(lv({}), false, new Map(), new Map([["o", { tint: "#00ff00", strength: 1 }]]))).toMatchObject({ tint: "#00ff00" });
  });

  it("tints every cell of a footprint and keeps the tint on a replacement look", () => {
    const l = lv({ tint: "#ff0000" }, "floor");
    l.objects[0] = { ...l.objects[0], area: [{ x: 3, z: 3 }] };
    const f = decalFaces(l, "preview", false, new Map([["o", "other"]]));
    expect([...f.floor.keys()]).toEqual(["2,3", "3,3"]);
    for (const [, [face]] of f.floor) expect(face).toMatchObject({ tile: "other", tint: "#ff0000" });
  });

  it("a blade's slot decal takes the blade's tint, runtime included; a billboard has no face", () => {
    const l = createLevel("T", 8, 8);
    l.objects = [trap("s", "spikes", 6, 6, { sprite: "art/hole", hidden: false, tint: "#ff0000", tintStrength: 0.5 })];
    expect(decalFaces(l, "preview").floor.get("6,6")![0]).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    expect(decalFaces(l, "preview", false, new Map(), new Map([["s", { tint: "#0000ff", strength: 1 }]])).floor.get("6,6")![0]).toMatchObject({ tint: "#0000ff" });
    const b = createLevel("T", 8, 8);
    b.objects = [obj("c", "decoration", 1, 1, { tint: "#ff0000" })];
    const f = decalFaces(b, "preview");
    expect(f.floor.size + f.wall.size + f.ceil.size).toBe(0);
  });
});
