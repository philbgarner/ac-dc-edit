/**
 * The dialogue flow chart editor: a large modal with the NPC's whole conversation as a React Flow chart
 * and a side panel for the selected item. Every edit goes straight to the store as one undo step
 * (dragging commits on drop). Lazy-loaded by DialogueField, so React Flow only downloads on first open;
 * never import this module statically.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyEdgeChanges, applyNodeChanges, Background, Controls, MiniMap, ReactFlow, ReactFlowProvider,
  useReactFlow, useUpdateNodeInternals,
  type Connection, type Edge, type EdgeChange, type Node, type NodeChange,
} from "@xyflow/react";
import { useEditor, type EditorStore } from "../../model/store";
import { dialogueProblemItems, MAX_DIALOGUE_LINES, normaliseDialogue, type DialogueFlow } from "../../model/dialogue";
import { MAX_CONDITION_NODES, type DialogueConditionNode } from "../../model/dialogueCondition";
import { addCondition, addLine, connect, moveItems, moveLine, removeLine, removeNode } from "../../model/dialogueEdit";
import { usedTokenKeys } from "../../runtime/tokens";
import { npcName } from "../../traps/registry";
import Modal from "../controls/Modal";
import { CompareNode, EndNode, GateNode, LineNode, StartNode } from "./DialogueFlowNodes";
import { DialogueSidePanel } from "./DialogueSidePanel";
import { edgeToDisconnect, parseSource, parseTarget, toEdges, toNodes } from "./flowView";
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

const nodeTypes = { start: StartNode, end: EndNode, line: LineNode, compare: CompareNode, gate: GateNode };
/** The store's flag that turns the editor's global shortcuts off (a plain field, like SpritePicker sets). */
const setModalOpen = (store: EditorStore, open: boolean) => { store.modalOpen = open; };

function FlowEditor({ store, value, onChange }: Omit<Props, "objectId" | "onClose">) {
  const flow = useMemo(() => normaliseDialogue(value), [value]);
  const [selected, setSelected] = useState<string | null>(null);
  const rf = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();
  const canvasRef = useRef<HTMLDivElement>(null);

  // Refused edits and no-op ones (a click that "drags" nowhere, deleting a wire already on End) add no undo step.
  const commit = useCallback((next: DialogueFlow | null) => {
    if (next && JSON.stringify(next) !== JSON.stringify(flow)) onChange(next);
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
  // A node's pins can change (choices added or removed): have React Flow re-read them.
  useEffect(() => { updateNodeInternals(seeded.map((n) => n.id)); }, [seeded, updateNodeInternals]);

  const onNodesChange = useCallback((ch: NodeChange[]) => setNodes((ns) => applyNodeChanges(ch, ns)), []);
  const onEdgesChange = useCallback((ch: EdgeChange[]) => setEdges((es) => applyEdgeChanges(ch, es)), []);

  const wire = (c: Connection | Edge): DialogueFlow | null => {
    const from = parseSource(c.source, c.sourceHandle ?? null);
    const to = parseTarget(c.target, c.targetHandle ?? null);
    return from && to ? connect(flow, from, to) : null;
  };

  const onDelete = ({ nodes: gone, edges: cut }: { nodes: Node[]; edges: Edge[] }) => {
    let next = flow;
    let changed = false;
    for (const n of gone) {
      if (n.id.startsWith("line:")) { next = removeLine(next, n.id.slice(5)); changed = true; }
      else if (n.id.startsWith("cond:")) { next = removeNode(next, n.id.slice(5)); changed = true; }
    }
    for (const e of cut) {
      const r = edgeToDisconnect(next, e.id);
      if (r) { next = r; changed = true; }
    }
    if (gone.some((n) => n.id === selected)) setSelected(null);
    // React Flow already dropped the cut edges from local state. When the data doesn't change (a choice wire
    // that already goes to End talk), no re-seed follows, so put the seeded edges back.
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
  const fullNodes = flow.nodes.length >= MAX_CONDITION_NODES;

  return (
    <div className={styles.flowBody}>
      <div className={styles.flowToolbar}>
        <button disabled={flow.lines.length >= MAX_DIALOGUE_LINES} onClick={() => add(addLine(flow, centre()), (f) => `line:${f.lines[f.lines.length - 1].id}`)}>Add line</button>
        <button disabled={fullNodes} onClick={() => addCond("compare")} title="A quest token test">Add comparator</button>
        <button disabled={fullNodes} onClick={() => addCond("and")} title="Holds when every input holds">AND</button>
        <button disabled={fullNodes} onClick={() => addCond("or")} title="Holds when any input holds">OR</button>
        <button disabled={fullNodes} onClick={() => addCond("not")} title="Holds when no input holds (NOR with several)">NOT</button>
        <button onClick={() => rf.fitView({ duration: 200 })}>Fit view</button>
        <span className={base.muted}>{flow.lines.length} lines, {flow.nodes.length} conditions · Delete removes the selected node or wire · Ctrl+Z undoes</span>
      </div>
      <div className={styles.flowMain}>
        <div className={styles.flowCanvas} ref={canvasRef}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={(_e, _node, dragged) => commit(moveItems(flow, dragged.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }))))}
            isValidConnection={(c) => wire(c) !== null}
            onConnect={(c) => commit(wire(c))}
            onDelete={onDelete}
            onNodeClick={(_e, n) => setSelected(n.id)}
            onPaneClick={() => setSelected(null)}
            deleteKeyCode={["Delete", "Backspace"]}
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
        <DialogueSidePanel flow={flow} selected={selected} onChange={commit} tokenKeys={usedTokenKeys(store.project.levels)} />
      </div>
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
        <FlowEditor store={store} value={value} onChange={onChange} />
      </ReactFlowProvider>
    </Modal>
  );
}
