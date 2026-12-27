/**
 * The flow chart editor's edit operations on an NPC's DialogueFlow. Pure: each returns a new flow and
 * never mutates its input; null (where marked) means "refused, change nothing".
 */
import {
  MAX_DIALOGUE_LINES, MAX_LINE_CHOICES, newDialogueLine, type DialogueFlow, type DialogueLine,
} from "./dialogue";
import {
  dependsOn, freeNodeId, MAX_CONDITION_NODES, MAX_GATE_INPUTS,
  type DialogueCompareOp, type DialogueConditionNode, type DialogueGateNode,
} from "./dialogueCondition";
import type { TokenValue } from "../runtime/tokens";

/** Where a wire ends: a line's enter or condition ("when") pin, a choices block's input, or a gate's input. */
export type FlowEnd = { kind: "line"; lineId: string; pin: "enter" | "when" } | { kind: "choices"; lineId: string } | { kind: "gate"; nodeId: string };
/** Where a wire starts: a line's choice, a line's output (to a choices block, or straight to the line that follows), Start's "new opening" pin, or a condition node's output. */
export type FlowSource = { kind: "choice"; lineId: string; index: number } | { kind: "next"; lineId: string } | { kind: "start" } | { kind: "cond"; nodeId: string };

const mapLine = (flow: DialogueFlow, lineId: string, f: (l: DialogueLine) => DialogueLine): DialogueFlow =>
  ({ ...flow, lines: flow.lines.map((l) => (l.id === lineId ? f(l) : l)) });
const mapNode = (flow: DialogueFlow, nodeId: string, f: (n: DialogueConditionNode) => DialogueConditionNode): DialogueFlow =>
  ({ ...flow, nodes: flow.nodes.map((n) => (n.id === nodeId ? f(n) : n)) });

/** The line whose choices block `line` is wired into: its own, or the one it shares. */
export const choicesOwner = (line: DialogueLine): string => line.choicesOf ?? line.id;
/** Every line wired into the choices block of `ownerId`, in order. */
export const choicesLines = (flow: DialogueFlow, ownerId: string): DialogueLine[] =>
  flow.lines.filter((l) => l.choices.length > 0 && choicesOwner(l) === ownerId);

const withoutChoices = (l: DialogueLine): DialogueLine => {
  const out = { ...l, choices: [], choicesAt: null };
  delete out.choicesOf;
  return out;
};

/** Edit the choices block that `lineId` is wired into: `f` changes the line it belongs to, and the lines sharing it follow. */
function mapChoices(flow: DialogueFlow, lineId: string, f: (l: DialogueLine) => DialogueLine): DialogueFlow {
  const line = flow.lines.find((l) => l.id === lineId);
  if (!line) return flow;
  const ownerId = choicesOwner(line);
  const next = mapLine(flow, ownerId, f);
  const choices = next.lines.find((l) => l.id === ownerId)?.choices ?? [];
  return { ...next, lines: next.lines.map((l) => (l.choicesOf !== ownerId ? l : choices.length > 0 ? { ...l, choices } : withoutChoices(l))) };
}

/** Before `lineId` leaves a choices block of its own that others share, the first of them takes the block over. */
function handOver(flow: DialogueFlow, lineId: string): DialogueFlow {
  const line = flow.lines.find((l) => l.id === lineId);
  const heir = flow.lines.find((l) => l.choicesOf === lineId);
  if (!line || !heir) return flow;
  return {
    ...flow,
    lines: flow.lines.map((l) => {
      if (l.choicesOf !== lineId) return l;
      if (l.id !== heir.id) return { ...l, choicesOf: heir.id };
      const out = { ...l, choicesAt: line.choicesAt };
      delete out.choicesOf;
      return out;
    }),
  };
}

/** Unwire a line from a choices block it shares (the block stays with the others); null when the line is the only one wired into it, or has none. */
export function disconnectChoices(flow: DialogueFlow, lineId: string): DialogueFlow | null {
  const line = flow.lines.find((l) => l.id === lineId);
  if (!line || choicesLines(flow, choicesOwner(line)).length < 2) return null;
  return mapLine(handOver(flow, lineId), lineId, withoutChoices);
}

