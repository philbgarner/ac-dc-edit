/**
 * NPC dialogue: the flow an NPC says (props.dialogue): lines, the condition nodes wired into them, and
 * the flow chart positions. Cleaned from authored or loaded data (old line arrays with condition text
 * are converted), split into pages, and picked by condition. Pure.
 */
import type { TokenOp, TokenValue } from "../runtime/tokens";
import { isTokenValue } from "../runtime/tokens";
import type { DialogueConditionNode } from "./dialogueCondition";
import { conditionFromText, conditionHolds, conditionNodeProblems, MAX_LOADED_CONDITION_NODES, normaliseConditionNodes } from "./dialogueCondition";

export type { DialogueConditionNode, DialogueCompareOp } from "./dialogueCondition";

export const MAX_DIALOGUE_LINES = 32;
export const MAX_LINE_CHOICES = 4;
export const MAX_CHOICE_LABEL = 80;
export const MAX_PAGES_TEXT = 4000;
/** Caps old condition text before it is converted to nodes (the migration only). */
export const MAX_CONDITION_TEXT = 500;
const TOKEN_OP_LIST: readonly TokenOp[] = ["set", "clear", "increment", "decrement"];

export interface DialogueChoiceToken { key: string; op: TokenOp; value: TokenValue | null }

export interface DialogueChoice {
  label: string;
  /** Applied when chosen (before the jump); null = no token change. */
  token: DialogueChoiceToken | null;
  /** A line id to jump to; null = end the talk. */
  goto: string | null;
}

export interface DialogueLine {
  /** Stable id (choices jump by it), unique within the NPC. */
  id: string;
  /** The condition node wired into this line's condition pin; null = always. */
  when: string | null;
  /** The text; blank lines split it into pages. */
  pages: string;
  /** Skipped by line picking once it has played. */
  once: boolean;
  choices: DialogueChoice[];
  /** Position on the flow chart. */
  x: number;
  y: number;
}

