import { describe, expect, it } from "vitest";
import {
  DEATH_DURATION, DEATH_EFFECT_SCHEMA, DEATH_EFFECT_TYPES, canHaveDeathEffect, deathEffectOf, deathProgressAt, defaultDeathEffect, isDeathEffectType,
  normaliseDeathEffect, patchDeathParams, remapDeathEffectColours,
} from "./deathEffects";
import { normaliseEffects } from "./spriteEffects";
import type { PlacedObject } from "./types";

describe("death effects model", () => {
  it("defaultDeathEffect matches the schema for all seven", () => {
    expect(DEATH_EFFECT_TYPES).toHaveLength(7);
    for (const type of DEATH_EFFECT_TYPES) {
      const e = defaultDeathEffect(type);
      expect(e.type).toBe(type);
      expect(e.durationMs).toBe(DEATH_DURATION.default);
      expect(Object.keys(e.params)).toEqual(Object.keys(DEATH_EFFECT_SCHEMA[type].params));
      for (const [k, spec] of Object.entries(DEATH_EFFECT_SCHEMA[type].params)) expect(e.params[k]).toBe(spec.default);
      // Defaults are already clean.
      expect(normaliseDeathEffect(e)).toEqual(e);
    }
  });

  it("normaliseDeathEffect: null for absent, none, unknown types and non-objects", () => {
    for (const raw of [undefined, null, "slice", 5, [], [{ type: "slice" }], { type: "none" }, { type: "laser" }, { type: "outline" }, { type: "constructor" }, {}])
      expect(normaliseDeathEffect(raw)).toBeNull();
    expect(isDeathEffectType("toString")).toBe(false);
  });

  it("clamps the duration and every numeric setting", () => {
    expect(normaliseDeathEffect({ type: "sink", durationMs: 99999 })!.durationMs).toBe(5000);
    expect(normaliseDeathEffect({ type: "sink", durationMs: 1 })!.durationMs).toBe(100);
    expect(normaliseDeathEffect({ type: "sink", durationMs: 1234.6 })!.durationMs).toBe(1235);
    expect(normaliseDeathEffect({ type: "sink", durationMs: "fast" })!.durationMs).toBe(800);
    expect(normaliseDeathEffect({ type: "sink", durationMs: NaN })!.durationMs).toBe(800);
    expect(normaliseDeathEffect({ type: "slice", params: { angle: 400, gap: 0.4 } })!.params).toMatchObject({ angle: 90, gap: 1 });
    expect(normaliseDeathEffect({ type: "slice", params: { angle: -400, gap: 99 } })!.params).toMatchObject({ angle: -90, gap: 16 });
    expect(normaliseDeathEffect({ type: "sink", params: { shake: 9 } })!.params.shake).toBe(4);
    expect(normaliseDeathEffect({ type: "flash", params: { flashPortion: 0 } })!.params.flashPortion).toBe(0.05);
    expect(normaliseDeathEffect({ type: "flash", params: { flashPortion: 1 } })!.params.flashPortion).toBe(0.95);
    expect(normaliseDeathEffect({ type: "burn", params: { edgeWidth: 5, direction: "sideways" } })!.params).toMatchObject({ edgeWidth: 0.3, direction: "up" });
    expect(normaliseDeathEffect({ type: "burn", params: { direction: "down" } })!.params.direction).toBe("down");
    expect(normaliseDeathEffect({ type: "squash", params: { widen: -1 } })!.params.widen).toBe(0);
    expect(normaliseDeathEffect({ type: "dissolve", params: { edgeWidth: Infinity } })!.params.edgeWidth).toBe(0.05);
    expect(normaliseDeathEffect({ type: "shatter", params: { block: 1, scatter: -3 } })!.params).toMatchObject({ block: 2, scatter: 0 });
  });

  it("fixes bad hex, lowercases good hex and drops unknown keys", () => {
    const e = normaliseDeathEffect({ type: "flash", params: { colour: "#ABCDEF", evil: "alert(1)" }, extra: 1 })!;
    expect(e.params).toEqual({ colour: "#abcdef", flashPortion: 0.3 });
    expect(e).not.toHaveProperty("extra");
    expect(normaliseDeathEffect({ type: "burn", params: { colour: "red" } })!.params.colour).toBe("#ff5555");
    expect(normaliseDeathEffect({ type: "slice", params: { edgeColour: 7 } })!.params.edgeColour).toBe("#ffffff");
  });

  it("clamps a shatter's scatter to twice its shard size", () => {
    expect(normaliseDeathEffect({ type: "shatter", params: { block: 2, scatter: 16 } })!.params).toMatchObject({ block: 2, scatter: 4 });
    expect(normaliseDeathEffect({ type: "shatter", params: { block: 8, scatter: 16 } })!.params).toMatchObject({ block: 8, scatter: 16 });
    expect(patchDeathParams(defaultDeathEffect("shatter"), { block: 2 }).params).toMatchObject({ block: 2, scatter: 4 });
  });

  it("deathEffectOf reads a monster's props.deathEffect only", () => {
    const m = { id: "m", kind: "monster", x: 0, z: 0, props: { deathEffect: { type: "sink" } } } as PlacedObject;
    expect(deathEffectOf(m)).toEqual(defaultDeathEffect("sink"));
    expect(deathEffectOf({ ...m, props: {} })).toBeNull();
    expect(deathEffectOf({ ...m, props: { deathEffect: { type: "none" } } })).toBeNull();
    expect(deathEffectOf({ ...m, kind: "decoration" })).toBeNull();
    const ps = { kind: "playerStart", props: { deathEffect: { type: "sink" } } } as Parameters<typeof deathEffectOf>[0];
    expect(deathEffectOf(ps)).toEqual(defaultDeathEffect("sink"));
    expect(deathEffectOf({ ...ps, props: {} })).toBeNull();
    expect(deathEffectOf({ ...ps, kind: "trap" })).toBeNull();
  });

  it("canHaveDeathEffect: monsters, the player start and destructible billboard furniture only", () => {
    const o = (kind: string, props: Record<string, unknown> = {}, trapType?: string) => ({ kind, props, ...(trapType ? { trapType } : {}) }) as PlacedObject;
    expect(canHaveDeathEffect(o("monster"))).toBe(true);
    expect(canHaveDeathEffect(o("playerStart"))).toBe(true);
    expect(canHaveDeathEffect(o("decoration", { destructible: true }))).toBe(true); // billboard by default
    expect(canHaveDeathEffect(o("decoration", { destructible: true, display: "billboard" }))).toBe(true);
    expect(canHaveDeathEffect(o("decoration", { destructible: true, display: "wall" }))).toBe(false);
    expect(canHaveDeathEffect(o("decoration", { destructible: true, display: "floor" }))).toBe(false);
    expect(canHaveDeathEffect(o("decoration", { destructible: false }))).toBe(false);
    expect(canHaveDeathEffect(o("decoration"))).toBe(false);
    expect(canHaveDeathEffect(o("loot"))).toBe(false);
    expect(canHaveDeathEffect(o("trap", {}, "fallingBlock"))).toBe(false);
    expect(deathEffectOf(o("decoration", { destructible: true, deathEffect: { type: "sink" } }))).toEqual(defaultDeathEffect("sink"));
    expect(deathEffectOf(o("decoration", { destructible: true, display: "wall", deathEffect: { type: "sink" } }))).toBeNull();
  });

  it("death types are not stack effects", () => {
    expect(normaliseEffects([{ type: "slice" }, { type: "sink" }, { type: "dissolve" }]).map((e) => e.type)).toEqual(["dissolve"]);
  });

  it("deathProgressAt at 0, the middle, the end and past the end", () => {
    const e = { durationMs: 800 };
    expect(deathProgressAt(e, 0)).toBe(0);
    expect(deathProgressAt(e, -50)).toBe(0);
    expect(deathProgressAt(e, 400)).toBe(0.5);
    expect(deathProgressAt(e, 800)).toBe(1);
    expect(deathProgressAt(e, 5000)).toBe(1);
    expect(deathProgressAt(e, NaN)).toBe(0);
  });

  it("remapDeathEffectColours maps only colour settings and returns the same object when unchanged", () => {
    const burn = defaultDeathEffect("burn");
    const up = (h: string) => (h === "#ff5555" ? "#aa0000" : h);
    const next = remapDeathEffectColours(burn, up);
    expect(next).not.toBe(burn);
    expect(next.params).toEqual({ ...burn.params, colour: "#aa0000" });
    expect(burn.params.colour).toBe("#ff5555"); // not mutated
    const sink = defaultDeathEffect("sink");
    expect(remapDeathEffectColours(sink, () => "#000000")).toBe(sink);
    const burnDown = { ...burn, params: { ...burn.params, direction: "down" } };
    expect(remapDeathEffectColours(burnDown, () => "#000000").params.direction).toBe("down");
    expect(remapDeathEffectColours(burn, (h) => h)).toBe(burn);
  });
});
