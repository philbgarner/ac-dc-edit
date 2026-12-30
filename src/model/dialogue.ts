/**
 * NPC dialogue: the flow an NPC says (props.dialogue): lines, the condition nodes wired into them, and
 * the flow chart positions. Cleaned from authored or loaded data (old line arrays with condition text
 * are converted), split into pages, and picked by condition. Pure.
 */
import type { TokenOp, TokenValue } from "../runtime/tokens";
import { isTokenValue } from "../runtime/tokens";
import type { DialogueConditionNode } from "./dialogueCondition";
import { conditionFromText, conditionHolds, conditionNodeProblems, MAX_LOADED_CONDITION_NODES, normaliseConditionNodes } from "./dialogueCondition";
import { dialogueTextProblems } from "./dialogueText";
import { branchTextProblems, circlingBranches, normaliseBranches, throughBranches, type DialogueBranch } from "./dialogueBranch";

export type { DialogueConditionNode, DialogueCompareOp } from "./dialogueCondition";
export type { DialogueBranch } from "./dialogueBranch";

export const MAX_DIALOGUE_LINES = 64;
export const MAX_LINE_CHOICES = 4;
/** As written: room for a few texts to pick from (dialogueText.ts). */
export const MAX_CHOICE_LABEL = 400;
export const MAX_CHOICE_ACTION = 40;
/** The actions the editor offers by name; any other text is as good. */
export const CHOICE_ACTIONS: readonly string[] = ["buy", "sell"];
export const MAX_PAGES_TEXT = 4000;
export const MAX_LINE_VOICE = 400;
/** Caps old condition text before it is converted to nodes (the migration only). */
export const MAX_CONDITION_TEXT = 500;
const TOKEN_OP_LIST: readonly TokenOp[] = ["set", "clear", "increment", "decrement"];

export interface DialogueChoiceToken { key: string; op: TokenOp; value: TokenValue | null }

export interface DialogueChoice {
  label: string;
  /** Applied when chosen (before the jump); null = no token change. */
  token: DialogueChoiceToken | null;
  /** The id of a line to jump to, or of a branch to go on through; null = end the talk. */
  goto: string | null;
  /** For the game: the runtime's "talkaction" event names it when this is chosen, e.g. "buy" to open a shop. */
  action?: string;
}

export interface DialogueLine {
  /** Stable id (choices jump by it), unique within the NPC. */
  id: string;
  /** The condition node wired into this line's condition pin; null = always. */
  when: string | null;
  /** The text; blank lines split it into pages. Quest tokens in braces are filled in when it is said (dialogueText.ts). */
  pages: string;
  /** The recording of this line: the name of one of the project's sounds (sound.ts). The "talk" event carries it, and the game plays it. */
  voice?: string;
  /** The words on screen when it was recorded, where the recording says something else on purpose (src/llm/voices.ts). For the editor only. */
  voiceFor?: string;
  /** Skipped by line picking once it has played. */
  once: boolean;
  choices: DialogueChoice[];
  /** The line (or branch) that follows when the player goes on, for a line with no choices; absent = the talk ends. Never set beside choices. */
  next?: string;
  /** Position on the flow chart. */
  x: number;
  y: number;
  /** On Start: a talk can open with this line. false = only another line or a choice leads to it. */
  opening: boolean;
  /** Where its choices block sits on the chart; null = not placed yet, no choices, or it shares another line's (choicesOf). */
  choicesAt: { x: number; y: number } | null;
  /**
   * This line is wired into that line's choices block. `choices` is then a copy of that line's (kept in step by the
   * edits and on load), so a reader can ignore this. Never names a line that itself has one.
   */
  choicesOf?: string;
}

/** An NPC's whole conversation (props.dialogue), as the flow chart edits it. */
export interface DialogueFlow {
  /** Every line. The `opening` ones, in this order, are Start's pins: the first of those whose condition holds plays. */
  lines: DialogueLine[];
  nodes: DialogueConditionNode[];
  /** Blocks between lines that compare quest tokens and lead on by Yes or No; absent = none. */
  branches?: DialogueBranch[];
  /** The branch wired to Start: a talk opens with the line it leads to, and with the opening lines only when it leads to none. */
  startBranch?: string;
  start: { x: number; y: number };
  /** Kept for older editors; the chart no longer draws it. */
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
  const action = typeof c.action === "string" ? c.action.trim().slice(0, MAX_CHOICE_ACTION) : "";
  return { label, token, goto, ...(action ? { action } : {}) };
}

