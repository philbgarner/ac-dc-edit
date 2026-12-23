import { describe, expect, it } from "vitest";
import {
  EFFECT_SCHEMA,
  EFFECT_TYPES,
  MAX_EFFECTS,
  defaultEffect,
  dissolveAmountAt,
  effectMarginPx,
  effectsOf,
  hasEffects,
  moveEffectTo,
  nextEffectId,
  normaliseEffects,
  patchEffectParams,
  remapEffectColours,
  removeEffect,
  setEffectEnabledIn,
  type SpriteEffect,
} from "./spriteEffects";
import type { PlacedObject } from "./types";

const obj = (o: Partial<PlacedObject>): PlacedObject => ({ id: "o1", kind: "decoration", x: 0, z: 0, props: {}, ...o }) as PlacedObject;

describe("defaultEffect", () => {
  it("matches the schema for every type", () => {
    for (const t of EFFECT_TYPES) {
      const e = defaultEffect(t, "fx3");
      expect(e).toMatchObject({ id: "fx3", type: t, enabled: true });
      expect(Object.keys(e.params)).toEqual(Object.keys(EFFECT_SCHEMA[t].params));
      for (const [k, p] of Object.entries(EFFECT_SCHEMA[t].params)) expect(e.params[k]).toBe(p.default);
    }
    expect(defaultEffect("outline").params).toEqual({ width: 1, colour: "#ffffff" });
    expect(defaultEffect("dissolve").params).toEqual({ amount: 0, edgeColour: "#ff5555", edgeWidth: 0.05, play: "none", durationMs: 1000 });
  });
});

describe("nextEffectId", () => {
  it("fills gaps", () => {
    expect(nextEffectId([])).toBe("fx1");
    expect(nextEffectId([{ id: "fx1" }, { id: "fx3" }])).toBe("fx2");
    expect(nextEffectId([{ id: "fx1" }, { id: "fx2" }])).toBe("fx3");
  });
});

describe("normaliseEffects", () => {
  it("returns [] for non-arrays", () => {
    expect(normaliseEffects(undefined)).toEqual([]);
    expect(normaliseEffects({ type: "outline" })).toEqual([]);
    expect(normaliseEffects("outline")).toEqual([]);
  });

  it("clamps every numeric param", () => {
    const [o, f, w, g, d] = normaliseEffects([
      { id: "fx1", type: "outline", params: { width: 9.6 } },
      { id: "fx2", type: "flicker", params: { speed: 99, minBrightness: -1 } },
      { id: "fx3", type: "wobble", params: { amplitude: 20, speed: 0 } },
      { id: "fx4", type: "glow", params: { radius: 0.2, strength: 5, pulseSpeed: 50 } },
      { id: "fx5", type: "dissolve", params: { amount: 2, edgeWidth: 1, durationMs: 5 } },
    ]);
    expect(o!.params.width).toBe(4);
    expect(f!.params).toMatchObject({ speed: 20, minBrightness: 0 });
    expect(w!.params).toMatchObject({ amplitude: 8, speed: 0.1 });
    expect(g!.params).toMatchObject({ radius: 1, strength: 2, pulseSpeed: 10 });
    expect(d!.params).toMatchObject({ amount: 1, edgeWidth: 0.25, durationMs: 100 });
  });

  it("rounds ints and resets non-finite numbers to the default", () => {
    const [o] = normaliseEffects([{ type: "outline", params: { width: 2.4 } }]);
    expect(o!.params.width).toBe(2);
    const [g] = normaliseEffects([{ type: "glow", params: { radius: NaN, strength: "1" } }]);
    expect(g!.params).toMatchObject({ radius: 4, strength: 1 });
  });

  it("fixes a bad hex to the default and lowercases a good one", () => {
    const [a, b] = normaliseEffects([
      { type: "outline", params: { colour: "#ABCDEF" } },
      { type: "glow", params: { colour: "red" } },
    ]);
    expect(a!.params.colour).toBe("#abcdef");
    expect(b!.params.colour).toBe("#ffff55");
  });

  it("drops unknown types and keys, and bad choices reset", () => {
    const out = normaliseEffects([
      { type: "explode" },
      null,
      { type: "__proto__" },
      { type: "toString" },
      { type: "wobble", params: { axis: "z", junk: 1 } },
      { type: "dissolve", params: { play: "loop" } },
    ]);
    expect(out.map((e) => e.type)).toEqual(["wobble", "dissolve"]);
    expect(out[0]!.params).toEqual({ amplitude: 1, speed: 1, axis: "x" });
    expect(out[1]!.params.play).toBe("loop");
  });

  it("assigns missing ids and keeps the later of two duplicate ids by renumbering it", () => {
    const out = normaliseEffects([
      { id: "fx2", type: "outline" },
      { type: "glow" },
      { id: "fx2", type: "flicker" },
      { id: "bad id!", type: "wobble" },
    ]);
    expect(out.map((e) => [e.id, e.type])).toEqual([
      ["fx2", "outline"],
      ["fx1", "glow"],
      ["fx3", "flicker"],
      ["fx4", "wobble"],
    ]);
  });

  it("keeps enabled false and defaults it to true", () => {
    const [a, b] = normaliseEffects([{ type: "outline", enabled: false }, { type: "outline", enabled: "no" }]);
    expect(a!.enabled).toBe(false);
    expect(b!.enabled).toBe(true);
  });

  it("caps the list at 8", () => {
    const out = normaliseEffects(Array.from({ length: 12 }, () => ({ type: "flicker" })));
    expect(out).toHaveLength(MAX_EFFECTS);
    expect(new Set(out.map((e) => e.id)).size).toBe(MAX_EFFECTS);
  });
});

