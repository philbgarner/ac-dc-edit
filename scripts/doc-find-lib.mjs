// Pure helpers for scripts/doc-find.mjs and src/docs.test.ts (no file access).
// A docs file is: line 1 a link to the index, then "## <label> <title>" sections ("## 11.6b Events: ..."),
// then "### <name>" entries. Labels are permanent: code, error messages and old plans cite them.

export const FOLD = 120; // prose column
export const MAX_FILE = 18000; // characters, ~4,500 tokens
export const MAX_INDEX = 10000;
export const MAX_ROW = 600; // a longer table row becomes a "### " entry
const LABELLED = /^## (\d+(?:\.\d+)?[a-z]?) (.+)$/;
const SEPARATOR = /^\s*\|[\s:|-]+$/;
// A word that would start a list, heading, quote, table, rule or fence if a line began with it.
const CANT_START = /^(?:[-+*>|=#]|\d+[.)]$|```|~~~)/;
const KIND_ORDER = { entry: 0, row: 1, lead: 2, section: 3 };

export const isFence = (line) => /^\s*(?:```|~~~)/.test(line);
/** "  - ", "3. " or the plain indent a line starts with. */
export const markerOf = (line) => /^\s*(?:[-*]|\d+\.)\s+/.exec(line)?.[0] ?? /^\s*/.exec(line)[0];

/** Words split at spaces; a code span or a [link](target) never splits. */
export function atoms(text) {
  const out = [];
  let word = "";
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i);
    const ticks = /^`+/.exec(rest)?.[0];
    if (ticks) {
      const close = new RegExp(`(?<!\`)${ticks}(?!\`)`, "g");
      close.lastIndex = i + ticks.length;
      const m = close.exec(text);
      const end = m ? m.index + ticks.length : i + ticks.length;
      word += text.slice(i, end);
      i = end;
      continue;
    }
    const link = /^\[[^\]]*\]\([^)]*\)/.exec(rest)?.[0];
    if (link) {
      word += link;
      i += link.length;
      continue;
    }
    if (text[i] === " ") {
      if (word) out.push(word);
      word = "";
    } else word += text[i];
    i++;
  }
  if (word) out.push(word);
  return out;
}

/** One prose line folded at `col`, continuation lines indented under the text. A line may stay longer only when
 *  it has no safe place to break. foldLine(x) of each returned line is that line again. */
export function foldLine(line, col = FOLD) {
  if (line.length <= col) return [line];
  const marker = markerOf(line);
  const indent = " ".repeat(marker.length);
  const out = [];
  let words = [];
  const width = (list) => marker.length + list.join(" ").length;
  const flush = (list) => out.push((out.length ? indent : marker) + list.join(" "));
  for (const word of atoms(line.slice(marker.length))) {
    if (words.length && width([...words, word]) > col) {
      const next = [word];
      while (words.length > 1 && CANT_START.test(next[0])) next.unshift(words.pop());
      if (CANT_START.test(next[0])) words.push(...next);
      else {
        flush(words);
        words = next;
      }
    } else words.push(word);
  }
  flush(words);
  return out;
}

/** Roughly what lines start..end (1-based, inclusive) cost to read: characters / 4. */
export function tokensFor(lines, start, end) {
  let chars = 0;
  for (let i = start; i <= end && i <= lines.length; i++) chars += lines[i - 1].length + 1;
  return Math.floor(chars / 4);
}

/** The names a heading, bold lead-in or first cell defines: the leading identifier of each code span, and the plain text. */
export function namesOf(text) {
  const spans = [...text.matchAll(/`([^`]+)`/g)].map((m) => /^[\w$]+/.exec(m[1].trim())?.[0] ?? m[1]);
  const plain = text.replace(/[*`]/g, "").replace(/\(.*$/, "").replace(/[….:]+$/, "").trim();
  return [...new Set([...spans, plain].filter(Boolean))];
}

/** 4.7, 11.6, 11.6a, 11.6b, 11.10 in that order. */
const byLabel = (a, b) => {
  const [x, y] = [a, b].map((s) => s.label.replace(/[a-z]$/, "").split(".").map(Number));
  return x[0] - y[0] || (x[1] ?? 0) - (y[1] ?? 0) || a.label.localeCompare(b.label);
};

/** A file with plain line ends, whatever the checkout wrote. */
const unix = (f) => ({ ...f, text: f.text.replace(/\r\n/g, "\n") });

/** files: { path, text }[]. Returns { sections, defs, lines }:
 *  sections { label, title, path, start, end }; defs { kind, names, path, start, end, section }; lines Map path -> string[]. */
