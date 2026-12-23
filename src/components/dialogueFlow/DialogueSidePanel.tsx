/**
 * The dialogue flow chart's side panel: the selected item's fields (a line's text, once flag and
 * choices; a comparator's key, operator and value; a gate's kind; the Start priority list), then the
 * flow's problems. Every commit goes through the pure edits in model/dialogueEdit (one undo step each).
 */
import { useId } from "react";
import { dialogueProblems, MAX_LINE_CHOICES, type DialogueChoice, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import { COMPARE_OP_SYMBOL, COMPARE_OPS, type DialogueCompareOp, type DialogueConditionNode } from "../../model/dialogueCondition";
import { moveLine, removeLine, removeNode, updateCondition, updateLine } from "../../model/dialogueEdit";
import { formatTokenValue, parseTokenValue, type TokenOp } from "../../runtime/tokens";
import { Checkbox } from "../controls/Checkbox";
import { Row } from "../controls/Panel";
import { TextArea, TextInput } from "../controls/Inputs";
import { lineTitle } from "./flowView";
import { Select } from "../controls/Select";
import { ItemButtons } from "../controls/ItemButtons";
import base from "../../styles/base.module.css";
import styles from "../../styles/dialogue.module.css";

const TOKEN_OPS: readonly TokenOp[] = ["set", "increment", "decrement", "clear"];
const GATE_HELP = {
  and: "AND holds when every input holds.",
  or: "OR holds when any input holds.",
  not: "NOT holds when no input holds (NOR with several inputs).",
} as const;

function Priority({ flow, onChange }: { flow: DialogueFlow; onChange: (f: DialogueFlow | null) => void }) {
  return (
    <>
      {flow.lines.length === 0 && <div className={base.help}>No lines yet: use Add line.</div>}
      {flow.lines.map((l, i) => (
        <div key={l.id} className={base.row}>
          <span className={base.grow}>{i + 1}. {lineTitle(l)} <span className={base.muted}>{l.id}</span></span>
          <ItemButtons
            mini
            up={{ title: "Higher priority", disabled: i === 0, onClick: () => onChange(moveLine(flow, l.id, -1)) }}
            down={{ title: "Lower priority", disabled: i === flow.lines.length - 1, onClick: () => onChange(moveLine(flow, l.id, 1)) }}
          />
        </div>
      ))}
    </>
  );
}

function LineFields({ flow, line, onChange }: { flow: DialogueFlow; line: DialogueLine; onChange: (f: DialogueFlow | null) => void }) {
  const i = flow.lines.indexOf(line);
  const setChoices = (choices: DialogueChoice[]) => onChange(updateLine(flow, line.id, { choices }));
  const setChoice = (j: number, patch: Partial<DialogueChoice>) => setChoices(line.choices.map((c, k) => (k === j ? { ...c, ...patch } : c)));
  return (
    <>
      <div className={base.palGroup}>Line {i + 1} <span className={base.muted}>{line.id}</span></div>
      <Row label="Text" title="A blank line starts a new page.">
        <TextArea rows={5} value={line.pages} onChange={(v) => onChange(updateLine(flow, line.id, { pages: v }))} />
      </Row>
      <div className={base.help}>A blank line starts a new page.</div>
      <Row label="Once">
        <Checkbox className={base.grow} checked={line.once} onChange={(on) => onChange(updateLine(flow, line.id, { once: on }))} label="Only once (skipped after it has played)" />
      </Row>
      {line.choices.map((c, j) => (
        <div key={j} className={base.fxEntry}>
          <Row label={`Choice ${j + 1}`} extra={<ItemButtons mini remove={{ title: "Remove this choice", onClick: () => setChoices(line.choices.filter((_, k) => k !== j)) }} />}>
            <TextInput value={c.label} validate={(v) => v.trim() !== ""} onChange={(v) => setChoice(j, { label: v.trim() })} />
          </Row>
          <Row label="Token" title="A quest token change when this choice is taken">
            <Select<TokenOp | "">
              className={base.grow} value={c.token?.op ?? ""}
              options={[{ value: "", label: "None" }, ...TOKEN_OPS.map((op) => ({ value: op, label: op }))]}
              onChange={(op) => {
                // A blank key would be cleaned away at once: start from "token" until it is renamed.
                setChoice(j, { token: op === "" ? null : { key: c.token?.key || "token", op, value: op === "clear" ? null : c.token?.value ?? null } });
              }}
            />
          </Row>
          {c.token && (
            <Row label="Key">
              <TextInput value={c.token.key} placeholder="token name" validate={(v) => v.trim() !== ""} onChange={(v) => setChoice(j, { token: { ...c.token!, key: v.trim() } })} />
            </Row>
          )}
          {c.token && c.token.op !== "clear" && (
            <Row label="Value" title="Blank: set gives true, increment and decrement 1">
              <TextInput
                value={c.token.value === null ? "" : formatTokenValue(c.token.value)} placeholder={c.token.op === "set" ? "true" : "1"}
                onChange={(v) => setChoice(j, { token: { ...c.token!, value: v.trim() === "" ? null : parseTokenValue(v) } })}
              />
            </Row>
          )}
        </div>
      ))}
      <div className={base.help}>Wire each choice's pin to the line it leads to; an unwired choice ends the talk.</div>
      <div className={base.row}>
        <button disabled={line.choices.length >= MAX_LINE_CHOICES} onClick={() => setChoices([...line.choices, { label: "…", token: null, goto: null }])}>Add choice</button>
        <button onClick={() => onChange(removeLine(flow, line.id))} title="Choices jumping to it end the talk instead">Delete line</button>
        <ItemButtons
          mini
          up={{ title: "Higher priority", disabled: i === 0, onClick: () => onChange(moveLine(flow, line.id, -1)) }}
          down={{ title: "Lower priority", disabled: i === flow.lines.length - 1, onClick: () => onChange(moveLine(flow, line.id, 1)) }}
        />
      </div>
    </>
  );
}

function ConditionFields({ flow, node, onChange, tokenKeys }: { flow: DialogueFlow; node: DialogueConditionNode; onChange: (f: DialogueFlow | null) => void; tokenKeys: readonly string[] }) {
  const listId = useId();
  const del = <button onClick={() => onChange(removeNode(flow, node.id))} title="Lines wired to it always match">Delete</button>;
  if (node.kind !== "compare") {
    return (
      <>
        <div className={base.palGroup}>Gate <span className={base.muted}>{node.id}</span></div>
        <Row label="Kind">
          <Select
            className={base.grow} value={node.kind} onChange={(kind) => onChange(updateCondition(flow, node.id, { kind }))}
            options={[{ value: "and", label: "AND" }, { value: "or", label: "OR" }, { value: "not", label: "NOT" }]}
          />
        </Row>
        <div className={base.help}>{GATE_HELP[node.kind]} A gate with no inputs never holds.</div>
        <div className={base.row}>{del}</div>
      </>
    );
  }
  const noValue = node.op === "set" || node.op === "unset";
  return (
    <>
      <div className={base.palGroup}>Comparator <span className={base.muted}>{node.id}</span></div>
      <Row label="Key" title="A quest token's name">
        <TextInput value={node.key} placeholder="token name" list={listId} onChange={(v) => onChange(updateCondition(flow, node.id, { key: v }))} />
        <datalist id={listId}>{tokenKeys.map((k) => <option key={k} value={k} />)}</datalist>
      </Row>
      <Row label="Operator">
        <Select<DialogueCompareOp>
          className={base.grow} value={node.op} options={COMPARE_OPS.map((op) => ({ value: op, label: COMPARE_OP_SYMBOL[op] }))}
          onChange={(op) => onChange(updateCondition(flow, node.id, { op }))}
        />
      </Row>
      {!noValue && (
        <Row label="Value" title="true / false, a number, or text">
          <TextInput
            value={node.value === null ? "" : formatTokenValue(node.value)} placeholder="value"
            onChange={(v) => onChange(updateCondition(flow, node.id, { value: v.trim() === "" ? null : parseTokenValue(v) }))}
          />
        </Row>
      )}
      <div className={base.help}>
        {noValue
          ? "Is set: the token exists and is not false, 0 or empty text."
          : "= and ≠ compare exactly (10 is a number, so it doesn't equal the text \"10\"); <, ≤, >, ≥ need a number on both sides."}
      </div>
      <div className={base.row}>{del}</div>
    </>
  );
}

export function DialogueSidePanel({ flow, selected, onChange, tokenKeys }: {
  flow: DialogueFlow;
  selected: string | null;
  onChange: (f: DialogueFlow | null) => void;
  tokenKeys: readonly string[];
}) {
  const problems = dialogueProblems(flow);
  const line = selected?.startsWith("line:") ? flow.lines.find((l) => `line:${l.id}` === selected) : undefined;
  const node = selected?.startsWith("cond:") ? flow.nodes.find((n) => `cond:${n.id}` === selected) : undefined;
  let body;
  if (line) body = <LineFields key={line.id} flow={flow} line={line} onChange={onChange} />;
  else if (node) body = <ConditionFields key={node.id} flow={flow} node={node} onChange={onChange} tokenKeys={tokenKeys} />;
  else if (selected === "start") body = <><div className={base.palGroup}>Start: the first line whose condition holds plays</div><Priority flow={flow} onChange={onChange} /></>;
  else if (selected === "end") body = <div className={base.help}>End talk: wire a choice here (or leave it unwired) to end the conversation.</div>;
  else {
    body = (
      <div className={base.help}>
        <p>Click a node to edit it. The Start node lists the lines in priority order: the first line whose condition holds plays. Reorder with ▲ / ▼.</p>
        <p>A line's &quot;if&quot; pin takes a condition. Add a comparator (a quest token test) and wire its pin to the line, or wire comparators into AND / OR / NOT gates and the gate into the line. A line with nothing wired there always matches. Gates work like the map&apos;s logic gates; NOT with several inputs is NOR. One condition node can feed several lines and gates.</p>
        <p>Wire a choice&apos;s pin to the line it leads to. Select a wire or node and press Delete to remove it; a deleted choice wire snaps back to End talk.</p>
      </div>
    );
  }
  return (
    <div className={styles.flowSide}>
      {body}
      {problems.length > 0 && <div className={base.palGroup}>Problems</div>}
      {problems.map((m, k) => <div key={k} className={base.warn}>⚠ {m}</div>)}
    </div>
  );
}
