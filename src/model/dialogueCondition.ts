/**
 * Dialogue condition nodes: token comparators and AND / OR / NOT gates wired into a dialogue line's
 * condition pin. Cleaning, evaluation, the migration of old grouped condition text, and authoring
 * problems. Pure; conditions are data, never executed.
 */
import type { TokenValue } from "../runtime/tokens";
import { formatTokenValue, isTokenValue, parseTokenRequirements } from "../runtime/tokens";

export type DialogueCompareOp = "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "set" | "unset";
export const COMPARE_OPS: readonly DialogueCompareOp[] = ["eq", "ne", "lt", "le", "gt", "ge", "set", "unset"];
export const COMPARE_OP_SYMBOL: Readonly<Record<DialogueCompareOp, string>> =
  { eq: "=", ne: "≠", lt: "<", le: "≤", gt: ">", ge: "≥", set: "is set", unset: "is not set" };
export const MAX_CONDITION_NODES = 64;
/**
 * How many condition nodes a load keeps. Higher than MAX_CONDITION_NODES (the editor's Add cap) so that dialogue
 * converted from the old text conditions, which had no node cap, survives a save and reload intact.
 */
export const MAX_LOADED_CONDITION_NODES = 1024;
export const MAX_GATE_INPUTS = 16;

/** Compares one quest token. `value` is null for is set / is not set (and when not yet typed). */
export interface DialogueCompareNode { id: string; kind: "compare"; key: string; op: DialogueCompareOp; value: TokenValue | null; x: number; y: number }
/** AND: all inputs hold; OR: any does; NOT: none does (NOR with several). No inputs = never holds. */
export interface DialogueGateNode { id: string; kind: "and" | "or" | "not"; inputs: string[]; x: number; y: number }
export type DialogueConditionNode = DialogueCompareNode | DialogueGateNode;
type GetToken = (key: string) => TokenValue | undefined;

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isGate = (n: DialogueConditionNode): n is DialogueGateNode => n.kind !== "compare";
const NO_VALUE_OPS: ReadonlySet<DialogueCompareOp> = new Set(["set", "unset"]);
const NUMBER_OPS: ReadonlySet<DialogueCompareOp> = new Set(["lt", "le", "gt", "ge"]);
const GATE_NAME = { and: "AND", or: "OR", not: "NOT" } as const;

/** "n" + the smallest n >= 1 not in `used`. */
export function freeNodeId(used: ReadonlySet<string>): string {
  let n = 1;
  while (used.has(`n${n}`)) n++;
  return `n${n}`;
}

/** Set and not false, 0 or "" (the door parser's truthy rule). */
export function tokenIsSet(v: TokenValue | undefined): boolean {
  return v !== undefined && v !== false && v !== 0 && v !== "";
}

export function compareHolds(n: DialogueCompareNode, getToken: GetToken): boolean {
  if (n.key === "") return false;
  const v = getToken(n.key);
  if (n.op === "set") return tokenIsSet(v);
  if (n.op === "unset") return !tokenIsSet(v);
  if (n.value === null) return false;
  if (n.op === "eq") return v === n.value;
  if (n.op === "ne") return v !== n.value;
  if (typeof v !== "number" || typeof n.value !== "number") return false;
  switch (n.op) {
    case "lt": return v < n.value;
    case "le": return v <= n.value;
    case "gt": return v > n.value;
    default: return v >= n.value;
  }
}

/** Does node `id` hold? Unknown ids and loops are false; a node shared by two branches is not a loop. */
export function conditionHolds(nodes: readonly DialogueConditionNode[], id: string, getToken: GetToken): boolean {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const visiting = new Set<string>();
  const evaluate = (nid: string): boolean => {
    const n = byId.get(nid);
    if (!n || visiting.has(nid)) return false;
    if (n.kind === "compare") return compareHolds(n, getToken);
    if (n.inputs.length === 0) return false;
    visiting.add(nid);
    const vals = n.inputs.map(evaluate);
    visiting.delete(nid);
    if (n.kind === "and") return vals.every(Boolean);
    if (n.kind === "or") return vals.some(Boolean);
    return !vals.some(Boolean);
  };
  return evaluate(id);
}

/** The non-empty keys of the comparators, first-seen order, no duplicates. */
export function conditionKeys(nodes: readonly DialogueConditionNode[]): string[] {
  const keys: string[] = [];
  for (const n of nodes) if (n.kind === "compare" && n.key !== "" && !keys.includes(n.key)) keys.push(n.key);
  return keys;
}

/** Is `target` `from` itself, or reachable from `from` through gate inputs? (Wiring `from` into gate `target` would loop exactly then.) */
export function dependsOn(nodes: readonly DialogueConditionNode[], from: string, target: string): boolean {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = byId.get(id);
    if (n && isGate(n)) stack.push(...n.inputs);
  }
  return false;
}

const roundOr0 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);

