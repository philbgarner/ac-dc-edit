/**
 * The dialogue flow chart editor: a large modal with the NPC's whole conversation as a React Flow chart
 * and a side panel for the selected item. Every edit goes straight to the store as one undo step
 * (dragging commits on drop). Lazy-loaded by DialogueField, so React Flow only downloads on first open;
 * never import this module statically.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyEdgeChanges, applyNodeChanges, Background, Controls, MiniMap, ReactFlow, ReactFlowProvider,
  useReactFlow, useStore, useUpdateNodeInternals,
  type Connection, type Edge, type EdgeChange, type Node, type NodeChange, type ReactFlowState, type OnConnectEnd,
} from "@xyflow/react";
import { useEditor, type EditorStore } from "../../model/store";
import { dialogueProblemItems, MAX_DIALOGUE_LINES, normaliseDialogue, type DialogueFlow } from "../../model/dialogue";
import { MAX_CONDITION_NODES, type DialogueConditionNode } from "../../model/dialogueCondition";
import { MAX_DIALOGUE_BRANCHES } from "../../model/dialogueBranch";
import { addBranch, addCondition, addLine, clearChoices, connect, moveItems, moveLine, removeBranch, removeLine, removeNode } from "../../model/dialogueEdit";
import { arrange, placeChoices } from "../../model/dialogueLayout";
import { setTokenKeys, usedTokenKeys } from "../../runtime/tokens";
import { npcName } from "../../traps/registry";
import VoicesModal from "../barrow/VoicesModal";
import Modal from "../controls/Modal";
import { BranchNode, ChoicesNode, CompareNode, GateNode, LineNode, StartNode } from "./DialogueFlowNodes";
import { DialogueSidePanel } from "./DialogueSidePanel";
import { blockUnder, clientPoint } from "./dropPoint";
import { dropWire, type DropTarget } from "./flowDrop";
import { routeFlowWires } from "./flowRoutes";
import { edgeToDisconnect, parseSource, parseTarget, toEdges, toNodes } from "./flowView";
import { RoutedConnectionLine, RoutedEdge } from "./RoutedEdge";
import { isTyping } from "../../runtime/isTyping";
import base from "../../styles/base.module.css";
import styles from "../../styles/dialogue.module.css";
// After ours, as it always was: its rules win over the ones here that are as specific.
import "@xyflow/react/dist/style.css";

interface Props {
  store: EditorStore;
  objectId: string;
  value: unknown;
  onChange: (v: DialogueFlow) => void;
  onClose: () => void;
}

const nodeTypes = { start: StartNode, line: LineNode, choices: ChoicesNode, branch: BranchNode, compare: CompareNode, gate: GateNode };
const edgeTypes = { routed: RoutedEdge };
/** Where React Flow has measured every pin (relative to its block, so a drag doesn't change it). */
const pinsKey = (s: ReactFlowState) => [...s.nodeLookup.values()]
  .map((n) => [n.id, ...[...(n.internals.handleBounds?.source ?? []), ...(n.internals.handleBounds?.target ?? [])].map((h) => `${h.id}@${h.x},${h.y}`)].join(" "))
  .join("|");
/** The store's flag that turns the editor's global shortcuts off (a plain field, like SpritePicker sets). */
const setModalOpen = (store: EditorStore, open: boolean) => { store.modalOpen = open; };

