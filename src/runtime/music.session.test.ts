/** The "music" event: what the party should hear, on every level and whenever it changes. */
import { describe, expect, it, vi } from "vitest";
import { layeredCue, loopCue } from "../audio/testing/studioCue";
import type { ProjectMusic } from "../model/music";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { load } from "./index";
import type { SessionEvents } from "./session";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}, area?: { x: number; z: number }[]): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, ...(area ? { area } : {}), props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const goblin = (props: Record<string, unknown> = {}): PlacedObject =>
  ({ id: "m", kind: "monster", x: 7, z: 1, props: { type: "goblin", hitDice: "20", damage: "1", armourClass: 7, sightRange: 1, leash: 0, behaviour: "guard", ...props } });

/** An open 8x8 level. Going north along x = 1: the room "1" is z 3 to 5, the Area trigger "2" z 2 to 4. */
function level(id: string, objects: PlacedObject[] = [], areaProps: Record<string, unknown> = {}): Level {
  const l = createLevel(id, 8, 8);
  l.id = id;
  l.cells.solid.fill(0);
  l.rooms = { 1: { id: 1, name: "Hall", type: "normal", color: "#000000", music: "1" } as never };
  for (const z of [3, 4, 5]) l.cells.roomId[z * 8 + 1] = 1;
  l.objects = [trap("area", "areaTrigger", 1, 2, { music: "2", ...areaProps }, [{ x: 1, z: 3 }, { x: 1, z: 4 }]), ...objects];
  return l;
}
const MUSIC: ProjectMusic = { cues: [{ cue: layeredCue("a"), battle: "s4" }, { cue: loopCue("b") }], defaultCue: "a" };
type Music = SessionEvents["music"];

async function setup(levels: Level[] = [level("A"), level("B")], music: ProjectMusic | undefined = MUSIC, start = { x: 1, z: 6 }) {
  const events: Music[] = [];
  const order: string[] = [];
  const made = await makeSession({
    levels, levelOrder: levels.map((l) => l.id), music, start, party: { maxHp: 40 }, rng: () => 0.5,
    onCreate(s) {
      s.on("music", (e) => { events.push(e); order.push("music"); });
      for (const type of ["levelchange", "turn", "encounter"] as const) s.on(type, () => { order.push(type); });
    },
  });
  const { s } = made;
  await s.ready;
  /** The events since the last call, short: level, piece, area, "!" in a fight, "R" when the game went back. */
  const news = () => events.splice(0).map((e) => `${e.levelId} ${e.cue} ${e.area}${e.battle ? " !" : ""}${e.restarted ? " R" : ""}`);
  const north = async (n = 1) => { for (let i = 0; i < n; i++) await s.act("moveForward"); };
  const fight = async () => { const { x, z } = s.getState(); s.patchMonster("m", { x: x + 1, z }); await s.act("wait"); };
  const win = async () => { s.dealDamage("m", 999); await s.act("wait"); };
  return { ...made, events, order, news, north, fight, win };
}

it("the first level, after its levelchange", async () => {
  const { s, events, order } = await setup();
  expect(events).toEqual([{ levelId: "A", turn: 0, cue: "a", name: "My music", stems: null, area: null, areas: [], battle: false, restarted: false }]);
  expect(order).toEqual(["levelchange", "music"]);
  s.destroy();
});

