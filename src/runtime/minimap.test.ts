import { describe, expect, it } from "vitest";
import {
  mergeExplored, MINIMAP_COLORS, MINIMAP_SIZE, minimapWindow, renderMinimap, resolveDefaultColors, resolveMinimapColors,
  updateSeenMonsters, type MinimapInput, type SeenMonsters,
} from "./minimap";

const C = resolveDefaultColors().rgba;
const S = MINIMAP_SIZE;
const px = (out: Uint8ClampedArray, x: number, y: number) => [...out.slice((y * S + x) * 4, (y * S + x) * 4 + 4)];

function input(w: number, h: number, over: Partial<MinimapInput> = {}, fill: { explored?: boolean; visible?: boolean } = {}): MinimapInput {
  return {
    width: w, height: h, solid: new Uint8Array(w * h),
    explored: new Uint8Array(w * h).fill(fill.explored ? 1 : 0), visible: new Uint8Array(w * h).fill(fill.visible ? 1 : 0),
    party: { x: 20, z: 20 }, doors: [], stairs: [], chests: [], signs: [], monsters: [], remembered: [], items: [], ...over,
  };
}
const draw = (i: MinimapInput) => { const out = new Uint8ClampedArray(S * S * 4); renderMinimap(i, C, out); return out; };
/** A cell relative to the party at (20,20) lands at pixel (16 + dx, 16 + dz). */
const onlyParty = (out: Uint8ClampedArray) => out.every((v, i) => v === 0 || (i >= (16 * S + 16) * 4 && i < (16 * S + 16) * 4 + 4));
const at = (dx: number, dz: number) => ({ x: 20 + dx, z: 20 + dz });

describe("minimapWindow", () => {
  it("centres on the party, unclamped", () => {
    expect(minimapWindow(30, 25)).toEqual({ x0: 14, z0: 9 });
    expect(minimapWindow(0, 0)).toEqual({ x0: -16, z0: -16 });
    expect(minimapWindow(2, 2)).toEqual({ x0: -14, z0: -14 });
  });
});

