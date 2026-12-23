/** Quest token triggers in a session: when the check runs (setToken, a turn, a talk closing, arriving), loops, restart and checkpoints. */
import { describe, expect, it, vi } from "vitest";
import type { Level, Link, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const link = (from: string, to: string, event: Link["event"] = "any", action: Link["action"] = "activate"): Link =>
  ({ id: `${from}>${to}>${event}>${action}`, from, to, event, action });
const tick = () => Promise.resolve();
const door = () => trap("door", "door", 5, 5);
const blank = (props: Record<string, unknown> = {}) => trap("t", "tokenTrigger", 6, 6, { key: "gems", ...props });
const cond = (props: Record<string, unknown> = {}) => trap("t", "tokenTrigger", 6, 6, { condition: "gems>=3", ...props });
const setter = (id: string, x: number, z: number, props: Record<string, unknown> = {}) => trap(id, "questToken", x, z, { key: "gems", value: "1", ...props });
const opens = [link("t", "door", "any", "open")];
const onOff = [link("t", "door", "on", "open"), link("t", "door", "off", "close")];
/** An NPC east of the start: one line whose choices set gems, set it and go on, or just leave. */
const talker = (): PlacedObject => ({
  id: "n", kind: "npc", x: 2, z: 1, props: { name: "Bob", movement: "stay", speed: 1, dialogue: [
    { id: "l1", opening: true, pages: "Hello.", choices: [
      { label: "Take one", token: { key: "gems", op: "set", value: 1 }, goto: null },
      { label: "Take one, more?", token: { key: "gems", op: "set", value: 1 }, goto: "l2" },
    ] },
    { id: "l2", pages: "More?", choices: [{ label: "Give it back", token: { key: "gems", op: "clear", value: null }, goto: null }] },
  ] },
});

function level(id: string, objects: PlacedObject[] = [], links: Link[] = []): Level {
  const l = createLevel(id, 8, 8);
  l.id = id;
  l.cells.solid.fill(0);
  l.objects.push(...objects);
  l.links.push(...links);
  return l;
}

/** A session on level A (these objects) with an empty level B; `since()` lists what trigger "t" reported (the first arrival is over by then: see `count`). */
async function setup(objects: PlacedObject[], links: Link[], over: MakeSessionOptions = {}) {
  const r = await makeSession({ levels: [level("A", objects, links), level("B")], ...over });
  const went: string[] = [];
  const texts: string[] = [];
  r.s.on("sim", ({ event }) => { if (event.kind === "trigger" && event.sourceId === "t") went.push(event.event ?? "any"); });
  r.s.on("log", (l) => texts.push(l.text));
  await r.s.ready;
  await tick();
  const doorOpen = () => r.s.inspect().traps.find((t) => t.id === "door")!.door!.open;
  /** What "t" reported since the last call. */
  const since = () => went.splice(0);
  /** How often "t" has gone off on this level's simulator, the first arrival included. */
  const count = () => r.s.inspect().traps.find((t) => t.id === "t")!.state.activations;
  return { ...r, since, texts, doorOpen, count };
}

describe("setToken and turns", () => {
  it("setToken sets it off just after the call, opening a linked door", async () => {
    const { s, since, doorOpen } = await setup([blank(), door()], opens);
    s.setToken("gems", 1);
    expect(since()).toEqual([]);
    await tick();
    expect(since()).toEqual(["any"]);
    expect(doorOpen()).toBe(true);
    s.destroy();
  });

  it("several changes in one go are one firing; a change and back is none", async () => {
    const { s, since } = await setup([blank(), door()], opens);
    s.setToken("gems", 1);
    s.setToken("gems", 2);
    await tick();
    expect(since()).toEqual(["any"]);
    s.setToken("gems", 7);
    s.setToken("gems", 2);
    await tick();
    expect(since()).toEqual([]);
    s.destroy();
  });

  it("a condition follows its token: on opens, off closes", async () => {
    const { s, since, doorOpen } = await setup([cond(), door()], onOff);
    for (const [gems, events, open] of [[2, [], false], [3, ["on"], true], [2, ["off"], false]] as const) {
      s.setToken("gems", gems);
      await tick();
      expect(since(), String(gems)).toEqual(events);
      expect(doorOpen(), String(gems)).toBe(open);
    }
    s.destroy();
  });

  it("a token named __proto__ works", async () => {
    const { s, since } = await setup([blank({ key: "__proto__" }), door()], opens);
    s.setToken("__proto__", 1);
    await tick();
    expect(since()).toEqual(["any"]);
    s.destroy();
  });

  it("while paused it reports inspect with reason patch", async () => {
    const { s, since } = await setup([blank(), door()], opens);
    s.pause();
    s.setToken("gems", 1);
    const reasons: string[] = [];
    s.on("inspect", (e) => reasons.push(e.reason));
    await tick();
    expect(since()).toEqual(["any"]);
    expect(reasons).toEqual(["patch"]);
    s.destroy();
  });

  it("a setter stepped on sets it off in that turn, before turn-end work", async () => {
    const { s, since, doorOpen } = await setup([setter("q", 2, 1), blank(), door()], opens);
    const turns: number[] = [];
    s.on("sim", (e) => { if (e.event.sourceId === "t") turns.push(e.turn); });
    await s.act("moveForward");
    expect(s.getToken("gems")).toBe(1);
    expect(since()).toEqual(["any"]);
    expect(turns).toEqual([1]);
    expect(doorOpen()).toBe(true);
    s.destroy();
  });

  it("incrementing its own token goes off once, then logs the loop", async () => {
    const { s, since, texts } = await setup([blank(), setter("q", 6, 5, { op: "increment" })], [link("t", "q")]);
    s.setToken("gems", 1);
    await tick();
    await tick();
    expect(since()).toEqual(["any"]);
    expect(s.getToken("gems")).toBe(2);
    expect(texts.filter((t) => t.includes("token loop, stopped"))).toHaveLength(1);
    await s.act("wait");
    expect(since()).toEqual([]);
    s.destroy();
  });

  it("one token trigger sets another off through a setter", async () => {
    const next = trap("t2", "tokenTrigger", 7, 7, { key: "stage" });
    const { s, doorOpen } = await setup([blank(), setter("q", 6, 5, { key: "stage" }), next, door()], [link("t", "q"), link("t2", "door", "any", "open")]);
    s.setToken("gems", 1);
    await tick();
    expect(doorOpen()).toBe(true);
    s.destroy();
  });
});

describe("talks", () => {
  it("waits for the talk to close: by a choice, and by endTalk", async () => {
    const { s, since, doorOpen } = await setup([talker(), blank(), door()], opens);
    await s.act("interact");
    expect(s.answerTalk(1)).toBe(true); // sets gems, on to the next line
    await tick();
    expect(s.getToken("gems")).toBe(1);
    expect(since()).toEqual([]);
    expect(doorOpen()).toBe(false);
    s.endTalk();
    await tick();
    expect(since()).toEqual(["any"]);
    expect(doorOpen()).toBe(true);
    s.setToken("gems", undefined);
    await tick();
    since();
    await s.act("interact");
    s.answerTalk(0); // sets gems and closes
    await tick();
    expect(since()).toEqual(["any"]);
    s.destroy();
  });

  it("set and cleared during one talk: nothing", async () => {
    const { s, since } = await setup([talker(), blank(), door()], opens);
    await s.act("interact");
    s.answerTalk(1);
    s.answerTalk(0);
    await tick();
    expect(s.getTalk()).toBeNull();
    expect(s.getToken("gems")).toBeUndefined();
    expect(since()).toEqual([]);
    s.destroy();
  });
});

describe("arriving", () => {
  it("first arrival: any change compares with the starting tokens, a condition goes on if true", async () => {
    for (const [obj, links, start, now, events] of [
      [blank(), opens, { gems: 1 }, 1, []],
      [blank(), opens, { gems: 1 }, 2, ["any"]],
      [cond(), onOff, {}, 2, []],
      [cond(), onOff, {}, 3, ["on"]],
    ] as const) {
      const { s, since } = await setup([obj, door()], [...links], { tokens: { ...start }, start: { levelId: "B", x: 1, z: 1, facing: 0 } });
      s.setToken("gems", now);
      await tick();
      await s.teleport("A", 1, 1);
      expect(since(), `${obj.props.condition} ${now}`).toEqual(events);
      await s.act("wait");
      expect(since()).toEqual([]);
      s.destroy();
    }
  });

  it("return: any change goes off once if it differs from last seen, a condition on or off if it flipped", async () => {
    const away = async (s: Awaited<ReturnType<typeof setup>>["s"], gems: number) => {
      await s.teleport("B", 1, 1);
      s.setToken("gems", gems);
      await tick();
      await s.teleport("A", 1, 1);
    };
    const a = await setup([blank(), door()], opens);
    await away(a.s, 1);
    expect(a.since()).toEqual(["any"]);
    expect(a.doorOpen()).toBe(true);
    await away(a.s, 1);
    expect(a.since()).toEqual([]);
    a.s.destroy();
    const c = await setup([cond(), door()], onOff);
    for (const [gems, events] of [[2, []], [3, ["on"]], [4, []], [0, ["off"]]] as const) {
      await away(c.s, gems);
      expect(c.since(), String(gems)).toEqual(events);
    }
    c.s.destroy();
  });

  it("game load and restart: any change is silent, a condition the starting tokens meet goes on", async () => {
    const a = await setup([blank(), door()], opens, { tokens: { gems: 3 } });
    expect(a.count()).toBe(0);
    a.s.setToken("gems", 5);
    await tick();
    expect(a.since()).toEqual(["any"]);
    await a.s.restart();
    await tick();
    expect(a.since()).toEqual([]);
    expect(a.doorOpen()).toBe(false);
    a.s.destroy();
    const c = await setup([cond(), door()], onOff, { tokens: { gems: 3 } });
    expect(c.count()).toBe(1);
    expect(c.doorOpen()).toBe(true);
    c.s.setToken("gems", 0);
    await tick();
    expect(c.since()).toEqual(["off"]);
    await c.s.restart();
    await tick();
    expect(c.since()).toEqual(["on"]);
    expect(c.doorOpen()).toBe(true);
    c.s.destroy();
  });
});

describe("checkpoints", () => {
  const cp = () => trap("cp", "checkpoint", 1, 3, { range: 2 });

  it("a settled save restores silently; the changes after it are undone silently", async () => {
    for (const [obj, links, first] of [[blank(), opens, "any"], [cond(), onOff, "on"]] as const) {
      const { s, since } = await setup([cp(), obj, door()], [...links], { start: { levelId: "A", x: 1, z: 7, facing: 0 } });
      s.setToken("gems", 3);
      await tick();
      expect(since()).toEqual([first]);
      await s.teleport("A", 1, 1); // into the checkpoint's range
      await s.act("wait");
      const saved = s.getLastCheckpoint()!;
      expect(saved.tokens).toEqual({ gems: 3 });
      s.setToken("gems", 0);
      await tick();
      since();
      await s.restoreCheckpoint(JSON.parse(JSON.stringify(saved)));
      await tick();
      expect(s.getToken("gems")).toBe(3);
      expect(since()).toEqual([]);
      s.destroy();
    }
  });

  it("a change unsettled at save time (a talk open) goes off once after the restore", async () => {
    for (const [obj, links, event] of [[blank(), opens, "any"], [cond(), onOff, "on"]] as const) {
      const { s, since } = await setup([talker(), cp(), obj, door()], [...links]);
      await s.act("wait");
      const saved = structuredClone(s.getLastCheckpoint()!);
      saved.tokens = { gems: 3 }; // as saved mid-talk: the tokens are ahead of what the trigger last saw
      since();
      await s.restoreCheckpoint(saved);
      expect(since()).toEqual([event]);
      await s.act("wait");
      await tick();
      expect(since()).toEqual([]);
      await s.restoreCheckpoint(saved);
      expect(since()).toEqual([event]);
      s.destroy();
    }
  });

  it("a change on another level, saved before the party returns, goes off once on the return after a restore", async () => {
    const { s, since } = await setup([], [], { levels: [level("A", [blank(), door()], opens), level("B", [cp()])] });
    await s.teleport("B", 1, 7);
    s.setToken("gems", 1);
    await s.teleport("B", 1, 1);
    await s.act("wait");
    const saved = s.getLastCheckpoint()!;
    expect(Object.keys(saved.levels).sort()).toEqual(["A", "B"]);
    for (let i = 0; i < 2; i++) {
      await s.teleport("A", 1, 1);
      expect(since()).toEqual(["any"]);
      await s.teleport("B", 1, 7);
      await s.teleport("A", 1, 1);
      expect(since()).toEqual([]);
      await s.restoreCheckpoint(saved);
    }
    s.destroy();
  });

  it("a level not in the save is a first arrival again", async () => {
    const { s, since } = await setup([blank(), door()], opens, {
      levels: [level("A", [blank(), door()], opens), level("B", [cp()])], start: { levelId: "B", x: 1, z: 7, facing: 0 },
    });
    s.setToken("gems", 1);
    await s.teleport("B", 1, 1); // into the checkpoint's range
    await s.act("wait");
    const saved = s.getLastCheckpoint()!;
    expect(Object.keys(saved.levels)).toEqual(["B"]);
    await s.teleport("A", 1, 1);
    expect(since()).toEqual(["any"]);
    await s.restoreCheckpoint(saved);
    expect(since()).toEqual([]);
    await s.teleport("A", 1, 1);
    expect(since()).toEqual(["any"]);
    s.destroy();
  });
});

describe("robustness", () => {
  it("a handler answering each firing with a new value stops with the chain, and the next turn checks again", async () => {
    const { s, since } = await setup([blank()], []);
    let n = 10;
    s.on("sim", ({ event }) => { if (event.sourceId === "t") s.setToken("gems", ++n); });
    s.setToken("gems", 1);
    for (let i = 0; i < 20; i++) await tick();
    expect(since()).toEqual(["any"]);
    expect(n).toBe(12);
    await s.act("wait");
    expect(since()).toEqual(["any"]);
    s.destroy();
  });

  it("ready waits for the level an arrival trigger sends the party to", async () => {
    const tele = trap("tp", "teleport", 4, 4, { destination: { levelId: "B", x: 3, z: 3 } });
    // Level B takes a while to build, as a real one does.
    const engine = await import("../engine/liveLevel");
    const build = engine.createLiveLevel;
    const slow = vi.spyOn(engine, "createLiveLevel").mockImplementation(async (opts) => {
      if (opts.level.id === "B") await new Promise((r) => setTimeout(r, 20));
      return build(opts);
    });
    const { s } = await makeSession({ levels: [level("A", [cond(), tele], [link("t", "tp")]), level("B")], tokens: { gems: 3 } });
    await s.ready;
    slow.mockRestore();
    expect(s.getState().levelId).toBe("B");
    s.destroy();
  });
});