/** Clean loaded or authored condition nodes (anything malformed is dropped; never throws, never mutates `raw`). Loops are kept. */
export function normaliseConditionNodes(raw: unknown): DialogueConditionNode[] {
  if (!Array.isArray(raw)) return [];
  const kept: { id: string | null; node: DialogueConditionNode }[] = [];
  const used = new Set<string>();
  for (const v of raw as unknown[]) {
    if (kept.length >= MAX_LOADED_CONDITION_NODES) break;
    if (!isPlain(v)) continue;
    const kind = v.kind;
    if (kind !== "compare" && kind !== "and" && kind !== "or" && kind !== "not") continue;
    const trimmed = typeof v.id === "string" ? v.id.trim() : "";
    const explicit = trimmed && !used.has(trimmed) ? trimmed : null;
    if (explicit) used.add(explicit);
    const x = roundOr0(v.x);
    const y = roundOr0(v.y);
    if (kind === "compare") {
      const key = typeof v.key === "string" ? v.key.trim() : "";
      const op: DialogueCompareOp = typeof v.op === "string" && (COMPARE_OPS as readonly string[]).includes(v.op) ? v.op as DialogueCompareOp : "set";
      const value = NO_VALUE_OPS.has(op) || !isTokenValue(v.value) ? null : v.value;
      kept.push({ id: explicit, node: { id: "", kind, key, op, value, x, y } });
    } else {
      const inputs = Array.isArray(v.inputs) ? (v.inputs as unknown[]).filter((s): s is string => typeof s === "string").map((s) => s.trim()) : [];
      kept.push({ id: explicit, node: { id: "", kind, inputs, x, y } });
    }
  }
  // Explicit ids win; the rest get the smallest free nN.
  const nodes = kept.map((k) => {
    let id = k.id;
    if (id === null) { id = freeNodeId(used); used.add(id); }
    return { ...k.node, id };
  });
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    if (!isGate(n)) continue;
    const inputs: string[] = [];
    for (const i of n.inputs) {
      if (inputs.length >= MAX_GATE_INPUTS) break;
      if (!ids.has(i) || i === n.id || inputs.includes(i)) continue;
      inputs.push(i);
    }
    n.inputs = inputs;
  }
  return nodes;
}

/**
 * Convert an old grouped condition (`|` = OR of groups, `,` = AND of door-syntax entries) to nodes.
 * Every new id is added to `used`. Blank = no nodes (always); malformed entries are dropped, as the old
 * parser did; text with no valid group becomes an input-less OR gate, which never holds.
 */
export function conditionFromText(text: string, used: Set<string>, at: { x: number; y: number }): { nodes: DialogueConditionNode[]; root: string | null } {
  if (text.trim() === "") return { nodes: [], root: null };
  const nodes: DialogueConditionNode[] = [];
  const take = () => { const id = freeNodeId(used); used.add(id); return id; };
  const groupRoots: string[] = [];
  let k = 0;
  let g = 0;
  for (const piece of text.split("|")) {
    const reqs = parseTokenRequirements(piece).requirements;
    if (reqs.length === 0) continue;
    const ids: string[] = [];
    for (const r of reqs) {
      const id = take();
      const pos = { x: at.x, y: at.y + k * 60 };
      k++;
      if (r.kind === "truthy") nodes.push({ id, kind: "compare", key: r.key, op: "set", value: null, ...pos });
      else if (r.kind === "equals") nodes.push({ id, kind: "compare", key: r.key, op: "eq", value: r.value, ...pos });
      else nodes.push({ id, kind: "compare", key: r.key, op: "ge", value: r.min, ...pos });
      ids.push(id);
    }
    if (ids.length === 1) groupRoots.push(ids[0]);
    else {
      const id = take();
      nodes.push({ id, kind: "and", inputs: ids, x: at.x + 220, y: at.y + g * 60 });
      groupRoots.push(id);
    }
    g++;
  }
  if (groupRoots.length === 1) return { nodes, root: groupRoots[0] };
  const id = take();
  nodes.push({ id, kind: "or", inputs: groupRoots, x: at.x + 440, y: at.y });
  return { nodes, root: id };
}

/** "gold ≥ 10", "met is set", "AND". */
export function nodeLabel(n: DialogueConditionNode): string {
  if (isGate(n)) return GATE_NAME[n.kind];
  const head = `${n.key || "(no key)"} ${COMPARE_OP_SYMBOL[n.op]}`;
  if (NO_VALUE_OPS.has(n.op)) return head;
  return `${head} ${n.value === null ? "?" : formatTokenValue(n.value)}`;
}

/** Authoring problems, in node order. `usedIds` = the node ids lines wire directly. */
export function conditionNodeProblems(nodes: readonly DialogueConditionNode[], usedIds: ReadonlySet<string>): { nodeId: string; message: string }[] {
  const out: { nodeId: string; message: string }[] = [];
  // Everything reachable from the wired roots through gate inputs.
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const reached = new Set<string>();
  const stack = [...usedIds];
  while (stack.length) {
    const id = stack.pop()!;
    if (reached.has(id)) continue;
    const n = byId.get(id);
    if (!n) continue;
    reached.add(id);
    if (isGate(n)) stack.push(...n.inputs);
  }
  for (const n of nodes) {
    const add = (message: string) => out.push({ nodeId: n.id, message });
    if (n.kind === "compare") {
      if (n.key === "") add(`Comparator ${n.id}: no token key`);
      if (!NO_VALUE_OPS.has(n.op) && n.value === null) add(`Comparator ${n.id} (${n.key}): needs a value`);
      else if (NUMBER_OPS.has(n.op) && typeof n.value !== "number") add(`Comparator ${n.id} (${n.key}): ${COMPARE_OP_SYMBOL[n.op]} needs a number`);
    } else {
      const name = GATE_NAME[n.kind];
      if (n.inputs.length === 0) add(`${name} gate ${n.id} has no inputs (it never holds)`);
      if (n.inputs.some((i) => dependsOn(nodes, i, n.id))) add(`${name} gate ${n.id} is part of a loop (it never holds)`);
    }
    if (!reached.has(n.id)) add(`${nodeLabel(n)} (${n.id}) is not connected to any line`);
  }
  return out;
}
