/** NPC talks in a session: opening (interact, click, bump), the modal hold, choices, closing, moves and rests. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const npc = (id: string, x: number, z: number, dialogue: unknown, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "npc", x, z, props: { name: "Bob", movement: "stay", speed: 1, dialogue, ...props } });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "200", damage: "1", armourClass: 7, sightRange: 10, leash: 0, behaviour: "guard", ...props } });
const hello = [{ id: "l1", pages: "Hello there.\n\nNice day.", choices: [{ label: "Who are you?", token: { key: "met", op: "set", value: null }, goto: "l2" }, { label: "Bye", token: null, goto: null }] }, { id: "l2", pages: "I'm Bob." }];

function open(id: string): Level {
  const lv = createLevel(id, 8, 8);
  lv.id = id;
  lv.cells.solid.fill(0);
  return lv;
}

async function setup(objects: PlacedObject[], over: MakeSessionOptions = {}) {
  const a = open("A");
  a.objects.push(...objects);
  const r = await makeSession({ levels: [a, open("B")], rng: () => 0.99, party: { maxHp: 50, stats: { ac: 30 } }, ...over });
  await r.s.ready;
  const lines: string[] = [];
  r.s.on("log", (l) => lines.push(l.text));
  const order: string[] = [];
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => { out.push(e); order.push(k); });
    return out;
  };
  const click = async (cx: number, cz: number, entityId?: string) => {
    r.fake.pick = () => ({ cx, cz, ...(entityId ? { entityId } : {}) });
    r.s.clickAt(1, 1);
    await settle();
    await settle();
  };
  return { ...r, lines, on, order, click };
}

afterEach(() => { vi.useRealTimers(); });

describe("opening a talk", () => {
  it("interact on a faced NPC opens a talk (via interact) and takes no turn", async () => {
    const { s, on } = await setup([npc("n", 2, 1, hello)]);
    const talks = on("talk");
    expect(await s.act("interact")).toBe(true);
    expect(talks).toHaveLength(1);
    expect(talks[0]).toMatchObject({ npcId: "n", name: "Bob", lineId: "l1", pages: ["Hello there.", "Nice day."], via: "interact", x: 2, z: 1 });
    expect(talks[0].choices).toEqual([{ index: 0, label: "Who are you?" }, { index: 1, label: "Bye" }]);
    expect(s.getState().turn).toBe(0);
    expect(s.getState().talking).toBe(true);
    expect(s.getTalk()).toMatchObject({ npcId: "n", lineId: "l1" });
    s.destroy();
  });

  it("a click on another object on the NPC's cell (a lever) doesn't talk; a click on the bare floor there does", async () => {
    const { s, on, click } = await setup([npc("n", 2, 1, hello), trap("lv", "lever", 2, 1)]);
    const talks = on("talk");
    await click(2.5, 1.5, "lv");
    expect(talks).toHaveLength(0);
    await click(2.5, 1.5);
    expect(talks.map((t) => t.via)).toEqual(["click"]);
    s.destroy();
  });

  it("a click from 2 cells (via click) and walking into it (via bump) open it too", async () => {
    const a = await setup([npc("n", 2, 0, hello)]);
    const talks = a.on("talk");
    await a.click(2, 0, "n");
    expect(talks.map((t) => t.via)).toEqual(["click"]);
    expect(a.s.getState().turn).toBe(0);
    a.s.destroy();

    const b = await setup([npc("n", 2, 1, hello)]);
    const bumps = b.on("talk");
    expect(await b.s.act("moveForward")).toBe(true);
    expect(bumps.map((t) => t.via)).toEqual(["bump"]);
    expect(b.s.getState()).toMatchObject({ turn: 0, x: 2, z: 2 });
    b.s.destroy();
  });

  it("no matching line logs \"has nothing to say\" and emits no talk", async () => {
    const { s, on, lines } = await setup([npc("n", 2, 1, [{ pages: "Psst", condition: "secret" }])]);
    const talks = on("talk");
    expect(await s.act("interact")).toBe(true);
    expect(talks).toEqual([]);
    expect(lines).toContain("Bob has nothing to say.");
    s.destroy();
  });

  it("an NPC whose only line isn't on Start has nothing to say", async () => {
    const { s, on, lines } = await setup([npc("n", 2, 1, { lines: [{ id: "a", pages: "Psst", opening: false }] })]);
    const talks = on("talk");
    await s.act("interact");
    expect(talks).toEqual([]);
    expect(lines).toContain("Bob has nothing to say.");
    s.destroy();
  });

  it("a Once opening leads to its reply; the next talk never opens with the reply", async () => {
    const dialogue = { lines: [
      { id: "a", once: true, opening: true, pages: "Hi", choices: [{ label: "Go on", goto: "b" }] },
      { id: "b", opening: false, pages: "More" },
    ] };
    const { s, on, lines } = await setup([npc("n", 2, 1, dialogue)]);
    const talks = on("talk");
    await s.act("interact");
    s.answerTalk(0);
    s.endTalk();
    await s.act("interact");
    expect(talks.map((t) => t.lineId)).toEqual(["a", "b"]);
    expect(lines).toContain("Bob has nothing to say.");
    s.destroy();
  });

  it("in a fight a click logs \"Not now\" and a bump logs \"is in the way\"", async () => {
    const { s, on, lines, click } = await setup([npc("n", 2, 1, hello), goblin("g", 1, 2)]);
    const talks = on("talk");
    for (let i = 0; i < 3 && !s.getState().combat; i++) await s.act("wait");
    expect(s.getState().combat).toBe(true);
    await click(2, 1, "n");
    expect(lines).toContain("Not now: you're in a fight");
    await s.act("moveForward");
    expect(lines).toContain("Bob is in the way");
    expect(talks).toEqual([]);
    expect(s.getState()).toMatchObject({ x: 2, z: 2 });
    s.destroy();
  });
});

describe("while a talk is open", () => {
  it("actions are refused, the clock is stopped and idle ticks do nothing", async () => {
    vi.useFakeTimers();
    const { s } = await setup([npc("n", 2, 1, hello)], { mode: "realtime", tickMs: 50 });
    await s.act("interact");
    expect(await s.act("moveForward")).toBe(false);
    const turn = s.getState().turn;
    await vi.advanceTimersByTimeAsync(500);
    expect(s.getState().turn).toBe(turn);
    expect(s.getState()).toMatchObject({ x: 2, z: 2 });
    // Closing it lets the clock run again.
    s.endTalk();
    await vi.advanceTimersByTimeAsync(200);
    expect(s.getState().turn).toBeGreaterThan(turn);
    s.destroy();
  });

  it("interact on a rest point does nothing (no rest starts)", async () => {
    const { s, on, click } = await setup([trap("rp", "restPoint", 2, 1), npc("n", 4, 2, hello)], { party: { maxHp: 10, hp: 4, stats: { ac: 30 } } });
    const rests = on("rest");
    await click(4, 2, "n");
    expect(s.getState().talking).toBe(true);
    expect(await s.act("interact")).toBe(false);
    expect(rests).toEqual([]);
    s.destroy();
  });
});

describe("answering and closing", () => {
  it("a set-token choice emits talkchoice, tokenchange, then talk (jump) in that order; endTalk gives talkend(host)", async () => {
    const { s, on, order } = await setup([npc("n", 2, 1, hello)]);
    on("talk"); const choices = on("talkchoice"); on("tokenchange"); const ends = on("talkend");
    await s.act("interact");
    order.length = 0;
    expect(s.answerTalk(0)).toBe(true);
    expect(order).toEqual(["talkchoice", "tokenchange", "talk"]);
    expect(choices[0]).toMatchObject({ npcId: "n", lineId: "l1", index: 0, label: "Who are you?", token: { key: "met", op: "set", value: null }, goto: "l2" });
    expect(s.getState().tokens).toMatchObject({ met: true });
    expect(s.getTalk()).toMatchObject({ lineId: "l2", via: "jump", choices: [] });
    expect(s.answerTalk(0)).toBe(false); // no choices on this line
    expect(s.endTalk()).toBe(true);
    expect(ends[0]).toMatchObject({ npcId: "n", lineId: "l2", reason: "host" });
    expect(s.getState().talking).toBe(false);
    s.destroy();
  });

  it("an end choice closes with reason choice; with no talk answerTalk and endTalk give false; a non-integer throws", async () => {
    const { s, on } = await setup([npc("n", 2, 1, hello)]);
    const ends = on("talkend");
    await s.act("interact");
    expect(s.answerTalk(1)).toBe(true);
    expect(ends.map((e) => e.reason)).toEqual(["choice"]);
    expect(s.answerTalk(0)).toBe(false);
    expect(s.endTalk()).toBe(false);
    expect(() => s.answerTalk("1" as unknown as number)).toThrow(/answerTalk\(index\) needs an integer/);
    expect(() => s.answerTalk(1.5)).toThrow();
    s.destroy();
  });

  it("the next talk plays another line after a token change, and a once line doesn't repeat", async () => {
    const dialogue = [
      { id: "a", condition: "met", pages: "Again?" },
      { id: "b", once: true, pages: "First time", choices: [{ label: "Hi", token: { key: "met", op: "set" }, goto: null }] },
      { id: "c", pages: "Default" },
    ];
    const { s, on } = await setup([npc("n", 2, 1, dialogue), npc("m", 1, 2, [{ id: "x", once: true, pages: "Once" }, { id: "y", pages: "Later" }])]);
    const talks = on("talk");
    await s.act("interact");
    s.answerTalk(0);
    await s.act("interact");
    expect(talks.map((t) => t.lineId)).toEqual(["b", "a"]);
    s.endTalk();
    await s.act("turnLeft");
    await s.act("interact");
    s.endTalk();
    await s.act("interact");
    expect(talks.slice(2).map((t) => `${t.npcId}:${t.lineId}`)).toEqual(["m:x", "m:y"]);
    s.destroy();
  });

  it("the flow (object) form: a ≠ comparator and a NOT gate pick the line after setToken", async () => {
    const dialogue = {
      lines: [
        { id: "angry", when: "g", pages: "Go away." },
        { id: "calm", pages: "Welcome." },
      ],
      nodes: [
        { id: "mood", kind: "compare", key: "mood", op: "ne", value: "happy" },
        { id: "paid", kind: "compare", key: "paid", op: "set" },
        // NOT(paid): holds while paid isn't set. AND: mood isn't happy and not paid.
        { id: "np", kind: "not", inputs: ["paid"] },
        { id: "g", kind: "and", inputs: ["mood", "np"] },
      ],
    };
    const { s, on } = await setup([npc("n", 2, 1, dialogue)]);
    const talks = on("talk");
    await s.act("interact");
    s.endTalk();
    s.setToken("mood", "happy");
    await s.act("interact");
    s.endTalk();
    s.setToken("mood", "sour");
    await s.act("interact");
    s.endTalk();
    s.setToken("paid", true);
    await s.act("interact");
    expect(talks.map((t) => t.lineId)).toEqual(["angry", "calm", "angry", "calm"]);
    s.destroy();
  });

  it("teleport, restart and restoreCheckpoint close the talk (level, restart, checkpoint)", async () => {
    const { s, on } = await setup([npc("n", 2, 1, hello), trap("cp", "checkpoint", 2, 3)]);
    const ends = on("talkend");
    await s.act("wait");
    expect(s.getLastCheckpoint()).not.toBeNull();
    await s.act("interact");
    await s.teleport("B", 2, 2);
    await s.teleport("A", 2, 2);
    await s.act("interact");
    await s.restart();
    await s.act("interact");
    await s.restoreCheckpoint();
    expect(ends.map((e) => e.reason)).toEqual(["level", "restart", "checkpoint"]);
    expect(s.getState().talking).toBe(false);
    s.destroy();
  });
});

describe("NPC moves and rests", () => {
  it("an NPC step emits npcmove and not monstermove", async () => {
    const { s, on } = await setup([npc("n", 5, 5, [], { movement: "tether", leash: 2 })], { rng: () => 0 });
    const moves = on("npcmove"), monster = on("monstermove");
    await s.act("wait");
    expect(moves).toEqual([expect.objectContaining({ id: "n", fromX: 5, fromZ: 5, x: 5, z: 4 })]);
    expect(monster).toEqual([]);
    s.destroy();
  });

  it("clicking an NPC while resting ends the rest (reason talk) and opens the talk", async () => {
    const { s, on, click, lines } = await setup([trap("rp", "restPoint", 2, 1), npc("n", 4, 2, hello)], { party: { maxHp: 10, hp: 4, stats: { ac: 30 } } });
    const rests = on("rest"), talks = on("talk");
    await s.act("interact");
    expect(rests.map((r) => r.phase)).toEqual(["start"]);
    await click(4, 2, "n");
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "talk" });
    expect(lines.some((l) => l.startsWith("Your rest is interrupted"))).toBe(true);
    expect(talks.map((t) => t.via)).toEqual(["click"]);
    s.destroy();
  });
});

describe("quest tokens in the text", () => {
  const flow = [
    { id: "l1", pages: "Hello {name}.\n\n{gold >= 10 ? Rich, I see!}", choices: [{ label: "Pay {price} gold", token: { key: "paid", op: "set", value: null }, goto: "l2" }] },
    { id: "l2", pages: "{paid ? Thanks, {name}. : Hm.}" },
  ];
  it("are filled in as each line opens, after the choice's own token change", async () => {
    const { s, on, lines } = await setup([npc("n", 2, 1, flow)], { tokens: { name: "Mira", price: 5 } });
    const talks = on("talk");
    const chosen = on("talkchoice");
    await s.act("interact");
    expect(talks[0].pages).toEqual(["Hello Mira."]);
    expect(talks[0].choices).toEqual([{ index: 0, label: "Pay 5 gold" }]);
    expect(lines).toContain('Bob: "Hello Mira."');
    s.setToken("price", 6); // the open line stays as it was shown
    expect(s.getTalk()?.choices[0].label).toBe("Pay 5 gold");
    s.answerTalk(0);
    expect(chosen[0].label).toBe("Pay 5 gold");
    expect(talks[1].pages).toEqual(["Thanks, Mira."]);
    s.endTalk();
    s.setToken("gold", 10);
    await s.act("interact");
    expect(talks[2].pages).toEqual(["Hello Mira.", "Rich, I see!"]);
    s.destroy();
  });
});

describe("choice actions", () => {
  const shop = [
    { id: "l1", pages: "Welcome, {name}.", choices: [
      { label: "Show {name} your wares", action: "buy", token: { key: "met", op: "set", value: null }, goto: null },
      { label: "I have things to sell", action: "sell", goto: "l2" },
      { label: "Bye" },
    ] },
    { id: "l2", pages: "Let me see." },
  ];
  const start = async () => {
    const r = await setup([npc("n", 2, 1, shop)], { tokens: { name: "Mira" } });
    for (const k of ["talkchoice", "tokenchange", "talk", "talkend"] as const) r.on(k);
    const actions = r.on("talkaction");
    await r.s.act("interact");
    r.order.length = 0;
    return { ...r, actions };
  };

  it("comes last, once the talk has closed", async () => {
    const { s, order, actions } = await start();
    let talking: boolean | undefined;
    s.on("talkaction", () => { talking = s.getState().talking; });
    s.answerTalk(0);
    expect(order).toEqual(["talkchoice", "tokenchange", "talkend", "talkaction"]);
    expect(actions).toEqual([{ levelId: "A", turn: 0, action: "buy", npcId: "n", name: "Bob", lineId: "l1", index: 0, label: "Show Mira your wares" }]);
    expect(talking).toBe(false);
    s.destroy();
  });

  it("comes after the next line has opened, and names the line of the choice", async () => {
    const { s, order, actions } = await start();
    s.answerTalk(1);
    expect(order).toEqual(["talkchoice", "talk", "talkaction"]);
    expect(actions[0]).toMatchObject({ action: "sell", lineId: "l1", index: 1 });
    expect(s.getTalk()?.lineId).toBe("l2");
    s.destroy();
  });

  it("still comes when a handler closed the talk, not after destroy(), and never for a choice without one", async () => {
    const a = await start();
    a.s.answerTalk(2);
    expect(a.actions).toEqual([]);
    await a.s.act("interact");
    const off = a.s.on("talkchoice", () => a.s.endTalk());
    a.s.answerTalk(1);
    expect(a.actions).toHaveLength(1);
    expect(a.s.getTalk()).toBeNull();
    off();
    await a.s.act("interact");
    a.s.on("talkchoice", () => a.s.destroy());
    a.s.answerTalk(0);
    expect(a.actions).toHaveLength(1);
  });
});

describe("lines that follow each other without a choice", () => {
  const chain = { lines: [
    { id: "a", pages: "One", next: "b" },
    { id: "b", pages: "Two", opening: false, once: true, choices: [{ label: "Go on", goto: "c" }] },
    { id: "c", pages: "Three", opening: false },
  ] };
  it("continueTalk goes on to the next line, stops at choices, and closes after the last line", async () => {
    const { s, on, lines } = await setup([npc("n", 2, 1, chain)]);
    const talks = on("talk"), ends = on("talkend"), chosen = on("talkchoice");
    expect(s.continueTalk()).toBe(false);
    await s.act("interact");
    expect(talks[0]).toMatchObject({ lineId: "a", choices: [], continues: true });
    expect(s.continueTalk()).toBe(true);
    expect(talks[1]).toMatchObject({ lineId: "b", via: "jump", continues: false });
    expect(s.getTalk()).toMatchObject({ lineId: "b", continues: false });
    expect(lines).toContain('Bob: "Two"');
    expect(chosen).toEqual([]);
    expect(s.continueTalk()).toBe(false);
    expect(s.getTalk()!.lineId).toBe("b");
    s.answerTalk(0);
    expect(talks[2]).toMatchObject({ lineId: "c", continues: false });
    expect(s.continueTalk()).toBe(true);
    expect(ends).toMatchObject([{ lineId: "c", reason: "host" }]);
    expect(s.getState()).toMatchObject({ turn: 0, talking: false });
    s.destroy();
  });
  it("a next line that is missing ends the talk", async () => {
    const { s, on } = await setup([npc("n", 2, 1, { lines: [{ id: "a", pages: "One", next: "gone" }] })]);
    const talks = on("talk"), ends = on("talkend");
    await s.act("interact");
    expect(talks[0].continues).toBe(false);
    expect(s.continueTalk()).toBe(true);
    expect(ends).toHaveLength(1);
    s.destroy();
  });
});
