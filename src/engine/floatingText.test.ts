import { describe, expect, it } from "vitest";
import { FADE_START, FLOAT_MS, FLOAT_RISE_CELLS, MAX_TEXT_CHARS, STAGGER_MS, createStaggerQueue, glyphNames, glyphSlots, layout, progressAt } from "./floatingText";
import { asciiCode } from "./asciiGlyphs";

describe("glyphNames", () => {
  it("maps characters to ascii/NNN names (CP437 codes)", () => {
    expect(glyphNames("Miss")).toEqual(["ascii/077", "ascii/105", "ascii/115", "ascii/115"]);
    expect(glyphNames("12")).toEqual(["ascii/049", "ascii/050"]);
    expect(glyphNames("-5")).toEqual(["ascii/045", "ascii/053"]);
  });

  it("every name it gives is a real glyph", () => {
    for (const n of glyphNames("Hello, World! 0123456789 +-")) expect(asciiCode(n)).not.toBeNull();
  });

  it("drops characters with no glyph (controls, emoji, NUL, unmapped Unicode)", () => {
    expect(glyphNames("a\nb\tc\u0000d")).toEqual(["ascii/097", "ascii/098", "ascii/099", "ascii/100"]);
    expect(glyphNames("😀7日")).toEqual(["ascii/055"]);
    expect(glyphNames("😀")).toEqual([]);
  });

  it("uses the CP437 code for characters outside ASCII", () => {
    expect(glyphNames("é")).toEqual(["ascii/130"]);
  });

  it("is safe for anything that is not a string", () => {
    for (const v of [undefined, null, 5, {}, [], ["a"], () => "a"]) expect(glyphNames(v)).toEqual([]);
  });

  it("caps the length", () => {
    expect(glyphNames("9".repeat(100))).toHaveLength(MAX_TEXT_CHARS);
    expect(glyphSlots("a ".repeat(100)).length).toBeLessThanOrEqual(MAX_TEXT_CHARS);
  });

  it("does not treat host text as anything but a name key (prototype-like words are plain letters)", () => {
    expect(glyphNames("__proto__")).toHaveLength(9);
    expect(glyphNames("constructor")).toHaveLength(11);
  });
});

describe("glyphSlots", () => {
  it("keeps one gap for spaces, trims the ends and collapses runs", () => {
    expect(glyphSlots("  a   b  ")).toEqual(["ascii/097", null, "ascii/098"]);
    expect(glyphSlots("   ")).toEqual([]);
    expect(glyphNames("a b")).toEqual(["ascii/097", "ascii/098"]);
  });
});

describe("layout", () => {
  it("centres the glyphs on 0", () => {
    expect(layout(1, 0.2)).toEqual([0]);
    const three = layout(3, 0.2);
    expect(three).toEqual([-0.2, 0, 0.2]);
    const four = layout(4, 0.5);
    expect(four[0]! + four[3]!).toBeCloseTo(0);
    expect(four[1]! + four[2]!).toBeCloseTo(0);
    expect(four[1]! - four[0]!).toBeCloseTo(0.5);
  });

  it("copes with no glyphs and bad counts", () => {
    expect(layout(0, 1)).toEqual([]);
    expect(layout(-3, 1)).toEqual([]);
    expect(layout(Number.NaN, 1)).toEqual([]);
  });
});

describe("progressAt", () => {
  it("starts fully opaque on the spot and is not done", () => {
    expect(progressAt(0)).toEqual({ rise: 0, alpha: 1, done: false });
  });

  it("stays opaque until the fade starts, then fades to 0 at the end", () => {
    expect(progressAt(FLOAT_MS * FADE_START).alpha).toBe(1);
    expect(progressAt(FLOAT_MS * 0.65).alpha).toBeCloseTo(0.5, 5);
    const end = progressAt(FLOAT_MS);
    expect(end.alpha).toBe(0);
    expect(end.rise).toBeCloseTo(FLOAT_RISE_CELLS);
    expect(end.done).toBe(true);
    expect(progressAt(FLOAT_MS - 1).done).toBe(false);
  });

  it("fades monotonically and rises monotonically", () => {
    let prev = progressAt(0);
    for (let t = 10; t <= FLOAT_MS + 100; t += 10) {
      const p = progressAt(t);
      expect(p.alpha).toBeLessThanOrEqual(prev.alpha);
      expect(p.rise).toBeGreaterThanOrEqual(prev.rise);
      prev = p;
    }
  });

  it("clamps outside the life and for junk input", () => {
    expect(progressAt(-500)).toEqual({ rise: 0, alpha: 1, done: false });
    expect(progressAt(FLOAT_MS * 5)).toMatchObject({ alpha: 0, done: true });
    expect(progressAt(Number.NaN).alpha).toBe(1);
  });
});

describe("stagger queue", () => {
  it("starts the first number at once and later ones STAGGER_MS after the previous start", () => {
    const q = createStaggerQueue();
    expect(q.schedule("m", 1000)).toBe(1000);
    expect(q.schedule("m", 1000)).toBe(1000 + STAGGER_MS);
    expect(q.schedule("m", 1000)).toBe(1000 + 2 * STAGGER_MS);
  });

  it("a number asked for after the stagger has passed starts at once (the queue has emptied)", () => {
    const q = createStaggerQueue();
    q.schedule("m", 1000);
    q.schedule("m", 1000);
    expect(q.schedule("m", 1000 + 2 * STAGGER_MS + 40)).toBe(1000 + 2 * STAGGER_MS + 40);
  });

  it("targets don't affect each other", () => {
    const q = createStaggerQueue();
    q.schedule("a", 500);
    q.schedule("a", 500);
    expect(q.schedule("b", 500)).toBe(500);
    expect(q.schedule("a", 500)).toBe(500 + 2 * STAGGER_MS);
  });

  it("forgets finished entries, and clear() forgets all", () => {
    const q = createStaggerQueue();
    q.schedule("a", 0);
    q.schedule("b", 0);
    expect(q.size).toBe(2);
    q.schedule("c", FLOAT_MS + 1);
    expect(q.size).toBe(1);
    q.clear();
    expect(q.size).toBe(0);
  });

  it("host ids such as __proto__ are plain keys", () => {
    const q = createStaggerQueue();
    expect(q.schedule("__proto__", 10)).toBe(10);
    expect(q.schedule("__proto__", 10)).toBe(10 + STAGGER_MS);
    expect(q.schedule("constructor", 10)).toBe(10);
  });
});
