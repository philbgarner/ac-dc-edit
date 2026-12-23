import { expect, it } from "vitest";
// @ts-expect-error no Node types in this project
import { readdirSync, readFileSync } from "node:fs";
// @ts-expect-error plain JS module without types
import { checkDocs } from "../scripts/doc-find-lib.mjs";

const root = new URL("../", import.meta.url);
const read = (path: string) => ({ path, text: readFileSync(new URL(path, root), "utf8") as string });

// Sizes, folding, links, section numbers and the index: the rules are at the bottom of DOCUMENTATION.md.
it("docs/ keeps its rules", () => {
  const files = (readdirSync(new URL("docs/", root), { recursive: true }) as string[])
    .map((p) => `docs/${p.replace(/\\/g, "/")}`)
    .filter((p) => p.endsWith(".md"))
    .map(read);
  expect(files.length).toBeGreaterThan(40);
  expect(checkDocs(files, read("DOCUMENTATION.md"))).toEqual([]);
});
