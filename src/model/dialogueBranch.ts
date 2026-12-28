/**
 * Dialogue branches: a block the talk passes through on its way from a line, a choice, Start or another branch. It
 * compares two texts, with quest tokens in braces filled in, and goes on by its Yes or its No output without showing
 * anything. Cleaning, evaluation and authoring problems. Pure; the texts are data, never executed.
 */
import type { TokenValue } from "../runtime/tokens";
import { parseTokenValue } from "../runtime/tokens";
import { COMPARE_OP_SYMBOL, COMPARE_OPS, compareHolds, type DialogueCompareOp } from "./dialogueCondition";
import { dialogueTextKeys, dialogueTextProblems, fillDialogueText } from "./dialogueText";

export const MAX_DIALOGUE_BRANCHES = 64;
export const MAX_BRANCH_TEXT = 400;

export type BranchSide = "yes" | "no";
export interface DialogueBranch {
  /** Unique among the NPC's branches and lines: `goto`, `next`, `yes` and `no` name either. */
  id: string;
  /** The value to check, with quest tokens in braces: "{gold}". */
  value: string;
  op: DialogueCompareOp;
  /** What to compare it with, written the same way; "" for is set / is not set. */
  compare: string;
  /** The line or branch to go on to when the comparison holds, and when it doesn't; null = end the talk. */
  yes: string | null;
  no: string | null;
  /** Position on the flow chart. */
  x: number;
  y: number;
}
type GetToken = (key: string) => TokenValue | undefined;

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const roundOr0 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);
const textOf = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_BRANCH_TEXT) : "");
const targetOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Is set and is not set look at the value alone. */
export const opNeedsValue = (op: DialogueCompareOp): boolean => op !== "set" && op !== "unset";
const NUMBER_OPS: ReadonlySet<DialogueCompareOp> = new Set(["lt", "le", "gt", "ge"]);

/** "b" + the smallest n >= 1 not in `used`. */
export function freeBranchId(used: ReadonlySet<string>): string {
  let n = 1;
  while (used.has(`b${n}`)) n++;
  return `b${n}`;
}

/** Clean loaded or authored branches (anything malformed is dropped; never throws). An id that a line has is replaced. */
export function normaliseBranches(raw: unknown, lineIds: ReadonlySet<string>): DialogueBranch[] {
  if (!Array.isArray(raw)) return [];
  const used = new Set(lineIds);
  const kept = (raw as unknown[]).filter(isPlain).slice(0, MAX_DIALOGUE_BRANCHES).map((v) => {
    const id = targetOf(v.id);
    const explicit = id !== null && !used.has(id) ? id : null;
    if (explicit !== null) used.add(explicit);
    return { explicit, v };
  });
  return kept.map(({ explicit, v }) => {
    const id = explicit ?? freeBranchId(used);
    used.add(id);
    const op = (COMPARE_OPS as readonly unknown[]).includes(v.op) ? v.op as DialogueCompareOp : "eq";
    return { id, value: textOf(v.value), op, compare: opNeedsValue(op) ? textOf(v.compare) : "", yes: targetOf(v.yes), no: targetOf(v.no), x: roundOr0(v.x), y: roundOr0(v.y) };
  });
}

/**
 * Does the comparison hold now? Both texts are filled in, then read as a token value is typed (true / false, a number,
 * else text), so a token holding the text "10" equals 10 here. A side left blank by the author never holds.
 */
export function branchHolds(b: DialogueBranch, getToken: GetToken): boolean {
  if (b.value === "" || (opNeedsValue(b.op) && b.compare === "")) return false;
  const read = (text: string) => parseTokenValue(fillDialogueText(text, getToken));
  const value = read(b.value);
  return compareHolds({ id: "", kind: "compare", key: "value", op: b.op, value: opNeedsValue(b.op) ? read(b.compare) : null, x: 0, y: 0 }, () => value);
}

/** Follow `id` through any branches, by the tokens as they are now, to the id of what isn't a branch; null when the talk ends there, or for branches that lead round in a circle. */
export function throughBranches(branches: readonly DialogueBranch[], id: string | null, getToken: GetToken): string | null {
  const passed = new Set<string>();
  let at = id;
  while (at !== null) {
    const b = branches.find((k) => k.id === at);
    if (!b) return at;
    if (passed.has(b.id)) return null;
    passed.add(b.id);
    at = branchHolds(b, getToken) ? b.yes : b.no;
  }
  return null;
}

/** "{gold} ≥ 10", "{met} is set". */
export function branchLabel(b: DialogueBranch): string {
  const head = `${b.value || "(no value)"} ${COMPARE_OP_SYMBOL[b.op]}`;
  return opNeedsValue(b.op) ? `${head} ${b.compare || "?"}` : head;
}

/** What is wrong with one branch by itself: its texts, not its wires. */
export function branchTextProblems(b: DialogueBranch): string[] {
  const out: string[] = [];
  const needs = opNeedsValue(b.op);
  if (b.value === "") out.push("needs a value to check");
  if (needs && b.compare === "") out.push("needs a value to compare with");
  for (const text of [b.value, b.compare]) out.push(...dialogueTextProblems(text));
  if (out.length > 0) return out;
  const constant = (text: string) => dialogueTextKeys(text).length === 0;
  if (constant(b.value) && constant(b.compare)) out.push("compares no quest token, so it always goes the same way: put token names in braces, like {gold}");
  else if (NUMBER_OPS.has(b.op) && [b.value, b.compare].some((t) => constant(t) && typeof parseTokenValue(t) !== "number")) out.push(`${COMPARE_OP_SYMBOL[b.op]} needs a number`);
  return out;
}

/** The ids of branches that lead round in a circle without a line on the way. */
export function circlingBranches(branches: readonly DialogueBranch[]): Set<string> {
  const byId = new Map(branches.map((b) => [b.id, b] as const));
  const out = new Set<string>();
  for (const b of branches) {
    const seen = new Set<string>();
    const stack = [b.yes, b.no];
    while (stack.length > 0) {
      const at = stack.pop();
      const next = at ? byId.get(at) : undefined;
      if (!next || seen.has(next.id)) continue;
      seen.add(next.id);
      stack.push(next.yes, next.no);
    }
    if (seen.has(b.id)) out.add(b.id);
  }
  return out;
}
