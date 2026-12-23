/**
 * Click damage: with setClickDamage on, a click that would
 * interact with destructible furniture hits it through applyDamage instead.
 */
import { describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { DEFAULT_DROPPED_FURNITURE, OBJECT_PARAMS, SIGN_CHANNEL, defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (w = 8, h = 8): Level => {
  const lv = createLevel("A", w, h);
  lv.cells.solid.fill(0);
  return lv;
};
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const deco = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "decoration", x, z, props: { ...defaultProps(OBJECT_PARAMS.decoration), type: "crate", name: "Crate", ...props } });
const crate = (id: string, x: number, z: number, props: Record<string, unknown> = {}) => deco(id, x, z, { destructible: true, hp: 3, ...props });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });

async function setup(level: Level, damage: number | null = 1, extra: Level[] = [], start = { x: 2, z: 2 }) {
  const { s, fake } = await makeSession({ levels: [level, ...extra], start });
  await s.ready;
  if (damage !== null) s.setClickDamage(damage);
  const hits: { id: string; amount: number; hp: number; destroyed: boolean }[] = [];
  const lines: string[] = [];
  const reads: string[] = [];
  let checks = 0;
  s.on("furniturehit", (e) => hits.push({ id: e.id, amount: e.amount, hp: e.hp, destroyed: e.destroyed }));
  s.on("log", (l) => lines.push(l.text));
  s.on("broadcast", (e) => { if (e.channel === SIGN_CHANNEL) reads.push(e.message ?? ""); });
  s.on("skillcheck", () => { checks++; });
  const click = async (hit: { cx: number; cz: number; entityId?: string }) => {
    fake.pick = () => hit;
    const r = s.clickAt(1, 1);
    await settle();
    await settle();
    return r;
  };
  return { s, fake, hits, lines, reads, click, checks: () => checks };
}