function FlowEditor({ store, objectId, name, value, onChange }: Omit<Props, "onClose"> & { name: string }) {
  // Choices blocks an older chart never placed get a spot here; it is stored with the first real edit.
  const flow = useMemo(() => placeChoices(normaliseDialogue(value)), [value]);
  const [selected, setSelected] = useState<string | null>(null);
  const [voicing, setVoicing] = useState(false);
  /** Why the last dropped wire was refused. */
  const [notice, setNotice] = useState<string | null>(null);
  const rf = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();
  const canvasRef = useRef<HTMLDivElement>(null);

  // Refused edits and no-op ones (a click that "drags" nowhere) add no undo step.
  const commit = useCallback((next: DialogueFlow | null) => {
    setNotice(null);
    const placed = next && placeChoices(next);
    if (placed && JSON.stringify(placed) !== JSON.stringify(flow)) onChange(placed);
  }, [flow, onChange]);
  const onMoveLine = useCallback((lineId: string, d: -1 | 1) => commit(moveLine(flow, lineId, d)), [flow, commit]);

  const problemsById = useMemo(() => new Set(dialogueProblemItems(flow).map((p) => p.itemId)), [flow]);
  const seeded = useMemo(() => toNodes({ flow, selected, problemsById }).map((n) => (n.id === "start" ? { ...n, data: { ...n.data, onMoveLine } } : n)), [flow, selected, problemsById, onMoveLine]);
  const seededEdges = useMemo(() => toEdges(flow), [flow]);

  // Local copies so dragging and selecting are smooth; re-seeded whenever the flow or selection changes.
  // Measured sizes carry over so nodes don't blink while React Flow re-measures them.
  const [nodes, setNodes] = useState<Node[]>(seeded);
  const [edges, setEdges] = useState<Edge[]>(seededEdges);
  const [seenNodes, setSeenNodes] = useState(seeded);
  const [seenEdges, setSeenEdges] = useState(seededEdges);
  if (seenNodes !== seeded) {
    setSeenNodes(seeded);
    const measured = new Map(nodes.map((n) => [n.id, n.measured] as const));
    setNodes(seeded.map((n) => { const m = measured.get(n.id); return m ? { ...n, measured: m } : n; }));
  }
  if (seenEdges !== seededEdges) { setSeenEdges(seededEdges); setEdges(seededEdges); }
  // Wire routes follow the blocks as they are drawn, drags included; they are never saved.
  const pins = useStore(pinsKey);
  const routes = useMemo(() => {
    void pins; // read through rf below: a pin can appear or move without its block moving or changing size
    return routeFlowWires(nodes, edges, (nodeId, handleId, side) => {
      const bounds = rf.getInternalNode(nodeId)?.internals.handleBounds;
      const list = side === "source" ? bounds?.source : bounds?.target;
      return list?.find((h) => h.id === handleId);
    });
  }, [nodes, edges, rf, pins]);
  const drawnEdges = useMemo(() => edges.map((e) => ({ ...e, data: { ...e.data, points: routes.get(e.id) } })), [edges, routes]);
  // A node's pins can change (choices added or removed): have React Flow re-read them.
  useEffect(() => { updateNodeInternals(seeded.map((n) => n.id)); }, [seeded, updateNodeInternals]);

  const onNodesChange = useCallback((ch: NodeChange[]) => setNodes((ns) => applyNodeChanges(ch, ns)), []);
  const onEdgesChange = useCallback((ch: EdgeChange[]) => setEdges((es) => applyEdgeChanges(ch, es)), []);

  const wire = (c: Connection | Edge): DialogueFlow | null => {
    const from = parseSource(c.source, c.sourceHandle ?? null);
    const to = parseTarget(c.target, c.targetHandle ?? null);
    return from && to ? connect(flow, from, to) : null;
  };

  // A drop that made no connection: on a block's body it connects there, on empty chart it creates the next block.
  const onConnectEnd: OnConnectEnd = (e, state) => {
    if (state.isValid === true || !state.fromHandle || !state.fromNode) return; // onConnect did it
    const from = parseSource(state.fromNode.id, state.fromHandle.id ?? null);
    const p = clientPoint(e);
    if (!from || !p || !canvasRef.current) return;
    const under = blockUnder(document, canvasRef.current, p.x, p.y);
    let target: DropTarget;
    if (under.at !== "empty") target = under;
    // The wire snapped to a pin that refuses it.
    else if (state.toNode) target = { at: "block", id: state.toNode.id };
    else target = { at: "empty", ...rf.screenToFlowPosition(p) };
    const pin = rf.flowToScreenPosition(state.from);
    const r = dropWire(flow, from, target, Math.hypot(p.x - pin.x, p.y - pin.y));
    if (r.kind === "refuse") setNotice(r.message);
    else if (r.kind === "edit") {
      commit(r.flow);
      if (r.select !== null) setSelected(r.select);
    }
  };

  const onDelete = ({ nodes: gone, edges: cut }: { nodes: Node[]; edges: Edge[] }) => {
    let next = flow;
    let changed = false;
    // Choices blocks first: deleting a line hands one it shares over to another line.
    for (const n of gone) if (n.id.startsWith("choices:")) { next = clearChoices(next, n.id.slice(8)); changed = true; }
    for (const n of gone) {
      if (n.id.startsWith("line:")) { next = removeLine(next, n.id.slice(5)); changed = true; }
      else if (n.id.startsWith("branch:")) { next = removeBranch(next, n.id.slice(7)); changed = true; }
      else if (n.id.startsWith("cond:")) { next = removeNode(next, n.id.slice(5)); changed = true; }
    }
    for (const e of cut) {
      const r = edgeToDisconnect(next, e.id);
      if (r) { next = r; changed = true; }
    }
    if (gone.some((n) => n.id === selected)) setSelected(null);
    // React Flow already dropped the cut edges from local state. When the data doesn't change,
    // no re-seed follows, so put the seeded edges back.
    if (changed && JSON.stringify(next) !== JSON.stringify(flow)) commit(next);
    else setEdges(seededEdges);
  };

  const centre = () => {
    const r = canvasRef.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    const p = rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    return { x: p.x - 80, y: p.y - 30 };
  };
  const add = (next: DialogueFlow | null, idOf: (f: DialogueFlow) => string) => {
    if (!next) return;
    commit(next);
    setSelected(idOf(next));
  };
  const addCond = (kind: DialogueConditionNode["kind"]) => add(addCondition(flow, kind, centre()), (f) => `cond:${f.nodes[f.nodes.length - 1].id}`);
  const onArrange = () => {
    commit(arrange(flow));
    requestAnimationFrame(() => { void rf.fitView({ duration: 200 }); });
  };
  const fullNodes = flow.nodes.length >= MAX_CONDITION_NODES;

  return (
    <div className={styles.flowBody}>
      <div className={styles.flowToolbar}>
        <button disabled={flow.lines.length >= MAX_DIALOGUE_LINES} onClick={() => add(addLine(flow, centre()), (f) => `line:${f.lines[f.lines.length - 1].id}`)} title="A line a talk can open with. Drag from a block or a choice for the lines that follow">Add opening line</button>
        <button disabled={(flow.branches?.length ?? 0) >= MAX_DIALOGUE_BRANCHES} onClick={() => add(addBranch(flow, centre()), (f) => `branch:${f.branches![f.branches!.length - 1].id}`)} title="Compares quest tokens on the way from one line to the next, and goes on by Yes or No">Add branch</button>
        <button disabled={fullNodes} onClick={() => addCond("compare")} title="A quest token test for a line's if pin">Add comparator</button>
        <button disabled={fullNodes} onClick={() => addCond("and")} title="Holds when every input holds">AND</button>
        <button disabled={fullNodes} onClick={() => addCond("or")} title="Holds when any input holds">OR</button>
        <button disabled={fullNodes} onClick={() => addCond("not")} title="Holds when no input holds (NOR with several)">NOT</button>
        <button disabled={flow.lines.length === 0 && !flow.branches} onClick={onArrange} title="Lay the conversation out from left to right">Arrange</button>
        <button onClick={() => rf.fitView({ duration: 200 })}>Fit view</button>
        <button disabled={flow.lines.length === 0} onClick={() => setVoicing(true)} title="Have barrow speak the lines, and add the recordings to them">{store.voices?.running ? "Recording voices…" : "Record voices…"}</button>
        {notice !== null
          ? <span role="status" className={styles.flowNotice}>{notice}</span>
          : <span className={base.muted}>{flow.lines.length} lines, {flow.branches ? `${flow.branches.length} branches, ` : ""}{flow.nodes.length} conditions · Delete removes the selected node or wire · Ctrl+Z undoes</span>}
      </div>
      <div className={styles.flowMain}>
        <div className={styles.flowCanvas} ref={canvasRef}>
          <ReactFlow
            nodes={nodes}
            edges={drawnEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            connectionLineComponent={RoutedConnectionLine}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={(_e, _node, dragged) => commit(moveItems(flow, dragged.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }))))}
            isValidConnection={(c) => wire(c) !== null}
            onConnectStart={() => setNotice(null)}
            onConnect={(c) => commit(wire(c))}
            onConnectEnd={onConnectEnd}
            onDelete={onDelete}
            onNodeClick={(_e, n) => setSelected(n.id)}
            onPaneClick={() => { setSelected(null); setNotice(null); }}
            deleteKeyCode={voicing ? null : ["Delete", "Backspace"]}
            edgesReconnectable={false}
            colorMode="dark"
            fitView
            minZoom={0.2}
            proOptions={{ hideAttribution: true }}
          >
            <Background />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>
        <DialogueSidePanel flow={flow} selected={selected} onChange={commit} tokenKeys={usedTokenKeys(store.project.levels)} setKeys={setTokenKeys(store.project.levels)} store={store} />
      </div>
      {voicing && <VoicesModal store={store} objectId={objectId} npc={name} flow={flow} onClose={() => setVoicing(false)} />}
    </div>
  );
}

export default function DialogueFlowModal({ store, objectId, value, onChange, onClose }: Props) {
  useEditor(store);
  const npc = store.level.objects.find((o) => o.id === objectId && o.kind === "npc");
  const gone = !npc || !!store.preview;

  // Keep the map's Delete key and single-key shortcuts away from the NPC while open.
  useEffect(() => {
    setModalOpen(store, true);
    return () => setModalOpen(store, false);
  }, [store]);

  // Undo / redo still work inside the modal (the global shortcuts are off while it is open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || isTyping(e.target)) return;
      if (e.code === "KeyZ") { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); }
      else if (e.code === "KeyY") { e.preventDefault(); store.redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  // The preview started, or the NPC is gone (undone, deleted): close.
  useEffect(() => { if (gone) onClose(); }, [gone, onClose]);
  if (!npc) return null;

  return (
    <Modal title={`Dialogue: ${npcName(npc)}`} className={styles.flowModal} onClose={onClose}>
      <ReactFlowProvider>
        <FlowEditor store={store} objectId={objectId} name={npcName(npc)} value={value} onChange={onChange} />
      </ReactFlowProvider>
    </Modal>
  );
}
