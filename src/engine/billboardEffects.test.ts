import { describe, expect, it, vi } from "vitest";
import { CORE_NUMBER_FADE_DEF, NUMBER_FADE_TYPE, numberFadeEffect, setNumberFadeAlpha, CORE_DEATH_DEFS, CORE_DEATH_TYPES, CORE_EFFECT_DEFS, coreDeathMargin, coreMargin, effectSeed, hexToRgb01, registerRoguelikeEffects, setCoreDeathProgress, toCoreDeathEffect, toCoreEffects, toCoreParams } from "./billboardEffects";
import { DEATH_EFFECT_TYPES, defaultDeathEffect, normaliseDeathEffect, type DeathEffect } from "../model/deathEffects";
import { EFFECT_TYPES, defaultEffect, effectMargin, normaliseEffects, type SpriteEffect } from "../model/spriteEffects";

const withParams = (e: SpriteEffect, params: Record<string, number | string | boolean>): SpriteEffect => ({ ...e, params: { ...e.params, ...params } });

describe("toCoreParams", () => {
  it("turns hex into 0..1 rgb", () => {
    expect(hexToRgb01("#ff8000")).toEqual([1, 128 / 255, 0]);
    expect(hexToRgb01("bad")).toEqual([0, 0, 0]);
    expect(toCoreParams(withParams(defaultEffect("outline"), { width: 2, colour: "#ffffff" }))).toEqual({ width: 2, colour: [1, 1, 1] });
    expect(toCoreParams(defaultEffect("dissolve")).edgeColour).toEqual([1, 85 / 255, 85 / 255]);
  });

  it("turns booleans into 0 or 1", () => {
    const g = toCoreParams(withParams(defaultEffect("glow"), { pulse: true, hard: false }));
    expect(g.pulse).toBe(1);
    expect(g.hard).toBe(0);
  });

  it("maps wobble's axis and gives flicker its seed", () => {
    const w = (axis: string) => toCoreParams(withParams(defaultEffect("wobble"), { axis }));
    expect([w("x").axisX, w("x").axisY]).toEqual([1, 0]);
    expect([w("y").axisX, w("y").axisY]).toEqual([0, 1]);
    expect([w("both").axisX, w("both").axisY]).toEqual([1, 1]);
    expect(toCoreParams(defaultEffect("flicker"), { seed: 7 }).seed).toBe(7);
  });

  it("dissolve amount can be overridden; play and duration stay out of the shader", () => {
    const d = withParams(defaultEffect("dissolve"), { amount: 0.2, play: "loop" });
    expect(toCoreParams(d)).toEqual({ amount: 0.2, edgeColour: [1, 85 / 255, 85 / 255], edgeWidth: 0.05 });
    expect(toCoreParams(d, { amount: 0.9 }).amount).toBe(0.9);
  });

  it("declares exactly the params it sends", () => {
    for (const t of EFFECT_TYPES) {
      expect(Object.keys(toCoreParams(defaultEffect(t))).sort()).toEqual(Object.keys(CORE_EFFECT_DEFS[t].params).sort());
      for (const [k, v] of Object.entries(toCoreParams(defaultEffect(t)))) expect(CORE_EFFECT_DEFS[t].params[k]).toBe(Array.isArray(v) ? "vec3" : "float");
    }
  });

  it("every $param token in the GLSL is declared", () => {
    for (const t of EFFECT_TYPES) {
      const def = CORE_EFFECT_DEFS[t];
      for (const m of def.glsl.matchAll(/\$param\((\w+)\)/g)) expect(Object.keys(def.params)).toContain(m[1]);
    }
  });
});

describe("margins", () => {
  it("each type's core margin matches the model's", () => {
    const cases: SpriteEffect[] = [
      withParams(defaultEffect("outline"), { width: 3 }),
      withParams(defaultEffect("wobble"), { amplitude: 2.5 }),
      withParams(defaultEffect("glow"), { radius: 9 }),
      defaultEffect("flicker"),
      defaultEffect("dissolve"),
    ];
    expect(cases.map(coreMargin)).toEqual([3, 3, 9, 0, 0]);
    expect(cases.map(effectMargin)).toEqual([3, 3, 9, 0, 0]);
  });
});