const setGoto = (flow: DialogueFlow, lineId: string, index: number, goto: string | null): DialogueFlow =>
  mapChoices(flow, lineId, (l) => ({ ...l, choices: l.choices.map((c, j) => (j === index ? { ...c, goto } : c)) }));

/** Wire `from` to `to`, or null when that wire isn't allowed (missing items, wrong pin kinds, a condition into a line not on Start, a loop, a full gate). */
export function connect(flow: DialogueFlow, from: FlowSource, to: FlowEnd): DialogueFlow | null {
  if (from.kind === "choice") {
    const line = flow.lines.find((l) => l.id === from.lineId);
    if (!line || !Number.isInteger(from.index) || from.index < 0 || from.index >= line.choices.length) return null;
    if (to.kind === "line" && to.pin === "enter") {
      if (!flow.lines.some((l) => l.id === to.lineId)) return null;
      return setGoto(flow, from.lineId, from.index, to.lineId);
    }
    return null;
  }
  if (from.kind === "start") return to.kind === "line" && to.pin === "enter" ? setOpening(flow, to.lineId, true) : null;
  if (from.kind === "next") {
    // One output, one wire. A choices block that only this line uses isn't thrown away by re-pointing it (null).
    const line = flow.lines.find((l) => l.id === from.lineId);
    const target = to.kind === "gate" ? undefined : flow.lines.find((l) => l.id === to.lineId);
    if (!line || !target) return null;
    const free = line.choices.length > 0 ? disconnectChoices(flow, line.id) : flow;
    if (!free) return null;
    if (to.kind === "line") return to.pin === "enter" && to.lineId !== line.id ? mapLine(free, line.id, (l) => ({ ...l, next: to.lineId })) : null;
    if (target.choices.length === 0 || (line.choices.length > 0 && choicesOwner(target) === choicesOwner(line))) return null;
    // The block may have changed hands as this line left another one, never this one.
    return mapLine(free, line.id, (l) => ({ ...withoutNext(l), choices: target.choices, choicesOf: choicesOwner(target), choicesAt: null }));
  }
  if (!flow.nodes.some((n) => n.id === from.nodeId)) return null;
  if (to.kind === "line" && to.pin === "when") {
    if (!flow.lines.some((l) => l.id === to.lineId && l.opening)) return null;
    return mapLine(flow, to.lineId, (l) => ({ ...l, when: from.nodeId }));
  }
  if (to.kind === "gate") {
    const gate = flow.nodes.find((n) => n.id === to.nodeId);
    if (!gate || gate.kind === "compare" || from.nodeId === to.nodeId) return null;
    if (gate.inputs.includes(from.nodeId) || gate.inputs.length >= MAX_GATE_INPUTS) return null;
    if (dependsOn(flow.nodes, from.nodeId, to.nodeId)) return null;
    return mapNode(flow, to.nodeId, (n) => ({ ...n, inputs: [...(n as DialogueGateNode).inputs, from.nodeId] }) as DialogueGateNode);
  }
  return null;
}

/** The choice ends the talk. */
export function disconnectChoice(flow: DialogueFlow, lineId: string, index: number): DialogueFlow {
  return setGoto(flow, lineId, index, null);
}

const withoutNext = (l: DialogueLine): DialogueLine => {
  const out = { ...l };
  delete out.next;
  return out;
};

/** The talk ends after the line (when it has no choices). */
export function disconnectNext(flow: DialogueFlow, lineId: string): DialogueFlow {
  return mapLine(flow, lineId, withoutNext);
}

/** The line always matches. */
export function disconnectWhen(flow: DialogueFlow, lineId: string): DialogueFlow {
  return mapLine(flow, lineId, (l) => ({ ...l, when: null }));
}

export function disconnectInput(flow: DialogueFlow, gateId: string, inputId: string): DialogueFlow {
  return mapNode(flow, gateId, (n) => (n.kind === "compare" ? n : { ...n, inputs: n.inputs.filter((i) => i !== inputId) }));
}

