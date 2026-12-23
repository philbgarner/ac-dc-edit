/**
 * Restoring a checkpoint saved before an object was deleted from the level:
 * every trap type in the registry, and every other kind of object, is forgotten instead of throwing, and
 * the next checkpoint never names it again.
 */
import { describe, expect, it, vi } from "vitest";
import { makeSession } from "./testing/fakeLive";
import type { Level, PlacedObject } from "../model/types";
import type { CheckpointState } from "./checkpoint";
import type { Session } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { DEFAULT_DROPPED_FURNITURE, TRAP_TYPES, defaultProps, getTrapType, paramsFor } = await import("../traps/registry");
const { decode, encode } = await import("./snapshotCodec");

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** Per-type settings the case needs to save state worth forgetting. */
const OVERRIDES: Record<string, Record<string, unknown>> = { serratedDisc: { spinTurns: 9 }, restPoint: { uses: 3 }, fluidSource: { runTurns: 3 } };
/** Types that keep no state of their own (nothing to find in the save before deleting). */
const NO_STATE = new Set(["checkpoint"]);

const trapObj = (id: string, type: string, x: number, z: number, over: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType: type, x, z, props: { ...defaultProps(getTrapType(type)!.params), hidden: false, ...over } });

/** The trap type under test as `victim` at (4,1), with the settings its footprint and Delay need. */
function victimTrap(type: string): PlacedObject {
  const def = getTrapType(type)!;
  const over: Record<string, unknown> = { ...(OVERRIDES[type] ?? {}) };
  if (def.params.some((p) => p.key === "delay") && type !== "timer") over.delay = 3;
  const o = trapObj("victim", type, 4, 1, over);
  if (def.footprint === "edge" || def.footprint === "area") o.to = { x: 5, z: 1 };
  if (def.footprint === "wall") o.facing = 0;
  return o;
}

/** A walled 9x9 level "A", open at 1..7, with a checkpoint `cp`, a wall button `src`, a voice `sink` and `victim`. */
function levelWith(victim: PlacedObject, linked = true): Level {
  const l = createLevel("A", 9, 9);
  l.id = "A";
  l.cells.solid.fill(1);
  for (let z = 1; z <= 7; z++) for (let x = 1; x <= 7; x++) l.cells.solid[z * 9 + x] = 0;
  l.cells.floorH.fill(0);
  l.objects.push(
    trapObj("cp", "checkpoint", 2, 5, { range: 0 }),
    trapObj("src", "wallButton", 1, 1),
    trapObj("sink", "voice", 7, 1),
    victim,
  );
  if (linked) {
    l.links.push(
      { id: "l-src", from: "src", to: "victim", action: "activate", event: "any" },
      { id: "l-sink", from: "victim", to: "sink", action: "activate", event: "any" },
    );
  }
  return l;
}

/** Remove `id` from the level, with every link from or to it. */
function deleteObject(l: Level, id: string) {
  l.objects = l.objects.filter((o) => o.id !== id);
  l.links = l.links.filter((k) => k.from !== id && k.to !== id);
}

/** Every path in `cp` holding a string that names `id` (itself, `id~...` or `item:id`), fluid drowning sources aside. */
function references(cp: CheckpointState, id: string): string[] {
  const c = structuredClone(cp) as unknown as { pack?: unknown; levels: Record<string, Record<string, unknown>> };
  for (const lv of Object.values(c.levels)) {
    const sim = decode(lv.sim) as Record<string, unknown>;
    delete sim.floor;
    lv.sim = sim;
    lv.seen = decode(lv.seen);
    const fluid = lv.fluid as { drowns?: unknown[][]; sources?: unknown } | undefined;
    if (fluid) {
      for (const d of fluid.drowns ?? []) d[2] = "";
      delete fluid.sources;
    }
  }
  delete c.pack;
  const out: string[] = [];
  const hit = (s: string) => s === id || s.startsWith(id + "~") || s === "item:" + id;
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") { if (hit(v)) out.push(path); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    if (v instanceof Set) { [...v].forEach((x, i) => walk(x, `${path}{${i}}`)); return; }
    if (v instanceof Map) {
      for (const [k, x] of v) { walk(k, `${path}<key>`); walk(x, `${path}<${String(k)}>`); }
      return;
    }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) { walk(k, `${path}.<key>`); walk(x, `${path}.${k}`); }
    }
  };
  walk(c, "cp");
  return out;
}

const decodedSim = (cp: CheckpointState) => decode(cp.levels.A!.sim) as { pending: { id: string; kind: string }[] };

/** Build a session on `level` and save at `cp` after firing `src` and `victim`. */
async function buildAndSave(level: Level, opts: { rest?: boolean; beforeSave?: (s: Session) => void } = {}) {
  const { s } = await makeSession({ levels: [level], start: { x: 4, z: 2, facing: 0 }, party: { maxHp: 999, hp: 500 } });
  await s.ready;
  await s.act("wait"); // boots the gates
  if (opts.rest) await s.act("interact");
  s.fire("src");
  s.fire("victim");
  await settle();
  await s.act("wait");
  opts.beforeSave?.(s);
  await s.teleport("A", 2, 5);
  await settle();
  const saved = s.getLastCheckpoint()!;
  expect(saved).not.toBeNull();
  return { s, saved };
}

/** Restore `saved` on `s`, play on, take a new checkpoint and check it never names `id`. */
async function restoreAndCheck(s: Session, saved: CheckpointState, id = "victim") {
  await expect(s.restoreCheckpoint(saved)).resolves.toBeUndefined();
  for (let i = 0; i < 5; i++) await s.act("wait");
  await s.teleport("A", 2, 3);
  await s.teleport("A", 2, 5);
  await settle();
  const next = s.getLastCheckpoint()!;
  expect(next.turn).toBeGreaterThan(saved.turn);
  expect(references(next, id)).toEqual([]);
}

