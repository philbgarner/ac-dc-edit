import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module without types
import { atoms, checkDocs, findSymbol, foldLine, formatFind, namesOf, nearest, parseDocs, sectionsFor, slugOf } from "../scripts/doc-find-lib.mjs";

const EVENTS = [
  "[Documentation index](../../DOCUMENTATION.md)",
  "",
  "## 11.6a Events",
  "",
  "Every event has a `levelId`.",
  "",
  "### `damage`",
  "",
  "*Payload:* `amount`",
  "",
  "The party was hurt. See `hp`.",
  "",
  "### `pause()` / `resume()`",
  "",
  "Stops `damage` too.",
  "",
  "```ts",
  "### not a heading",
  "```",
  "",
  "### Notes",
  "",
  "**Click rules.** In order:",
  "",
  "- **Doors.** Clickable.",
  "  More on doors.",
  "- **Monsters.** Attackable.",
  "",
  "## 11.6b More events",
  "",
  "| Export | Meaning |",
  "| --- | --- |",
  "| `load(a)` | Starts. |",
].join("\n");
const PARTY = "[Documentation index](../../DOCUMENTATION.md)\n\n## 11.4 Party\n\n### `damage`\n\nThe damage stat.\n";
const FILES = [
  { path: "docs/runtime/events.md", text: `${EVENTS}\n` },
  { path: "docs/runtime/party.md", text: PARTY },
];
const INDEX = {
  path: "DOCUMENTATION.md",
  text: "# Docs\n\n- [11.6a, 11.6b Events](docs/runtime/events.md)\n- [11.4 Party](docs/runtime/party.md)\n",
};
const docs = parseDocs(FILES);
const at = (name: string) => findSymbol(docs, name).shown.map((d: { path: string; start: number; end: number }) => `${d.path.split("/")[2]}:${d.start}-${d.end}`);

describe("foldLine", () => {
  const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
  it("folds at the column, indents under the text and is stable", () => {
    const out = foldLine(`  - ${words(60)}`);
    expect(out.length).toBeGreaterThan(1);
    expect(out[1].startsWith("    word")).toBe(true);
    expect(out.every((l: string) => l.length <= 120)).toBe(true);
    expect(out.flatMap((l: string) => foldLine(l))).toEqual(out);
    expect(out.map((l: string) => l.trim()).join(" ")).toBe(`- ${words(60)}`);
  });
  it("never splits a code span or a link", () => {
    expect(atoms("a `b c` [d e](f g), h")).toEqual(["a", "`b c`", "[d e](f g),", "h"]);
    const span = `\`${words(40)}\``;
    expect(foldLine(`see ${span} now`)).toContain(span);
  });
  it.each(["-", "+", "*", ">", "#", "|", "=", "1.", "2)"])("never starts a line with %s", (mark) => {
    for (let n = 20; n < 26; n++) {
      const out = foldLine(`${words(n)} ${mark} ${words(20)}`);
      expect(out.some((l: string) => l.startsWith(mark))).toBe(false);
      expect(out.join(" ")).toBe(`${words(n)} ${mark} ${words(20)}`);
    }
  });
});