describe("toCoreEffects", () => {
  it("keeps order and disabled entries, and asks for dissolve amounts", () => {
    const stack = [defaultEffect("glow", "fx1"), { ...defaultEffect("dissolve", "fx2"), enabled: false }];
    const out = toCoreEffects(stack, { amountOf: (e) => (e.type === "dissolve" ? 0.4 : undefined) });
    expect(out.map((e) => [e.type, e.enabled])).toEqual([["glow", true], ["dissolve", false]]);
    expect(out[1]!.params!.amount).toBe(0.4);
  });

  it("effectSeed is stable and differs between ids", () => {
    expect(effectSeed("a")).toBe(effectSeed("a"));
    expect(effectSeed("a")).not.toBe(effectSeed("b"));
  });
});

describe("registerRoguelikeEffects", () => {
  it("registers the five stack types, the six death types and the number fade once per register function", () => {
    const register = vi.fn(() => () => {});
    expect(registerRoguelikeEffects(register)).toBe(true);
    expect(register.mock.calls.map((c) => (c as unknown[])[0])).toEqual([...EFFECT_TYPES, ...CORE_DEATH_TYPES, "numberFade"]);
    expect(registerRoguelikeEffects(register)).toBe(false);
    expect(register).toHaveBeenCalledTimes(12);
  });
});

describe("numberFade (floating numbers)", () => {
  it("is internal: not a stack effect type, not a death type, never accepted from a stack", () => {
    expect(NUMBER_FADE_TYPE).toBe("numberFade");
    expect((EFFECT_TYPES as readonly string[]).includes("numberFade")).toBe(false);
    expect((CORE_DEATH_TYPES as readonly string[]).includes("numberFade")).toBe(false);
    expect(Object.keys(CORE_EFFECT_DEFS)).not.toContain("numberFade");
    expect(normaliseEffects([{ type: "numberFade" }])).toEqual([]);
  });

  it("has one float param `alpha`, is emissive and writes the fragment alpha", () => {
    expect(CORE_NUMBER_FADE_DEF.params).toEqual({ alpha: "float" });
    expect(CORE_NUMBER_FADE_DEF.emissive).toBe(true);
    expect(CORE_NUMBER_FADE_DEF.glsl).toMatch(/\.c\.a\s*\*=.*\$param\(alpha\)/);
    for (const m of CORE_NUMBER_FADE_DEF.glsl.matchAll(/\$param\((\w+)\)/g)) expect(Object.keys(CORE_NUMBER_FADE_DEF.params)).toContain(m[1]);
  });

  it("numberFadeEffect / setNumberFadeAlpha keep alpha in 0..1", () => {
    const e = numberFadeEffect(0.4);
    expect(e).toEqual({ type: "numberFade", enabled: true, params: { alpha: 0.4 } });
    setNumberFadeAlpha(e, 7);
    expect(e.params!.alpha).toBe(1);
    setNumberFadeAlpha(e, -2);
    expect(e.params!.alpha).toBe(0);
    setNumberFadeAlpha(e, Number.NaN);
    expect(e.params!.alpha).toBe(0);
  });
});

