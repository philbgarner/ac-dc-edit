import { describe, expect, it } from "vitest";
import {
  BARROW_SETTINGS_KEY, DEFAULT_BARROW_URL, normaliseBarrowUrl, parseBarrowSettings, readBarrowSettings, writeBarrowSettings,
} from "./barrowSettings";

const DEFAULTS = { url: DEFAULT_BARROW_URL, model: "" };

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
}

describe("barrow settings", () => {
  it("gives the defaults for null, bad JSON or a non-object", () => {
    expect(parseBarrowSettings(null)).toEqual(DEFAULTS);
    expect(parseBarrowSettings("{nope")).toEqual(DEFAULTS);
    expect(parseBarrowSettings("42")).toEqual(DEFAULTS);
    expect(parseBarrowSettings("null")).toEqual(DEFAULTS);
    expect(parseBarrowSettings('"http://x:1"')).toEqual(DEFAULTS);
  });

  it("trims trailing slashes from the URL", () => {
    expect(normaliseBarrowUrl("  http://127.0.0.1:9000///  ")).toBe("http://127.0.0.1:9000");
    expect(parseBarrowSettings(JSON.stringify({ url: "https://barrow.local/api/" })).url).toBe("https://barrow.local/api");
  });

  it("falls back for a non-http or non-string URL", () => {
    expect(normaliseBarrowUrl("ftp://x")).toBe(DEFAULT_BARROW_URL);
    expect(normaliseBarrowUrl("javascript:alert(1)")).toBe(DEFAULT_BARROW_URL);
    expect(normaliseBarrowUrl("http://has space")).toBe(DEFAULT_BARROW_URL);
    expect(normaliseBarrowUrl(12)).toBe(DEFAULT_BARROW_URL);
    expect(normaliseBarrowUrl("")).toBe(DEFAULT_BARROW_URL);
  });

  it("trims the model and cuts it to 64 characters", () => {
    expect(parseBarrowSettings(JSON.stringify({ model: "  main  " })).model).toBe("main");
    expect(parseBarrowSettings(JSON.stringify({ model: "m".repeat(100) })).model).toHaveLength(64);
    expect(parseBarrowSettings(JSON.stringify({ model: 5 })).model).toBe("");
  });

  it("round-trips through a storage", () => {
    const s = fakeStorage();
    writeBarrowSettings({ url: "http://127.0.0.1:9999/", model: " qwen " }, s);
    expect(s.map.has(BARROW_SETTINGS_KEY)).toBe(true);
    expect(readBarrowSettings(s)).toEqual({ url: "http://127.0.0.1:9999", model: "qwen" });
  });

  it("gives the defaults without a storage or when it throws", () => {
    expect(readBarrowSettings(null)).toEqual(DEFAULTS);
    expect(readBarrowSettings({ getItem: () => { throw new Error("denied"); } })).toEqual(DEFAULTS);
    expect(() => writeBarrowSettings(DEFAULTS, { setItem: () => { throw new Error("full"); } })).not.toThrow();
    expect(() => writeBarrowSettings(DEFAULTS, null)).not.toThrow();
  });
});
