/**
 * The dialogue flow chart's custom React Flow nodes: Start (the opening lines by priority), lines (condition
 * and enter pins, one output to their choices or the next line), choices blocks (one output pin per choice), branches (Yes and No outputs), comparators and gates.
 * Handle ids as in flowView.ts. DialogueFlowModal maps them to the node types (start, line, choices, branch, compare, gate);
 * this file exports
 * components only, for fast refresh.
 */
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { DialogueLine } from "../../model/dialogue";
import type { DialogueConditionNode } from "../../model/dialogueCondition";
import base from "../../styles/base.module.css";
import styles from "../../styles/dialogue.module.css";

export type StartNodeData = { lines: { id: string; title: string }[]; branch: { id: string; title: string } | null; problem: boolean; onMoveLine?: (lineId: string, d: -1 | 1) => void };
export type LineNodeData = { line: DialogueLine; priority: number | null; title: string; problem: boolean };
export type ChoicesNodeData = { line: DialogueLine; rows: { label: string; action?: string; end: End }[]; problem: boolean };
type End = "ends" | "missing" | null;
export type BranchNodeData = { id: string; label: string; yes: End; no: End; problem: boolean };
export type CondNodeData = { node: DialogueConditionNode; label: string; problem: boolean };

const cls = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
const frame = (kind: string, selected: boolean, problem: boolean) =>
  cls(styles.flowNode, kind, selected && styles.flowSelected, problem && styles.flowProblem);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

const NEW_OPENING_HELP = "Drag to empty space for a new opening line, or to a block to put it on Start. A branch there is asked before the opening lines";

const NEXT_HELP = "Drag to a dialogue block, a branch or a choices block to go on to it, or to empty space for new choices";

export function StartNode({ data, selected }: NodeProps<Node<StartNodeData>>) {
  const n = data.lines.length;
  return (
    <div className={frame(styles.flowStart, selected, data.problem)}>
      <div className={styles.flowHead}>Start: talks open with</div>
      {data.branch && (
        <div className={styles.flowRow} title="Asked first: the opening lines play only when it leads to no line">
          <span className={styles.flowRowText}>? {data.branch.title}</span>
          <Handle type="source" position={Position.Right} id={`p:${data.branch.id}`} isConnectable={false} className={styles.flowHandle} />
        </div>
      )}
      {n === 0 && !data.branch && <div className={styles.flowRow}><span className={base.muted}>(no lines)</span></div>}
      {data.lines.map((l, i) => (
        <div key={l.id} className={styles.flowRow}>
          <span className={styles.flowRowText}>{i + 1}. {l.title}</span>
          <button className={cls(styles.flowMini, "nodrag")} title="Higher priority" disabled={i === 0} onClick={(e) => { e.stopPropagation(); data.onMoveLine?.(l.id, -1); }}>▲</button>
          <button className={cls(styles.flowMini, "nodrag")} title="Lower priority" disabled={i === n - 1} onClick={(e) => { e.stopPropagation(); data.onMoveLine?.(l.id, 1); }}>▼</button>
          <Handle type="source" position={Position.Right} id={`p:${l.id}`} isConnectable={false} className={styles.flowHandle} />
        </div>
      ))}
      <div className={styles.flowRow} title={NEW_OPENING_HELP}>
        <span className={cls(styles.flowRowText, base.muted)}>+ new opening</span>
        <Handle type="source" position={Position.Right} id="new" className={styles.flowHandle} title={NEW_OPENING_HELP} />
      </div>
    </div>
  );
}

export function LineNode({ data, selected }: NodeProps<Node<LineNodeData>>) {
  const { line } = data;
  return (
    <div className={frame(styles.flowLine, selected, data.problem)}>
      <div className={styles.flowRow}>
        {(line.opening || line.when !== null) && (
          <>
            <Handle type="target" position={Position.Left} id="when" className={cls(styles.flowHandle, styles.flowWhen)} />
            <span className={styles.flowPinLabel}>if</span>
          </>
        )}
        <span className={styles.flowHead}>{data.priority !== null && `#${data.priority} `}{line.id}</span>
        {line.voice && <span className={styles.flowBadge} title={line.voice}>Voice</span>}
        {line.once && <span className={styles.flowBadge}>Once</span>}
      </div>
      <div className={styles.flowRow}>
        <Handle type="target" position={Position.Left} id="enter" className={styles.flowHandle} />
        <span className={cls(styles.flowRowText, data.title === "(no text)" && base.muted)}>{data.title}</span>
        <Handle type="source" position={Position.Right} id="next" className={styles.flowHandle} title={NEXT_HELP} />
      </div>
    </div>
  );
}

/** What an output without a wire does. */
function EndNote({ end }: { end: End }) {
  if (end === null) return null;
  return end === "ends" ? <span className={styles.flowEnds}>ends talk</span> : <span className={cls(styles.flowEnds, styles.flowMissing)}>missing line</span>;
}

export function ChoicesNode({ data, selected }: NodeProps<Node<ChoicesNodeData>>) {
  return (
    <div className={frame(styles.flowChoices, selected, data.problem)}>
      <div className={styles.flowRow}>
        <Handle type="target" position={Position.Left} id="in" className={styles.flowHandle} />
        <span className={styles.flowHead}>Choices</span>
      </div>
      {data.rows.map((c, j) => (
        <div key={j} className={cls(styles.flowRow, styles.flowChoice)}>
          <span className={styles.flowRowText}>{cut(c.label, 20)}</span>
          {c.action && <span className={styles.flowEnds}>[{cut(c.action, 10)}]</span>}
          <EndNote end={c.end} />
          <Handle type="source" position={Position.Right} id={`c:${j}`} className={styles.flowHandle} />
        </div>
      ))}
    </div>
  );
}

export function BranchNode({ data, selected }: NodeProps<Node<BranchNodeData>>) {
  return (
    <div className={frame(styles.flowBranch, selected, data.problem)}>
      <div className={styles.flowRow}>
        <Handle type="target" position={Position.Left} id="in" className={styles.flowHandle} />
        <span className={styles.flowHead}>Branch {data.id}</span>
      </div>
      <div className={styles.flowRow}><span className={styles.flowRowText} title={data.label}>{data.label}</span></div>
      {(["yes", "no"] as const).map((side) => (
        <div key={side} className={cls(styles.flowRow, styles.flowChoice)}>
          <EndNote end={data[side]} />
          <span>{side === "yes" ? "Yes" : "No"}</span>
          <Handle type="source" position={Position.Right} id={side} className={styles.flowHandle} title="Drag to a dialogue block or another branch, or to empty space for a new dialogue block" />
        </div>
      ))}
    </div>
  );
}

export function CompareNode({ data, selected }: NodeProps<Node<CondNodeData>>) {
  return (
    <div className={frame(styles.flowCompare, selected, data.problem)}>
      <div className={styles.flowRow}>
        <span className={styles.flowRowText}>{data.label}</span>
        <Handle type="source" position={Position.Right} id="out" className={styles.flowHandle} />
      </div>
    </div>
  );
}

export function GateNode({ data, selected }: NodeProps<Node<CondNodeData>>) {
  return (
    <div className={frame(styles.flowGate, selected, data.problem)}>
      <Handle type="target" position={Position.Left} id="in" className={styles.flowHandle} />
      <div className={styles.flowHead}>{data.label}</div>
      <Handle type="source" position={Position.Right} id="out" className={styles.flowHandle} />
    </div>
  );
}
