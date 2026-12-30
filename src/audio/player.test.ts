import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SfxDef } from "../model/sfx";
import { createGameAudio } from "./context";
import { createSfxPlayer, MAX_SHOTS } from "./player";
import { startSfx } from "./sfx";
import { asContext, FakeContext, settle, type FakeNode } from "./testing/fakeAudio";

vi.mock("./sfx", () => ({ startSfx: vi.fn(() => ({ started: Promise.resolve(true), ended: new Promise(() => {}), stop: vi.fn(), setVolume: vi.fn(), pause: vi.fn() })) }));
beforeEach(() => { vi.mocked(startSfx).mockClear(); });

async function setup(files: Record<string, number[]> = { "a.ogg": [1], "b.ogg": [2], "bad.ogg": [0] }, unlocked = true) {
  const ctx = new FakeContext();
  const win = new EventTarget();
  const audio = createGameAudio({ create: () => asContext(ctx), win });
  let version = 0;
  const all = new Map(Object.entries(files));
  const player = createSfxPlayer({
    audio, random: () => 0.5, url: (name) => `sfx/${name}`, version: () => version,
    bytes: async (name) => { const f = all.get(name); return f ? (Uint8Array.from(f).buffer as ArrayBuffer) : null; },
  });
  if (unlocked) { win.dispatchEvent(new Event("keydown")); await settle(); }
  return { ctx, win, audio, player, all, touch: () => { version++; } };
}
/** The nodes from a source to the bus. */
const chain = (source: FakeNode) => {
  const out = [source];
  while (out[out.length - 1].to[0]) out.push(out[out.length - 1].to[0]);
  return out;
};

