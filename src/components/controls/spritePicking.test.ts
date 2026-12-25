import { describe, expect, it } from "vitest";
import { addRecent, countGroups, defaultGroup, groupOf, matchSprites, MAX_RECENT, moveHighlight, parseRecent } from "./spritePicking";

describe("defaultGroup", () => {
  const groups = ["All", "Placeholders", "tiles/light0", "tiles/light1", "monsters"];
  it("opens on tiles/light0 with no current choice", () => {
    expect(defaultGroup(groups, null)).toBe("tiles/light0");
  });
  it("finds the texture-pack light0 group too", () => {
    expect(defaultGroup(["All", "Texture pack: tiles/light0"], null)).toBe("Texture pack: tiles/light0");
  });
  it("keeps a current choice from another group in view", () => {
    expect(defaultGroup(groups, "monsters")).toBe("monsters");
    expect(defaultGroup(groups, "tiles/light0")).toBe("tiles/light0");
  });
  it("falls back to All without a light0 group", () => {
    expect(defaultGroup(["All", "Placeholders"], null)).toBe("All");
  });
});

describe("defaultGroup with the ascii group", () => {
  const groups = ["All", "Placeholders", "ascii", "tiles/light0"];
  it("still opens on tiles/light0, and keeps a chosen glyph's group in view", () => {
    expect(defaultGroup(groups, null)).toBe("tiles/light0");
    expect(defaultGroup(groups, "ascii")).toBe("ascii");
  });
});

describe("folders and search", () => {
  const names = ["SB_WALL", "ascii/064", "monsters/red rat", "monsters/rat king", "mine/rat"];
  const group = (n: string) => groupOf(n, new Set(["mine/rat"]));
  const label = (n: string) => (n === "ascii/064" ? "@ 064" : n);
  it("counts each folder, All first", () => {
    expect([...countGroups(names, group)]).toEqual([["All", 5], ["Placeholders", 1], ["ascii", 1], ["monsters", 2], ["Texture pack: mine", 1]]);
  });
  it("matches every word, in any order, in the name or label", () => {
    expect(matchSprites(names, "RAT red", label)).toEqual(["monsters/red rat"]);
    expect(matchSprites(names, "@", label)).toEqual(["ascii/064"]);
    expect(matchSprites(names, "  ", label)).toEqual(names);
    expect(matchSprites(names, "dragon", label)).toEqual([]);
  });
});

describe("recent sprites", () => {
  it("moves a repeat to the front and keeps the newest", () => {
    expect(addRecent(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    const full = Array.from({ length: MAX_RECENT }, (_, i) => `s${i}`);
    expect(addRecent(full, "new")).toEqual(["new", ...full.slice(0, -1)]);
  });
  it("reads a saved list and ignores a broken one", () => {
    expect(parseRecent('["a",3,"","b"]')).toEqual(["a", "b"]);
    for (const bad of [null, "", "{", '{"a":1}']) expect(parseRecent(bad)).toEqual([]);
  });
});

describe("moveHighlight", () => {
  // 3 wide, 8 cells: rows 0-2, 3-5, 6-7.
  const go = (i: number, key: string) => moveHighlight(i, key, 3, 8);
  it("moves by a cell or a row", () => {
    expect([go(4, "ArrowLeft"), go(4, "ArrowRight"), go(4, "ArrowUp"), go(4, "ArrowDown")]).toEqual([3, 5, 1, 7]);
  });
  it("stops at the edges, and reaches a short last row", () => {
    expect([go(0, "ArrowLeft"), go(1, "ArrowUp"), go(7, "ArrowRight"), go(6, "ArrowDown")]).toEqual([0, 1, 7, 6]);
    expect(go(5, "ArrowDown")).toBe(7);
  });
  it("starts at the first cell, and has nowhere to go in an empty grid", () => {
    expect(go(-1, "ArrowDown")).toBe(0);
    expect(moveHighlight(2, "ArrowDown", 3, 0)).toBe(-1);
  });
});
