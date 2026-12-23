/**
 * Single-player bump combat in a session: walking into,
 * interacting with or clicking a monster beside the party attacks it; peaceful ones are in the way,
 * charmed ones swap places, dormant ones and dying corpses block. The fake live level stands in for
 * atomic-core (the party starts on (2,2) facing north, so (2,1) is the faced cell).
 */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const open = (): Level => {
  const lv = createLevel("A", 8, 8);
  lv.id = "A";
  lv.cells.solid.fill(0);
  return lv;
};
/** A static, hostile goblin by default: it can be hurt but never engages, so each attack is exactly one turn. */
const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "200", damage: "1", armourClass: 7, sightRange: 10, leash: 0, behaviour: "static", ...props } });
const slice = { type: "slice", durationMs: 1000, params: { angle: 30, gap: 6, edgeColour: "#ffffff" } };

async function setup(objects: PlacedObject[], over: MakeSessionOptions = {}) {
  const lv = open();
  lv.objects.push(...objects);
  const r = await makeSession({ levels: [lv], rng: () => 0.99, ...over });
  await r.s.ready;
  const lines: string[] = [];
  r.s.on("log", (l) => lines.push(l.text));
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => out.push(e));
    return out;
  };
  const click = async (cx: number, cz: number, entityId?: string) => {
    r.fake.pick = () => ({ cx, cz, ...(entityId ? { entityId } : {}) });
    const hit = r.s.clickAt(1, 1);
    await settle();
    await settle();
    return hit;
  };
  return { ...r, lines, on, click };
}

