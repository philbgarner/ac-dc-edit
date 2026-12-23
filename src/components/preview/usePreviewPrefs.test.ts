import { describe, expect, it } from "vitest";
import { clampPaneSize, DEFAULT_PREFS, MIN_PANE, parsePrefs, serializePrefs } from "./usePreviewPrefs";

describe("parsePrefs", () => {
  it("falls back to the defaults on garbage", () => {
    for (const raw of [null, undefined, "", "{nope", "42", "[]", 7, "null"]) expect(parsePrefs(raw)).toEqual(DEFAULT_PREFS);
  });

  it("round-trips valid prefs", () => {
    const p = { open: true, dock: "bottom" as const, size: 300, sections: { party: false, log: true } };
    expect(parsePrefs(serializePrefs(p))).toEqual(p);
  });

  it("validates each field on its own", () => {
    expect(parsePrefs(JSON.stringify({ open: "yes", dock: "middle", size: "big", sections: { a: 1, b: true } })))
      .toEqual({ ...DEFAULT_PREFS, sections: { b: true } });
    expect(parsePrefs({ dock: "left" }).dock).toBe("left");
    expect(parsePrefs({ sections: [true] }).sections).toEqual({});
  });

  it("keeps sizes sane", () => {
    expect(parsePrefs({ size: 10 }).size).toBe(MIN_PANE);
    expect(parsePrefs({ size: 1e9 }).size).toBe(4000);
    expect(parsePrefs({ size: 250.6 }).size).toBe(251);
    expect(parsePrefs({ size: Number.NaN }).size).toBe(DEFAULT_PREFS.size);
  });
});

describe("clampPaneSize", () => {
  it("clamps to MIN_PANE..60% of the viewport", () => {
    expect(clampPaneSize(100, 1000)).toBe(MIN_PANE);
    expect(clampPaneSize(500, 1000)).toBe(500);
    expect(clampPaneSize(900, 1000)).toBe(600);
    expect(clampPaneSize(300, 200)).toBe(MIN_PANE); // tiny window: never below the minimum
    expect(clampPaneSize(Number.NaN, 2000)).toBe(DEFAULT_PREFS.size);
  });
});
