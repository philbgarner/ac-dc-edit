/** Level.maxStep: a floor too far up or down stops the party's own moves. The party starts on (2,2) facing north. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { PlacedObject } from "../model/types";
import { makeSession } from "./testing/fakeLive";
import type { LogLine, SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

async function setup(height: number, maxStep: number | undefined, objects: PlacedObject[] = []) {
  const lv = createLevel("A", 8, 8);
  lv.id = "A";
  lv.cells.solid.fill(0);
  lv.cells.floorH[1 * 8 + 2] = height; // the faced cell
  if (maxStep !== undefined) lv.maxStep = maxStep;
  lv.objects.push(...objects);
  const r = await makeSession({ levels: [lv], rng: () => 0.99 });
  await r.s.ready;
  const lines: LogLine[] = [];
  const events: SessionEvents["blocked"][] = [];
  r.s.on("log", (l) => lines.push(l));
  r.s.on("blocked", (e) => events.push(e));
  return { ...r, lines, events };
}
const goblin = (props: Record<string, unknown> = {}): PlacedObject =>
  ({ id: "g", kind: "monster", x: 2, z: 1, props: { type: "goblin", hitDice: "200", damage: "1", armourClass: 7, sightRange: 10, leash: 0, behaviour: "static", ...props } });

describe("max step", () => {
  it.each([[3, "It's too high to climb"], [-3, "It's too far down"]])("a floor %i steps away: blocked, no turn", async (h, text) => {
    const { s, lines, events } = await setup(h, 2);
    expect(await s.act("moveForward")).toBe(false);
    expect(s.getState()).toMatchObject({ turn: 0, x: 2, z: 2 });
    expect(events).toEqual([{ levelId: "A", turn: 0, id: "", name: "ledge", kind: "ledge", x: 2, z: 1, pushable: false, text }]);
    expect(lines.filter((l) => l.kind === "blocked").map((l) => l.text)).toEqual([text]);
    s.destroy();
  });

  it.each([[2, 2], [-2, 2], [60, undefined]])("a floor %i steps away with limit %s: walks on", async (h, max) => {
    const { s, events } = await setup(h, max);
    expect(await s.act("moveForward")).toBe(true);
    expect(s.getState()).toMatchObject({ x: 2, z: 1 });
    expect(events).toEqual([]);
    s.destroy();
  });

  it("strafing and backing up are stopped too", async () => {
    const { s, events } = await setup(3, 2);
    await s.act("turnRight"); // north is now to the left
    expect(await s.act("strafeLeft")).toBe(false);
    await s.act("turnRight"); // and now behind
    expect(await s.act("moveBackward")).toBe(false);
    expect(events.map((e) => e.kind)).toEqual(["ledge", "ledge"]);
    s.destroy();
  });

  it("doesn't shove furniture on the ledge", async () => {
    const crate: PlacedObject = { id: "c", kind: "decoration", x: 2, z: 1, props: { type: "crate", name: "Crate", blocksMove: false } };
    const { s, fake, events } = await setup(3, 2, [crate]);
    expect(await s.act("moveForward")).toBe(false);
    expect(events.map((e) => e.kind)).toEqual(["ledge"]);
    expect(fake).toBeDefined();
    await s.act("wait");
    s.destroy();
  });

  it("a hostile monster on the ledge is still attacked; a charmed one doesn't swap", async () => {
    const a = await setup(3, 2, [goblin()]);
    expect(await a.s.act("moveForward")).toBe(true);
    expect(a.events).toEqual([]);
    a.s.destroy();
    const b = await setup(3, 2, [goblin()]);
    b.s.patchMonster("g", { charmed: true });
    expect(await b.s.act("moveForward")).toBe(false);
    expect(b.events.map((e) => e.kind)).toEqual(["ledge"]);
    expect(b.s.getState()).toMatchObject({ x: 2, z: 2 });
    b.s.destroy();
  });
});
