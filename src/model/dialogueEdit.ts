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
import { freeBranchId, MAX_DIALOGUE_BRANCHES, opNeedsValue, type BranchSide, type DialogueBranch } from "./dialogueBranch";
import type { TokenValue } from "../runtime/tokens";

/** Where a wire ends: a line's enter or condition ("when") pin, a choices block's input, a branch's input, or a gate's input. */
export type FlowEnd = { kind: "line"; lineId: string; pin: "enter" | "when" } | { kind: "choices"; lineId: string } | { kind: "branch"; branchId: string } | { kind: "gate"; nodeId: string };
/** Where a wire starts: a line's choice, a line's output (to a choices block, or straight to the line that follows), Start's "new opening" pin, a branch's Yes or No, or a condition node's output. */
export type FlowSource = { kind: "choice"; lineId: string; index: number } | { kind: "next"; lineId: string } | { kind: "start" } | { kind: "branch"; branchId: string; side: BranchSide } | { kind: "cond"; nodeId: string };

const mapLine = (flow: DialogueFlow, lineId: string, f: (l: DialogueLine) => DialogueLine): DialogueFlow =>
  ({ ...flow, lines: flow.lines.map((l) => (l.id === lineId ? f(l) : l)) });
const mapNode = (flow: DialogueFlow, nodeId: string, f: (n: DialogueConditionNode) => DialogueConditionNode): DialogueFlow =>
  ({ ...flow, nodes: flow.nodes.map((n) => (n.id === nodeId ? f(n) : n)) });