describe("list helpers", () => {
  const stack = (): SpriteEffect[] => [defaultEffect("outline", "fx1"), defaultEffect("glow", "fx2"), defaultEffect("flicker", "fx3")];

  it("moveEffectTo clamps and keeps ids", () => {
    expect(moveEffectTo(stack(), "fx1", 99).map((e) => e.id)).toEqual(["fx2", "fx3", "fx1"]);
    expect(moveEffectTo(stack(), "fx3", -5).map((e) => e.id)).toEqual(["fx3", "fx1", "fx2"]);
    const s = stack();
    expect(moveEffectTo(s, "nope", 0)).toBe(s);
  });

  it("removeEffect and setEffectEnabledIn", () => {
    expect(removeEffect(stack(), "fx2").map((e) => e.id)).toEqual(["fx1", "fx3"]);
    expect(setEffectEnabledIn(stack(), "fx2", false)[1]!.enabled).toBe(false);
  });

  it("patchEffectParams ignores unknown keys and keeps the old value for invalid ones", () => {
    const out = patchEffectParams(stack(), "fx1", { width: 3, junk: 5, colour: "nope" });
    expect(out[0]!.params).toEqual({ width: 3, colour: "#ffffff" });
    expect(patchEffectParams(stack(), "fx2", { radius: 100, colour: "#00FF00" })[1]!.params).toMatchObject({ radius: 16, colour: "#00ff00" });
    const s = stack();
    expect(patchEffectParams(s, "nope", { width: 2 })).toBe(s);
  });
});

