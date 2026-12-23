/**
 * The dialogue flow chart's custom React Flow nodes: Start (line priority), End talk, lines (condition
 * and enter pins, one output pin per choice), comparators and gates. Handle ids as in flowView.ts.
 * DialogueFlowModal maps them to the node types (start, end, line, compare, gate); this file exports
 * components only, for fast refresh.
 */
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { DialogueLine } from "../../model/dialogue";
import type { DialogueConditionNode } from "../../model/dialogueCondition";
import base from "../../styles/base.module.css";
import styles from "../../styles/dialogue.module.css";

export type StartNodeData = { lines: { id: string; title: string }[]; problem: boolean; onMoveLine?: (lineId: string, d: -1 | 1) => void };
export type EndNodeData = { problem: boolean };
export type LineNodeData = { line: DialogueLine; priority: number; title: string; problem: boolean };
export type CondNodeData = { node: DialogueConditionNode; label: string; problem: boolean };

const cls = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
const frame = (kind: string, selected: boolean, problem: boolean) =>
  cls(styles.flowNode, kind, selected && styles.flowSelected, problem && styles.flowProblem);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function StartNode({ data, selected }: NodeProps<Node<StartNodeData>>) {
  const n = data.lines.length;
  return (
    <div className={frame(styles.flowStart, selected, data.problem)}>
      <div className={styles.flowHead}>Start</div>
      {n === 0 && <div className={styles.flowRow}><span className={base.muted}>(no lines)</span></div>}
      {data.lines.map((l, i) => (
        <div key={l.id} className={styles.flowRow}>
          <span className={styles.flowRowText}>{i + 1}. {l.title}</span>
          <button className={cls(styles.flowMini, "nodrag")} title="Higher priority" disabled={i === 0} onClick={(e) => { e.stopPropagation(); data.onMoveLine?.(l.id, -1); }}>▲</button>
          <button className={cls(styles.flowMini, "nodrag")} title="Lower priority" disabled={i === n - 1} onClick={(e) => { e.stopPropagation(); data.onMoveLine?.(l.id, 1); }}>▼</button>
          <Handle type="source" position={Position.Right} id={`p:${l.id}`} isConnectable={false} className={styles.flowHandle} />
        </div>
      ))}
    </div>
  );
}

export function EndNode({ data, selected }: NodeProps<Node<EndNodeData>>) {
  return (
    <div className={frame(styles.flowEnd, selected, data.problem)}>
      <Handle type="target" position={Position.Left} id="in" className={styles.flowHandle} />
      <div className={styles.flowHead}>End talk</div>
    </div>
  );
}

export function LineNode({ data, selected }: NodeProps<Node<LineNodeData>>) {
  const { line } = data;
  return (
    <div className={frame(styles.flowLine, selected, data.problem)}>
      <div className={styles.flowRow}>
        <Handle type="target" position={Position.Left} id="when" className={cls(styles.flowHandle, styles.flowWhen)} />
        <span className={styles.flowPinLabel}>if</span>
        <span className={styles.flowHead}>#{data.priority} {line.id}</span>
        {line.once && <span className={styles.flowBadge}>Once</span>}
      </div>
      <div className={styles.flowRow}>
        <Handle type="target" position={Position.Left} id="enter" className={styles.flowHandle} />
        <span className={cls(styles.flowRowText, data.title === "(no text)" && base.muted)}>{data.title}</span>
      </div>
      {line.choices.map((c, j) => (
        <div key={j} className={cls(styles.flowRow, styles.flowChoice)}>
          <span className={styles.flowRowText}>{cut(c.label, 20)}</span>
          <Handle type="source" position={Position.Right} id={`c:${j}`} className={styles.flowHandle} />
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