/** Restore on the session that saved, then on a fresh session with the same (edited) level. */
async function restoreBoth(s: Session, level: Level, saved: CheckpointState, id = "victim") {
  await restoreAndCheck(s, saved, id);
  s.destroy();
  const { s: fresh } = await makeSession({ levels: [level], start: { x: 4, z: 2, facing: 0 }, party: { maxHp: 999, hp: 500 } });
  await fresh.ready;
  await restoreAndCheck(fresh, saved, id);
  fresh.destroy();
}

describe("restoring a checkpoint after a trap was deleted", () => {
  it.each(TRAP_TYPES.map((t) => t.id))("%s", async (type) => {
    const def = getTrapType(type)!;
    const level = levelWith(victimTrap(type));
    const { s, saved } = await buildAndSave(level, {
      rest: type === "restPoint",
      // A limited Water source has poured (a wait ran since it last opened): its count is in the save.
      beforeSave: type === "fluidSource"
        ? (ss) => { expect((ss.inspect().traps.find((t) => t.id === "victim")!.state as { poured: number }).poured).toBeGreaterThan(0); }
        : undefined,
    });
    if (!NO_STATE.has(type)) expect(references(saved, "victim")).not.toEqual([]);
    if (def.params.some((p) => p.key === "delay")) expect(decodedSim(saved).pending.some((p) => p.id === "victim")).toBe(true);
    if (type === "serratedDisc") expect(decodedSim(saved).pending.some((p) => p.id === "victim" && p.kind === "strike")).toBe(true);
    if (type === "gas") expect(saved.levels.A!.gas).toBeDefined();
    if (type === "fluidSource") expect(saved.levels.A!.fluid).toBeDefined();
    if (type === "door") expect(saved.levels.A!.doors.some((d) => d[0] === "victim")).toBe(true);
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });
});

describe("restoring a checkpoint after another kind of object was deleted", () => {
  const crate = (): PlacedObject => ({ id: "victim", kind: "decoration", x: 4, z: 1, props: { type: "crate", destructible: true, hp: 2 } });

  it("a monster, with its tint, effects, death effect and remembered position", async () => {
    const level = levelWith({ id: "victim", kind: "monster", x: 6, z: 6, props: { ...defaultProps(paramsFor("monster")), type: "goblin", behaviour: "static", hostile: false } }, false);
    const { s, saved } = await buildAndSave(level, {
      beforeSave: (ss) => {
        expect(ss.setTint("victim", "#00ff00")).toBe(true);
        expect(ss.setEffects("victim", [{ type: "outline" }])).toBe(true);
        expect(ss.setDeathEffect("victim", { type: "sink" })).toBe(true);
      },
    });
    const A = saved.levels.A!;
    expect(A.tints?.some((t) => t[0] === "victim")).toBe(true);
    expect(A.effects?.some((e) => e[0] === "victim")).toBe(true);
    expect(A.deathEffects?.some((e) => e[0] === "victim")).toBe(true);
    A.seen = encode(new Map([["victim", { x: 6, z: 6, hostile: false }]]));
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });

  it("loot", async () => {
    const level = levelWith({ id: "victim", kind: "loot", x: 4, z: 1, props: defaultProps(paramsFor("loot")) }, false);
    const { s, saved } = await buildAndSave(level);
    expect(references(saved, "victim")).not.toEqual([]);
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });

  it("a sign linked to another object", async () => {
    const level = levelWith({ id: "victim", kind: "decoration", x: 4, z: 1, props: { type: "sign", notes: "Hi" } }, false);
    level.links.push({ id: "l-sink", from: "victim", to: "sink", action: "activate", event: "any" });
    const { s, saved } = await buildAndSave(level);
    expect(references(saved, "victim")).not.toEqual([]);
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });

  it("destructible furniture", async () => {
    const level = levelWith(crate(), false);
    const { s, saved } = await buildAndSave(level);
    expect(references(saved, "victim")).not.toEqual([]);
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });

  it("pushed furniture", async () => {
    const level = levelWith(crate(), false);
    const { s, saved } = await buildAndSave(level);
    saved.levels.A!.moved.push(["victim", 5, 5]);
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });

  it("an NPC", async () => {
    const level = levelWith({ id: "victim", kind: "npc", x: 4, z: 1, props: { ...defaultProps(paramsFor("npc")), name: "Bob", movement: "stay" } }, false);
    const { s, saved } = await buildAndSave(level);
    expect(references(saved, "victim")).not.toEqual([]);
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });

  it("a falling block with its dropped furniture", async () => {
    const level = levelWith(trapObj("victim", "fallingBlock", 4, 1, { furniture: { ...DEFAULT_DROPPED_FURNITURE, destructible: true }, saveVs: "none", rearm: "always" }));
    const { s, saved } = await buildAndSave(level, { beforeSave: (ss) => { expect(ss.setDeathEffect("victim~seal", { type: "sink" })).toBe(true); } });
    expect(JSON.stringify(saved)).toContain("victim~seal");
    deleteObject(level, "victim");
    await restoreBoth(s, level, saved);
  });

  it("the checkpoint that saved", async () => {
    const level = levelWith(trapObj("victim", "voice", 4, 1), false);
    const { s, saved } = await buildAndSave(level);
    deleteObject(level, "cp");
    await expect(s.restoreCheckpoint(saved)).resolves.toBeUndefined();
    s.destroy();
  });
});
