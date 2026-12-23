// Command line for scripts/doc-find.sh: reads docs/**/*.md and prints. The logic is in doc-find-lib.mjs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findSymbol, formatFind, formatSections, nearest, parseDocs, sectionsFor } from "./doc-find-lib.mjs";

const USAGE = `scripts/doc-find.sh <name>            the entry that defines a method, event, option, trap, panel..., then who mentions it
scripts/doc-find.sh --section 11.6b   one section; a number in several parts (11.6) lists the parts
scripts/doc-find.sh --toc [11]        every section (or those under a number): label, file and lines, cost, title
Exit: 0 found, 1 nothing found (near spellings on stderr), 2 usage or no docs/`;
const fail = (code, text) => {
  console.error(text);
  process.exit(code);
};

const args = process.argv.slice(2);
if (args[0] === "-h" || args[0] === "--help") {
  console.log(USAGE);
  process.exit(0);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!existsSync(join(root, "docs"))) fail(2, "doc-find: no docs/ folder");
const files = readdirSync(join(root, "docs"), { recursive: true })
  .map((p) => `docs/${String(p).replaceAll("\\", "/")}`)
  .filter((p) => p.endsWith(".md"))
  .sort()
  .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
const docs = parseDocs(files);

if (args[0] === "--toc" || args[0] === "-t") {
  const under = args[1] ?? "";
  // "11" is 11, 11.1 ... 11.9, not 1 or 110
  const all = docs.sections.filter((s) => !under || (s.label.startsWith(under) && !/^\d/.test(s.label.slice(under.length))));
  if (!all.length) fail(1, `doc-find: no section ${under}`);
  console.log(formatSections(docs, all));
} else if (args[0] === "--section" || args[0] === "-s") {
  if (!args[1]) fail(2, "doc-find: --section needs a number like 11.6b, or a title");
  const hit = sectionsFor(docs, args[1]);
  if (!hit) fail(1, `doc-find: no section "${args[1]}" (see --toc)`);
  if (hit.list) console.log(`"${args[1]}" is in ${hit.list.length} sections; read one with --section <label>:\n${formatSections(docs, hit.list)}`);
  else {
    console.log(formatSections(docs, [hit.print]));
    console.log(docs.lines.get(hit.print.path).slice(hit.print.start - 1, hit.print.end).join("\n").trimEnd());
    if (hit.parts.length) console.log(`\nits parts, each with --section <label>:\n${formatSections(docs, hit.parts)}`);
  }
} else if (!args[0] || args[0].startsWith("-")) fail(2, USAGE);
else {
  const query = args.join(" ");
  const found = findSymbol(docs, query);
  if (!found.shown.length && !found.mentions.length) {
    const near = nearest(docs, query);
    fail(1, `doc-find: nothing about "${query}" in docs/${near.length ? `\nnear: ${near.join(", ")}` : "\ntry one word, or --toc"}`);
  }
  if (!found.shown.length) console.log(`no entry of its own; mentioned in:`);
  console.log(formatFind(docs, found));
}