/** Put a line on Start (last in priority) or take it off (it keeps its place in the list, condition and Once); null when missing or already so. */
export function setOpening(flow: DialogueFlow, lineId: string, on: boolean): DialogueFlow | null {
  const line = flow.lines.find((l) => l.id === lineId);
  if (!line || line.opening === on) return null;
  if (!on) return mapLine(flow, lineId, (l) => ({ ...l, opening: false }));
  return { ...flow, lines: [...flow.lines.filter((l) => l.id !== lineId), { ...line, opening: true }] };
}

/** A new blank line at `at`, not on Start, with choice `index` of `lineId` leading to it; null for a missing choice or at the cap. */
export function addLineFromChoice(flow: DialogueFlow, lineId: string, index: number, at: { x: number; y: number }): DialogueFlow | null {
  if (flow.lines.length >= MAX_DIALOGUE_LINES) return null;
  const line = flow.lines.find((l) => l.id === lineId);
  if (!line || !Number.isInteger(index) || index < 0 || index >= line.choices.length) return null;
  const added = newDialogueLine(flow.lines, at, false);
  return setGoto({ ...flow, lines: [...flow.lines, added] }, lineId, index, added.id);
}

/** A new blank line at `at`, not on Start, that follows `lineId`; null when that is missing or has choices, or at the cap. */
export function addNextLine(flow: DialogueFlow, lineId: string, at: { x: number; y: number }): DialogueFlow | null {
  if (flow.lines.length >= MAX_DIALOGUE_LINES) return null;
  const added = newDialogueLine(flow.lines, at, false);
  return connect({ ...flow, lines: [...flow.lines, added] }, { kind: "next", lineId }, { kind: "line", lineId: added.id, pin: "enter" });
}

/** Append a choice that ends the talk; the first one leads where the line itself led. `at` places a new choices block; null when missing or at MAX_LINE_CHOICES. */
export function addChoice(flow: DialogueFlow, lineId: string, at?: { x: number; y: number }): DialogueFlow | null {
  const line = flow.lines.find((l) => l.id === lineId);
  if (!line || line.choices.length >= MAX_LINE_CHOICES) return null;
  const placed = flow.lines.find((l) => l.id === choicesOwner(line))?.choicesAt;
  const choicesAt = placed ?? (at ? { x: Math.round(at.x), y: Math.round(at.y) } : null);
  return mapChoices(flow, lineId, (l) => ({ ...withoutNext(l), choices: [...l.choices, { label: "…", token: null, goto: l.next ?? null }], choicesAt }));
}

/** Drop one choice; the choices block goes with the last one. A bad index changes nothing. */
export function removeChoice(flow: DialogueFlow, lineId: string, index: number): DialogueFlow {
  return mapChoices(flow, lineId, (l) => {
    const choices = l.choices.filter((_, j) => j !== index);
    return { ...l, choices, choicesAt: choices.length > 0 ? l.choicesAt : null };
  });
}

/** Drop the choices block: all its choices, for every line wired into it. */
export function clearChoices(flow: DialogueFlow, lineId: string): DialogueFlow {
  return mapChoices(flow, lineId, withoutChoices);
}

/** Drop a line (its choices block goes with it, unless other lines share that; lines after it stay); choices and lines that led to it end the talk instead. */
export function removeLine(flow: DialogueFlow, lineId: string): DialogueFlow {
  const kept = handOver(flow, lineId);
  return {
    ...kept,
    lines: kept.lines
      .filter((l) => l.id !== lineId)
      .map((l) => (l.next === lineId ? withoutNext(l) : l))
      .map((l) => (l.choices.some((c) => c.goto === lineId) ? { ...l, choices: l.choices.map((c) => (c.goto === lineId ? { ...c, goto: null } : c)) } : l)),
  };
}

/** Drop a condition node; it leaves every gate's inputs, and lines it was wired into always match. */
export function removeNode(flow: DialogueFlow, nodeId: string): DialogueFlow {
  return {
    ...flow,
    nodes: flow.nodes
      .filter((n) => n.id !== nodeId)
      .map((n) => (n.kind !== "compare" && n.inputs.includes(nodeId) ? { ...n, inputs: n.inputs.filter((i) => i !== nodeId) } : n)),
    lines: flow.lines.map((l) => (l.when === nodeId ? { ...l, when: null } : l)),
  };
}