describe("createSfxPlayer", () => {
  it("plays through its own gain into the effects bus, with only the filters it has", async () => {
    const { ctx, audio, player } = await setup();
    const plain = player.play({ sound: "a.ogg" });
    expect(await plain.started).toBe(true);
    expect(chain(ctx.sources[0]).map((n) => n.kind)).toEqual(["source", "gain", "gain", "destination"]);
    expect(chain(ctx.sources[0])[2]).toBe(audio.bus("effects"));

    const def: SfxDef = { sound: "b.ogg", volume: 0.5, pitch: 12, lowpass: 800, highpass: 200 };
    await player.play(def, { gain: 0.5, loop: true }).started;
    const nodes = chain(ctx.sources[1]);
    expect(nodes.map((n) => n.type || n.kind)).toEqual(["source", "lowpass", "highpass", "gain", "gain", "destination"]);
    expect([nodes[1].frequency.value, nodes[2].frequency.value, nodes[3].gain.value, nodes[0].playbackRate.value, nodes[0].loop]).toEqual([800, 200, 0.25, 2, true]);
    expect(ctx.sources[0].loop).toBe(false);
  });
  it("set() moves the volume and the filters while it plays", async () => {
    const { ctx, player } = await setup();
    const h = player.play({ sound: "a.ogg", lowpass: 800 }, { loop: true });
    await h.started;
    h.set({ sound: "a.ogg", volume: 2, lowpass: 400 }, 0.25);
    const [, filter, out] = chain(ctx.sources[0]);
    expect(filter.frequency.calls).toEqual([["setTargetAtTime", 400, 0, 0.1]]);
    expect(out.gain.calls).toEqual([["setTargetAtTime", 0.5, 0, 0.1]]);
  });
  it("disconnects and says so when it ends", async () => {
    const { ctx, player } = await setup();
    const h = player.play({ sound: "a.ogg" });
    await h.started;
    const nodes = chain(ctx.sources[0]).slice(0, 2);
    ctx.sources[0].onended!();
    await h.ended;
    expect(nodes.map((n) => n.to.length)).toEqual([0, 0]);
  });
  it("decodes a file once, and again when it changed", async () => {
    const { ctx, player, touch } = await setup();
    for (let i = 0; i < 3; i++) { await player.playFile("a.ogg"); ctx.currentTime += 1; }
    expect(ctx.decoded).toBe(1);
    touch();
    await player.playFile("a.ogg");
    expect(ctx.decoded).toBe(2);
  });
  it("fades out on stop; stopped before it started, it never does and counts as played", async () => {
    const { ctx, player } = await setup();
    const h = player.play({ sound: "a.ogg" }, { loop: true });
    await h.started;
    h.stop(0.25);
    expect(ctx.sources[0].stoppedAt).toBe(0.25);
    expect(chain(ctx.sources[0])[1].gain.calls).toContainEqual(["linearRampToValueAtTime", 0, 0.25]);
    const early = player.play({ sound: "b.ogg" });
    early.stop();
    expect(await early.started).toBe(true);
    await early.ended;
    expect(ctx.sources).toHaveLength(1);
  });
  it("drops what is asked for before the first click or key", async () => {
    const { ctx, player, win } = await setup(undefined, false);
    expect(await player.playFile("a.ogg")).toBe(false);
    expect(await player.play({ sound: "a.ogg" }, { loop: true }).started).toBe(false);
    win.dispatchEvent(new Event("keydown"));
    await settle();
    expect(ctx.sources).toHaveLength(0);
    expect(await player.playFile("a.ogg")).toBe(true);
  });
  it("skips the same sound within 30 ms, but no loop and no other sound", async () => {
    const { ctx, player } = await setup();
    expect(await Promise.all([1, 2, 3].map(() => player.playFile("a.ogg")))).toEqual([true, true, true]);
    expect(ctx.sources).toHaveLength(1);
    await player.play({ sound: "a.ogg" }, { loop: true }).started;
    await player.playFile("b.ogg");
    expect(ctx.sources).toHaveLength(3);
    ctx.currentTime = 0.04;
    await player.playFile("a.ogg");
    expect(ctx.sources).toHaveLength(4);
  });
  it("of the same sound within 30 ms the loudest is heard, whichever came first", async () => {
    const { ctx, player } = await setup();
    await Promise.all([0.125, 0.875, 0.5].map((gain) => player.play({ sound: "a.ogg" }, { gain }).started));
    expect(ctx.sources.map((s) => [chain(s)[1].gain.calls.length > 0, s.stoppedAt !== null])).toEqual([[true, true], [false, false]]);
    expect(chain(ctx.sources[1])[1].gain.value).toBe(0.875);
  });
  it("the same file with other settings is another sound", async () => {
    const { ctx, player } = await setup();
    await Promise.all([{ sound: "a.ogg" }, { sound: "a.ogg", pitch: 5 }].map((def) => player.play(def).started));
    expect(ctx.sources.map((s) => s.stoppedAt)).toEqual([null, null]);
  });
  it("a sound in an <audio> element follows the volume, the mute and a stop", async () => {
    const { player, audio } = await setup();
    await player.play({ sound: "bad.ogg", volume: 0.5 }).started;
    const el = vi.mocked(startSfx).mock.results[0].value as ReturnType<typeof startSfx>;
    audio.setVolume("effects", 0.5);
    audio.setMuted(true);
    expect(vi.mocked(el.setVolume).mock.calls).toEqual([[0.25], [0]]);
    player.stopAll();
    expect(el.stop).toHaveBeenCalledTimes(1);
    audio.setMuted(false);
    expect(el.setVolume).toHaveBeenCalledTimes(2);
  });
  it("plays 24 one-shots at once: the oldest makes room, loops don't count", async () => {
    const { ctx, player } = await setup();
    await player.play({ sound: "b.ogg" }, { loop: true }).started;
    for (let i = 0; i < MAX_SHOTS + 1; i++) { ctx.currentTime += 1; await player.playFile("a.ogg"); }
    const stopped = ctx.sources.map((s) => s.stoppedAt !== null);
    expect(stopped.slice(0, 3)).toEqual([false, true, false]);
    expect(stopped.filter(Boolean)).toHaveLength(1);
  });
  it("plays a file it can't read or decode in an <audio> element, except a loop", async () => {
    const { player, audio, all, ctx } = await setup();
    audio.setVolume("effects", 0.5);
    expect(await player.play({ sound: "bad.ogg", volume: 0.5 }).started).toBe(true);
    expect(await player.playFile("https://x.test/a.ogg")).toBe(true);
    expect(vi.mocked(startSfx).mock.calls).toEqual([["sfx/bad.ogg", 0.25, ""], ["sfx/https://x.test/a.ogg", 0.5, ""]]);
    expect(await player.play({ sound: "bad.ogg" }, { loop: true }).started).toBe(false);
    audio.setMuted(true);
    ctx.currentTime = 1;
    await player.playFile("bad.ogg");
    expect(vi.mocked(startSfx).mock.calls[2][1]).toBe(0);
    // The failure isn't kept: a fixed file plays.
    all.set("bad.ogg", [5]);
    ctx.currentTime = 2;
    await player.playFile("bad.ogg");
    expect(ctx.sources).toHaveLength(1);
  });
  it("stopAll stops what plays and what is about to", async () => {
    const { ctx, player } = await setup();
    await player.play({ sound: "a.ogg" }, { loop: true }).started;
    const soon = player.playFile("b.ogg");
    player.stopAll();
    await soon;
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0].stoppedAt).not.toBeNull();
  });
});