const posOrNull = (v: unknown): { x: number; y: number } | null =>
  isPlain(v) && isFiniteNum(v.x) && isFiniteNum(v.y) ? { x: Math.round(v.x), y: Math.round(v.y) } : null;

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
    const voice = typeof v.voice === "string" ? v.voice.trim().slice(0, MAX_LINE_VOICE) : "";
    const next = choices.length === 0 && typeof v.next === "string" ? v.next.trim() : "";
    kept.push({
      id: explicit,
      raw: v,
      line: {
        when: null,
        pages: typeof v.pages === "string" ? v.pages.slice(0, MAX_PAGES_TEXT) : "",
        ...(voice ? { voice } : {}),
        ...(voice && typeof v.voiceFor === "string" && v.voiceFor ? { voiceFor: v.voiceFor.slice(0, MAX_PAGES_TEXT) } : {}),
        once: v.once === true,
        choices,
        ...(next ? { next } : {}),
        x: 0,
        y: 0,
        opening: v.opening !== false,
        choicesAt: choices.length > 0 ? posOrNull(v.choicesAt) : null,
      },
    });
  }
  const lines = kept.map((k) => {
    let id = k.id;
    if (id === null) { id = freeId(used); used.add(id); }
    return { id, ...k.line };
  });
  const raws = kept.map((k) => k.raw);
  shareChoices(lines, raws);
  return { lines, raws };
}

/** Restore `choicesOf` and its copied choices. One that names no line with a choices block of its own is dropped: the line keeps the choices it has. */
function shareChoices(lines: DialogueLine[], raws: readonly Record<string, unknown>[]): void {
  const wanted = raws.map((r) => (typeof r.choicesOf === "string" ? r.choicesOf.trim() : ""));
  const owners = new Map(lines.flatMap((l, i) => (wanted[i] === "" && l.choices.length > 0 ? [[l.id, l] as const] : [])));
  lines.forEach((l, i) => {
    const owner = owners.get(wanted[i]);
    if (!owner) return;
    l.choices = structuredClone(owner.choices);
    l.choicesOf = owner.id;
    l.choicesAt = null;
    delete l.next;
  });
}

const cleanPos = (v: unknown, fallback: { x: number; y: number }) =>
  posOrNull(v) ?? { ...fallback };

/**
 * Charts from before `opening`, where every line sat on Start: take a line off Start when that can't change what
 * plays. `raws` are the lines' raw objects; if any has an `opening` field the author's choice stands and nothing
 * changes. The first line with no condition and no Once always plays when reached, so pickLine never gets past it:
 * the lines after it can go, if a line staying on Start leads to them through choices (directly or not).
 */
function takeSafeLinesOffStart(lines: DialogueLine[], raws: readonly Record<string, unknown>[], branches: readonly DialogueBranch[] = []): void {
  if (raws.some((r) => r.opening !== undefined)) return;
  const always = lines.findIndex((l) => l.when === null && !l.once);
  if (always < 0) return;
  const reached = reachedFrom({ lines, branches }, lines.slice(0, always + 1));
  lines.forEach((l, i) => { if (i > always && reached.has(l.id)) l.opening = false; });
}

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
    takeSafeLinesOffStart(lines, raws);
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
  const branches = normaliseBranches(raw.branches, new Set(lines.map((l) => l.id)));
  const startBranch = typeof raw.startBranch === "string" ? raw.startBranch.trim() : "";
  takeSafeLinesOffStart(lines, raws, branches);
  return {
    lines, nodes,
    ...(branches.length > 0 ? { branches } : {}),
    ...(branches.some((b) => b.id === startBranch) ? { startBranch } : {}),
    start: cleanPos(raw.start, FLOW_START_POS), end: cleanPos(raw.end, FLOW_END_POS),
  };
}

/** The pages of a line's text: blank lines split it; blank text = none. */
export function splitPages(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/).map((s) => s.trim()).filter(Boolean);
}

export function lineById(lines: readonly DialogueLine[], id: string): DialogueLine | undefined {
  return lines.find((l) => l.id === id);
}

/** The line that `id` (a line, or a branch to go through by the tokens as they are now) leads to; null = the talk ends. */
export function leadsTo(flow: Pick<DialogueFlow, "lines" | "branches">, id: string | null | undefined, getToken: (key: string) => TokenValue | undefined): DialogueLine | null {
  const at = throughBranches(flow.branches ?? [], id ?? null, getToken);
  return at === null ? null : lineById(flow.lines, at) ?? null;
}

/** The ids of `from` and every line and branch they can lead to, directly or not. Loops are fine. */
export function reachedFrom(flow: { lines: readonly DialogueLine[]; branches?: readonly DialogueBranch[] }, from: readonly { id: string }[]): Set<string> {
  const reached = new Set<string>();
  const stack = from.map((k) => k.id);
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (reached.has(id)) continue;
    const l = lineById(flow.lines, id);
    const b = l ? undefined : flow.branches?.find((k) => k.id === id);
    if (!l && !b) continue;
    reached.add(id);
    for (const to of l ? [l.next, ...l.choices.map((c) => c.goto)] : [b!.yes, b!.no]) if (to) stack.push(to);
  }
  return reached;
}

/** The lines that follow each other in circles with no choice on the way, one list per circle, from its first line in `lines`. */
function endlessCircles(lines: readonly DialogueLine[]): string[][] {
  const out: string[][] = [];
  const done = new Set<string>();
  for (const start of lines) {
    const path: string[] = [];
    let l: DialogueLine | undefined = start;
    while (l && !done.has(l.id) && !path.includes(l.id)) {
      path.push(l.id);
      l = l.next && l.choices.length === 0 ? lineById(lines, l.next) : undefined;
    }
    if (l && !done.has(l.id)) {
      const circle = new Set(path.slice(path.indexOf(l.id)));
      out.push(lines.filter((k) => circle.has(k.id)).map((k) => k.id));
    }
    for (const id of path) done.add(id);
  }
  return out;
}

