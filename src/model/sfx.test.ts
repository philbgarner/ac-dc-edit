import { describe, expect, it } from "vitest";
import type { PlacedObject } from "./types";
import {
  canHaveAmbient, distanceGain, normaliseObjectSounds, normaliseProjectSfx, normaliseSfxDef, objectSfxEvents, pitchRate, SFX_DEFAULTS, SFX_EVENTS, SFX_GROUPS, SFX_LIMITS, SOUNDING_TRAPS,
} from "./sfx";
import { getTrapType } from "../traps/registry";

const all = { held: true, placed: true, silent: true };
const clean = (v: unknown, opts = all) => normaliseSfxDef(v, opts);

describe("the event list", () => {
  it("has every id once, in a group that is shown", () => {
    expect(new Set(SFX_EVENTS.map((e) => e.id)).size).toBe(SFX_EVENTS.length);
    for (const e of SFX_EVENTS) expect(SFX_GROUPS).toContain(e.group);
    expect(SFX_EVENTS.filter((e) => e.held).map((e) => e.id)).toEqual(["resting", "underwater"]);
  });
  it("names traps that exist", () => {
    for (const id of SOUNDING_TRAPS) expect(getTrapType(id), id).toBeDefined();
  });
});

describe("normaliseSfxDef", () => {
  it("clamps each setting to its limits and drops one at its default", () => {
    for (const key of Object.keys(SFX_LIMITS) as (keyof typeof SFX_LIMITS)[]) {
      const [min, max] = SFX_LIMITS[key];
      const kept = (n: number) => (n === SFX_DEFAULTS[key] ? { sound: "a.ogg" } : { sound: "a.ogg", [key]: n });
      expect(clean({ sound: "a.ogg", [key]: min - 1000 })).toEqual(kept(min));
      expect(clean({ sound: "a.ogg", [key]: max + 1000 })).toEqual(kept(max));
      expect(clean({ sound: "a.ogg", [key]: SFX_DEFAULTS[key] })).toEqual({ sound: "a.ogg" });
      for (const bad of [NaN, Infinity, "3", null]) expect(clean({ sound: "a.ogg", [key]: bad })).toEqual({ sound: "a.ogg" });
    }
  });
  it("rounds, and drops what it doesn't know", () => {
    expect(clean({ sound: " a.ogg ", volume: 0.456, pitch: 1.26, vary: 0.44, lowpass: 900.4, highpass: 99.6, range: 4.4, loop: true, reverb: 3 }))
      .toEqual({ sound: "a.ogg", volume: 0.46, pitch: 1.3, vary: 0.4, lowpass: 900, highpass: 100, range: 4, loop: true });
  });
  it("keeps range, loop and silence only where they mean something", () => {
    const v = { sound: "a.ogg", range: 4, loop: true };
    expect(clean(v, { ...all, placed: false })).toEqual({ sound: "a.ogg", loop: true });
    expect(clean(v, { ...all, held: false })).toEqual({ sound: "a.ogg", range: 4 });
    expect(clean({ ...v, loop: 1 })).toEqual({ sound: "a.ogg", range: 4 });
    expect(clean({ sound: " ", volume: 2 })).toEqual({ sound: "" });
    expect(clean({ sound: "" }, { ...all, silent: false })).toBeNull();
  });
  it("refuses what isn't a sound file's name", () => {
    for (const v of [null, 3, "a.ogg", {}, { sound: 3 }, { sound: "x/a.ogg" }, { sound: "https://x.test/a.ogg" }, { sound: "a.txt" }]) expect(clean(v)).toBeNull();
  });
});