describe("click damage", () => {
  it("damages faced destructible furniture, passing a turn, until it is destroyed", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1));
    const { s, hits, click, checks } = await setup(a);
    const t0 = s.getState().turn;
    expect(await click({ cx: 2, cz: 1, entityId: "c" })).toBe(true);
    expect(hits).toEqual([{ id: "c", amount: 1, hp: 2, destroyed: false }]);
    expect(s.getState().turn).toBeGreaterThan(t0);
    await click({ cx: 2, cz: 1, entityId: "c" });
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(hits.map((h) => [h.hp, h.destroyed])).toEqual([[2, false], [1, false], [0, true]]);
    expect(checks()).toBe(0);
    s.destroy();
  });

  it("click damage reports the party's melee type", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1));
    const { s, click } = await setup(a);
    const types: string[] = [];
    s.on("furniturehit", (e) => types.push(e.damageType));
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(types).toEqual(["slashing"]);
    s.destroy();
  });

  it("uses the amount, and a click on the bare faced cell hits its destructible furniture", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1, { hp: 5 }));
    const { s, hits, click } = await setup(a, 2);
    await click({ cx: 2, cz: 1 });
    expect(hits).toEqual([{ id: "c", amount: 2, hp: 3, destroyed: false }]);
    s.destroy();
  });

  it("off by default and after null: the same click interacts and nothing is damaged", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1, { type: "sign", notes: "Turn back" }));
    const { s, hits, reads, click } = await setup(a, null);
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(reads).toEqual(["Turn back"]);
    s.setClickDamage(1);
    s.setClickDamage(null);
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(reads).toHaveLength(2);
    expect(hits).toEqual([]);
    s.destroy();
  });

  it("a destructible sign is damaged, not read, while on", async () => {
    const a = open();
    a.objects.push(crate("sg", 2, 1, { type: "sign", notes: "Turn back" }));
    const { s, hits, reads, click } = await setup(a);
    await click({ cx: 2, cz: 1, entityId: "sg" });
    expect(hits).toHaveLength(1);
    expect(reads).toEqual([]);
    s.destroy();
  });

  it("a destructible sign drawn on the wall is damaged too", async () => {
    const a = open();
    a.cells.solid[2 * a.width + 2] = 1; // the wall at (2,2); the sign stands in (2,3) facing south
    a.objects.push({ ...crate("sg", 2, 3, { type: "sign", notes: "Hi", display: "wall" }), facing: 2 });
    const { s, hits, click } = await setup(a, 1, [], { x: 2, z: 4 });
    await click({ cx: 2, cz: 2 });
    expect(hits.map((h) => h.id)).toEqual(["sg"]);
    s.destroy();
  });

  it("non-destructible furniture still interacts", async () => {
    const a = open();
    a.objects.push(deco("p", 2, 1, { type: "sign", notes: "Plain" }));
    const { s, hits, reads, click } = await setup(a);
    await click({ cx: 2, cz: 1, entityId: "p" });
    expect(reads).toEqual(["Plain"]);
    expect(hits).toEqual([]);
    s.destroy();
  });

  it("damages from range within the click range; beyond it says Out of reach", async () => {
    const a = open();
    a.objects.push(crate("near", 2, 0), crate("far", 6, 6));
    const { s, hits, lines, click } = await setup(a);
    s.setClickRange(3);
    await click({ cx: 2, cz: 0, entityId: "near" });
    expect(hits.map((h) => h.id)).toEqual(["near"]);
    await click({ cx: 6, cz: 6, entityId: "far" });
    expect(hits).toHaveLength(1);
    expect(lines).toContain("Out of reach");
    s.destroy();
  });

  it("is dropped while an action resolves, and a paused click only inspects", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1));
    const { s, fake, hits, click } = await setup(a);
    fake.pick = () => ({ cx: 2, cz: 1, entityId: "c" });
    const move = s.act("turnLeft");
    s.clickAt(1, 1);
    await move;
    await settle();
    expect(hits).toEqual([]);
    await s.act("turnRight");
    await settle();
    s.pause();
    await settle();
    const inspected: unknown[] = [];
    s.on("inspect", (e) => { if (e.reason === "click") inspected.push(e); });
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(hits).toEqual([]);
    expect(inspected).toHaveLength(1);
    s.destroy();
  });

  it("a destroyed piece of furniture does nothing", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1, { hp: 1 }));
    const { s, hits, click } = await setup(a);
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(hits[0].destroyed).toBe(true);
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(hits).toHaveLength(1);
    s.destroy();
  });

  it("a monster click attacks the monster, never furniture", async () => {
    const a = open();
    a.objects.push({ id: "m", kind: "monster", x: 2, z: 1, props: { name: "Rat", hp: 3 } });
    const { s, hits, lines, click } = await setup(a);
    await click({ cx: 2, cz: 1, entityId: "m" });
    expect(hits).toEqual([]);
    expect(lines.some((l) => /^You (hit|miss) Rat/.test(l))).toBe(true);
    expect(s.getState().turn).toBe(1);
    s.destroy();
  });

  it("damages a falling block's piece", async () => {
    const a = open();
    a.objects.push(trap("blk", "fallingBlock", 4, 3, { furniture: { ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder", destructible: true, hp: 2 }, damage: "1", saveVs: "none", rearm: "always" }));
    const { s, hits, click } = await setup(a);
    s.fire("blk");
    await settle();
    await settle();
    await click({ cx: 4, cz: 3, entityId: "blk~seal" });
    expect(hits).toEqual([{ id: "blk~seal", amount: 1, hp: 1, destroyed: false }]);
    s.destroy();
  });

  it("a click on a falling block's piece that is forgotten (gone, its block dropped again) damages nothing and throws nothing", async () => {
    const a = open();
    a.objects.push(trap("blk", "fallingBlock", 2, 1, { furniture: { ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder", destructible: true, hp: 1 }, damage: "0", saveVs: "none", rearm: "always" }));
    const { s, hits, click } = await setup(a);
    s.fire("blk");
    await settle();
    await click({ cx: 2, cz: 1, entityId: "blk~seal" });
    expect(hits).toEqual([{ id: "blk~seal", amount: 1, hp: 0, destroyed: true }]);
    s.fire("blk"); // ~seal (no debris) is forgotten as ~seal2 drops
    await settle();
    expect(await s.applyDamage("blk~seal", 1)).toMatchObject({ ok: false, reason: "destroyed" });
    await click({ cx: 2, cz: 1, entityId: "blk~seal" }); // a stale pick of the old billboard
    expect(hits.filter((h) => h.id === "blk~seal")).toHaveLength(1);
    s.destroy();
  });

  it("hovering a destructible sign while on says it is smashable and not readable", async () => {
    const a = open();
    a.objects.push(crate("sg", 2, 1, { type: "sign", notes: "Turn back" }));
    const { s, fake } = await setup(a);
    fake.pick = () => ({ cx: 2, cz: 1, entityId: "sg" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "sign", smashable: true, canRead: false });
    s.setClickDamage(null);
    const off = s.hoverAt(1, 1) as unknown as Record<string, unknown>;
    expect(off).toMatchObject({ what: "sign", canRead: true });
    expect(off.smashable).toBeUndefined();
    s.destroy();
  });

  it("hovering a falling block's piece while on describes it as smashable", async () => {
    const a = open();
    a.objects.push(trap("blk", "fallingBlock", 2, 1, { furniture: { ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder", destructible: true, hp: 2 }, damage: "0", saveVs: "none", rearm: "always" }));
    const { s, fake } = await setup(a);
    s.fire("blk");
    await settle();
    await settle();
    fake.pick = () => ({ cx: 2, cz: 1, entityId: "blk~seal" });
    expect(s.hoverAt(1, 1)).toMatchObject({ id: "blk~seal", what: "decoration", destructible: true, hp: 2, smashable: true });
    s.destroy();
  });

  it("a piece whose destruction re-fires its own block keeps its state for that hit (not forgotten mid-step)", async () => {
    const a = open();
    a.objects.push(trap("blk", "fallingBlock", 2, 1, { furniture: { ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder", destructible: true, hp: 2 }, damage: "0", saveVs: "none", rearm: "always" }));
    a.links.push({ id: "l1", from: "blk~seal", to: "blk", action: "activate" });
    const { s, hits } = await setup(a, null);
    s.fire("blk");
    await settle();
    await settle();
    expect(await s.applyDamage("blk~seal", 5)).toMatchObject({ ok: true, destroyed: true, maxHp: 2 });
    expect(hits).toEqual([{ id: "blk~seal", amount: 5, hp: 0, destroyed: true }]);
    s.destroy();
  });

  it("a decorative wall painting (not a sign, not destructible) doesn't claim a click", async () => {
    const a = open();
    a.cells.solid[0 * 8 + 2] = 1;
    // Facing south, so it hangs on the wall behind it to the north (the solid cell 2,0).
    a.objects.push({ ...deco("art", 2, 1, { type: "painting", display: "wall", blocksMove: false }), facing: 2 });
    const { s, click } = await setup(a, null);
    const t0 = s.getState().turn;
    expect(await click({ cx: 2.5, cz: 0.5 })).toBe(false);
    expect(s.getState().turn).toBe(t0);
    s.destroy();
  });

  it("a bare-cell click with loot on the cell opens the loot, not smashing the crate beside it", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1, { blocksMove: false }));
    a.objects.push({ id: "chest", kind: "loot", x: 2, z: 1, props: { type: "chest", gold: "5", gems: "0", items: "" } });
    const { s, hits, click } = await setup(a);
    const loot: string[] = [];
    s.on("loot", (e) => loot.push(e.sourceId ?? ""));
    await click({ cx: 2.5, cz: 1.5 });
    expect(hits).toEqual([]);
    expect(loot).toEqual(["chest"]);
    // A click on the crate's own billboard still smashes it.
    await click({ cx: 2.5, cz: 1.5, entityId: "c" });
    expect(hits.map((h) => h.id)).toEqual(["c"]);
    s.destroy();
  });

  it("hover: a destructible sign out of reach has no read hint while click damage is on", async () => {
    const a = open();
    a.objects.push(crate("sg", 2, 7, { type: "sign", notes: "Far" }));
    const { s, fake } = await setup(a);
    fake.pick = () => ({ cx: 2.5, cz: 7.5, entityId: "sg" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "sign", reachable: false, smashable: false, canRead: false });
    s.setClickDamage(null);
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "sign", reachable: false, canRead: true });
    s.destroy();
  });

  it("clicking a walk-over billboard underfoot is a plain interact: a wall lever whose open cell it is still flips", async () => {
    const a = open();
    a.cells.solid[1 * 8 + 2] = 1;
    a.objects.push(trap("lv", "lever", 2, 2, {}));
    a.objects[a.objects.length - 1]!.facing = 2;
    a.objects.push(deco("plant", 2, 2, { type: "plant", blocksMove: false }));
    const { s, fake, click } = await setup(a, null);
    const t0 = s.getState().turn;
    await click({ cx: 2.5, cz: 2.5, entityId: "plant" });
    expect(s.getState().turn).toBeGreaterThan(t0);
    fake.pick = () => ({ cx: 2.5, cz: 1.5 });
    expect(s.hoverAt(1, 1)).toMatchObject({ id: "lv", on: true });
    s.destroy();
  });

  it("rejects bad amounts; the setting survives a restart", async () => {
    const a = open();
    a.objects.push(crate("c", 2, 1));
    const { s, hits, click } = await setup(a);
    for (const bad of [NaN, -1, Infinity, "2" as unknown as number]) expect(() => s.setClickDamage(bad)).toThrow(/setClickDamage/);
    // Anything that rounds to 0 turns it off, like 0 and null.
    s.setClickDamage(0.4);
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(hits).toEqual([]);
    s.setClickDamage(2);
    await s.restart();
    await settle();
    await click({ cx: 2, cz: 1, entityId: "c" });
    expect(hits[0]?.amount).toBe(2);
    s.destroy();
  });
});
