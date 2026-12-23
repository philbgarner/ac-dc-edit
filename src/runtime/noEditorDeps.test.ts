/**
 * The runtime bundle guarantee: nothing the runtime entry (index.ts) reaches imports React Flow,
 * React, or anything under src/components (editor-only code).
 */
import { describe, expect, it } from "vitest";
// @ts-expect-error node types are not installed; vitest runs under node
import { existsSync, readFileSync, statSync } from "node:fs";
// @ts-expect-error node types are not installed; vitest runs under node
import { dirname, relative, resolve, sep } from "node:path";
// @ts-expect-error node types are not installed; vitest runs under node
import { fileURLToPath } from "node:url";

const here: string = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, "..");
const ENTRY = resolve(here, "index.ts");
const STATIC = /(?:import|export)[^'"]*from\s*["'](\.[^"']+)["']/g;
const DYNAMIC = /import\(\s*["'](\.[^"']+)["']\s*\)/g;
const SIDE_EFFECT = /import\s*["'](\.[^"']+)["']/g;

function resolveSpec(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, resolve(base, "index.ts")]) {
    if (existsSync(c) && statSync(c).isFile() && /\.tsx?$/.test(c)) return c;
  }
  return null;
}

/** Every source file the runtime entry reaches through relative imports, with its text. */
function runtimeGraph(): Map<string, string> {
  const seen = new Map<string, string>();
  const stack: string[] = [ENTRY];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    const text: string = readFileSync(file, "utf8");
    seen.set(file, text);
    for (const re of [STATIC, DYNAMIC, SIDE_EFFECT]) {
      for (const m of text.matchAll(re) as IterableIterator<RegExpMatchArray>) {
        const next = resolveSpec(file, m[1]);
        if (next && !seen.has(next)) stack.push(next);
      }
    }
  }
  return seen;
}

describe("the runtime's import graph", () => {
  const graph = runtimeGraph();
  const rel = (f: string) => relative(SRC, f).split(sep).join("/");

  it("walks a real graph", () => {
    expect(graph.size).toBeGreaterThan(20);
    expect([...graph.keys()].map(rel)).toContain("model/dialogue.ts");
  });

  it("never reaches @xyflow", () => {
    const bad = [...graph].filter(([, t]) => t.includes("@xyflow")).map(([f]) => rel(f));
    expect(bad, `runtime-reachable files mentioning @xyflow: ${bad.join(", ")}`).toEqual([]);
  });

  it("never imports react", () => {
    const bad = [...graph].filter(([, t]) => /from\s*["']react["']/.test(t)).map(([f]) => rel(f));
    expect(bad, `runtime-reachable files importing react: ${bad.join(", ")}`).toEqual([]);
  });

  it("never reaches src/components", () => {
    const bad = [...graph.keys()].map(rel).filter((f) => f.startsWith("components/"));
    expect(bad, `runtime-reachable editor components: ${bad.join(", ")}`).toEqual([]);
  });
});
