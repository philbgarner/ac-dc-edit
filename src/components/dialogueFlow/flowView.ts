/**
 * The dialogue flow chart as React Flow nodes and edges, and the inverse: handle and edge ids back to
 * flow edits. Pure; only React Flow's types are imported (erased), so no React Flow code loads here.
 *
 * Item ids: "start", "end", "line:<id>", "cond:<id>". Handles: Start sources "p:<lineId>"; line targets
 * "enter" and "when", line sources "c:<index>"; End target "in"; condition source "out"; gate target "in".
 */
import type { Edge, Node } from "@xyflow/react";
import { splitPages, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import { nodeLabel } from "../../model/dialogueCondition";
import { disconnectChoice, disconnectInput, disconnectWhen, type FlowEnd, type FlowSource } from "../../model/dialogueEdit";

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
  const out: Node[] = [
    { id: "start", type: "start", position: { ...flow.start }, deletable: false, selected: sel("start"), data: { lines: flow.lines.map((l) => ({ id: l.id, title: lineTitle(l) })), problem: false } },
    { id: "end", type: "end", position: { ...flow.end }, deletable: false, selected: sel("end"), data: { problem: false } },
  ];
  flow.lines.forEach((line, i) => {
    const id = `line:${line.id}`;
    out.push({ id, type: "line", position: { x: line.x, y: line.y }, selected: sel(id), data: { line, priority: i + 1, title: lineTitle(line), problem: problem(id) } });
  });
  for (const node of flow.nodes) {
    const id = `cond:${node.id}`;
    out.push({ id, type: node.kind === "compare" ? "compare" : "gate", position: { x: node.x, y: node.y }, selected: sel(id), data: { node, label: nodeLabel(node), problem: problem(id) } });
  }
  return out;
}

export function toEdges(flow: DialogueFlow): Edge[] {
  const out: Edge[] = [];
  const lineIds = new Set(flow.lines.map((l) => l.id));
  for (const l of flow.lines) {
    out.push({ id: `s:${l.id}`, source: "start", sourceHandle: `p:${l.id}`, target: `line:${l.id}`, targetHandle: "enter", deletable: false, reconnectable: false });
  }
  for (const l of flow.lines) {
    l.choices.forEach((c, j) => {
      const base = { id: `c:${l.id}:${j}`, source: `line:${l.id}`, sourceHandle: `c:${j}` };
      if (c.goto !== null && lineIds.has(c.goto)) out.push({ ...base, target: `line:${c.goto}`, targetHandle: "enter" });
      else out.push({ ...base, target: "end", targetHandle: "in", ...(c.goto !== null ? { className: "missing" } : {}) });
    });
    if (l.when !== null) out.push({ id: `w:${l.id}`, source: `cond:${l.when}`, sourceHandle: "out", target: `line:${l.id}`, targetHandle: "when" });
  }
  for (const n of flow.nodes) {
    if (n.kind === "compare") continue;
    for (const i of n.inputs) out.push({ id: `i:${n.id}:${i}`, source: `cond:${i}`, sourceHandle: "out", target: `cond:${n.id}`, targetHandle: "in" });
  }
  return out;
}

const after = (s: string, prefix: string): string | null => (s.startsWith(prefix) && s.length > prefix.length ? s.slice(prefix.length) : null);

export function parseSource(nodeId: string, handleId: string | null): FlowSource | null {
  const lineId = after(nodeId, "line:");
  if (lineId !== null) {
    const idx = handleId === null ? null : after(handleId, "c:");
    if (idx === null || !/^\d+$/.test(idx)) return null;
    return { kind: "choice", lineId, index: Number(idx) };
  }
  const condId = after(nodeId, "cond:");
  if (condId !== null && handleId === "out") return { kind: "cond", nodeId: condId };
  return null;
}

export function parseTarget(nodeId: string, handleId: string | null): FlowEnd | null {
  if (nodeId === "end") return handleId === "in" ? { kind: "end" } : null;
  const lineId = after(nodeId, "line:");
  if (lineId !== null) return handleId === "enter" || handleId === "when" ? { kind: "line", lineId, pin: handleId } : null;
  const condId = after(nodeId, "cond:");
  if (condId !== null && handleId === "in") return { kind: "gate", nodeId: condId };
  return null;
}

/** The flow without the wire `edgeId`: a choice then ends the talk, a line always matches, a gate loses the input. Start wires can't go (null). */
export function edgeToDisconnect(flow: DialogueFlow, edgeId: string): DialogueFlow | null {
  const c = after(edgeId, "c:");
  if (c !== null) {
    // Line ids may contain ":", so the choice index is after the last one.
    const k = c.lastIndexOf(":");
    const idx = c.slice(k + 1);
    if (k <= 0 || !/^\d+$/.test(idx)) return null;
    return disconnectChoice(flow, c.slice(0, k), Number(idx));
  }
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