describe("walking", () => {
  it("the last area entered wins, and the one before comes back; nothing when nothing changed", async () => {
    const { s, events, order, news, north } = await setup();
    news();
    order.length = 0;
    await north(); // z 5: the room
    expect(order).toEqual(["turn", "music"]);
    await north(); // z 4: both
    expect(events[1].areas).toEqual(["2", "1"]);
    expect(news()).toEqual(["A a 1", "A a 2"]);
    await north(); // z 3: both still
    await s.act("wait");
    expect(news()).toEqual([]);
    await north(); // z 2: the trigger alone, which was winning
    expect(events[0].areas).toEqual(["2"]);
    expect(news()).toEqual(["A a 2"]);
    for (let i = 0; i < 2; i++) await s.act("moveBackward"); // the room again, now the later one
    expect(news()).toEqual(["A a 1"]);
    s.destroy();
  });

  it("a trigger that is off, used up or for monsters only counts too", async () => {
    for (const props of [{ startsEnabled: false }, { rearm: "once" }, { who: "monster" }]) {
      const { s, news, north } = await setup([level("A", [], props)]);
      await north(2);
      s.patchObject("area", { spent: true, disarmed: true });
      await s.act("moveBackward");
      news();
      await north();
      expect(news()).toEqual(["A a 2"]);
      s.destroy();
    }
  });

  it("an area the piece doesn't have is passed over; without a piece the last one counts", async () => {
    const odd = level("A", [], { music: "crypt" });
    const one = await setup([odd]);
    await one.north(2);
    expect(one.events[one.events.length - 1]).toMatchObject({ area: "1", areas: ["crypt", "1"] });
    one.s.destroy();
    const none = await setup([level("A")], { cues: MUSIC.cues });
    await none.north(2);
    expect(none.events[none.events.length - 1]).toMatchObject({ cue: null, name: "", area: "2", areas: ["2", "1"] });
    none.s.destroy();
  });

  it("a shove into an area tells it", async () => {
    const block = trap("blk", "fallingBlock", 4, 6, { damage: "1", saveVs: "none", rearm: "always", hidden: false });
    const l = level("A", [block]);
    l.cells.roomId.fill(1);
    l.cells.roomId[6 * 8 + 4] = 0;
    const { s, news } = await setup([l], MUSIC, { x: 4, z: 6 });
    expect(news()).toEqual(["A a null"]);
    s.fire("blk");
    await vi.waitFor(() => expect(s.getState()).not.toMatchObject({ x: 4, z: 6 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(news()).toEqual(["A a 1"]);
    s.destroy();
  });
});

describe("a fight", () => {
  it("starts and ends the battle, after encounter; areas change underneath", async () => {
    const { s, events, order, news, north, fight, win } = await setup([level("A", [goblin()])]);
    await north();
    news();
    order.length = 0;
    await fight();
    expect(order.slice(0, 3)).toEqual(["turn", "encounter", "music"]);
    expect(events[0]).toMatchObject({ area: "1", battle: true });
    expect(news()).toEqual(["A a 1 !"]);
    await win();
    expect(news()).toEqual(["A a 1"]);
    s.destroy();
  });

  it("left by a level change, it is one event, on the new level", async () => {
    const { s, news, fight } = await setup([level("A", [goblin()]), level("B")]);
    await fight();
    news();
    await s.teleport("B", 1, 5);
    expect(news()).toEqual(["B a 1"]);
    s.destroy();
  });

  it("lost, the battle ends with the party's death", async () => {
    const { s, news, fight } = await setup([level("A", [goblin()])]);
    await fight();
    news();
    s.dealDamage("party", 999);
    expect(news()).toEqual(["A a null"]);
    await s.respawn();
    expect(news()).toEqual(["A a null R"]);
    s.destroy();
  });
});

describe("levels and going back", () => {
  it("another piece, Silence, and no music at all", async () => {
    const [a, b, c] = [level("A"), level("B"), level("C")];
    b.music = "b";
    c.music = null;
    const { s, news } = await setup([a, b, c]);
    await s.teleport("B", 1, 5);
    await s.teleport("C", 7, 7);
    await s.teleport("C", 6, 6); // the same level, and nothing new
    expect(news()).toEqual(["A a null", "B b 1", "C null null"]);
    s.destroy();
    const seen: Music[] = [];
    const none = await makeSession({ levels: [level("A")], onCreate: (made) => { made.on("music", (e) => { seen.push(e); }); } });
    await none.s.ready;
    expect(seen).toEqual([expect.objectContaining({ cue: null, name: "", area: null })]);
    none.s.destroy();
  });

  it("restart, restore and respawn say so, and the areas count as entered anew", async () => {
    const { s, news, north, events } = await setup([level("A", [trap("cp", "checkpoint", 1, 4, { range: 0 })])]);
    await north(2);
    const saved = s.getLastCheckpoint()!;
    expect(saved).toBeTruthy();
    await north(2);
    await s.act("moveBackward"); // the room is the later one now
    news();
    await s.restoreCheckpoint();
    expect(events[0].areas).toEqual(["2", "1"]);
    expect(news()).toEqual(["A a 2 R"]);
    await s.act("wait");
    expect(news()).toEqual([]);
    s.dealDamage("party", 999);
    expect(await s.respawn()).toBe("checkpoint");
    expect(news()).toEqual(["A a 2 R"]);
    await s.restart();
    expect(news()).toEqual(["A a null R"]);
    s.destroy();
  });
});

it("load() refuses bad music options", async () => {
  const container = {} as HTMLElement;
  await expect(load({} as never, { container, music: 1 as never })).rejects.toThrow("Roguelike.load: music must be true or false (got number)");
  for (const bad of ["1", NaN, null]) await expect(load({} as never, { container, musicVolume: bad as never })).rejects.toThrow(/musicVolume must be a number from 0 to 1/);
});

it("says what a level plays of its piece, and goes by the areas of the whole piece", async () => {
  const picked = { ...level("A"), musicPick: { cue: "a", stems: ["a2", "gone"] } };
  const { s, events, north } = await setup([picked]);
  await north(3);
  expect(events.map((e) => [e.cue, e.stems, e.area])).toContainEqual(["a", ["a2"], "1"]);
  s.destroy();
});

describe("areas with a condition", () => {
  const WHEN: ProjectMusic = { cues: [{ cue: layeredCue("a"), when: [{ area: "3", hp: 0.25 }, { area: "4", tokens: "tide=high" }] }], defaultCue: "a" };
  const settled = () => new Promise((r) => setTimeout(r, 0));

  it("low HP: on when hurt, off when healed or dead, without a turn", async () => {
    const { s, events } = await setup([level("A")], WHEN);
    const areas = async () => { await settled(); return events.splice(0).map((e) => e.areas); };
    await areas();
    s.setHp(11);
    expect(await areas()).toEqual([]);
    s.setHp(10);
    expect(await areas()).toEqual([["3"]]);
    s.setHp(4);
    expect(await areas()).toEqual([]);
    s.setHp(40);
    expect(await areas()).toEqual([[]]);
    s.setHp(5);
    await areas();
    s.dealDamage("party", 999);
    expect(await areas()).toEqual([[]]);
    await s.restart();
    await settled();
    expect(events.map((e) => [e.areas, e.restarted])).toEqual([[[], true]]);
    s.destroy();
  });

  it("a token the game sets, on top of the areas the party is in", async () => {
    const { s, events, north } = await setup([level("A")], WHEN);
    await north();
    s.setToken("tide", "high");
    await settled();
    expect(events[events.length - 1]).toMatchObject({ area: "4", areas: ["4", "1"] });
    s.setToken("tide", "falling");
    await settled();
    expect(events[events.length - 1].areas).toEqual(["1"]);
    s.destroy();
  });

  const sea = () => trap("sea", "sea", 0, 0, { tide: true, height: -1, lowHeight: -9, lowTurns: 3, risingTurns: 1, highTurns: 2, fallingTurns: 1 });
  it.each([["on its own level", "A"], ["on another level", "B"]])("the tide, %s", async (_, where) => {
    const { s, events } = await setup([level("A", [sea()]), level("B")], WHEN);
    if (where === "B") await s.teleport("B", 6, 6);
    events.length = 0;
    const heard: [number, string[]][] = [];
    s.on("music", (e) => { heard.push([e.turn, e.areas]); });
    const from = s.getState().turn;
    for (let i = from; i < 11; i++) { await s.act("wait"); await settled(); }
    expect(heard).toEqual([[4, ["4"]], [6, []], [11, ["4"]]]);
    s.destroy();
  });

  it("the host's own sea takes over from the tide, here and from afar", async () => {
    const { s, events } = await setup([level("A", [sea()]), level("B")], WHEN);
    s.setSea({ height: -9 });
    await s.teleport("B", 6, 6);
    for (let i = 0; i < 5; i++) await s.act("wait");
    expect(events.flatMap((e) => e.areas)).toEqual([]);
    s.setToken("tide", "high");
    await settled();
    expect(events[events.length - 1].areas).toEqual(["4"]);
    s.destroy();
  });
});
