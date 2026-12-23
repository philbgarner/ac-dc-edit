import { describe, expect, it, vi } from "vitest";
import { makeSession } from "./testing/fakeLive";
import type { ItemDef, PlacedObject } from "../model/types";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } = await import("../traps/registry");

const PIECE = "blk~seal";
const PIECE2 = "blk~seal2";
/** Dropped furniture props: the default Fallen block with `over`. */
const F = (over: Record<string, unknown> = {}) => ({ ...structuredClone(DEFAULT_DROPPED_FURNITURE), ...over });
const BOULDER = F({ name: "Boulder", destructible: true, hp: 2 });
const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });

async function session(blockProps: Record<string, unknown> = {}, extra: PlacedObject[] = [], links: { from: string; to: string }[] = []) {
  const a = createLevel("A", 8, 8);
  const b = createLevel("B", 8, 8);
  for (const lv of [a, b]) lv.cells.solid.fill(0);
  a.objects.push(
    trap("blk", "fallingBlock", 4, 3, { furniture: BOULDER, damage: "1", saveVs: "none", rearm: "always", ...blockProps }),
    trap("nd", "needle", 4, 3, { damage: "1", saveVs: "none", rearm: "always" }),
    trap("cp", "checkpoint", 6, 5, { range: 0 }),
    ...extra,
  );
  a.links = links.map((l, i) => ({ id: `l${i}`, from: l.from, to: l.to, action: "activate" as const }));
  const { s, fake } = await makeSession({ levels: [a, b], items: [potion] });
  await s.ready;
  return { s, fake, a, b };
}

const pieceCalls = (calls: unknown[][], id = PIECE) => calls.filter((c) => c[0] === id || (c[0] as PlacedObject | undefined)?.id === id).length;
const shownPiece = (fake: Awaited<ReturnType<typeof session>>["fake"], id = PIECE) => fake.built[fake.built.length - 1].level.objects.find((o) => o.id === id);