describe("the project's and an object's sounds", () => {
  it("keep known ids only", () => {
    const raw = JSON.parse('{"doorOpen":{"sound":"a.ogg","range":4,"loop":true},"step":{"sound":"b.ogg","range":4},"resting":{"sound":"c.ogg","loop":true},"trap":{"sound":""},"ambient":{"sound":"d.ogg"},"nope":{"sound":"a.ogg"},"__proto__":{"plate":{"sound":"a.ogg"}}}');
    expect(normaliseProjectSfx(raw)).toEqual({ step: { sound: "b.ogg" }, doorOpen: { sound: "a.ogg", range: 4 }, resting: { sound: "c.ogg", loop: true } });
    expect(normaliseObjectSounds(raw)).toEqual({ step: { sound: "b.ogg" }, doorOpen: { sound: "a.ogg", range: 4 }, trap: { sound: "" }, resting: { sound: "c.ogg", loop: true }, ambient: { sound: "d.ogg" } });
  });
  it("an ambient sound can't be silent, and stores no loop", () => {
    expect(normaliseObjectSounds({ ambient: { sound: "" } })).toBeUndefined();
    expect(normaliseObjectSounds({ ambient: { sound: "a.ogg", loop: true, range: 3 } })).toEqual({ ambient: { sound: "a.ogg", range: 3 } });
  });
  it("are undefined when nothing is left", () => {
    for (const v of [undefined, null, 3, "x", [], {}, { nope: { sound: "a.ogg" } }, { step: 3 }]) {
      expect(normaliseProjectSfx(v)).toBeUndefined();
      expect(normaliseObjectSounds(v)).toBeUndefined();
    }
  });
});

describe("objectSfxEvents", () => {
  const of = (kind: PlacedObject["kind"], trapType?: string, props: Record<string, unknown> = {}) => objectSfxEvents({ kind, trapType, props });
  it("offers what an object can sound like", () => {
    expect(of("trap", "door")).toEqual(["doorOpen", "doorClose", "doorLock", "doorUnlock", "doorLocked"]);
    for (const t of ["lever", "wallButton"]) expect(of("trap", t)).toEqual(["switch"]);
    for (const t of ["pressurePlate", "tripwire"]) expect(of("trap", t)).toEqual(["plate"]);
    for (const t of SOUNDING_TRAPS) expect(of("trap", t)).toEqual(["trap"]);
    expect(of("trap", "light")).toEqual(["lightOn", "lightOff"]);
    expect(of("trap", "checkpoint")).toEqual(["checkpoint"]);
    expect(of("trap", "restPoint")).toEqual(["resting"]);
    for (const t of ["broadcast", "timer", "constructor", undefined]) expect(of("trap", t)).toEqual([]);
    expect(of("loot")).toEqual(["lootOpen"]);
    expect(of("npc")).toEqual(["npcStep"]);
    expect(of("monster")).toHaveLength(7);
    expect(of("decoration")).toEqual([]);
    expect(of("decoration", undefined, { type: "sign", destructible: true, light: true })).toEqual(["signRead", "furnitureHit", "furnitureBreak", "lightOn", "lightOff"]);
    for (const k of ["playerStart", "stairs", "item"] as const) expect(of(k)).toEqual([]);
  });
  it("gives an ambient sound to all but the player start and items", () => {
    expect((["playerStart", "item", "stairs", "decoration", "trap"] as const).map((kind) => canHaveAmbient({ kind }))).toEqual([false, false, true, true, true]);
  });
});

describe("loudness and pitch", () => {
  it("fades in a straight line to the range", () => {
    expect([0, 4, 8, 9].map((d) => distanceGain(d, 8))).toEqual([1, 0.5, 0, 0]);
  });
  it("is twice as fast an octave up", () => {
    expect(pitchRate({ sound: "a.ogg" }, () => 0.9)).toBe(1);
    expect(pitchRate({ sound: "a.ogg", pitch: 12 }, () => 0.5)).toBe(2);
    expect(pitchRate({ sound: "a.ogg", pitch: -12 }, () => 0.5)).toBe(0.5);
    expect(pitchRate({ sound: "a.ogg", vary: 12 }, () => 0)).toBe(0.5);
  });
});