/** Every id a line or branch has: what a new one may not take, and what the talk can go on to. */
const steps = (flow: DialogueFlow): { id: string }[] => [...flow.lines, ...(flow.branches ?? [])];
const mapBranch = (flow: DialogueFlow, branchId: string, f: (b: DialogueBranch) => DialogueBranch): DialogueFlow =>
  (flow.branches ? { ...flow, branches: flow.branches.map((b) => (b.id === branchId ? f(b) : b)) } : flow);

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
  /** The line or branch the talk goes on to; null for any other pin, or a missing item. */
  const onTo = to.kind === "branch" ? to.branchId : to.kind === "line" && to.pin === "enter" ? to.lineId : null;
  const step = onTo !== null && steps(flow).some((k) => k.id === onTo) ? onTo : null;
  if (from.kind === "branch") {
    if (step === null || step === from.branchId || !flow.branches?.some((b) => b.id === from.branchId)) return null;
    return mapBranch(flow, from.branchId, (b) => ({ ...b, [from.side]: step }));
  }
  if (from.kind === "choice") {
    const line = flow.lines.find((l) => l.id === from.lineId);
    if (!line || !Number.isInteger(from.index) || from.index < 0 || from.index >= line.choices.length) return null;
    return step === null ? null : setGoto(flow, from.lineId, from.index, step);
  }
  if (from.kind === "start" && to.kind === "branch") return step === null || flow.startBranch === step ? null : { ...flow, startBranch: step };
  if (from.kind === "start") return to.kind === "line" && to.pin === "enter" ? setOpening(flow, to.lineId, true) : null;
  if (from.kind === "next") {
    // One output, one wire. A choices block that only this line uses isn't thrown away by re-pointing it (null).
    const line = flow.lines.find((l) => l.id === from.lineId);
    const target = to.kind === "line" || to.kind === "choices" ? flow.lines.find((l) => l.id === to.lineId) : undefined;
    if (!line || (!target && step === null)) return null;
    const free = line.choices.length > 0 ? disconnectChoices(flow, line.id) : flow;
    if (!free) return null;
    if (to.kind !== "choices" || !target) return step !== null && step !== line.id ? mapLine(free, line.id, (l) => ({ ...l, next: step })) : null;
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

/** The talk ends when the branch goes this way. */
export function disconnectBranch(flow: DialogueFlow, branchId: string, side: BranchSide): DialogueFlow {
  return mapBranch(flow, branchId, (b) => ({ ...b, [side]: null }));
}

/** Take the branch off Start: talks open with the opening lines. */
export function disconnectStartBranch(flow: DialogueFlow): DialogueFlow {
  const out = { ...flow };
  delete out.startBranch;
  return out;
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
  const added = newDialogueLine(steps(flow), at, false);
  return setGoto({ ...flow, lines: [...flow.lines, added] }, lineId, index, added.id);
}

/** A new blank line at `at`, not on Start, that the branch leads to by `side`; null when the branch is missing, or at the cap. */
export function addLineFromBranch(flow: DialogueFlow, branchId: string, side: BranchSide, at: { x: number; y: number }): DialogueFlow | null {
  if (flow.lines.length >= MAX_DIALOGUE_LINES) return null;
  const added = newDialogueLine(steps(flow), at, false);
  return connect({ ...flow, lines: [...flow.lines, added] }, { kind: "branch", branchId, side }, { kind: "line", lineId: added.id, pin: "enter" });
}

/** A new blank line at `at`, not on Start, that follows `lineId`; null when that is missing or has choices, or at the cap. */
export function addNextLine(flow: DialogueFlow, lineId: string, at: { x: number; y: number }): DialogueFlow | null {
  if (flow.lines.length >= MAX_DIALOGUE_LINES) return null;
  const added = newDialogueLine(steps(flow), at, false);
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

/** Drop a line (its choices block goes with it, unless other lines share that; lines after it stay); whatever led to it ends the talk instead. */
export function removeLine(flow: DialogueFlow, lineId: string): DialogueFlow {
  const kept = handOver(flow, lineId);
  return unwire({ ...kept, lines: kept.lines.filter((l) => l.id !== lineId) }, lineId);
}

/** Cut every wire that goes on to `id`, a line or a branch. */
function unwire(flow: DialogueFlow, id: string): DialogueFlow {
  const cut = (to: string | null) => (to === id ? null : to);
  return {
    ...flow,
    lines: flow.lines
      .map((l) => (l.next === id ? withoutNext(l) : l))
      .map((l) => (l.choices.some((c) => c.goto === id) ? { ...l, choices: l.choices.map((c) => (c.goto === id ? { ...c, goto: null } : c)) } : l)),
    ...(flow.branches ? { branches: flow.branches.map((b) => (b.yes === id || b.no === id ? { ...b, yes: cut(b.yes), no: cut(b.no) } : b)) } : {}),
  };
}

/** Drop a branch; what it led to stays, and whatever led to it ends the talk instead. */
export function removeBranch(flow: DialogueFlow, branchId: string): DialogueFlow {
  const out = unwire(flow.startBranch === branchId ? disconnectStartBranch(flow) : flow, branchId);
  const branches = out.branches?.filter((b) => b.id !== branchId) ?? [];
  if (branches.length > 0) return { ...out, branches };
  delete out.branches;
  return out;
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

/** Move flow items (`start`, `line:<id>`, `choices:<id>`, `branch:<id>`, `cond:<id>`) to rounded positions; unknown ids are ignored. */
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
    ...(flow.branches ? { branches: flow.branches.map((b) => { const p = at.get(`branch:${b.id}`); return p ? { ...b, ...p } : b; }) } : {}),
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
  return { ...flow, lines: [...flow.lines, newDialogueLine(steps(flow), at)] };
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

/** Add a blank branch at `at`; null at MAX_DIALOGUE_BRANCHES. */
export function addBranch(flow: DialogueFlow, at: { x: number; y: number }): DialogueFlow | null {
  const branches = flow.branches ?? [];
  if (branches.length >= MAX_DIALOGUE_BRANCHES) return null;
  const id = freeBranchId(new Set(steps(flow).map((k) => k.id)));
  return { ...flow, branches: [...branches, { id, value: "", op: "eq", compare: "", yes: null, no: null, x: Math.round(at.x), y: Math.round(at.y) }] };
}

/** Change what a branch compares; is set and is not set clear `compare`. */
export function updateBranch(flow: DialogueFlow, branchId: string, patch: Partial<Pick<DialogueBranch, "value" | "op" | "compare">>): DialogueFlow {
  return mapBranch(flow, branchId, (b) => {
    const next = { ...b, ...patch };
    return { ...next, value: next.value.trim(), compare: opNeedsValue(next.op) ? next.compare.trim() : "" };
  });
}

/** Patch a line's own fields and its choices; a blank `voice` takes the recording off. */
export function updateLine(flow: DialogueFlow, lineId: string, patch: Partial<Pick<DialogueLine, "pages" | "voice" | "voiceFor" | "once" | "choices">>): DialogueFlow {
  const { choices, ...own } = patch;
  const next = mapLine(flow, lineId, (l) => {
    const out = { ...l, ...own };
    const voice = out.voice?.trim();
    if (voice) out.voice = voice;
    else delete out.voice;
    // It is about the recording it was saved with.
    if (!out.voiceFor || !voice || ("voice" in own && !own.voiceFor)) delete out.voiceFor;
    return out;
  });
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