/** Move flow items (`start`, `line:<id>`, `choices:<id>`, `cond:<id>`) to rounded positions; unknown ids are ignored. */
export function moveItems(flow: DialogueFlow, moves: readonly { id: string; x: number; y: number }[]): DialogueFlow {
  const at = new Map<string, { x: number; y: number }>();
  for (const m of moves) if (Number.isFinite(m.x) && Number.isFinite(m.y)) at.set(m.id, { x: Math.round(m.x), y: Math.round(m.y) });
  return {
    ...flow,
    start: at.get("start") ?? flow.start,
    lines: flow.lines.map((l) => {
      const p = at.get(`line:${l.id}`);
      const c = l.choices.length > 0 ? at.get(`choices:${l.id}`) : undefined;
      return p || c ? { ...l, ...p, choicesAt: c ?? l.choicesAt } : l;
    }),
    nodes: flow.nodes.map((n) => { const p = at.get(`cond:${n.id}`); return p ? { ...n, ...p } : n; }),
  };
}

/** Swap a line on Start with the previous or next one on Start (skipping replies between them); null at either end, or for a missing line or a reply. */
export function moveLine(flow: DialogueFlow, lineId: string, d: -1 | 1): DialogueFlow | null {
  const i = flow.lines.findIndex((l) => l.id === lineId);
  if (i < 0 || !flow.lines[i].opening) return null;
  let j = i + d;
  while (j >= 0 && j < flow.lines.length && !flow.lines[j].opening) j += d;
  if (j < 0 || j >= flow.lines.length) return null;
  const lines = [...flow.lines];
  [lines[i], lines[j]] = [lines[j], lines[i]];
  return { ...flow, lines };
}

/** Add a blank opening line (on Start) at `at` (last in priority); null at MAX_DIALOGUE_LINES. */
export function addLine(flow: DialogueFlow, at: { x: number; y: number }): DialogueFlow | null {
  if (flow.lines.length >= MAX_DIALOGUE_LINES) return null;
  return { ...flow, lines: [...flow.lines, newDialogueLine(flow.lines, at)] };
}

/** Add a blank comparator or an input-less gate at `at`; null at MAX_CONDITION_NODES. */
export function addCondition(flow: DialogueFlow, kind: DialogueConditionNode["kind"], at: { x: number; y: number }): DialogueFlow | null {
  if (flow.nodes.length >= MAX_CONDITION_NODES) return null;
  const id = freeNodeId(new Set(flow.nodes.map((n) => n.id)));
  const pos = { x: Math.round(at.x), y: Math.round(at.y) };
  const node: DialogueConditionNode = kind === "compare"
    ? { id, kind, key: "", op: "set", value: null, ...pos }
    : { id, kind, inputs: [], ...pos };
  return { ...flow, nodes: [...flow.nodes, node] };
}

export function updateLine(flow: DialogueFlow, lineId: string, patch: Partial<Pick<DialogueLine, "pages" | "once" | "choices">>): DialogueFlow {
  const { choices, ...own } = patch;
  const next = mapLine(flow, lineId, (l) => ({ ...l, ...own }));
  return choices ? mapChoices(next, lineId, (l) => ({ ...l, choices })) : next;
}

export type ConditionPatch = { key?: string; op?: DialogueCompareOp; value?: TokenValue | null } | { kind: "and" | "or" | "not" };

/** Comparator: key / op / value (op set or unset clears the value). Gate: its kind, keeping the inputs. Mismatched patches change nothing. */
export function updateCondition(flow: DialogueFlow, nodeId: string, patch: ConditionPatch): DialogueFlow {
  return mapNode(flow, nodeId, (n) => {
    if (n.kind === "compare") {
      if ("kind" in patch) return n;
      const next = { ...n };
      if (patch.key !== undefined) next.key = patch.key.trim();
      if (patch.op !== undefined) next.op = patch.op;
      if (patch.value !== undefined) next.value = patch.value;
      if (next.op === "set" || next.op === "unset") next.value = null;
      return next;
    }
    if (!("kind" in patch)) return n;
    return { ...n, kind: patch.kind };
  });
}
