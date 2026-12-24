/**
 * Quest tokens in dialogue text. `{key}` shows a token's value; `{test ? yes : no}` shows one of two texts, where the
 * test is `key`, `!key` or one comparison (`gold >= 10`) and the texts may hold more braces. `\{` is a plain brace.
 * Anything malformed is shown as written. Pure; the text is data, never executed.
 */
import type { TokenValue } from "../runtime/tokens";
import { formatTokenValue, parseTokenValue } from "../runtime/tokens";
import { compareHolds, type DialogueCompareNode, type DialogueCompareOp } from "./dialogueCondition";

type GetToken = (key: string) => TokenValue | undefined;
type Test = Pick<DialogueCompareNode, "key" | "op" | "value">;
type Part =
  | string
  | { kind: "token"; key: string }
  | { kind: "choose"; test: Test; yes: Part[]; no: Part[] };

const OPS: readonly [string, DialogueCompareOp][] = [
  ["==", "eq"], ["!=", "ne"], ["<=", "le"], [">=", "ge"], ["=", "eq"], ["≠", "ne"], ["≤", "le"], ["≥", "ge"], ["<", "lt"], [">", "gt"],
];
const OP_CHAR = /[=<>!≠≤≥]/;

/** A key as typed between braces, or null when it can't be one. */
function cleanKey(text: string): string | null {
  const key = text.trim();
  return key === "" || OP_CHAR.test(key) || /["?{}\n]|&&|\|\|/.test(key) ? null : key;
}

/** `key`, `!key` or `key op value`; a string says what is wrong. */
function parseTest(text: string): Test | string {
  const src = text.trim();
  if (/^!(?!=)/.test(src)) {
    const key = cleanKey(src.slice(1));
    return key === null ? "after ! comes one token name" : { key, op: "unset", value: null };
  }
  const at = src.search(OP_CHAR);
  const key = cleanKey(at < 0 ? src : src.slice(0, at));
  if (key === null) return /&&|\|\|/.test(src) ? "a test is one comparison: put a second one inside braces" : "the test needs a token name";
  if (at < 0) return { key, op: "set", value: null };
  const found = OPS.find(([symbol]) => src.startsWith(symbol, at));
  if (!found) return "the test needs =, !=, <, <=, > or >=";
  const [symbol, op] = found;
  const raw = src.slice(at + symbol.length).trim();
  const quoted = /^"[^"]*"$/.test(raw);
  if (raw === "") return `${symbol} needs a value`;
  if (!quoted && /&&|\|\|/.test(raw)) return "a test is one comparison: put a second one inside braces";
  if (!quoted && (OP_CHAR.test(raw[0]) || /["{}]/.test(raw))) return `the value after ${symbol} needs quotes`;
  const value = quoted ? raw.slice(1, -1).replace(/\\([{}])/g, "$1") : parseTokenValue(raw);
  if (op !== "eq" && op !== "ne" && typeof value !== "number") return `${symbol} needs a number`;
  return { key, op, value };
}

/** Where the brace opened at each index closes. Braces without a partner aren't in it. */
function matchBraces(text: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (isEscape(text, i)) i++;
    else if (text[i] === "{") open.push(i);
    else if (text[i] === "}") {
      const from = open.pop();
      if (from !== undefined) pairs.set(from, i);
    }
  }
  return pairs;
}

const isEscape = (text: string, i: number) => text[i] === "\\" && (text[i + 1] === "{" || text[i + 1] === "}");

function parse(text: string): { parts: Part[]; problems: string[] } {
  const pairs = matchBraces(text);
  const problems: string[] = [];

  /** The first `char` in from..to that isn't inside braces (nor, with `quotes`, between quotes), or -1. */
  function find(char: string, from: number, to: number, quotes = false): number {
    let quoted = false;
    for (let i = from; i < to; i++) {
      if (isEscape(text, i)) i++;
      else if (text[i] === char && !quoted) return i;
      else if (quotes && text[i] === '"') quoted = !quoted;
      else if (text[i] === "{") i = pairs.get(i) ?? i;
    }
    return -1;
  }

  /** The text that begins at `from`: quoted, or up to `stop` (an index) without the spaces around it. */
  function branch(from: number, to: number, stop: string | null): { parts: Part[]; end: number } {
    let start = from;
    while (start < to && /\s/.test(text[start])) start++;
    if (text[start] === '"') {
      const close = find('"', start + 1, to);
      let after = close + 1;
      while (after < to && /\s/.test(text[after])) after++;
      if (close >= 0 && (after === to || text[after] === stop)) return { parts: parts(start + 1, close), end: after };
    }
    const at = stop === null ? -1 : find(stop, start, to);
    const end = at < 0 ? to : at;
    let last = end;
    while (last > start && /\s/.test(text[last - 1])) last--;
    return { parts: parts(start, last), end };
  }

  /** What stands between a pair of braces; null (and a problem) when it can't be read. */
  function placeholder(from: number, to: number): Part | null {
    const bad = (why: string) => {
      const shown = text.slice(from - 1, to + 1).replace(/\s+/g, " ");
      problems.push(`${shown.length > 40 ? `${shown.slice(0, 40)}…` : shown}: ${why}`);
      return null;
    };
    const mark = find("?", from, to, true);
    if (mark < 0) {
      const key = cleanKey(text.slice(from, to));
      // "quest:stage" is a key, "met : Hello" a test without its ?.
      if (key !== null && /\s:|:\s/.test(key)) return bad("a ? is missing before the :");
      if (key !== null) return { kind: "token", key };
      return bad(OP_CHAR.test(text.slice(from, to)) ? "a test needs ? and a text after it" : "needs a token name");
    }
    const test = parseTest(text.slice(from, mark));
    if (typeof test === "string") return bad(test);
    const yes = branch(mark + 1, to, ":");
    const no = yes.end < to ? branch(yes.end + 1, to, null).parts : [];
    return { kind: "choose", test, yes: yes.parts, no };
  }

  function parts(from: number, to: number): Part[] {
    const out: Part[] = [];
    let plain = "";
    for (let i = from; i < to; i++) {
      if (isEscape(text, i)) { plain += text[++i]; continue; }
      const close = text[i] === "{" ? pairs.get(i) : undefined;
      if (close === undefined) {
        if (text[i] === "{") problems.push("a { is never closed");
        plain += text[i];
        continue;
      }
      const part = placeholder(i + 1, close);
      if (part === null) plain += text.slice(i, close + 1);
      else { out.push(plain, part); plain = ""; }
      i = close;
    }
    out.push(plain);
    return out;
  }

  return { parts: parts(0, text.length), problems };
}

/** Stands for braces that show nothing, until the line they are on is known. */
const NOTHING = "\0";

/**
 * The text with its tokens filled in. A token that isn't set shows nothing; braces inside a token's value stay as they
 * are. A line with nothing but braces that show nothing goes: left blank, it would start a new page.
 */
export function fillDialogueText(text: string, getToken: GetToken): string {
  const show = (parts: readonly Part[]): string => parts.map((p) => {
    if (typeof p === "string") return p;
    if (p.kind === "choose") return show(testHolds(p.test, getToken) ? p.yes : p.no) || NOTHING;
    const value = getToken(p.key);
    return value === undefined ? NOTHING : formatTokenValue(value) || NOTHING;
  }).join("");
  return show(parse(text).parts).split("\n")
    .filter((line) => !line.includes(NOTHING) || line.split(NOTHING).join("").trim() !== "")
    .join("\n").split(NOTHING).join("");
}

const testHolds = (test: Test, getToken: GetToken) => compareHolds({ id: "", kind: "compare", x: 0, y: 0, ...test }, getToken);

/** The token keys the text shows or tests, first-seen order, no duplicates. */
export function dialogueTextKeys(text: string): string[] {
  const keys = new Set<string>();
  const visit = (parts: readonly Part[]) => {
    for (const p of parts) {
      if (typeof p === "string") continue;
      keys.add(p.kind === "token" ? p.key : p.test.key);
      if (p.kind === "choose") { visit(p.yes); visit(p.no); }
    }
  };
  visit(parse(text).parts);
  return [...keys];
}

/** What is wrong with the braces in the text, for the editor. */
export function dialogueTextProblems(text: string): string[] {
  return [...new Set(parse(text).problems)];
}