/** An NPC's whole conversation (props.dialogue), as the flow chart edits it. */
export interface DialogueFlow {
  /** In priority order: the first whose condition holds plays (the Start node's pins). */
  lines: DialogueLine[];
  nodes: DialogueConditionNode[];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

export const FLOW_START_POS = { x: 0, y: 0 };
export const FLOW_END_POS = { x: 1040, y: 0 };
export const autoLinePos = (i: number) => ({ x: 640, y: i * 200 });

export function emptyDialogueFlow(): DialogueFlow {
  return { lines: [], nodes: [], start: { ...FLOW_START_POS }, end: { ...FLOW_END_POS } };
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** "l" + the smallest n >= 1 not in `used`. */
function freeId(used: ReadonlySet<string>): string {
  let n = 1;
  while (used.has(`l${n}`)) n++;
  return `l${n}`;
}

function normaliseChoice(c: Record<string, unknown>): DialogueChoice | null {
  const label = typeof c.label === "string" ? c.label.trim().slice(0, MAX_CHOICE_LABEL) : "";
  if (label === "") return null;
  let token: DialogueChoiceToken | null = null;
  if (isPlain(c.token)) {
    const key = typeof c.token.key === "string" ? c.token.key.trim() : "";
    const op = c.token.op;
    if (key && typeof op === "string" && (TOKEN_OP_LIST as readonly string[]).includes(op))
      token = { key, op: op as TokenOp, value: isTokenValue(c.token.value) ? c.token.value : null };
  }
  const goto = typeof c.goto === "string" && c.goto.trim() ? c.goto.trim() : null;
  return { label, token, goto };
}

/**
 * The shared line cleaning: caps, explicit ids winning (the rest get the smallest free lN), choices.
 * `when`, `x` and `y` are placeholders the callers fill in; `raws[i]` is line i's raw object.
 */
function cleanLines(rawLines: readonly unknown[]): { lines: DialogueLine[]; raws: Record<string, unknown>[] } {
  const kept: { id: string | null; raw: Record<string, unknown>; line: Omit<DialogueLine, "id"> }[] = [];
  const used = new Set<string>();
  for (const v of rawLines) {
    if (kept.length >= MAX_DIALOGUE_LINES) break;
    if (!isPlain(v)) continue;
    const explicit = typeof v.id === "string" && v.id.trim() && !used.has(v.id.trim()) ? v.id.trim() : null;
    if (explicit) used.add(explicit);
    const choices: DialogueChoice[] = [];
    if (Array.isArray(v.choices)) {
      for (const c of v.choices as unknown[]) {
        if (choices.length >= MAX_LINE_CHOICES) break;
        if (!isPlain(c)) continue;
        const n = normaliseChoice(c);
        if (n) choices.push(n);
      }
    }
    kept.push({
      id: explicit,
      raw: v,
      line: {
        when: null,
        pages: typeof v.pages === "string" ? v.pages.slice(0, MAX_PAGES_TEXT) : "",
        once: v.once === true,
        choices,
        x: 0,
        y: 0,
      },
    });
  }
  const lines = kept.map((k) => {
    let id = k.id;
    if (id === null) { id = freeId(used); used.add(id); }
    return { id, ...k.line };
  });
  return { lines, raws: kept.map((k) => k.raw) };
}

const cleanPos = (v: unknown, fallback: { x: number; y: number }) =>
  isPlain(v) && isFiniteNum(v.x) && isFiniteNum(v.y) ? { x: Math.round(v.x), y: Math.round(v.y) } : { ...fallback };

/**
 * Clean an NPC's dialogue to a flow (anything malformed is dropped; never throws, never mutates `raw`).
 * Accepts the old form, a line array whose `condition` text is converted to condition nodes, and the
 * object form `{ lines, nodes, start, end }`. Anything else is an empty flow.
 */
export function normaliseDialogue(raw: unknown): DialogueFlow {
  if (Array.isArray(raw)) {
    const { lines, raws } = cleanLines(raw);
    const nodes: DialogueConditionNode[] = [];
    const used = new Set<string>();
    lines.forEach((l, i) => {
      Object.assign(l, autoLinePos(i));
      const cond = raws[i].condition;
      if (typeof cond !== "string") return;
      const at = { x: 200, y: i * 200 };
      let r = conditionFromText(cond.slice(0, MAX_CONDITION_TEXT), used, at);
      // Past the load cap the line gets an input-less OR gate ("|" has no valid group), which never holds:
      // dropping its condition instead would make the line play always. One slot stays free for each later
      // line, so that gate always fits.
      const room = MAX_LOADED_CONDITION_NODES - (lines.length - 1 - i);
      if (nodes.length + r.nodes.length > room) r = conditionFromText("|", used, at);
      nodes.push(...r.nodes);
      l.when = r.root;
    });
    return { ...emptyDialogueFlow(), lines, nodes };
  }
  if (!isPlain(raw)) return emptyDialogueFlow();
  const nodes = normaliseConditionNodes(raw.nodes);
  const ids = new Set(nodes.map((n) => n.id));
  const { lines, raws } = cleanLines(Array.isArray(raw.lines) ? raw.lines as unknown[] : []);
  lines.forEach((l, i) => {
    const r = raws[i];
    const when = typeof r.when === "string" ? r.when.trim() : "";
    l.when = ids.has(when) ? when : null;
    Object.assign(l, isFiniteNum(r.x) && isFiniteNum(r.y) ? { x: Math.round(r.x), y: Math.round(r.y) } : autoLinePos(i));
  });
  return { lines, nodes, start: cleanPos(raw.start, FLOW_START_POS), end: cleanPos(raw.end, FLOW_END_POS) };
}

/** The pages of a line's text: blank lines split it; blank text = none. */
export function splitPages(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/).map((s) => s.trim()).filter(Boolean);
}

export function lineById(lines: readonly DialogueLine[], id: string): DialogueLine | undefined {
  return lines.find((l) => l.id === id);
}

/** The line a talk opens on: the first whose condition holds, skipping `once` lines already seen; null for none. */
export function pickLine(flow: DialogueFlow, seen: ReadonlySet<string>, getToken: (key: string) => TokenValue | undefined): DialogueLine | null {
  return flow.lines.find((l) => !(l.once && seen.has(l.id)) && (l.when === null || conditionHolds(flow.nodes, l.when, getToken))) ?? null;
}

/** A blank line with a free id, at `at` (rounded) or the automatic position after the existing lines. */
export function newDialogueLine(existing: readonly DialogueLine[], at?: { x: number; y: number }): DialogueLine {
  const pos = at ? { x: Math.round(at.x), y: Math.round(at.y) } : autoLinePos(existing.length);
  return { id: freeId(new Set(existing.map((l) => l.id))), when: null, pages: "", once: false, choices: [], ...pos };
}

/** Authoring problems with the flow item they belong to (`line:<id>` or `cond:<id>`): lines in order, then condition nodes. */
export function dialogueProblemItems(flow: DialogueFlow): { itemId: string; message: string }[] {
  const out: { itemId: string; message: string }[] = [];
  flow.lines.forEach((l, i) => {
    const n = i + 1;
    const itemId = `line:${l.id}`;
    if (splitPages(l.pages).length === 0) out.push({ itemId, message: `Line ${n} has no text` });
    l.choices.forEach((c, j) => {
      if (c.goto !== null && !lineById(flow.lines, c.goto)) out.push({ itemId, message: `Line ${n}, choice ${j + 1} jumps to a missing line` });
    });
  });
  const usedIds = new Set(flow.lines.flatMap((l) => (l.when === null ? [] : [l.when])));
  for (const p of conditionNodeProblems(flow.nodes, usedIds)) out.push({ itemId: `cond:${p.nodeId}`, message: p.message });
  return out;
}

/** Authoring problems, as messages (shown under the dialogue editor). */
export function dialogueProblems(flow: DialogueFlow): string[] {
  return dialogueProblemItems(flow).map((p) => p.message);
}
