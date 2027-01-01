import { createEngine, type Cue, type Engine } from "undersong";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asContext, FakeContext, FakeNode, settle } from "../audio/testing/fakeAudio";
import { layeredCue, loopCue } from "../audio/testing/studioCue";
import { heardStems, type MusicCue } from "../model/music";
import { createMusicPlayer, MUSIC_FADE, musicEvents, type MusicTarget } from "./musicPlayer";

/** `areas`: "2+1" is in both, 2 entered last. */
const at = (cue: string | null, areas: string | null = null, battle = false, restarted = false): MusicTarget => ({ cue, areas: areas?.split("+") ?? [], battle, restarted });
const latched = (cue: Cue): Cue => ({ ...cue, rules: [...cue.rules, { ...cue.rules[0], id: "latch", target: "gate", off: undefined }] });

/** A player on fake engines, that write down what they are told. */
function setup(pieces: MusicCue[] = [{ cue: layeredCue("a"), battle: "s4" }, { cue: loopCue("b"), battle: "s4" }, { cue: layeredCue("plain") }, { cue: layeredCue("alone"), battle: "s4", battleAlone: true }, { cue: latched(layeredCue("latch")) }], lost: string[] = []) {
  const ctx = new FakeContext();
  ctx.state = "running";
  const engines: { log: string[]; reset: ReturnType<typeof vi.fn>; gain: FakeNode; disposed: boolean; audio: string[] }[] = [];
  let gate: Promise<void> = Promise.resolve();
  const bytes = vi.fn(async (name: string) => {
    await gate;
    if (lost.includes(name)) throw new Error("404");
    return new Uint8Array([1]).buffer;
  });
  const onMissing = vi.fn();
  const output = new FakeNode("bus");
  const player = createMusicPlayer({
    context: asContext(ctx), output: output as unknown as AudioNode, bytes, onMissing,
    cue: (id) => pieces.find((m) => m.cue.id === id),
    createEngine: ((o: { destination: unknown }) => {
      const e = { log: [] as string[], reset: vi.fn(), gain: o.destination as FakeNode, disposed: false, audio: [] as string[] };
      engines.push(e);
      return {
        setCue: (c: Cue) => { e.log.push(`cue ${c.id}`); }, setAudio: async (name: string) => { e.audio.push(name); }, removeAudio: (name: string) => { e.audio.splice(e.audio.indexOf(name), 1); },
        start: () => { e.log.push("start"); }, reset: e.reset, dispose: () => { e.disposed = true; },
        send: (on: string, id: string) => { e.log.push(id ? `${on} ${id}` : on); },
      } as unknown as Engine;
    }) as unknown as typeof createEngine,
  });
  /** Hold the loading back until the returned function is called. */
  const hold = () => { let open!: () => void; gate = new Promise((r) => { open = r; }); return open; };
  /** Play these one by one; what the newest engine was sent since. */
  const sent = async (...targets: MusicTarget[]) => {
    const e = engines.slice(-1)[0];
    const from = e.log.length;
    for (const t of targets) { player.play(t); await settle(); }
    return e.log.slice(from);
  };
  return { ctx, engines, bytes, onMissing, output, player, hold, sent };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("within a piece, every area is held, and a new one is sent first", () => {
  it.each([
    ["enter A", [at("a")], at("a", "1"), ["enter 1"]],
    ["enter B over A", [at("a", "1")], at("a", "2+1"), ["enter 2"]],
    ["leave B, still in A", [at("a", "1"), at("a", "2+1")], at("a", "1"), ["leave 2"]],
    ["from A straight to B", [at("a", "1")], at("a", "2"), ["enter 2", "leave 1"]],
    ["A comes to lie on top", [at("a", "2+1")], at("a", "1+2"), ["leave 1", "enter 1"]],
    ["leave A", [at("a", "1")], at("a"), ["leave 1"]],
    ["leave A, still in B", [at("a", "2+1")], at("a", "2"), ["leave 1"]],
    ["a fight starts in A", [at("a", "1")], at("a", "1", true), ["battle"]],
    ["a fight that replaces the areas", [at("alone", "2+1")], at("alone", "2+1", true), ["battle", "leave 1", "leave 2"]],
    ["and its end", [at("alone", "2+1", true)], at("alone", "2+1"), ["enter 1", "enter 2", "battleend"]],
    ["from A to B during the fight", [at("a", "1", true)], at("a", "2", true), ["enter 2", "leave 1"]],
    ["the fight ends in B", [at("a", "2", true)], at("a", "2"), ["battleend"]],
    ["a fight without battle music", [at("plain", "1")], at("plain", "1", true), []],
    ["an area the piece doesn't have", [at("a", "1")], at("a", "crypt"), ["leave 1"]],
  ] as [string, MusicTarget[], MusicTarget, string[]][])("%s", async (_name, before, then, expected) => {
    const { player, sent, engines } = setup();
    for (const t of before) { player.play(t); await settle(); }
    expect(await sent(then)).toEqual(expected);
    expect(engines).toHaveLength(1);
    expect(engines[0].reset).not.toHaveBeenCalled();
  });
});

describe("from level to level", () => {
  it("the same piece carries on, and so does a restart", async () => {
    const { player, sent, engines } = setup();
    player.play(at("a", "1", true));
    await settle();
    expect(await sent(at("a", "2", false, true))).toEqual(["enter 2", "leave 1", "battleend"]);
    expect(engines).toHaveLength(1);
  });

  it("the first piece starts at full volume, already in the right state", async () => {
    const { ctx, player, engines, output } = setup();
    player.play(at("a", "2"));
    await settle();
    expect(engines[0].log).toEqual(["cue a", "enter 2", "start"]);
    expect(engines[0].gain.gain.calls).toEqual([]);
    // Through the two filters that muffle it under water, whatever plays.
    const [filter, steeper] = ctx.nodes.filter((n) => n.kind === "filter");
    expect([engines[0].gain.to, filter.to, steeper.to]).toEqual([[filter], [steeper], [output]]);
    player.setUnder(true);
    expect(filter.detune.value).toBeLessThan(0);
    player.setUnder(false);
    expect(filter.detune.value).toBe(0);
    expect(engines[0].audio).toEqual(["pad.ogg", "a1.ogg", "a2.ogg", "a3.ogg", "a4.ogg"]);
  });

  it("another piece fades in over 2 s while the old one fades out, and is then dropped", async () => {
    const { player, ctx, engines } = setup();
    player.play(at("a"));
    await settle();
    ctx.currentTime = 10;
    player.play(at("b", "3"));
    await settle();
    expect(engines[1].log).toEqual(["cue b", "enter 3", "start"]);
    expect(engines[1].gain.gain.calls).toEqual([["setValueAtTime", 0, 10], ["linearRampToValueAtTime", 1, 12]]);
    expect(engines[0].gain.gain.calls).toEqual([["cancelScheduledValues", 10], ["setValueAtTime", 1, 10], ["linearRampToValueAtTime", 0, 12]]);
    // The tab is hidden: the context's clock stands still, so the fade isn't over.
    await vi.advanceTimersByTimeAsync(MUSIC_FADE * 1000 + 50);
    expect(engines[0].disposed).toBe(false);
    ctx.currentTime = 12;
    await vi.advanceTimersByTimeAsync(MUSIC_FADE * 1000 + 50);
    expect(engines.map((e) => e.disposed)).toEqual([true, false]);
  });

  it("a piece left in the middle of its fade in goes on from there", async () => {
    const { player, ctx, engines } = setup();
    player.play(at("a"));
    await settle();
    player.play(at("b"));
    await settle();
    ctx.currentTime = 0.5;
    player.play(at(null));
    expect(engines[1].gain.gain.calls).toContainEqual(["setValueAtTime", 0.25, 0.5]);
  });

  it("silence and stop() fade out; the same piece then loads anew", async () => {
    for (const quiet of ["target", "stop"]) {
      const { player, engines, bytes } = setup();
      player.play(at("a"));
      await settle();
      if (quiet === "stop") player.stop();
      else player.play(at(null));
      expect(engines[0].gain.gain.calls.slice(-1)[0]).toEqual(["linearRampToValueAtTime", 0, 2]);
      const loads = bytes.mock.calls.length;
      player.play(at("a"));
      await settle();
      expect(engines).toHaveLength(2);
      expect(bytes.mock.calls.length).toBe(loads * 2);
    }
  });

  it("going back gets a fresh copy of a piece with a state that can't be ended, also when more events follow at once", async () => {
    const { player, engines } = setup();
    player.play(at("latch", "gate"));
    await settle();
    player.play(at("latch", "1"));
    await settle();
    expect(engines).toHaveLength(1);
    player.play(at("latch", null, false, true));
    player.play(at("latch", "2"));
    await settle();
    expect(engines).toHaveLength(2);
    expect(engines[1].log).toEqual(["cue latch", "enter 2", "start"]);
  });
});

describe("loading", () => {
  it("overtaken by another piece, only that one plays", async () => {
    const { player, hold, engines } = setup();
    const open = hold();
    player.play(at("a"));
    player.play(at("b"));
    open();
    await settle();
    expect(engines.filter((e) => e.log.includes("start")).map((e) => e.log[0])).toEqual(["cue b"]);
  });
  it("overtaken by the same piece, it loads once and starts in the newest state", async () => {
    const { player, hold, engines, bytes } = setup();
    const open = hold();
    player.play(at("a", "1"));
    player.play(at("a", "2", true));
    open();
    await settle();
    expect(engines.map((e) => e.log)).toEqual([["cue a", "battle", "enter 2", "start"]]);
    expect(bytes).toHaveBeenCalledTimes(5);
  });
  it("back to the piece that plays: the other one is given up", async () => {
    const { player, hold, engines } = setup();
    player.play(at("a"));
    await settle();
    const open = hold();
    player.play(at("b"));
    player.play(at("a", "1"));
    open();
    await settle();
    expect(engines).toHaveLength(1);
    expect(engines[0].log.slice(-1)[0]).toBe("enter 1");
    expect(engines[0].gain.gain.calls).toEqual([]);
  });
  it("a missing stem is silent and reported once; without any stem there is no music", async () => {
    const some = setup(undefined, ["a1.ogg"]);
    some.player.play(at("a"));
    await settle();
    expect(some.engines[0].audio).toEqual(["pad.ogg", "a2.ogg", "a3.ogg", "a4.ogg"]);
    some.player.play(at(null));
    some.player.play(at("a"));
    await settle();
    expect(some.onMissing.mock.calls).toEqual([["a1.ogg"]]);

    const none = setup([{ cue: layeredCue("a") }], ["pad.ogg", "a1.ogg", "a2.ogg", "a3.ogg", "a4.ogg"]);
    none.player.play(at("a"));
    await settle();
    expect(none.engines).toHaveLength(0);
    expect(none.onMissing).toHaveBeenCalledTimes(5);
  });
  it("doesn't start before the context runs, and never resumes it", async () => {
    const { player, ctx, engines } = setup();
    ctx.state = "suspended";
    const resume = vi.spyOn(ctx, "resume");
    player.play(at("a", "1"));
    await settle();
    expect(engines[0].log).toEqual(["cue a", "enter 1"]);
    expect(resume).not.toHaveBeenCalled();
    ctx.state = "running";
    ctx.dispatchEvent(new Event("statechange"));
    ctx.dispatchEvent(new Event("statechange"));
    expect(engines[0].log).toEqual(["cue a", "enter 1", "start"]);
  });
  it("a piece that was never heard goes at once, and the next one starts at full volume", async () => {
    const { player, ctx, engines } = setup();
    ctx.state = "suspended";
    player.play(at("a"));
    await settle();
    player.play(at("b"));
    await settle();
    expect(engines[0].disposed).toBe(true);
    expect(engines[1].gain.gain.calls).toEqual([]);
  });
});

it("dispose: while loading, while playing and while fading; later calls do nothing", async () => {
  const loading = setup();
  const open = loading.hold();
  loading.player.play(at("a"));
  loading.player.dispose();
  open();
  await settle();
  expect(loading.engines).toHaveLength(0);

  const { player, engines, ctx } = setup();
  player.play(at("a"));
  await settle();
  player.play(at("b"));
  await settle();
  player.dispose();
  expect(engines.map((e) => e.disposed)).toEqual([true, true]);
  expect(vi.getTimerCount()).toBe(0);
  player.play(at("a"));
  await settle();
  expect(engines).toHaveLength(2);
  expect(ctx.state).toBe("running");
});

it("musicEvents only moves what lies wrong", () => {
  const held = (...areas: string[]) => ({ areas, battle: false });
  expect(musicEvents(held("a", "b", "c"), held("a", "c", "b"))).toEqual([["leave", "b"], ["enter", "b"]]);
  expect(musicEvents(held("a", "b"), held("a", "b"))).toEqual([]);
  expect(musicEvents(held("a"), held("b", "a"))).toEqual([["enter", "b"], ["leave", "a"], ["enter", "a"]]);
});

it("with the real engine, layers add up, and heardStems says the same", async () => {
  class Decoded { duration = 4; sampleRate = 48000; length = 4 * 48000; numberOfChannels = 1; }
  vi.stubGlobal("AudioBuffer", Decoded);
  try {
    const ctx = new FakeContext();
    ctx.state = "running";
    vi.spyOn(ctx, "decodeAudioData").mockImplementation(async () => new Decoded() as never);
    let engine!: Engine;
    const pieces = new Map<string, MusicCue>([["a", { cue: layeredCue("a"), battle: "s4" }], ["loops", { cue: loopCue("loops"), battle: "s4" }], ["alone", { cue: layeredCue("alone"), battle: "s4", battleAlone: true }]]);
    const player = createMusicPlayer({
      context: asContext(ctx), output: ctx.destination as unknown as AudioNode, bytes: async () => new ArrayBuffer(1),
      cue: (id) => pieces.get(id), createEngine: (o) => (engine = createEngine(o)),
    });
    const nextBar = async (t: MusicTarget) => {
      player.play(t);
      await settle();
      ctx.currentTime += 3;
      const { stems, section } = engine.snapshot();
      const piece = pieces.get(t.cue!)!;
      const sectionOf = (id: string) => piece.cue.stems.find((k) => k.id === id)!.section;
      const heard = [...stems].filter(([id, s]) => s.value > 0 && (sectionOf(id) ?? section) === section).map(([id]) => id);
      expect([...heardStems(piece, t).keys()]).toEqual(heard);
      return heard;
    };
    expect(await nextBar(at("a", "1"))).toEqual(["pad", "a1"]);
    expect(await nextBar(at("a", "2+1"))).toEqual(["pad", "a1", "a2"]);
    expect(await nextBar(at("a", "2+1", true))).toEqual(["pad", "a1", "a2", "a4"]);
    expect(await nextBar(at("a", "2"))).toEqual(["pad", "a2"]);
    expect(await nextBar(at("a"))).toEqual(["pad"]);
    expect(await nextBar(at("alone", "2+1", true))).toEqual(["pad", "a4"]);
    expect(await nextBar(at("alone", "2+1"))).toEqual(["pad", "a1", "a2"]);
    // Whole loops take turns: the last area entered, and the fight over all, also over an area entered during it.
    expect(await nextBar(at("loops", "2+1"))).toEqual(["l2"]);
    expect(await nextBar(at("loops", "1+2"))).toEqual(["l1"]);
    expect(await nextBar(at("loops", "1+2", true))).toEqual(["l4"]);
    expect(await nextBar(at("loops", "3+1+2", true))).toEqual(["l4"]);
    expect(await nextBar(at("loops", "2"))).toEqual(["l2"]);
    player.dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("other stems of the same piece", () => {
  const only = (stems: string[] | null, areas: string | null = null): MusicTarget => ({ ...at("a", areas), stems });

  it("the piece goes on where it is, with only the sounds it needs", async () => {
    const { player, engines, sent } = setup();
    player.play(only(["pad"], "1"));
    await settle();
    expect(engines[0].audio).toEqual(["pad.ogg"]);
    expect(await sent(only(["pad", "a2"], "2"))).toEqual(["cue a", "enter 2", "leave 1"]);
    expect(engines).toHaveLength(1);
    expect(engines[0].audio).toEqual(["pad.ogg", "a2.ogg"]);
    expect(await sent(only(["pad", "a2"], "2"))).toEqual([]);
    await sent(only(["a2"], "2"));
    expect(engines[0].audio).toEqual(["a2.ogg"]);
    await sent(only(null, "2"));
    expect(engines[0].audio).toHaveLength(5);
  });

  it("the last choice counts while an earlier one still loads", async () => {
    const { player, engines, hold, sent } = setup();
    player.play(only(["pad"]));
    await settle();
    const open = hold();
    player.play(only(["a1"], "1"));
    player.play(only(["a2"], "2"));
    open();
    expect(await sent(only(["a2"], "2"))).toEqual(["cue a", "enter 2"]);
    expect(engines[0].audio).toEqual(["a2.ogg"]);
  });
});