describe("bump combat", () => {
  it("moving into a hostile monster attacks it: one turn, the party stays put, act resolves true", async () => {
    const { s, fake, on } = await setup([goblin("g", 2, 1)]);
    const swings = on("combat");
    const hurts = on("monster");
    expect(await s.act("moveForward")).toBe(true);
    expect(s.getState().turn).toBe(1);
    expect(fake.player()).toMatchObject({ x: 2, z: 1 + 1 });
    expect(swings).toMatchObject([{ by: "party", target: "g", hit: true }]);
    expect(hurts).toMatchObject([{ id: "g", dead: false }]);
    expect(hurts[0]!.text).toMatch(/^You hit the goblin for \d+ \(20 vs 12\)/);
    s.destroy();
  });

  it("a strafe or backstep into one turns the party to face it and attacks, as one turn", async () => {
    const { s, on } = await setup([goblin("e", 3, 2), goblin("s", 2, 3)]);
    const swings = on("combat");
    expect(await s.act("strafeRight")).toBe(true);
    expect(s.getState()).toMatchObject({ x: 2, z: 2, facing: 1, turn: 1 });
    expect(await s.act("moveBackward")).toBe(true); // facing east, backing west: empty, so a step
    expect(s.getState()).toMatchObject({ x: 1, z: 2, turn: 2 });
    expect(swings.map((e) => e.target)).toEqual(["e"]);
    s.destroy();
  });

  it("moving into a peaceful monster is blocked: \"The goblin is in the way\", no turn, false", async () => {
    const { s, lines, on } = await setup([goblin("g", 2, 1, { hostile: false }), goblin("n", 2, 3, { hostile: false, name: "Grak" })]);
    const swings = on("combat");
    expect(await s.act("moveForward")).toBe(false);
    expect(lines).toContain("The goblin is in the way");
    expect(await s.act("moveBackward")).toBe(false);
    expect(lines).toContain("Grak is in the way");
    expect(s.getState()).toMatchObject({ x: 2, z: 2, turn: 0 });
    expect(swings).toEqual([]);
    expect(s.inspect().monsters.every((m) => !m.state.hostile)).toBe(true);
    s.destroy();
  });

  it("a charmed monster swaps places when walked into", async () => {
    const { s, fake, on } = await setup([goblin("g", 2, 1, { behaviour: "guard" })]);
    s.patchMonster("g", { charmed: true });
    const swings = on("combat");
    expect(await s.act("moveForward")).toBe(true);
    expect(fake.player()).toMatchObject({ x: 2, z: 1 });
    expect(s.inspect().monsters[0]!.state).toMatchObject({ x: 2, z: 2, charmed: true });
    expect(swings).toEqual([]);
    s.destroy();
  });

  it("an inert dormant monster and a dying corpse block, with no turn", async () => {
    const { s, lines } = await setup([goblin("d", 2, 1, { dormant: "inert" }), goblin("c", 2, 3, { deathEffect: slice, hitDice: "1" })]);
    expect(await s.act("moveForward")).toBe(false);
    s.patchMonster("c", { hp: 0 }); // its slice death holds the cell while it plays
    expect(s.inspect().monsters.find((m) => m.id === "c")!.state.dead).toBe(true);
    expect(await s.act("moveBackward")).toBe(false);
    expect(s.getState()).toMatchObject({ x: 2, z: 2, turn: 0 });
    expect(lines.filter((l) => /is in the way/.test(l))).toHaveLength(2);
    expect(lines.some((l) => /You (hit|miss)/.test(l))).toBe(false);
    s.destroy();
  });

  it("interact on a faced monster attacks it, a peaceful one too (it turns hostile); a turn passes", async () => {
    const { s, on } = await setup([goblin("g", 2, 1, { hostile: false })]);
    const swings = on("combat");
    expect(await s.act("interact")).toBe(true);
    expect(s.getState().turn).toBe(1);
    expect(swings).toMatchObject([{ by: "party", target: "g" }]);
    expect(s.inspect().monsters[0]!.state.hostile).toBe(true);
    s.destroy();
  });

  it("a click on a monster beside the party turns to it and attacks; a farther one is too far", async () => {
    const { s, lines, on, click } = await setup([goblin("w", 1, 2, { hostile: false }), goblin("far", 2, 0), goblin("diag", 3, 1)]);
    const swings = on("combat");
    expect(await click(1, 2, "w")).toBe(true);
    expect(s.getState()).toMatchObject({ x: 2, z: 2, facing: 3, turn: 1 });
    expect(swings).toMatchObject([{ by: "party", target: "w" }]);
    expect(s.inspect().monsters.find((m) => m.id === "w")!.state.hostile).toBe(true);
    await click(2, 0, "far");
    await click(3, 1, "diag");
    expect(lines.filter((l) => l === "Too far to attack")).toHaveLength(2);
    expect(s.getState().turn).toBe(1);
    expect(swings).toHaveLength(1);
    s.destroy();
  });

  it("paused, a click on a monster beside the party inspects it", async () => {
    const { s, on, click } = await setup([goblin("g", 2, 1)]);
    const inspects = on("inspect");
    s.pause();
    await click(2, 1, "g");
    expect(inspects.some((e) => e.reason === "click" && e.id === "g")).toBe(true);
    expect(s.getState().turn).toBe(0);
    s.destroy();
  });

  it("a kill ends the encounter", async () => {
    const { s, on } = await setup([goblin("g", 2, 1, { behaviour: "guard", hitDice: "1" })], { party: { maxHp: 50, stats: { ac: 30, damageDie: 6 } } });
    const encounters = on("encounter");
    for (let i = 0; i < 3 && !s.getState().combat; i++) await s.act("wait");
    expect(s.getState().combat).toBe(true);
    expect(await s.act("moveForward")).toBe(true);
    expect(s.inspect().monsters[0]!.state.dead).toBe(true);
    expect(s.getState().combat).toBe(false);
    expect(encounters[encounters.length - 1]!.state).toBe("end");
    s.destroy();
  });

  it("a miss floats \"Miss\" over the monster, a hit its damage", async () => {
    const miss = await setup([goblin("g", 2, 1)], { rng: () => 0 });
    await miss.s.act("moveForward");
    expect(miss.fake.calls.showFloatingText.filter((c) => c[0] === "g").map((c) => c[1])).toEqual(["Miss"]);
    miss.s.destroy();
    const hit = await setup([goblin("g", 2, 1)]);
    const hurts = hit.on("monster");
    await hit.s.act("moveForward");
    expect(hit.fake.calls.showFloatingText.filter((c) => c[0] === "g").map((c) => c[1])).toEqual([String(hurts[0]!.lost)]);
    hit.s.destroy();
  });

  it("the removed combat actions fail loudly: act, step and a keys map naming one throw", async () => {
    const { s } = await setup([goblin("g", 2, 1)]);
    expect(() => s.act("combat1" as never)).toThrow(/^Roguelike: unknown action "combat1"/);
    expect(() => s.step("combatMenu" as never)).toThrow(/unknown action "combatMenu"/);
    s.destroy();
    await expect(makeSession({ levels: [open()], keys: { combatCancel: ["Backspace"] } as never })).rejects.toThrow(/unknown action "combatCancel" in keys/);
  });
});
