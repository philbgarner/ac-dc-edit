// @ts-expect-error node types are not installed; vitest runs under node
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The CSS plugin transforms .css imports, so the stylesheets are read through node:fs.
const dir = new URL("./", import.meta.url);
const sheets = new Map((readdirSync(dir) as string[]).filter((f) => f.endsWith(".module.css")).map((f) => [f, classesOf(readFileSync(new URL(f, dir), "utf8"))]));
const components = { ...import.meta.glob<string>("../components/**/*.tsx", { query: "?raw", import: "default", eager: true }), ...import.meta.glob<string>("../App.tsx", { query: "?raw", import: "default", eager: true }) };

/** The class names a stylesheet defines (not the ones inside :global(...)). */
function classesOf(css: string): Set<string> {
  const out = new Set<string>();
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/:global\([^)]*\)/g, "");
  for (const [, selector] of bare.matchAll(/([^{}]+)\{/g)) for (const [, name] of selector.matchAll(/\.([A-Za-z_][\w-]*)/g)) out.add(name);
  return out;
}

describe("CSS modules", () => {
  it("scans every stylesheet and component", () => {
    expect(sheets.size).toBe(11);
    expect(Object.keys(components).length).toBeGreaterThan(30);
  });

  it("every class a component uses is in the stylesheet it takes it from", () => {
    const missing: string[] = [];
    let uses = 0;
    for (const [file, text] of Object.entries(components)) {
      for (const [, name, sheet] of text.matchAll(/import (\w+) from "[^"]*\/([\w-]+\.module\.css)"/g)) {
        for (const [, cls] of text.matchAll(new RegExp(`(?<![\\w./])${name}\\.(\\w+)`, "g"))) {
          uses++;
          if (!sheets.get(sheet)?.has(cls)) missing.push(`${file}: ${name}.${cls} is not in ${sheet}`);
        }
      }
    }
    expect(uses).toBeGreaterThan(300);
    expect(missing).toEqual([]);
  });

  it("no class is defined in two stylesheets", () => {
    const home = new Map<string, string>();
    const twice: string[] = [];
    for (const [file, classes] of sheets) for (const c of classes) {
      if (home.has(c)) twice.push(`${c}: ${home.get(c)} and ${file}`);
      home.set(c, file);
    }
    expect(twice).toEqual([]);
  });

  it("base and controls load before the app", () => {
    const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8") as string;
    const at = ["base.module.css", "controls.module.css", "./App"].map((s) => main.indexOf(s));
    expect(at[0]).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});
