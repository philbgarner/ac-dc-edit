import { afterEach, describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import type { PartySpriteConfig } from "../model/partySprite";
import type { DeathEffect } from "../model/deathEffects";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const effect: DeathEffect = { type: "dissolve", durationMs: 600, params: { edgeColour: "#ff5555", edgeWidth: 0.05 } };
const sprite: PartySpriteConfig = { normal: "hero", dead: "hero_dead", hurtThreshold: 0.5, deathEffect: effect };

const open = () => {
  const l = createLevel("A", 8, 8);
  l.cells.solid.fill(0);
  return l;
};

/** Open 8x8 with a checkpoint one step north of the start (2,2 facing north). */
function withCheckpoint() {
  const l = open();
  l.objects.push({ id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 1, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } } as PlacedObject);
  return l;
}

async function setup(over: Parameters<typeof makeSession>[0] = {}) {
  const r = await makeSession({ levels: [open()], party: { maxHp: 10 }, partySprite: sprite, ...over });
  await r.s.ready;
  const removed: { effect: string; interrupted: boolean }[] = [];
  r.s.on("partyremoved", (e) => removed.push({ effect: e.effect, interrupted: e.interrupted }));
  return { ...r, removed };
}

/** Resolves true if `p` settles within a few macrotasks. */
async function settles(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  p.then(() => { done = true; }, () => { done = true; });
  await settle();
  await settle();
  return done;
}

afterEach(() => { vi.useRealTimers(); });

