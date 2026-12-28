/**
 * The dialogue flow chart as React Flow nodes and edges, and the inverse: handle and edge ids back to
 * flow edits. Pure; only React Flow's types are imported (erased), so no React Flow code loads here.
 *
 * Item ids: "start", "line:<id>", "choices:<id>" (that line's choices block; other lines may share it),
 * "branch:<id>", "cond:<id>". Handles: Start sources "p:<line or branch id>" and "new"; branch target "in", sources "yes" and "no"; line targets "enter" and "when", line source "next"; choices target "in", choices sources
 * "c:<index>"; condition source "out"; gate target "in".
 */
import type { Edge, MarkerType, Node } from "@xyflow/react";
import { openingLines, splitPages, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import { branchLabel } from "../../model/dialogueBranch";
import { nodeLabel } from "../../model/dialogueCondition";
import { choicesLines, choicesOwner, disconnectBranch, disconnectChoice, disconnectChoices, disconnectInput, disconnectNext, disconnectStartBranch, disconnectWhen, setOpening, type FlowEnd, type FlowSource } from "../../model/dialogueEdit";

export interface FlowViewData { flow: DialogueFlow; selected: string | null; problemsById: ReadonlySet<string> }

/** Every node's data carries `problem`: its item id is in problemsById (drawn with a warning outline). */

/** The first page cut to 40 characters, or "(no text)". */
export function lineTitle(l: DialogueLine): string {
  const first = splitPages(l.pages)[0] ?? "";
  if (first === "") return "(no text)";
  return first.length > 40 ? `${first.slice(0, 40)}…` : first;
}

export function toNodes(d: FlowViewData): Node[] {
  const { flow, selected, problemsById } = d;
  const sel = (id: string) => selected === id;
  const problem = (id: string) => problemsById.has(id);
  const branches = flow.branches ?? [];
  const stepIds = new Set([...flow.lines, ...branches].map((k) => k.id));
  const endOf = (id: string | null) => (id === null ? "ends" : stepIds.has(id) ? null : "missing");
  const openings = openingLines(flow);
  const startBranch = branches.find((b) => b.id === flow.startBranch);
  const out: Node[] = [
    { id: "start", type: "start", position: { ...flow.start }, deletable: false, selected: sel("start"), data: { lines: openings.map((l) => ({ id: l.id, title: lineTitle(l) })), branch: startBranch ? { id: startBranch.id, title: branchLabel(startBranch) } : null, problem: problem("start") } },
  ];
  let priority = 0;
  for (const line of flow.lines) {
    const id = `line:${line.id}`;
    out.push({ id, type: "line", position: { x: line.x, y: line.y }, selected: sel(id), data: { line, priority: line.opening ? ++priority : null, title: lineTitle(line), problem: problem(id) } });
    if (line.choices.length === 0 || !line.choicesAt) continue;
    const choicesId = `choices:${line.id}`;
    const rows = line.choices.map((c) => ({ label: c.label, ...(c.action ? { action: c.action } : {}), end: endOf(c.goto) }));
    out.push({ id: choicesId, type: "choices", position: { ...line.choicesAt }, selected: sel(choicesId), data: { line, rows, problem: problem(choicesId) } });
  }
  for (const b of branches) {
    const id = `branch:${b.id}`;
    out.push({ id, type: "branch", position: { x: b.x, y: b.y }, selected: sel(id), data: { id: b.id, label: branchLabel(b), yes: endOf(b.yes), no: endOf(b.no), problem: problem(id) } });
  }
  for (const node of flow.nodes) {
    const id = `cond:${node.id}`;
    out.push({ id, type: node.kind === "compare" ? "compare" : "gate", position: { x: node.x, y: node.y }, selected: sel(id), data: { node, label: nodeLabel(node), problem: problem(id) } });
  }
  return out;
}

/** Every wire is drawn routed around the blocks (RoutedEdge), with an arrowhead at its entry pin. */
const wireLook = () => ({ type: "routed", markerEnd: { type: "arrowclosed" as MarkerType, width: 12, height: 12 } });

export function toEdges(flow: DialogueFlow): Edge[] {
  const out: Edge[] = [];
  const branches = flow.branches ?? [];
  const lineIds = new Set(flow.lines.map((l) => l.id));
  const branchIds = new Set(branches.map((b) => b.id));
  /** The pin a wire to `id` enters by; null when nothing there has that id. */
  const entry = (id: string | null | undefined): { target: string; targetHandle: string } | null => {
    if (!id) return null;
    if (lineIds.has(id)) return { target: `line:${id}`, targetHandle: "enter" };
    return branchIds.has(id) ? { target: `branch:${id}`, targetHandle: "in" } : null;
  };
  const wire = (id: string, source: string, sourceHandle: string, to: string | null | undefined) => {
    const end = entry(to);
    if (end) out.push({ ...wireLook(), id, source, sourceHandle, ...end });
  };
  const placed = new Set(flow.lines.filter((l) => l.choicesAt).map((l) => l.id));
  if (flow.startBranch !== undefined && branchIds.has(flow.startBranch)) wire(`s:${flow.startBranch}`, "start", `p:${flow.startBranch}`, flow.startBranch);
  for (const l of openingLines(flow)) {
    out.push({ ...wireLook(), id: `s:${l.id}`, source: "start", sourceHandle: `p:${l.id}`, target: `line:${l.id}`, targetHandle: "enter", reconnectable: false });
  }
  for (const l of flow.lines) {
    const owner = choicesOwner(l);
    if (l.choices.length > 0 && placed.has(owner)) {
      // The only wire into a choices block goes with the block; one of several can go by itself.
      const shared = choicesLines(flow, owner).length > 1;
      out.push({ ...wireLook(), id: `n:${l.id}`, source: `line:${l.id}`, sourceHandle: "next", target: `choices:${owner}`, targetHandle: "in", deletable: shared, selectable: shared, reconnectable: false });
    }
    if (l.choices.length > 0 && l.choicesAt) {
      l.choices.forEach((c, j) => wire(`c:${l.id}:${j}`, `choices:${l.id}`, `c:${j}`, c.goto));
    }
    if (l.choices.length === 0) wire(`f:${l.id}`, `line:${l.id}`, "next", l.next);
    if (l.when !== null) out.push({ ...wireLook(), id: `w:${l.id}`, source: `cond:${l.when}`, sourceHandle: "out", target: `line:${l.id}`, targetHandle: "when" });
  }
  for (const b of branches) {
    wire(`y:${b.id}`, `branch:${b.id}`, "yes", b.yes);
    wire(`z:${b.id}`, `branch:${b.id}`, "no", b.no);
  }
  for (const n of flow.nodes) {
    if (n.kind === "compare") continue;
    for (const i of n.inputs) out.push({ ...wireLook(), id: `i:${n.id}:${i}`, source: `cond:${i}`, sourceHandle: "out", target: `cond:${n.id}`, targetHandle: "in" });
  }
  return out;
}

const after = (s: string, prefix: string): string | null => (s.startsWith(prefix) && s.length > prefix.length ? s.slice(prefix.length) : null);

export function parseSource(nodeId: string, handleId: string | null): FlowSource | null {
  if (nodeId === "start") return handleId === "new" ? { kind: "start" } : null;
  const nextId = after(nodeId, "line:");
  if (nextId !== null) return handleId === "next" ? { kind: "next", lineId: nextId } : null;
  const lineId = after(nodeId, "choices:");
  if (lineId !== null) {
    const idx = handleId === null ? null : after(handleId, "c:");
    if (idx === null || !/^\d+$/.test(idx)) return null;
    return { kind: "choice", lineId, index: Number(idx) };
  }
  const branchId = after(nodeId, "branch:");
  if (branchId !== null) return handleId === "yes" || handleId === "no" ? { kind: "branch", branchId, side: handleId } : null;
  const condId = after(nodeId, "cond:");
  if (condId !== null && handleId === "out") return { kind: "cond", nodeId: condId };
  return null;
}

export function parseTarget(nodeId: string, handleId: string | null): FlowEnd | null {
  const lineId = after(nodeId, "line:");
  if (lineId !== null) return handleId === "enter" || handleId === "when" ? { kind: "line", lineId, pin: handleId } : null;
  const choicesId = after(nodeId, "choices:");
  if (choicesId !== null) return handleId === "in" ? { kind: "choices", lineId: choicesId } : null;
  const branchId = after(nodeId, "branch:");
  if (branchId !== null) return handleId === "in" ? { kind: "branch", branchId } : null;
  const condId = after(nodeId, "cond:");
  if (condId !== null && handleId === "in") return { kind: "gate", nodeId: condId };
  return null;
}

/** The flow without the wire `edgeId`: a choice, a line or a branch's side then ends the talk, a line always matches, a gate loses the input, a line leaves Start or a choices block it shares. The only wire to a choices block can't go (null). */
export function edgeToDisconnect(flow: DialogueFlow, edgeId: string): DialogueFlow | null {
  const c = after(edgeId, "c:");
  if (c !== null) {
    // Line ids may contain ":", so the choice index is after the last one.
    const k = c.lastIndexOf(":");
    const idx = c.slice(k + 1);
    if (k <= 0 || !/^\d+$/.test(idx)) return null;
    return disconnectChoice(flow, c.slice(0, k), Number(idx));
  }
  const s = after(edgeId, "s:");
  if (s !== null) return s === flow.startBranch ? disconnectStartBranch(flow) : setOpening(flow, s, false);
  const y = after(edgeId, "y:");
  if (y !== null) return disconnectBranch(flow, y, "yes");
  const z = after(edgeId, "z:");
  if (z !== null) return disconnectBranch(flow, z, "no");
  const n = after(edgeId, "n:");
  if (n !== null) return disconnectChoices(flow, n);
  const f = after(edgeId, "f:");
  if (f !== null) return disconnectNext(flow, f);
  const w = after(edgeId, "w:");
  if (w !== null) return disconnectWhen(flow, w);
  const i = after(edgeId, "i:");
  if (i !== null) {
    // Gate ids may contain ":" too: find the gate whose "<gate>:<input>" matches.
    for (const n of flow.nodes) {
      if (n.kind === "compare" || !i.startsWith(`${n.id}:`)) continue;
      const input = i.slice(n.id.length + 1);
      if (n.inputs.includes(input)) return disconnectInput(flow, n.id, input);
    }
    return null;
  }
  return null;
}
