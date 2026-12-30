import { describe, expect, it, vi } from "vitest";
import { createGameAudio } from "./context";
import { asContext, FakeContext, settle, type FakeNode } from "./testing/fakeAudio";

function setup(effects?: number) {
  const ctx = new FakeContext();
  const create = vi.fn(() => asContext(ctx));
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const audio = createGameAudio({ create, win, doc, effects });
  const hide = async (hidden: boolean) => {
    doc.hidden = hidden;
    doc.dispatchEvent(new Event("visibilitychange"));
    await settle();
  };
  return { ctx, create, win, audio, hide };
}
const gain = (n: unknown) => (n as FakeNode).gain.value;

describe("createGameAudio", () => {
  it("makes nothing before the first use, then one context", () => {
    const { audio, create } = setup();
    audio.setVolume("music", 0.5);
    audio.setMuted(true);
    expect(create).not.toHaveBeenCalled();
    expect(audio.context()).toBe(audio.context());
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("a key starts it: ready() is false before and true after, and onRunning is told", async () => {
    const { audio, win } = setup();
    const running = vi.fn();
    audio.onRunning(running);
    expect(await audio.ready()).toBe(false);
    win.dispatchEvent(new Event("keydown"));
    // Asked for while that key is being handled.
    expect(await audio.ready()).toBe(true);
    expect(running).toHaveBeenCalledTimes(1);
    expect(await audio.ready()).toBe(true);
  });
  it("ready() doesn't wait for a start that needs another click", async () => {
    vi.useFakeTimers();
    try {
      const { audio, ctx, win } = setup();
      ctx.allowed = false;
      win.dispatchEvent(new Event("pointerdown"));
      const ready = audio.ready();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await ready).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it("stops listening for clicks once it runs, and on destroy", async () => {
    const { audio, ctx, win, create } = setup();
    win.dispatchEvent(new Event("pointerup"));
    await settle();
    const resume = vi.spyOn(ctx, "resume");
    ctx.state = "suspended";
    win.dispatchEvent(new Event("pointerup"));
    expect(resume).not.toHaveBeenCalled();
    audio.destroy();
    expect(ctx.state).toBe("closed");
    expect(audio.context()).toBeNull();
    expect(audio.bus("effects")).toBeNull();
    expect(await audio.ready()).toBe(false);

    const other = setup();
    other.audio.destroy();
    other.win.dispatchEvent(new Event("keydown"));
    expect(other.create).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("an interruption (a phone call on iOS) ends with the next click", async () => {
    const { audio, ctx, win } = setup();
    win.dispatchEvent(new Event("keydown"));
    await settle();
    ctx.state = "interrupted";
    ctx.dispatchEvent(new Event("statechange"));
    expect(await audio.ready()).toBe(false);
    win.dispatchEvent(new Event("pointerdown"));
    expect(await audio.ready()).toBe(true);
  });
  it("a resume refused when the page is back is tried again by the next click", async () => {
    const { ctx, win, hide } = setup();
    win.dispatchEvent(new Event("keydown"));
    await settle();
    await hide(true);
    ctx.resume = () => Promise.reject(new Error("no"));
    await hide(false);
    expect(ctx.state).toBe("suspended");
    ctx.resume = FakeContext.prototype.resume;
    win.dispatchEvent(new Event("pointerup"));
    await settle();
    expect(ctx.state).toBe("running");
  });
  it("tells of a change of volume, mute and a hidden page", async () => {
    const { audio, win, hide } = setup();
    win.dispatchEvent(new Event("keydown"));
    await settle();
    const seen: boolean[] = [];
    const off = audio.onChange(() => { seen.push(audio.paused); });
    audio.setVolume("effects", 0.5);
    audio.setMuted(true);
    await hide(true);
    await hide(false);
    off();
    audio.setMuted(false);
    expect(seen).toEqual([false, false, true, false]);
  });
  it("pauses while the page is hidden, and resumes only what it paused", async () => {
    const { audio, ctx, win, hide } = setup();
    audio.context();
    await hide(true);
    await hide(false);
    expect(ctx.state).toBe("suspended");
    win.dispatchEvent(new Event("keydown"));
    await settle();
    await hide(true);
    expect(ctx.state).toBe("suspended");
    await hide(false);
    expect(ctx.state).toBe("running");
    audio.destroy();
    const suspend = vi.spyOn(ctx, "suspend");
    ctx.state = "running";
    await hide(true);
    expect(suspend).not.toHaveBeenCalled();
  });
  it("has a volume for each channel, and one mute that keeps them", () => {
    const { audio } = setup(0.5);
    const [effects, music] = [audio.bus("effects"), audio.bus("music")];
    expect([gain(effects), gain(music)]).toEqual([0.5, 1]);
    audio.setVolume("music", 0.25);
    expect([gain(effects), gain(music)]).toEqual([0.5, 0.25]);
    audio.setMuted(true);
    expect([gain(effects), gain(music), audio.muted]).toEqual([0, 0, true]);
    audio.setVolume("effects", 7);
    expect([gain(effects), audio.volume("effects")]).toEqual([0, 1]);
    audio.setMuted(false);
    expect([gain(effects), gain(music)]).toEqual([1, 0.25]);
  });
  it("refuses bad values", () => {
    const { audio } = setup();
    expect(() => audio.setVolume("voices" as never, 1)).toThrow('Roguelike: setVolume(channel, volume) needs a channel, "effects" or "music" (got "voices")');
    for (const bad of [NaN, Infinity, "1", null, undefined]) expect(() => audio.setVolume("music", bad as never)).toThrow(/^Roguelike: setVolume\(channel, volume\) needs a volume from 0 to 1 \(got /);
    for (const bad of [1, "true", null, undefined]) expect(() => audio.setMuted(bad as never)).toThrow(/^Roguelike: setMuted/);
    expect(createGameAudio({ effects: NaN }).volume("effects")).toBe(1);
    expect(createGameAudio({ effects: -3 }).volume("effects")).toBe(0);
  });
  it("works silently without Web Audio", async () => {
    const audio = createGameAudio({ win: new EventTarget() });
    expect(audio.context()).toBeNull();
    expect(audio.bus("music")).toBeNull();
    expect(await audio.ready()).toBe(false);
    audio.setVolume("music", 0.5);
    expect(audio.volume("music")).toBe(0.5);
    audio.destroy();
  });
});
