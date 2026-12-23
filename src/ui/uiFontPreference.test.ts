// @ts-expect-error node types are not installed; vitest runs under node
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readUiFont, writeUiFont, uiFontAttribute, SVG_LABEL_SIZE, UI_FONT_KEY } from "./uiFontPreference";
import modalRaw from "../components/textures/TexturePackModal.tsx?raw";
import viewportRaw from "../components/viewport/EditorViewport.tsx?raw";

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("uiFontPreference", () => {
  it("defaults to classic", () => expect(readUiFont(mem())).toBe("classic"));
  it("reads current", () => expect(readUiFont(mem({ [UI_FONT_KEY]: "current" }))).toBe("current"));
  it("falls back on garbage", () => {
    for (const v of ["comic", ""]) expect(readUiFont(mem({ [UI_FONT_KEY]: v }))).toBe("classic");
    expect(readUiFont({ getItem: () => null, setItem: () => {} })).toBe("classic");
    expect(readUiFont(null)).toBe("classic");
  });
  it("round-trips", () => {
    const s = mem();
    writeUiFont("current", s);
    expect(readUiFont(s)).toBe("current");
    writeUiFont("classic", s);
    expect(readUiFont(s)).toBe("classic");
  });
  it("survives throwing storage", () => {
    const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
    expect(readUiFont(bad)).toBe("classic");
    expect(() => writeUiFont("current", bad)).not.toThrow();
  });
  it("attribute passes through", () => {
    expect(uiFontAttribute("classic")).toBe("classic");
    expect(uiFontAttribute("current")).toBe("current");
  });
  it("svg sizes", () => {
    expect(SVG_LABEL_SIZE.classic).toBe(16);
    expect(SVG_LABEL_SIZE.current).toBe(10);
  });
});

// The CSS plugin transforms ?raw imports of .css files, so read the source through node:fs (no @types/node here).
const stylesDir = new URL("../styles/", import.meta.url);
const sheets = (readdirSync(stylesDir) as string[]).filter((f) => f.endsWith(".module.css")).map((f) => [f, readFileSync(new URL(f, stylesDir), "utf8") as string] as const);

describe("16px grid scan", () => {
  const read = (raw: string) => raw.split("\n");
  const bad = (lines: string[], re: RegExp, allow: (l: string) => boolean) =>
    lines.map((l, i) => [i + 1, l] as const).filter(([, l]) => re.test(l) && !allow(l));

  it("the stylesheets have no literal px font sizes outside var() unless exempted", () => {
    expect(sheets.length).toBeGreaterThan(5);
    // Guards against the scan reading transformed files.
    expect(sheets.flatMap(([, raw]) => read(raw)).filter((l) => l.includes("font-grid-exempt"))).toHaveLength(3);
    for (const [file, raw] of sheets) {
      const hits = bad(read(raw), /^\s*font(-size)?\s*:\s*[^;]*\d+(\.\d+)?px/, (l) => l.includes("font-grid-exempt") || /font(-size)?\s*:\s*var\(/.test(l));
      expect(hits, file).toEqual([]);
    }
  });
  it("TexturePackModal has no literal fontSize", () => {
    expect(bad(read(modalRaw), /fontSize\s*:\s*\d/, () => false)).toEqual([]);
  });
  it("EditorViewport has no literal SVG font-size", () => {
    expect(bad(read(viewportRaw), /font-size="\d/, () => false)).toEqual([]);
  });
});
