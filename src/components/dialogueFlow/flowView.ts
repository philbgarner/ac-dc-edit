/**
 * The dialogue flow chart as React Flow nodes and edges, and the inverse: handle and edge ids back to
 * flow edits. Pure; only React Flow's types are imported (erased), so no React Flow code loads here.
 *
 * Item ids: "start", "line:<id>", "choices:<id>" (that line's choices block; other lines may share it), "cond:<id>". Handles: Start sources
 * "p:<lineId>" and "new"; line targets "enter" and "when", line source "next"; choices target "in", choices sources
 * "c:<index>"; condition source "out"; gate target "in".
 */
import type { Edge, MarkerType, Node } from "@xyflow/react";
import { openingLines, splitPages, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import { nodeLabel } from "../../model/dialogueCondition";
import { choicesLines, choicesOwner, disconnectChoice, disconnectChoices, disconnectInput, disconnectNext, disconnectWhen, setOpening, type FlowEnd, type FlowSource } from "../../model/dialogueEdit";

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
  const lineIds = new Set(flow.lines.map((l) => l.id));
  const openings = openingLines(flow);
  const out: Node[] = [
    { id: "start", type: "start", position: { ...flow.start }, deletable: false, selected: sel("start"), data: { lines: openings.map((l) => ({ id: l.id, title: lineTitle(l) })), problem: problem("start") } },
  ];
  let priority = 0;
  for (const line of flow.lines) {
    const id = `line:${line.id}`;
    out.push({ id, type: "line", position: { x: line.x, y: line.y }, selected: sel(id), data: { line, priority: line.opening ? ++priority : null, title: lineTitle(line), problem: problem(id) } });
    if (line.choices.length === 0 || !line.choicesAt) continue;
    const choicesId = `choices:${line.id}`;
    const rows = line.choices.map((c) => ({ label: c.label, ...(c.action ? { action: c.action } : {}), end: c.goto === null ? "ends" : lineIds.has(c.goto) ? null : "missing" }));
    out.push({ id: choicesId, type: "choices", position: { ...line.choicesAt }, selected: sel(choicesId), data: { line, rows, problem: problem(choicesId) } });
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
  const lineIds = new Set(flow.lines.map((l) => l.id));
  const placed = new Set(flow.lines.filter((l) => l.choicesAt).map((l) => l.id));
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
      l.choices.forEach((c, j) => {
        if (c.goto !== null && lineIds.has(c.goto)) out.push({ ...wireLook(), id: `c:${l.id}:${j}`, source: `choices:${l.id}`, sourceHandle: `c:${j}`, target: `line:${c.goto}`, targetHandle: "enter" });
      });
    }
    if (l.choices.length === 0 && l.next && lineIds.has(l.next)) out.push({ ...wireLook(), id: `f:${l.id}`, source: `line:${l.id}`, sourceHandle: "next", target: `line:${l.next}`, targetHandle: "enter" });
    if (l.when !== null) out.push({ ...wireLook(), id: `w:${l.id}`, source: `cond:${l.when}`, sourceHandle: "out", target: `line:${l.id}`, targetHandle: "when" });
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
  const condId = after(nodeId, "cond:");
  if (condId !== null && handleId === "out") return { kind: "cond", nodeId: condId };
  return null;
}

export function parseTarget(nodeId: string, handleId: string | null): FlowEnd | null {
  const lineId = after(nodeId, "line:");
  if (lineId !== null) return handleId === "enter" || handleId === "when" ? { kind: "line", lineId, pin: handleId } : null;
  const choicesId = after(nodeId, "choices:");
  if (choicesId !== null) return handleId === "in" ? { kind: "choices", lineId: choicesId } : null;
  const condId = after(nodeId, "cond:");
  if (condId !== null && handleId === "in") return { kind: "gate", nodeId: condId };
  return null;
}

/** The flow without the wire `edgeId`: a choice or a line then ends the talk, a line always matches, a gate loses the input, a line leaves Start or a choices block it shares. The only wire to a choices block can't go (null). */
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
  if (s !== null) return setOpening(flow, s, false);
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