export function parseDocs(files) {
  const sections = [];
  const defs = [];
  const lines = new Map();
  for (const { path, text } of files.map(unix)) {
    const L = text.replace(/\n$/, "").split("\n");
    lines.set(path, L);
    const heads = [];
    const mine = [];
    let section = null;
    let code = false;
    L.forEach((line, k) => {
      const start = k + 1;
      if (isFence(line)) code = !code;
      if (code || isFence(line)) return;
      const label = LABELLED.exec(line);
      if (label) {
        section = { label: label[1], title: label[2], path, start, end: 0 };
        sections.push(section);
        heads.push({ start, level: 2 });
        mine.push({ kind: "section", names: namesOf(label[2]), start });
      } else if (line.startsWith("### ")) {
        heads.push({ start, level: 3 });
        if (line !== "### Notes") mine.push({ kind: "entry", names: namesOf(line.slice(4)), start });
      } else if (line.startsWith("|")) {
        if (!SEPARATOR.test(line) && !SEPARATOR.test(L[k + 1] ?? ""))
          mine.push({ kind: "row", names: namesOf(/^\|\s*((?:`[^`]*`|[^|])*)/.exec(line)[1]), start, end: start });
      } else {
        const lead = /^\s*(?:[-*] |\d+\. )?\*\*(.+?)\*\*/.exec(line);
        const indent = markerOf(line).trim() ? /^\s*/.exec(line)[0].length : -1; // -1 = a paragraph
        if (lead) mine.push({ kind: "lead", names: namesOf(lead[1]), start, indent });
      }
      const d = mine.at(-1);
      if (d?.start === start) d.section = section;
    });
    const before = (start, level) => (heads.find((h) => h.start > start && h.level <= level)?.start ?? L.length + 1) - 1;
    for (const s of sections) if (s.path === path) s.end = before(s.start, 2);
    for (const { indent, ...d } of mine) {
      if (d.kind === "section") d.end = before(d.start, 2);
      if (d.kind === "entry") d.end = before(d.start, 3);
      if (d.kind === "lead") {
        // a bullet runs to the next line that isn't indented under it; a paragraph to the next bold lead-in
        const limit = before(d.start, 3);
        let inCode = false;
        d.end = d.start;
        for (let n = d.start + 1; n <= limit; n++) {
          const line = L[n - 1];
          if (isFence(line)) inCode = !inCode;
          const stop = indent >= 0 ? /^\s*/.exec(line)[0].length <= indent : line.startsWith("**");
          if (!inCode && line.trim() && stop) break;
          d.end = n;
        }
      }
      while (d.end > d.start && !L[d.end - 1].trim()) d.end--;
      defs.push({ ...d, path });
    }
  }
  return { sections: sections.sort(byLabel), defs, lines };
}

/** Ways to read a query, as typed first: `applyDamage()` and game.applyDamage also mean applyDamage. */
function readings(query) {
  const raw = query.trim().replace(/\s+/g, " ");
  const bare = raw.replace(/`/g, "").replace(/^([\w$.]+)\(.*$/, "$1");
  return [...new Set([raw, bare, bare.replace(/^(game|sim|session|Roguelike)\.(?=[A-Za-z_$])/, "")])].filter(Boolean);
}

/** Does `q` (lower case) start on line n? A phrase may run on into the lines its paragraph is folded over. */
function startsOn(L, n, q) {
  const line = L[n - 1].toLowerCase();
  if (line.includes(q)) return true;
  if (!q.includes(" ") || !line.trim()) return false;
  let text = line.trim();
  const own = text.length;
  for (let k = n; k < L.length && L[k].trim() && text.length < own + q.length; k++) text += ` ${L[k].trim().toLowerCase()}`;
  const i = text.indexOf(q);
  return i >= 0 && i < own;
}

const definitionsOf = (docs, name) => {
  const exact = docs.defs.filter((d) => d.names.includes(name));
  return exact.length ? exact : docs.defs.filter((d) => d.names.some((n) => n.toLowerCase() === name.toLowerCase()));
};

/** { shown, also, mentions, more } for a name. shown = definitions of the best kind, up to `budget` tokens (the first
 *  always); also = the other definitions; mentions = one line per other section, sections with `name in code first. */
export function findSymbol(docs, typed, { budget = 2000, max = 6 } = {}) {
  const names = readings(typed);
  const query = names.find((n) => definitionsOf(docs, n).length)
    ?? names.find((n) => [...docs.lines.values()].some((L) => L.some((_, k) => startsOn(L, k + 1, n.toLowerCase()))))
    ?? typed;
  const q = query.toLowerCase();
  let defs = definitionsOf(docs, query);
  if (defs.some((d) => d.kind !== "section")) defs = defs.filter((d) => d.kind !== "section");
  defs = [...defs].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  const shown = [];
  const also = [];
  let sum = 0;
  for (const d of defs) {
    const cost = tokensFor(docs.lines.get(d.path), d.start, d.end);
    if (d.kind === defs[0].kind && (!shown.length || sum + cost <= budget)) {
      shown.push(d);
      sum += cost;
    } else also.push(d);
  }
  const mentions = [];
  for (const s of docs.sections) {
    const L = docs.lines.get(s.path);
    let hit = null;
    for (let n = s.start; n <= s.end; n++) {
      if (!startsOn(L, n, q)) continue;
      if (shown.some((d) => d.path === s.path && n >= d.start && n <= d.end)) continue;
      hit ??= { section: s, line: n, count: 0, inCode: false };
      hit.count++;
      if (!hit.inCode && L[n - 1].includes("`" + query)) Object.assign(hit, { line: n, inCode: true });
    }
    if (hit) mentions.push(hit);
  }
  mentions.sort((a, b) => Number(b.inCode) - Number(a.inCode) || b.count - a.count);
  return { shown, also, mentions: mentions.slice(0, max), more: Math.max(0, mentions.length - max) };
}

export function formatFind(docs, result, budget = 2000) {
  const out = [];
  const head = (d) => `${d.path}:${d.start}-${d.end} | ${d.section ? `${d.section.label} ${d.section.title}` : "no section"}`;
  for (const d of result.shown) {
    const L = docs.lines.get(d.path);
    const cost = tokensFor(L, d.start, d.end);
    let end = d.end;
    while (end > d.start && tokensFor(L, d.start, end) > budget) end--;
    out.push(`${head(d)} | ~${cost} tokens`, ...L.slice(d.start - 1, end));
    if (end < d.end) out.push(`[lines ${end + 1}-${d.end} not shown: sed -n '${end + 1},${d.end}p' ${d.path}]`);
    out.push("");
  }
  for (const d of result.also) out.push(`also defined: ${head(d)}`);
  for (const { section: s, line, count } of result.mentions) {
    const text = docs.lines.get(s.path)[line - 1].trim().slice(0, 100);
    out.push(`${s.path}:${line}${count > 1 ? ` (+${count - 1})` : ""} | ${s.label} | ${text}`);
  }
  if (result.more) out.push(`and ${result.more} more sections`);
  return out.join("\n");
}

/** Up to 5 documented names close to a query: one contains the other, or a small edit distance. */
export function nearest(docs, query) {
  const q = (readings(query).at(-1) ?? "").toLowerCase();
  const scored = [];
  for (const name of new Set(docs.defs.flatMap((d) => d.names))) {
    const n = name.toLowerCase();
    const row = Array.from({ length: n.length + 1 }, (_, i) => i);
    for (let i = 1; i <= q.length; i++) {
      let diag = row[0];
      row[0] = i;
      for (let j = 1; j <= n.length; j++) {
        const next = Math.min(row[j] + 1, row[j - 1] + 1, diag + (q[i - 1] === n[j - 1] ? 0 : 1));
        diag = row[j];
        row[j] = next;
      }
    }
    const contains = Math.min(q.length, n.length) >= 4 && (n.includes(q) || q.includes(n));
    if (contains || row[n.length] <= Math.max(1, Math.floor(q.length / 4))) scored.push([row[n.length], name]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).slice(0, 5).map((s) => s[1]);
}

/** What --section means: { print: section, parts } for one (parts = its numbered parts, if any), { list: sections } for several, null for none. */
export function sectionsFor(docs, arg) {
  const parts = docs.sections.filter((s) => s.label.startsWith(arg) && /^([a-z]|\.\d+[a-z]?)$/.test(s.label.slice(arg.length)));
  const exact = docs.sections.find((s) => s.label === arg);
  if (exact) return { print: exact, parts };
  if (/^\d/.test(arg)) {
    return parts.length ? { list: parts } : null;
  }
  const q = arg.toLowerCase();
  const title = docs.sections.filter((s) => s.title.toLowerCase() === q);
  const hits = title.length ? title : docs.sections.filter((s) => s.title.toLowerCase().includes(q));
  return hits.length === 0 ? null : hits.length === 1 ? { print: hits[0], parts: [] } : { list: hits };
}

/** One line per section: "11.6b | docs/runtime/events-combat.md:3-190 | ~2500 tokens | Events: ...". */
export function formatSections(docs, sections) {
  return sections
    .map((s) => `${s.label} | ${s.path}:${s.start}-${s.end} | ~${tokensFor(docs.lines.get(s.path), s.start, s.end)} tokens | ${s.title}`)
    .join("\n");
}

/** GitHub's anchor for a heading's text (without the #s). */
export const slugOf = (heading) =>
  heading.replace(/[`*]/g, "").trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

/** Every broken docs rule, as "path:line: what is wrong and what to do". index = { path, text } of DOCUMENTATION.md. */
export function checkDocs(rawFiles, rawIndex) {
  const files = rawFiles.map(unix);
  const index = unix(rawIndex);
  const bad = [];
  const paths = new Set([index.path, ...files.map((f) => f.path)]);
  const anchors = new Map();
  for (const f of [index, ...files]) {
    const seen = new Map();
    let code = false;
    anchors.set(f.path, new Set(f.text.split("\n").flatMap((line) => {
      if (isFence(line)) code = !code;
      const m = code ? null : /^#+ (.+)$/.exec(line);
      if (!m) return [];
      const slug = slugOf(m[1]);
      const n = seen.get(slug) ?? 0;
      seen.set(slug, n + 1);
      return [n ? `${slug}-${n}` : slug];
    })));
  }
  const resolve = (from, to) => {
    const parts = from.split("/").slice(0, -1);
    for (const p of to.split("/")) p === ".." ? parts.pop() : p !== "." && parts.push(p);
    return parts.join("/");
  };
  const links = new Map(); // docs path -> index link texts
  const labels = new Map(); // label -> path
  for (const f of [index, ...files]) {
    const isIndex = f === index;
    const limit = isIndex ? MAX_INDEX : MAX_FILE;
    if (f.text.length > limit) bad.push(`${f.path}: ${f.text.length} characters, limit ${limit}: move a section or a new lettered part to another file`);
    const first = f.text.split("\n").findIndex((line, k) => k > 0 && line.trim());
    if (!isIndex && !LABELLED.test(f.text.split("\n")[first] ?? "")) bad.push(`${f.path}: "## <number> <title>" must come first, straight after the index link`);
    const names = new Set();
    let code = false;
    f.text.split("\n").forEach((line, k) => {
      const at = `${f.path}:${k + 1}`;
      if (isFence(line)) code = !code;
      if (code || isFence(line)) return;
      if (line.startsWith("|")) {
        if (line.length > MAX_ROW) bad.push(`${at}: table row over ${MAX_ROW} characters: make it a "### " entry`);
      } else if (!line.startsWith("#") && foldLine(line).length > 1) bad.push(`${at}: fold this line at ${FOLD} columns`);
      if (!isIndex) {
        if (k === 0 && line !== `[Documentation index](${"../".repeat(f.path.split("/").length - 1)}DOCUMENTATION.md)`) bad.push(`${at}: line 1 must link to the index`);
        const label = LABELLED.exec(line);
        if (/^#{1,2} /.test(line) && !label) bad.push(`${at}: a section heading is "## <number> <title>"`);
        if (label) {
          if (labels.has(label[1])) bad.push(`${at}: section ${label[1]} is also in ${labels.get(label[1])}`);
          labels.set(label[1], f.path);
        }
        if (line.startsWith("### ") && line !== "### Notes") {
          if (names.has(line)) bad.push(`${at}: entry "${line.slice(4)}" is twice in this file`);
          names.add(line);
        }
      }
      for (const [, text, target] of line.replace(/`[^`]*`/g, "").matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)) {
        if (/^[a-z]+:/.test(target)) continue;
        const [file, anchor] = target.split("#");
        const to = file ? resolve(f.path, file) : f.path;
        if (!paths.has(to)) bad.push(`${at}: link to ${target}, which doesn't exist`);
        else if (anchor && !anchors.get(to).has(anchor)) bad.push(`${at}: no heading #${anchor} in ${to}`);
        if (isIndex && to !== f.path) links.set(to, [...(links.get(to) ?? []), text]);
      }
    });
  }
  for (const { path } of files) {
    const n = links.get(path)?.length ?? 0;
    if (n !== 1) bad.push(`${index.path}: lists ${path} ${n} times, not once`);
  }
  for (const [label, path] of labels) {
    const words = links.get(path)?.[0]?.split(/[\s,]+/) ?? [];
    if (links.has(path) && !words.includes(label)) bad.push(`${index.path}: the link to ${path} doesn't name section ${label}`);
  }
  return bad;
}