describe("falling block pieces in a session", () => {
  it("pushes the party aside, then the piece spawns on the live level", async () => {
    const { s, fake } = await session();
    await s.teleport(s.getState().levelId!, 4, 3);
    expect(pieceCalls(fake.calls.addObject)).toBe(0);
    s.fire("blk");
    expect(pieceCalls(fake.calls.addObject)).toBe(0); // not until the party has been moved
    await settle();
    const p = fake.player()!;
    expect(p.x === 4 && p.z === 3).toBe(false);
    expect(Math.abs(p.x - 4) + Math.abs(p.z - 3)).toBe(1);
    expect(fake.calls.addObject).toContainEqual([expect.objectContaining({ id: PIECE, kind: "decoration", x: 4, z: 3, props: expect.objectContaining({ name: "Boulder", blocksMove: true }) })]);
    expect(s.inspect().furniture.map((f) => [f.id, f.name, f.state.hp])).toEqual([[PIECE, "Boulder", 2]]);
    s.destroy();
  });

  it("another trap destroys it: furnituredestroyed, and it leaves the live level", async () => {
    const { s, fake } = await session();
    s.fire("blk");
    await settle();
    expect(pieceCalls(fake.calls.addObject)).toBe(1);
    const destroyed: { id: string; name: string; x: number; z: number; sourceId?: string }[] = [];
    s.on("furnituredestroyed", (e) => destroyed.push(e));
    s.fire("nd");
    expect(destroyed).toEqual([]);
    s.fire("nd");
    expect(destroyed).toMatchObject([{ id: PIECE, name: "Boulder", x: 4, z: 3, sourceId: "nd" }]);
    expect(fake.calls.removeObject).toContainEqual([PIECE]);
    expect(s.inspect().furniture).toEqual([]); // gone: no longer standing
    expect(s.inspect().traps.find((t) => t.id === "blk")!.state.sealed).toBe(false);
    // Falling again drops the next piece.
    s.fire("blk");
    await settle();
    expect(pieceCalls(fake.calls.addObject, PIECE2)).toBe(1);
    expect(s.inspect().furniture.map((f) => [f.id, f.state])).toEqual([[PIECE2, { hp: 2, maxHp: 2, destroyed: false }]]);
    expect(s.inspect().traps.find((t) => t.id === "blk")!.state).toMatchObject({ sealed: true, pieces: 2 });
    s.destroy();
  });

  it("falling again onto a standing piece crushes it (furnituredestroyed) and ~seal2 replaces it", async () => {
    const { s, fake } = await session({ furniture: F({ name: "Boulder" }) });
    s.fire("blk");
    await settle();
    const destroyed: string[] = [];
    s.on("furnituredestroyed", (e) => destroyed.push(e.id));
    s.fire("blk");
    await settle();
    expect(destroyed).toEqual([PIECE]);
    expect(pieceCalls(fake.calls.removeObject)).toBe(1);
    expect(pieceCalls(fake.calls.addObject)).toBe(1);
    expect(pieceCalls(fake.calls.addObject, PIECE2)).toBe(1);
    expect(s.inspect().traps.find((t) => t.id === "blk")!.state.sealed).toBe(true);
    // Indestructible pieces are listed too (no HP controls in the debugger), but can't be patched.
    expect(s.inspect().furniture.map((f) => [f.id, f.object.props.destructible])).toEqual([[PIECE2, false]]);
    expect(() => s.patchObject(PIECE2, { hp: 1 })).toThrow(/isn't destructible/);
    s.destroy();
  });

  it("survives a revisit and a checkpoint restore; a restart clears it", async () => {
    const { s, fake, a, b } = await session();
    s.fire("blk");
    await settle();
    await s.teleport(a.id, 6, 6, 0);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint: saved with the piece standing
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    await s.teleport(b.id, 1, 1);
    await s.teleport(a.id, 2, 2);
    expect(shownPiece(fake)).toMatchObject({ kind: "decoration", props: { name: "Boulder" } });
    const adds = pieceCalls(fake.calls.addObject);
    s.fire("nd");
    s.fire("nd"); // destroyed after the checkpoint
    await s.teleport(b.id, 1, 1);
    await s.teleport(a.id, 2, 2);
    expect(shownPiece(fake)).toBeUndefined();
    await s.restoreCheckpoint();
    expect(shownPiece(fake)).toBeDefined(); // standing again, as saved
    expect(pieceCalls(fake.calls.addObject)).toBe(adds); // built with it: no extra add
    await s.restart();
    expect(shownPiece(fake)).toBeUndefined();
    s.destroy();
  });

  it("the debugger's sealed flag puts a piece in place or takes it away; the piece itself takes hp/destroyed", async () => {
    const { s, fake } = await session();
    s.patchObject("blk", { sealed: true });
    expect(pieceCalls(fake.calls.addObject)).toBe(1);
    s.patchObject(PIECE, { hp: 1 });
    expect(s.inspect().furniture[0].state).toEqual({ hp: 1, maxHp: 2, destroyed: false });
    s.patchObject(PIECE, { destroyed: true });
    expect(pieceCalls(fake.calls.removeObject)).toBeGreaterThanOrEqual(1);
    expect(s.inspect().traps.find((t) => t.id === "blk")!.state.sealed).toBe(false); // the box unticks
    s.patchObject("blk", { sealed: true }); // a fresh piece: ~seal2
    expect(pieceCalls(fake.calls.addObject, PIECE2)).toBe(1);
    expect(s.inspect().furniture.map((f) => [f.id, f.state])).toEqual([[PIECE2, { hp: 2, maxHp: 2, destroyed: false }]]);
    s.patchObject("blk", { sealed: false });
    expect(pieceCalls(fake.calls.removeObject, PIECE2)).toBe(1);
    expect(() => s.patchObject(PIECE2, { hp: 1 })).toThrow(/No object/);
    await s.teleport(s.getState().levelId!, 4, 3);
    expect(() => s.patchObject("blk", { sealed: true })).toThrow(/party stands on it/);
    s.destroy();
  });

  it("a rebuild while the party's push-aside move is pending doesn't draw the piece on the party; it appears after the move", async () => {
    const { s, fake } = await session();
    await s.teleport(s.getState().levelId!, 4, 3);
    s.fire("blk");
    const rebuilt = s.rebuild(); // before the push has run
    await rebuilt;
    expect(fake.built[fake.built.length - 1].level.objects.some((o) => o.id === PIECE)).toBe(false);
    await settle();
    await settle();
    const p = fake.player()!;
    expect(p.x === 4 && p.z === 3).toBe(false);
    expect(pieceCalls(fake.calls.addObject)).toBe(1);
    s.destroy();
  });

  it("a pushable piece can be pushed, and its new position is kept across a rebuild, a revisit and a checkpoint", async () => {
    const { s, fake, a, b } = await session({ rearm: "once", furniture: F({ name: "Crate", blocksMove: false }) });
    s.fire("blk");
    await settle();
    await s.teleport(a.id, 4, 5, 0);
    expect(await s.act("moveForward")).toBe(true); // to (4,4)
    expect(await s.act("moveForward")).toBe(true); // into (4,3): the crate goes to (4,2)
    await settle();
    expect(fake.calls.moveObject).toContainEqual([PIECE, 4, 2]);
    expect(fake.player()).toMatchObject({ x: 4, z: 3 });
    await s.rebuild();
    expect(shownPiece(fake)).toMatchObject({ x: 4, z: 2 });
    await s.teleport(b.id, 1, 1);
    await s.teleport(a.id, 2, 2);
    expect(shownPiece(fake)).toMatchObject({ x: 4, z: 2 });
    await s.teleport(a.id, 6, 6, 0);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint: saved with the crate at (4,2)
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    await s.teleport(a.id, 4, 4, 0);
    expect(await s.act("moveForward")).toBe(true);
    expect(await s.act("moveForward")).toBe(true); // pushed on to (4,1)
    expect(fake.calls.moveObject).toContainEqual([PIECE, 4, 1]);
    await s.restoreCheckpoint();
    expect(shownPiece(fake)).toMatchObject({ x: 4, z: 2 });
    s.destroy();
  });

  it("a blocking piece won't budge", async () => {
    const { s, fake, a } = await session({ rearm: "once", furniture: F() });
    s.fire("blk");
    await settle();
    await s.teleport(a.id, 4, 4, 0);
    await s.act("moveForward");
    expect(pieceCalls(fake.calls.moveObject)).toBe(0);
    s.destroy();
  });

  it("a piece with Trap destroyer pushed into a blade's cell breaks it", async () => {
    const { s, a } = await session(
      { rearm: "once", furniture: F({ name: "Boulder", blocksMove: false, trapDestroyer: true }) },
      [trap("spk", "spikes", 4, 2, { saveVs: "none" }), trap("pl", "pressurePlate", 6, 2)],
      [{ from: "pl", to: "spk" }],
    );
    s.fire("blk");
    await settle();
    await s.teleport(a.id, 4, 5, 0);
    await s.act("moveForward");
    await s.act("moveForward"); // the boulder goes onto the spikes at (4,2)
    await s.teleport(a.id, 6, 3, 0);
    await s.act("moveForward"); // onto the plate: the spikes fire and jam on the boulder
    await settle();
    expect(s.inspect().traps.find((t) => t.id === "spk")!.state.broken).toBe(true);
    s.destroy();
  });

  it("a destroyed piece emits floor then furnituredestroyed with its drops, and shows its destroyed sprite", async () => {
    const { s, fake } = await session({ furniture: F({ name: "Crate", destructible: true, hp: 1, destroyedSprite: "crate_x", dropItemIds: ["item_potion"] }) });
    s.fire("blk");
    await settle();
    const order: string[] = [];
    const destroyed: { id: string; destroyedSprite: string | null; dropped: unknown[] }[] = [];
    s.on("floor", (e) => { if (e.added.length) order.push("floor"); });
    s.on("furnituredestroyed", (e) => { order.push("furnituredestroyed"); destroyed.push(e); });
    s.fire("nd");
    expect(order).toEqual(["floor", "furnituredestroyed"]);
    expect(destroyed).toMatchObject([{ id: PIECE, destroyedSprite: "crate_x" }]);
    expect(destroyed[0].dropped).toHaveLength(1);
    expect(fake.calls.setObjectSprite).toContainEqual([PIECE, "crate_x"]);
    expect(fake.calls.setObjectBlocking).toContainEqual([PIECE, false]);
    expect(pieceCalls(fake.calls.removeObject)).toBe(0); // debris stays
    // A rebuild draws the debris too.
    await s.rebuild();
    expect(shownPiece(fake)?.props).toMatchObject({ sprite: "crate_x", destroyed: true });
    s.destroy();
  });
});

describe("forgotten falling block pieces in a session", () => {
  /** Destructible 1 HP furniture; the fall itself deals no damage unless the block says so. */
  const CRATE = (over: Record<string, unknown> = {}) => F({ name: "Crate", destructible: true, hp: 1, ...over });

  it("applyDamage on a forgotten piece is a quiet 'destroyed' (no turn passes); an id never dropped still throws", async () => {
    const { s } = await session({ furniture: CRATE(), damage: "0" });
    s.fire("blk");
    await settle();
    expect(await s.applyDamage(PIECE, 5)).toMatchObject({ ok: true, destroyed: true });
    s.fire("blk"); // ~seal (no debris) is forgotten as ~seal2 drops
    await settle();
    expect(s.inspect().traps.find((t) => t.id === "blk")!.state.pieces).toBe(2);
    const turn = s.getState().turn;
    expect(await s.applyDamage(PIECE, 5)).toEqual({ ok: false, reason: "destroyed", id: PIECE });
    expect(s.getState().turn).toBe(turn);
    await expect(s.applyDamage("blk~seal9", 1)).rejects.toThrow(/found no furniture/);
    // Removed by the debugger: gone too, even for an indestructible piece.
    s.patchObject("blk", { sealed: false });
    expect(await s.applyDamage(PIECE2, 1)).toEqual({ ok: false, reason: "destroyed", id: PIECE2 });
    s.destroy();
  });

  it("an indestructible piece removed by the debugger reads as destroyed for applyDamage", async () => {
    const { s } = await session({ furniture: F() });
    s.fire("blk");
    await settle();
    await expect(s.applyDamage(PIECE, 1)).rejects.toThrow(/isn't destructible/);
    s.patchObject("blk", { sealed: false });
    expect(await s.applyDamage(PIECE, 1)).toEqual({ ok: false, reason: "destroyed", id: PIECE });
    s.destroy();
  });

  it("debris on the block's cell is taken off the live level when a fresh piece lands", async () => {
    const { s, fake } = await session({ furniture: CRATE({ destroyedSprite: "crate_x" }), damage: "0" });
    s.fire("blk");
    await settle();
    await s.applyDamage(PIECE, 5);
    expect(pieceCalls(fake.calls.removeObject)).toBe(0); // debris stays
    s.fire("blk");
    await settle();
    expect(fake.calls.removeObject).toContainEqual([PIECE]);
    await s.rebuild();
    expect(shownPiece(fake)).toBeUndefined();
    expect(shownPiece(fake, PIECE2)).toBeDefined();
    s.destroy();
  });

  it("a piece destroyed by the fall's own damage is still reported and taken off; it is cleared at the next drop", async () => {
    const { s, fake } = await session({ furniture: CRATE(), damage: "1" });
    const destroyed: string[] = [];
    s.on("furnituredestroyed", (e) => destroyed.push(e.id));
    s.fire("blk");
    await settle();
    s.fire("blk"); // the fall's damage breaks ~seal, then ~seal2 drops
    await settle();
    expect(destroyed).toEqual([PIECE]);
    expect(fake.calls.removeObject).toContainEqual([PIECE]);
    s.fire("blk");
    await settle();
    expect(destroyed).toEqual([PIECE, PIECE2]);
    expect(s.inspect().furniture.map((f) => f.id)).toEqual(["blk~seal3"]);
    s.destroy();
  });

  it("the checkpoint's moved has no entry for a forgotten pushed piece", async () => {
    const { s, a } = await session({ rearm: "once", damage: "0", furniture: CRATE({ blocksMove: false }) });
    s.fire("blk");
    await settle();
    await s.teleport(a.id, 4, 5, 0);
    expect(await s.act("moveForward")).toBe(true); // to (4,4)
    expect(await s.act("moveForward")).toBe(true); // into (4,3): the crate goes to (4,2)
    await settle();
    await s.teleport(a.id, 1, 1);
    expect(await s.applyDamage(PIECE, 5)).toMatchObject({ ok: true, destroyed: true });
    s.patchObject("blk", { spent: false });
    s.fire("blk"); // ~seal (no debris) is forgotten
    await settle();
    await s.teleport(a.id, 6, 6, 0);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint
    await settle();
    const cp = s.getLastCheckpoint()!;
    expect(cp.levels[a.id].moved.map(([id]) => id)).not.toContain(PIECE);
    s.destroy();
  });

  it("a checkpoint after many falls stays small and restores the same pieces", async () => {
    const { s, fake, a } = await session({ furniture: CRATE({ destroyedSprite: "crate_x" }), damage: "1" });
    const save = async () => {
      await s.teleport(a.id, 6, 6, 0);
      expect(await s.act("moveForward")).toBe(true); // onto the checkpoint
      await settle();
      return JSON.parse(JSON.stringify(s.getLastCheckpoint()));
    };
    for (let i = 0; i < 10; i++) { s.fire("blk"); await settle(); }
    const small = JSON.stringify(await save()).length;
    for (let i = 0; i < 300; i++) { s.fire("blk"); await settle(); }
    const cp = await save();
    expect(JSON.stringify(cp).length - small).toBeLessThan(40); // only the counts' digits grew
    const pieces = s.inspect().furniture.map((f) => [f.id, f.state]);
    expect(pieces).toEqual([["blk~seal310", { hp: 1, maxHp: 1, destroyed: false }]]);
    await s.teleport(a.id, 1, 1);
    s.fire("blk");
    await settle();
    await s.restoreCheckpoint(cp);
    expect(s.inspect().furniture.map((f) => [f.id, f.state])).toEqual(pieces);
    const shown = fake.built[fake.built.length - 1].level.objects.filter((o) => o.id.startsWith("blk~seal")).map((o) => o.id);
    expect(shown).toEqual(["blk~seal309", "blk~seal310"]); // the debris under it, and the standing piece
    s.destroy();
  });
});