describe("findSymbol", () => {
  it("reads the names of a heading", () => {
    expect(namesOf("`pause()` / `resume()`")).toEqual(["pause", "resume"]);
    expect(namesOf("Furnish…")).toEqual(["Furnish"]);
  });
  it("shows every entry with the name, whole and nothing after it", () => {
    expect(at("damage")).toEqual(["events.md:7-11", "party.md:5-7"]);
    expect(at("resume")).toEqual(["events.md:13-19"]);
  });
  it("finds table rows, bold paragraphs with their list, and bullets", () => {
    expect(at("load")).toEqual(["events.md:33-33"]);
    expect(at("click rules")).toEqual(["events.md:23-27"]);
    expect(at("Doors")).toEqual(["events.md:25-26"]);
  });
  it("lists the other places, and not the shown entry itself", () => {
    const r = findSymbol(docs, "damage");
    expect(r.mentions.map((m: { line: number }) => m.line)).toEqual([15]);
    expect(formatFind(docs, r)).toContain("docs/runtime/events.md:15 | 11.6a | Stops `damage` too.");
  });
  it("cuts a long entry at the budget and says where the rest is", () => {
    const text = formatFind(docs, findSymbol(docs, "resume"), 5);
    expect(text).toMatch(/\[lines \d+-19 not shown: sed -n '\d+,19p' docs\/runtime\/events\.md\]/);
  });
  it("moves entries over the budget to also", () => {
    const r = findSymbol(docs, "damage", { budget: 1 });
    expect([r.shown.length, r.also.length]).toEqual([1, 1]);
  });
  it("takes a name as code or the docs write it", () => {
    for (const q of ["`damage`", "damage()", "damage(id, 3)", "game.damage", "game.damage(id)"]) expect(at(q)).toEqual(at("damage"));
    expect(nearest(docs, "game.damge()")).toEqual(["damage"]);
  });
  it("finds a phrase folded over two lines, once, where it starts", () => {
    const r = findSymbol(docs, "Clickable. More  on");
    expect(r.mentions.map((m: { line: number; count: number }) => [m.line, m.count])).toEqual([[25, 1]]);
    expect(findSymbol(docs, "`hp`. ### `pause").mentions).toEqual([]);
  });
  it("survives an entry with no section, and Windows line ends", () => {
    const loose = parseDocs([{ path: "docs/a.md", text: "[x](y)\n\n### `foo`\n\nText.\n" }]);
    expect(formatFind(loose, findSymbol(loose, "foo"))).toContain("docs/a.md:3-5 | no section");
    const crlf = FILES.map((f) => ({ ...f, text: f.text.replace(/\n/g, "\r\n") }));
    expect(parseDocs(crlf)).toEqual(docs);
    expect(checkDocs(crlf, { ...INDEX, text: INDEX.text.replace(/\n/g, "\r\n") })).toEqual([]);
  });
  it("suggests near names only when they are near", () => {
    expect(nearest(docs, "damge")).toEqual(["damage"]);
    expect(nearest(docs, "zzqqx")).toEqual([]);
  });
});

describe("sectionsFor", () => {
  it("prints one, lists parts, matches titles", () => {
    expect(sectionsFor(docs, "11.6b").print.start).toBe(29);
    expect(sectionsFor(docs, "11.6").list.map((s: { label: string }) => s.label)).toEqual(["11.6a", "11.6b"]);
    expect(sectionsFor(docs, "11").list).toHaveLength(3);
    expect(sectionsFor(docs, "party").print.label).toBe("11.4");
    expect(sectionsFor(docs, "1")).toBeNull();
  });
  it("names the parts of a section that is little more than a heading", () => {
    const d = parseDocs([{ path: "docs/a.md", text: "[x](y)\n\n## 6 Traps\n\n## 6.1 Registry\n\n## 6.4a Hazards\n\n## 60 Other\n" }]);
    const hit = sectionsFor(d, "6");
    expect([hit.print.label, ...hit.parts.map((s: { label: string }) => s.label)]).toEqual(["6", "6.1", "6.4a"]);
    expect(sectionsFor(d, "6.1").parts).toEqual([]);
  });
});

describe("checkDocs", () => {
  const check = (path: string, from: string, to: string) =>
    checkDocs(FILES.map((f) => (f.path.endsWith(path) ? { ...f, text: f.text.replace(from, to) } : f)), INDEX);
  it("accepts good docs", () => expect(checkDocs(FILES, INDEX)).toEqual([]));
  it.each([
    ["party.md", "stat.", "stat. ".repeat(40), "fold this line"],
    ["party.md", "stat.", "x\n\n".repeat(7000), "characters, limit"],
    ["party.md", "11.4", "11.6a", "is also in"],
    ["party.md", "## 11.4 Party", "## Party", "a section heading is"],
    ["party.md", "stat.", "[x](nope.md)", "doesn't exist"],
    ["party.md", "stat.", "[x](events.md#nope)", "no heading #nope"],
    ["party.md", "stat.", "a\n\n### `damage`", "is twice in this file"],
    ["party.md", "[Documentation index]", "[Index]", "line 1 must link"],
    ["party.md", "## 11.4 Party\n\n", "", "must come first"],
    ["party.md", "## 11.4", "Loose text.\n\n## 11.4", "must come first"],
    ["party.md", "11.4", "11.7", "doesn't name section 11.7"],
  ])("%s: %s", (path, from, to, message) => expect(check(path, from, to).join("\n")).toContain(message));
  it("rejects a long table row and a file the index lacks", () => {
    expect(check("events.md", "| Starts. |", `| ${"x".repeat(600)} |`).join()).toContain("table row over 600");
    expect(checkDocs(FILES, { ...INDEX, text: "# Docs\n" })).toHaveLength(2);
  });
  it("makes GitHub's anchors", () => expect(slugOf("11.6b Events: `a`, b")).toBe("116b-events-a-b"));
});