describe("party death effect (session)", () => {
  it("plays the effect on a down party and reports partyremoved when it ends", async () => {
    const { s, fake, removed } = await setup();
    const order: string[] = [];
    s.on("death", () => order.push("death"));
    s.on("partyremoved", () => order.push("partyremoved"));
    s.setHp(0);
    await settle();
    expect(fake.calls.playPartyDeath).toHaveLength(1);
    expect(fake.calls.playPartyDeath[0]![0]).toEqual(effect);
    expect(fake.calls.setPartyLook[fake.calls.setPartyLook.length - 1]![0]).toBe("dead");
    expect(fake.partyDying()).toBe(true);
    expect(removed).toEqual([]);
    fake.finishPartyDeath();
    expect(removed).toEqual([{ effect: "dissolve", interrupted: false }]);
    expect(order).toEqual(["death", "partyremoved"]);
    s.destroy();
  });

  it("fires at once with effect none when nothing can play, and respawn does not wait", async () => {
    for (const cfg of [{ ...sprite, deathEffect: undefined }, null] as const) {
      const { s, removed } = await setup({ partySprite: cfg });
      s.setHp(0);
      await settle();
      expect(removed).toEqual([{ effect: "none", interrupted: false }]);
      await s.respawn();
      expect(s.getState().dead).toBe(false);
      s.destroy();
    }
    // A sprite the camera hides (the live level draws none): nothing plays either.
    const { s, fake, removed } = await setup();
    fake.partyDrawn = () => false;
    await s.rebuild();
    s.setHp(0);
    await settle();
    expect(removed).toEqual([{ effect: "none", interrupted: false }]);
    await s.respawn();
    s.destroy();
  });

  it("respawn / restart resolve only after the effect ends", async () => {
    for (const call of ["respawn", "restart"] as const) {
      const { s, fake } = await setup();
      s.setHp(0);
      await settle();
      const builds = fake.built.length;
      const p = s[call]();
      expect(await settles(p)).toBe(false);
      expect(fake.built).toHaveLength(builds);
      fake.finishPartyDeath();
      await p;
      expect(fake.built).toHaveLength(builds + 1);
      expect(s.getState().dead).toBe(false);
      s.destroy();
    }
  });

  it("restoreCheckpoint waits, a bad checkpoint throws at once, and a good one restores", async () => {
    const { s, fake } = await setup({ levels: [withCheckpoint()] });
    expect(await s.act("moveForward")).toBe(true); // the checkpoint
    await settle();
    const saved = s.getLastCheckpoint()!;
    expect(saved).not.toBeNull();
    s.setHp(0);
    await settle();
    await expect(s.restoreCheckpoint({ bogus: true } as never)).rejects.toThrow();
    expect(fake.partyDying()).toBe(true);
    const builds = fake.built.length;
    const p = s.restoreCheckpoint(saved);
    expect(await settles(p)).toBe(false);
    expect(fake.built).toHaveLength(builds);
    fake.finishPartyDeath();
    await p;
    expect(fake.built).toHaveLength(builds + 1);
    expect(s.getState().dead).toBe(false);
    s.destroy();
  });

  it("two waiting calls queue in order; two respawns share one rebuild", async () => {
    const { s, fake } = await setup();
    s.setHp(0);
    await settle();
    const builds = fake.built.length;
    const order: string[] = [];
    const a = s.restart().then(() => order.push("a"));
    const b = s.restart().then(() => order.push("b"));
    fake.finishPartyDeath();
    await Promise.all([a, b]);
    expect(order).toEqual(["a", "b"]);
    s.destroy();

    const t = await setup();
    t.s.setHp(0);
    await settle();
    const n = t.fake.built.length;
    const r1 = t.s.respawn();
    const r2 = t.s.respawn();
    expect(r2).toBe(r1);
    t.fake.finishPartyDeath();
    await r1;
    expect(t.fake.built).toHaveLength(n + 1);
    t.s.destroy();
    void builds;
  });

  it("a revive cancels the effect (interrupted) and releases waiters", async () => {
    const { s, fake, removed } = await setup();
    s.setHp(0);
    await settle();
    const p = s.restart();
    s.setHp(5);
    await p;
    expect(removed).toEqual([{ effect: "dissolve", interrupted: true }]);
    expect(fake.calls.cancelPartyDeath.length).toBeGreaterThan(0);
    expect(fake.partyDying()).toBe(false);
    // A second death plays again.
    s.setHp(0);
    await settle();
    expect(fake.calls.playPartyDeath.length).toBeGreaterThan(1);
    s.destroy();
  });

  it("a rebuild mid-effect interrupts it and the new level starts hidden; a finished one is not replayed", async () => {
    const { s, fake, removed } = await setup();
    s.setHp(0);
    await settle();
    await s.rebuild();
    expect(removed).toEqual([{ effect: "dissolve", interrupted: true }]);
    expect(fake.calls.hidePartySprite).toHaveLength(1);
    expect(fake.calls.playPartyDeath).toHaveLength(1);
    s.destroy();

    const t = await setup();
    t.s.setHp(0);
    await settle();
    t.fake.finishPartyDeath();
    await t.s.rebuild();
    expect(t.removed).toEqual([{ effect: "dissolve", interrupted: false }]);
    expect(t.fake.calls.hidePartySprite).toHaveLength(1);
    expect(t.fake.calls.playPartyDeath).toHaveLength(1);
    t.s.destroy();
  });

  it("a paused game skips the wait; pausing during a wait ends it", async () => {
    const a = await setup();
    a.s.setHp(0);
    await settle();
    a.s.pause();
    await a.s.restart();
    expect(a.removed).toEqual([{ effect: "dissolve", interrupted: true }]);
    a.s.destroy();

    const b = await setup();
    b.s.setHp(0);
    await settle();
    const p = b.s.restart();
    expect(await settles(p)).toBe(false);
    b.s.pause();
    await p;
    expect(b.removed).toEqual([{ effect: "dissolve", interrupted: true }]);
    b.s.destroy();
  });

  it("the safety timeout ends a stuck wait", async () => {
    vi.useFakeTimers();
    const { s, removed } = await setup();
    s.setHp(0);
    await vi.advanceTimersByTimeAsync(10);
    const p = s.restart();
    await vi.advanceTimersByTimeAsync(effect.durationMs + 500);
    expect(removed).toEqual([]);
    await vi.advanceTimersByTimeAsync(600);
    await p;
    expect(removed).toEqual([{ effect: "dissolve", interrupted: true }]);
    s.destroy();
  });

  it("a paused game keeps its frozen effect past the safety time when nobody waits", async () => {
    vi.useFakeTimers();
    const { s, fake, removed } = await setup();
    s.setHp(0);
    await vi.advanceTimersByTimeAsync(10);
    s.pause();
    await vi.advanceTimersByTimeAsync(effect.durationMs + 5000);
    expect(removed).toEqual([]);
    expect(fake.partyDying()).toBe(true);
    s.resume();
    fake.finishPartyDeath();
    expect(removed).toEqual([{ effect: "dissolve", interrupted: false }]);
    s.destroy();
  });

  it("time spent paused doesn't count against the safety timer (a pause and resume mid-effect isn't cut short)", async () => {
    vi.useFakeTimers();
    const { s, fake, removed } = await setup();
    s.setHp(0);
    await vi.advanceTimersByTimeAsync(300);
    s.pause();
    await vi.advanceTimersByTimeAsync(1500);
    s.resume();
    // Past the original deadline (duration + margin from the start), the effect is still running.
    await vi.advanceTimersByTimeAsync(effect.durationMs + 500);
    expect(removed).toEqual([]);
    expect(fake.partyDying()).toBe(true);
    // A full effect length plus the margin after the resume, a stuck effect is still rescued.
    await vi.advanceTimersByTimeAsync(600);
    expect(removed).toEqual([{ effect: "dissolve", interrupted: true }]);
    s.destroy();
  });

  it("restarts asked for while the effect plays share one rebuild", async () => {
    const { s, fake } = await setup();
    s.setHp(0);
    await settle();
    const builds = fake.built.length;
    const restarts: string[] = [];
    s.on("levelchange", (e) => restarts.push(e.reason));
    const a = s.restart();
    const b = s.restart();
    expect(b).toBe(a);
    fake.finishPartyDeath();
    await a;
    expect(fake.built).toHaveLength(builds + 1);
    expect(restarts.filter((r) => r === "restart")).toHaveLength(1);
    s.destroy();
  });

  it("destroy() mid-wait rejects the waiter and emits nothing", async () => {
    const { s, removed } = await setup();
    s.setHp(0);
    await settle();
    const p = s.restart();
    const failed = p.then(() => null, (e: Error) => e.message);
    s.destroy();
    expect(await failed).toMatch(/destroyed/);
    expect(removed).toEqual([]);
  });

  it("restart resets the phase, so a second death plays again", async () => {
    const { s, fake, removed } = await setup();
    s.setHp(0);
    await settle();
    fake.finishPartyDeath();
    await s.restart();
    s.setHp(0);
    await settle();
    expect(fake.calls.playPartyDeath).toHaveLength(2);
    fake.finishPartyDeath();
    expect(removed).toHaveLength(2);
    s.destroy();
  });

  it("a monster's death flow is unaffected (no party events)", async () => {
    const { s, fake, removed } = await setup();
    s.setHp(5);
    await settle();
    expect(removed).toEqual([]);
    expect(fake.calls.playPartyDeath).toHaveLength(0);
    s.destroy();
  });
});