describe("terrain", () => {
  it("is all transparent when nothing is explored", () => {
    const out = draw(input(40, 40));
    expect(onlyParty(out)).toBe(true);
  });
  it("draws dim and bright floor and walls", () => {
    const solid = new Uint8Array(1600); solid[20 * 40 + 22] = 1; solid[20 * 40 + 23] = 1;
    const explored = new Uint8Array(1600).fill(1);
    const visible = new Uint8Array(1600); visible[20 * 40 + 22] = 1; visible[20 * 40 + 21] = 1;
    const out = draw(input(40, 40, { solid, explored, visible }));
    expect(px(out, 17, 16)).toEqual(C.floor);
    expect(px(out, 18, 16)).toEqual(C.wall);
    expect(px(out, 19, 16)).toEqual(C.wallDim);
    expect(px(out, 15, 16)).toEqual(C.floorDim);
  });
  it("leaves cells outside the map transparent, even at (0,0)", () => {
    const out = draw(input(5, 5, { party: { x: 0, z: 0 } }, { explored: true, visible: true }));
    expect(px(out, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(px(out, 16, 16)).toEqual(C.party);
    expect(px(out, 17, 17)).toEqual(C.floor);
    expect(px(out, 21, 16)).toEqual([0, 0, 0, 0]);
  });
  it("matches a golden slice near an edge of a 40x40 map", () => {
    const out = draw(input(40, 40, { party: { x: 38, z: 2 } }, { explored: true }));
    expect(px(out, 16, 16)).toEqual(C.party);
    expect(px(out, 17, 16)).toEqual(C.floorDim);
    expect(px(out, 18, 16)).toEqual([0, 0, 0, 0]); // x=40 is off the map
    expect(px(out, 16, 14)).toEqual(C.floorDim); // z=0
    expect(px(out, 16, 13)).toEqual([0, 0, 0, 0]); // z=-1
  });
  it("overwrites stale output", () => {
    const out = new Uint8ClampedArray(S * S * 4).fill(200);
    renderMinimap(input(40, 40), C, out);
    expect(onlyParty(out)).toBe(true);
  });
  it("throws a readable error on mismatched lengths", () => {
    const bad = input(40, 40, { explored: new Uint8Array(3) });
    expect(() => draw(bad)).toThrow(/minimap arrays/);
  });
});

describe("markers", () => {
  const full = { explored: true };
  it("has a one-pixel party with no facing marker", () => {
    const out = draw(input(40, 40, {}, full));
    expect(px(out, 16, 16)).toEqual(C.party);
    for (const [x, y] of [[15, 16], [17, 16], [16, 15], [16, 17]]) expect(px(out, x, y)).not.toEqual(C.party);
  });
  it("draws doors by state, only when explored", () => {
    const out = draw(input(40, 40, {
      doors: [{ ...at(1, 0), open: true, locked: false }, { ...at(2, 0), open: false, locked: false }, { ...at(3, 0), open: false, locked: true }],
    }, full));
    expect(px(out, 17, 16)).toEqual(C.doorOpen);
    expect(px(out, 18, 16)).toEqual(C.doorClosed);
    expect(px(out, 19, 16)).toEqual(C.doorLocked);
    const none = draw(input(40, 40, { doors: [{ ...at(1, 0), open: true, locked: false }] }));
    expect(px(none, 17, 16)).toEqual([0, 0, 0, 0]);
  });
  it("draws stairs, chests and signs on explored cells only", () => {
    const o = { stairs: [at(1, 0)], chests: [at(2, 0)], signs: [at(3, 0)] };
    const out = draw(input(40, 40, o, full));
    expect([px(out, 17, 16), px(out, 18, 16), px(out, 19, 16)]).toEqual([C.stairs, C.chest, C.sign]);
    expect(onlyParty(draw(input(40, 40, o)))).toBe(true);
  });
  it("draws remembered monsters dim on explored, not-visible cells", () => {
    const m = [{ ...at(1, 0), hostile: true }];
    expect(px(draw(input(40, 40, { remembered: m }, full)), 17, 16)).toEqual(C.monsterRemembered);
    expect(px(draw(input(40, 40, { remembered: m })), 17, 16)).toEqual([0, 0, 0, 0]);
    const seen = draw(input(40, 40, { remembered: m, monsters: m }, { explored: true, visible: true }));
    expect(px(seen, 17, 16)).toEqual(C.monster);
  });
  it("draws monsters only in view, hostile and friendly apart", () => {
    const ms = [{ ...at(1, 0), hostile: true }, { ...at(2, 0), hostile: false }];
    const out = draw(input(40, 40, { monsters: ms }, { explored: true, visible: true }));
    expect(px(out, 17, 16)).toEqual(C.monster);
    expect(px(out, 18, 16)).toEqual(C.monsterFriendly);
    expect(C.monster).not.toEqual(C.monsterFriendly);
    expect(px(draw(input(40, 40, { monsters: ms }, full)), 17, 16)).toEqual(C.floorDim);
  });
  it("orders item, monster, party", () => {
    const view = { explored: true, visible: true };
    const items = [at(1, 0), at(2, 0), at(0, 0)];
    const out = draw(input(40, 40, { items, monsters: [{ ...at(2, 0), hostile: true }] }, view));
    expect(px(out, 17, 16)).toEqual(C.item);
    expect(px(out, 18, 16)).toEqual(C.monster);
    expect(px(out, 16, 16)).toEqual(C.party);
  });
});

describe("resolveMinimapColors", () => {
  it("parses the defaults and all hex forms", () => {
    expect(resolveDefaultColors().hex).toEqual(MINIMAP_COLORS);
    const r = resolveMinimapColors(MINIMAP_COLORS, { floor: "#f00", wall: "#f008", party: "#102030", sign: "#10203040" }).rgba;
    expect(r.floor).toEqual([255, 0, 0, 255]);
    expect(r.wall).toEqual([255, 0, 0, 0x88]);
    expect(r.party).toEqual([16, 32, 48, 255]);
    expect(r.sign).toEqual([16, 32, 48, 64]);
  });
  it("keeps keys not in the patch", () => {
    const r = resolveMinimapColors(MINIMAP_COLORS, { party: "#fff" });
    expect(r.hex.floor).toBe(MINIMAP_COLORS.floor);
    expect(r.hex.party).toBe("#fff");
  });
  it("throws on unknown or inherited keys", () => {
    expect(() => resolveMinimapColors(MINIMAP_COLORS, { nope: "#fff" })).toThrow(/unknown minimap colour "nope"/);
    for (const k of ["constructor", "toString"]) expect(() => resolveMinimapColors(MINIMAP_COLORS, { [k]: "#fff" })).toThrow(k);
    expect(() => resolveMinimapColors(MINIMAP_COLORS, JSON.parse('{"__proto__":"#fff"}'))).toThrow(/__proto__/);
  });
  it("throws on bad values with the key in the message", () => {
    for (const v of ["red", "#12", 5, null]) expect(() => resolveMinimapColors(MINIMAP_COLORS, { party: v })).toThrow(/"party"/);
  });
  it("throws on a non-object patch", () => {
    for (const p of [null, "x", 3, [] as unknown]) expect(() => resolveMinimapColors(MINIMAP_COLORS, p)).toThrow(/object/);
  });
});

describe("mergeExplored", () => {
  it("ORs explored and visible into the persisted array", () => {
    const p = new Uint8Array([1, 0, 0, 0]);
    const out = mergeExplored(p, new Uint8Array([0, 1, 0, 0]), new Uint8Array([0, 0, 1, 0]));
    expect([...out]).toEqual([1, 1, 1, 0]);
  });
  it("returns a fresh array on a length mismatch", () => {
    const p = new Uint8Array([1, 1]);
    const out = mergeExplored(p, new Uint8Array([0, 0, 1]), new Uint8Array(3));
    expect(out).not.toBe(p);
    expect([...out]).toEqual([0, 0, 1]);
  });
});

describe("updateSeenMonsters", () => {
  // 4x1 map, width 4.
  const vis = (...cells: number[]) => { const v = new Uint8Array(4); for (const c of cells) v[c] = 1; return v; };
  const mon = (id: string, x: number) => ({ id, x, z: 0, hostile: true });
  it("records a visible monster and updates it as it moves", () => {
    const mem: SeenMonsters = new Map();
    updateSeenMonsters(mem, [mon("a", 1)], vis(0, 1, 2), 4);
    expect(mem.get("a")).toEqual({ x: 1, z: 0, hostile: true });
    updateSeenMonsters(mem, [mon("a", 2)], vis(0, 1, 2), 4);
    expect(mem.get("a")).toEqual({ x: 2, z: 0, hostile: true });
  });
  it("keeps the last cell when the monster leaves view", () => {
    const mem: SeenMonsters = new Map();
    updateSeenMonsters(mem, [mon("a", 3)], vis(2, 3), 4);
    updateSeenMonsters(mem, [mon("a", 0)], vis(1, 2), 4);
    expect(mem.get("a")).toEqual({ x: 3, z: 0, hostile: true });
  });
  it("drops the entry when its cell is in view and the monster isn't there", () => {
    const mem: SeenMonsters = new Map();
    updateSeenMonsters(mem, [mon("a", 3)], vis(3), 4);
    updateSeenMonsters(mem, [mon("a", 0)], vis(2, 3), 4);
    expect(mem.has("a")).toBe(false);
  });
  it("drops a dead monster (absent from the list)", () => {
    const mem: SeenMonsters = new Map();
    updateSeenMonsters(mem, [mon("a", 3)], vis(3), 4);
    updateSeenMonsters(mem, [], vis(0), 4);
    expect(mem.size).toBe(0);
  });
});