describe("dissolveAmountAt", () => {
  const d = (play: string, amount = 0.3) => ({ ...defaultEffect("dissolve"), params: { ...defaultEffect("dissolve").params, play, amount, durationMs: 1000 } });

  it("none returns amount", () => {
    expect(dissolveAmountAt(d("none"), 500)).toBeCloseTo(0.3);
  });
  it("out goes 0 to 1 then holds", () => {
    expect(dissolveAmountAt(d("out"), 0)).toBe(0);
    expect(dissolveAmountAt(d("out"), 500)).toBeCloseTo(0.5);
    expect(dissolveAmountAt(d("out"), 1000)).toBe(1);
    expect(dissolveAmountAt(d("out"), 5000)).toBe(1);
  });
  it("in goes 1 to 0 then holds", () => {
    expect(dissolveAmountAt(d("in"), 0)).toBe(1);
    expect(dissolveAmountAt(d("in"), 250)).toBeCloseTo(0.75);
    expect(dissolveAmountAt(d("in"), 1000)).toBe(0);
    expect(dissolveAmountAt(d("in"), 3000)).toBe(0);
  });
  it("loop goes out then in, repeating", () => {
    expect(dissolveAmountAt(d("loop"), 0)).toBe(0);
    expect(dissolveAmountAt(d("loop"), 500)).toBeCloseTo(0.5);
    expect(dissolveAmountAt(d("loop"), 1000)).toBeCloseTo(1);
    expect(dissolveAmountAt(d("loop"), 1500)).toBeCloseTo(0.5);
    expect(dissolveAmountAt(d("loop"), 2000)).toBeCloseTo(0);
    expect(dissolveAmountAt(d("loop"), 2250)).toBeCloseTo(0.25);
    expect(dissolveAmountAt(d("loop"), 3500)).toBeCloseTo(0.5);
  });
  it("other types give 0", () => {
    expect(dissolveAmountAt(defaultEffect("glow"), 10)).toBe(0);
  });
});

describe("effectMarginPx", () => {
  it("uses enabled entries only", () => {
    const outline = { ...defaultEffect("outline", "fx1"), params: { width: 3, colour: "#ffffff" } };
    const glow = { ...defaultEffect("glow", "fx2"), enabled: false, params: { ...defaultEffect("glow").params, radius: 10 } };
    expect(effectMarginPx([outline, glow])).toBe(3);
    expect(effectMarginPx([outline, { ...glow, enabled: true }])).toBe(10);
    expect(effectMarginPx([])).toBe(0);
  });
});

describe("remapEffectColours", () => {
  it("maps only colour params and returns the same array when unchanged", () => {
    const stack = normaliseEffects([
      { type: "outline", params: { colour: "#aa0000" } },
      { type: "dissolve", params: { edgeColour: "#aa0000", play: "none" } },
      { type: "flicker" },
    ]);
    const map = (h: string) => (h === "#aa0000" ? "#ff0000" : h);
    const out = remapEffectColours(stack, map);
    expect(out[0]!.params.colour).toBe("#ff0000");
    expect(out[1]!.params.edgeColour).toBe("#ff0000");
    expect(out[1]!.params.play).toBe("none");
    expect(out[2]).toBe(stack[2]);
    expect(remapEffectColours(stack, (h) => h)).toBe(stack);
  });
});

describe("hasEffects and effectsOf", () => {
  it("is true for a billboard decoration and the player start, false for a decal decoration", () => {
    expect(hasEffects(obj({ kind: "decoration", props: { display: "billboard" } }))).toBe(true);
    expect(hasEffects(obj({ kind: "playerStart" }))).toBe(true);
    expect(hasEffects(obj({ kind: "decoration", props: { display: "floor" } }))).toBe(false);
    expect(hasEffects(obj({ kind: "decoration", props: { display: "wall" } }))).toBe(false);
    expect(hasEffects(obj({ kind: "monster" }))).toBe(true);
    expect(hasEffects(obj({ kind: "trap", trapType: "door" }))).toBe(false);
    expect(hasEffects(obj({ kind: "trap", trapType: "gateAnd" }))).toBe(false);
  });

  it("effectsOf cleans the stored stack", () => {
    expect(effectsOf(obj({}))).toEqual([]);
    expect(effectsOf(obj({ props: { effects: [{ type: "outline" }, { type: "bad" }] } })).map((e) => e.type)).toEqual(["outline"]);
  });
});