describe("death effects (core)", () => {
  const death = (raw: Record<string, unknown>): DeathEffect => normaliseDeathEffect(raw)!;

  it("toCoreDeathEffect maps each type: hex to rgb, direction to 0/1, t and spriteW passed, always enabled", () => {
    const slice = toCoreDeathEffect(death({ type: "slice", params: { angle: -45, gap: 8, edgeColour: "#ff0000" } }), 0.25, 32);
    expect(slice).toEqual({ type: "deathSlice", enabled: true, params: { t: 0.25, spriteW: 32, angle: -45, gap: 8, edgeColour: [1, 0, 0] } });
    expect(toCoreDeathEffect(death({ type: "sink", params: { shake: 2 } }), 0.5, 16).params).toEqual({ t: 0.5, spriteW: 16, shake: 2 });
    expect(toCoreDeathEffect(death({ type: "flash", params: { colour: "#0000ff", flashPortion: 0.4 } }), 0, 16).params).toEqual({ t: 0, spriteW: 16, colour: [0, 0, 1], flashPortion: 0.4 });
    expect(toCoreDeathEffect(death({ type: "burn", params: { direction: "down" } }), 1, 16).params).toMatchObject({ t: 1, direction: 1, colour: [1, 85 / 255, 85 / 255], edgeWidth: 0.1 });
    expect(toCoreDeathEffect(death({ type: "burn" }), 1, 16).params!.direction).toBe(0);
    expect(toCoreDeathEffect(death({ type: "shatter", params: { block: 3, scatter: 5 } }), 0.7, 24).params).toEqual({ t: 0.7, spriteW: 24, block: 3, scatter: 5 });
    expect(toCoreDeathEffect(death({ type: "squash", params: { widen: 0.25 } }), 0.1, 64)).toMatchObject({ type: "deathSquash", params: { widen: 0.25, spriteW: 64 } });
    // t is clamped; a bad sprite width is 0.
    expect(toCoreDeathEffect(defaultDeathEffect("sink"), 7, NaN).params).toMatchObject({ t: 1, spriteW: 0 });
  });

  it("a dissolve death is the stack's dissolve with amount = t × (1 + edgeWidth)", () => {
    const e = death({ type: "dissolve", params: { edgeWidth: 0.2, edgeColour: "#00ff00" } });
    const core = toCoreDeathEffect(e, 0.5, 32);
    expect(core).toEqual({ type: "dissolve", enabled: true, params: { amount: 0.5 * 1.2, edgeColour: [0, 1, 0], edgeWidth: 0.2 } });
    setCoreDeathProgress(core, 1);
    expect(core.params!.amount).toBeCloseTo(1.2);
    const slice = toCoreDeathEffect(defaultDeathEffect("slice"), 0, 32);
    setCoreDeathProgress(slice, 0.6);
    expect(slice.params!.t).toBe(0.6);
  });

  it("declares exactly the params it sends, and every $param token is declared", () => {
    for (const type of DEATH_EFFECT_TYPES) {
      const core = toCoreDeathEffect(defaultDeathEffect(type), 0.5, 32);
      const def = core.type === "dissolve" ? CORE_EFFECT_DEFS.dissolve : CORE_DEATH_DEFS[core.type as keyof typeof CORE_DEATH_DEFS];
      expect(Object.keys(core.params!).sort()).toEqual(Object.keys(def.params).sort());
      for (const [k, v] of Object.entries(core.params!)) expect(def.params[k]).toBe(Array.isArray(v) ? "vec3" : "float");
    }
    for (const def of Object.values(CORE_DEATH_DEFS)) {
      expect(def.params.t).toBe("float");
      for (const m of def.glsl.matchAll(/\$param\((\w+)\)/g)) expect(Object.keys(def.params)).toContain(m[1]);
    }
  });

  it("margins: slice = gap, shatter = scatter + block, squash from widen × spriteW, the others 0 or shake", () => {
    const m = (raw: Record<string, unknown>, spriteW = 32) => coreDeathMargin(toCoreDeathEffect(death(raw), 0.5, spriteW));
    expect(m({ type: "slice", params: { gap: 9 } })).toBe(9);
    expect(m({ type: "shatter", params: { block: 5, scatter: 7 } })).toBe(12);
    expect(m({ type: "squash", params: { widen: 0.5 } }, 32)).toBe(8);
    expect(m({ type: "squash", params: { widen: 0.3 } }, 21)).toBe(4); // ceil(3.15)
    expect(m({ type: "sink", params: { shake: 2.5 } })).toBe(3);
    expect(m({ type: "flash" })).toBe(0);
    expect(m({ type: "burn" })).toBe(0);
    expect(m({ type: "dissolve" })).toBe(0);
  });
});