/** The lines on Start, in priority order. */
export function openingLines(flow: DialogueFlow): DialogueLine[] {
  return flow.lines.filter((l) => l.opening);
}

/** The line a talk opens on: the one the branch on Start leads to (a jump: its condition and `once` are ignored), else the first on Start whose condition holds, skipping `once` lines already seen; null for none. */
export function pickLine(flow: DialogueFlow, seen: ReadonlySet<string>, getToken: (key: string) => TokenValue | undefined): DialogueLine | null {
  const branched = flow.startBranch === undefined ? null : leadsTo(flow, flow.startBranch, getToken);
  return branched ?? flow.lines.find((l) => l.opening && !(l.once && seen.has(l.id)) && (l.when === null || conditionHolds(flow.nodes, l.when, getToken))) ?? null;
}

/** A blank line with a free id, at `at` (rounded) or the automatic position after the existing lines. */
export function newDialogueLine(existing: readonly { id: string }[], at?: { x: number; y: number }, opening = true): DialogueLine {
  const pos = at ? { x: Math.round(at.x), y: Math.round(at.y) } : autoLinePos(existing.length);
  return { id: freeId(new Set(existing.map((l) => l.id))), when: null, pages: "", once: false, choices: [], ...pos, opening, choicesAt: null };
}

/** Authoring problems with the flow item they belong to (`line:<id>`, `choices:<id>`, `branch:<id>`, `start` or `cond:<id>`): lines in order, branches, Start, then condition nodes. */
export function dialogueProblemItems(flow: DialogueFlow): { itemId: string; message: string }[] {
  const out: { itemId: string; message: string }[] = [];
  const openings = openingLines(flow);
  const branches = flow.branches ?? [];
  const onStart = [...openings, ...(flow.startBranch === undefined ? [] : [{ id: flow.startBranch }])];
  const reached = reachedFrom(flow, onStart);
  const missing = (id: string | null | undefined) => !!id && !lineById(flow.lines, id) && !branches.some((b) => b.id === id);
  const circles = endlessCircles(flow.lines);
  for (const l of flow.lines) {
    const itemId = `line:${l.id}`;
    if (splitPages(l.pages).length === 0) out.push({ itemId, message: `Line ${l.id} has no text` });
    for (const p of dialogueTextProblems(l.pages)) out.push({ itemId, message: `Line ${l.id}: ${p}` });
    // A shared choices block is listed once, with the line it belongs to.
    if (l.choicesOf === undefined) l.choices.forEach((c, j) => {
      for (const p of dialogueTextProblems(c.label)) out.push({ itemId: `choices:${l.id}`, message: `Line ${l.id}, choice ${j + 1}: ${p}` });
      if (missing(c.goto)) out.push({ itemId: `choices:${l.id}`, message: `Line ${l.id}, choice ${j + 1} leads to a missing line` });
    });
    if (missing(l.next)) out.push({ itemId, message: `Line ${l.id} leads to a missing line` });
    const circle = circles.find((c) => c[0] === l.id);
    if (circle) out.push({ itemId, message: circle.length === 1 ? `Line ${l.id} leads to itself: the talk never ends by itself` : `Lines ${circle.join(", ")} lead round in a circle with no choice: the talk never ends by itself` });
    // With nothing on Start no line plays: one message below, not one per line.
    if (onStart.length > 0 && !reached.has(l.id)) out.push({ itemId, message: `Line ${l.id} never plays: it isn't on Start and nothing on Start leads to it` });
  }
  const circling = circlingBranches(branches);
  for (const b of branches) {
    const add = (message: string) => out.push({ itemId: `branch:${b.id}`, message: `Branch ${b.id} ${message}` });
    branchTextProblems(b).forEach(add);
    if (b.yes === null && b.no === null) add("leads nowhere: drag its Yes and No outputs to the lines that follow");
    if (missing(b.yes)) add("leads to a missing line by Yes");
    if (missing(b.no)) add("leads to a missing line by No");
    if (circling.has(b.id)) add("can lead back to itself without a line on the way: the talk would end there");
    if (onStart.length > 0 && !reached.has(b.id)) add("is never asked: nothing on Start leads to it");
  }
  if (flow.lines.length > 0 && onStart.length === 0) out.push({ itemId: "start", message: "No line is on Start: the NPC has nothing to say" });
  const usedIds = new Set(flow.lines.flatMap((l) => (l.when === null ? [] : [l.when])));
  for (const p of conditionNodeProblems(flow.nodes, usedIds)) out.push({ itemId: `cond:${p.nodeId}`, message: p.message });
  return out;
}

/** Authoring problems, as messages (shown under the dialogue editor). */
export function dialogueProblems(flow: DialogueFlow): string[] {
  return dialogueProblemItems(flow).map((p) => p.message);
}
