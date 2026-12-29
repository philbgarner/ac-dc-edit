/**
 * The dialogue flow chart's side panel: the selected item's fields (a line's text, voice and once flag; a
 * choices block's choices; a branch's comparison and where it leads; a comparator's key, operator and value; a gate's kind; the Start priority list), then the
 * flow's problems. Every commit goes through the pure edits in model/dialogueEdit (one undo step each).
 */
import { useEffect, useId, useRef } from "react";
import { startSfx } from "../../audio/sfx";
import { pickFiles } from "../../model/persistence";
import { SOUND_ACCEPT, soundData, soundDataUrl, soundUses } from "../../model/sound";
import type { EditorStore } from "../../model/store";
import {
  CHOICE_ACTIONS, dialogueProblems, lineById, MAX_DIALOGUE_LINES, MAX_LINE_CHOICES, openingLines, type DialogueChoice, type DialogueFlow, type DialogueLine,
} from "../../model/dialogue";
import { branchLabel, opNeedsValue, type DialogueBranch } from "../../model/dialogueBranch";
import { COMPARE_OP_SYMBOL, COMPARE_OPS, type DialogueCompareOp, type DialogueConditionNode } from "../../model/dialogueCondition";
import {
  addChoice, addLineFromBranch, addLineFromChoice, addNextLine, choicesLines, clearChoices, disconnectBranch, disconnectChoice, disconnectNext, disconnectStartBranch, moveLine, removeBranch, removeChoice, removeLine, removeNode, setOpening, updateBranch, updateCondition, updateLine,
} from "../../model/dialogueEdit";
import { dialogueTextKeys } from "../../model/dialogueText";
import { COL, freeSpot, LINE_H } from "../../model/dialogueLayout";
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

const TOKEN_HELP = "{key} shows a quest token. {gold >= 10 ? Rich! : Poor.} shows one of two texts: test a token (key, !key, = != < <= > >=).";

/** How the panel names the line or branch `id`; undefined when there is none. */
function stepTitle(flow: DialogueFlow, id: string | null | undefined): string | undefined {
  if (!id) return undefined;
  const line = lineById(flow.lines, id);
  if (line) return lineTitle(line);
  const branch = flow.branches?.find((b) => b.id === id);
  return branch && `Branch: ${branchLabel(branch)}`;
}

type OnFlow = (f: DialogueFlow | null) => void;

/** The tokens the texts use that nothing in the project sets: misspelt, or set by the game itself. */
function UnsetTokens({ texts, setKeys }: { texts: readonly string[]; setKeys: ReadonlySet<string> }) {
  const unset = [...new Set(texts.flatMap(dialogueTextKeys))].filter((k) => !setKeys.has(k));
  if (unset.length === 0) return null;
  return <div className={base.help}>Nothing in this project sets {unset.join(", ")}: check the spelling, unless your game sets it.</div>;
}

/** ▲ / ▼ for an opening line, disabled at the first and last one. */
function priorityButtons(flow: DialogueFlow, lineId: string, onChange: OnFlow) {
  const openings = openingLines(flow);
  const i = openings.findIndex((l) => l.id === lineId);
  return {
    up: { title: "Higher priority", disabled: i <= 0, onClick: () => onChange(moveLine(flow, lineId, -1)) },
    down: { title: "Lower priority", disabled: i === openings.length - 1, onClick: () => onChange(moveLine(flow, lineId, 1)) },
  };
}

function Priority({ flow, onChange }: { flow: DialogueFlow; onChange: OnFlow }) {
  const openings = openingLines(flow);
  const branch = stepTitle(flow, flow.startBranch);
  return (
    <>
      {branch !== undefined && (
        <>
          <div className={base.row}>
            <span className={base.grow}>{branch} <span className={base.muted}>{flow.startBranch}</span></span>
            <ItemButtons mini remove={{ title: "Take off Start", onClick: () => onChange(disconnectStartBranch(flow)) }} />
          </div>
          <div className={base.help}>The branch is asked first. The opening lines play only when it leads to no line.</div>
        </>
      )}
      {openings.length === 0 && branch === undefined && <div className={base.help}>No line on Start yet: use Add opening line.</div>}
      {openings.map((l, i) => (
        <div key={l.id} className={base.row}>
          <span className={base.grow}>{i + 1}. {lineTitle(l)} <span className={base.muted}>{l.id}</span></span>
          <ItemButtons
            mini
            {...priorityButtons(flow, l.id, onChange)}
            remove={{ title: "Take off Start", onClick: () => onChange(setOpening(flow, l.id, false)) }}
          />
        </div>
      ))}
    </>
  );
}

/** The recording of a line: one of the project's sounds, or a file to add to them. */
function VoiceField({ flow, line, onChange, store }: { flow: DialogueFlow; line: DialogueLine; onChange: OnFlow; store: EditorStore }) {
  const playing = useRef<ReturnType<typeof startSfx> | null>(null);
  useEffect(() => () => playing.current?.stop(), []);
  // The file is read while the dialogue can go on changing: the edit is made to what is there then.
  const latest = useRef({ flow, onChange });
  useEffect(() => { latest.current = { flow, onChange }; });

  const sounds = store.project.sounds ?? [];
  const { voice } = line;
  const data = voice && soundData(sounds, voice);
  const set = (name: string) => latest.current.onChange(updateLine(latest.current.flow, line.id, { voice: name }));
  const uses = (name: string) => soundUses(store.project.levels).filter((s) => s === name).length;

  const choose = async () => {
    const [file] = await pickFiles(SOUND_ACCEPT, false);
    if (!file) return;
    try {
      const added = { name: file.name, data: soundDataUrl(file.name, new Uint8Array(await file.arrayBuffer())) };
      const now = lineById(latest.current.flow.lines, line.id);
      if (!now) return;
      // A new take of this line's own recording takes its place; one that something else plays stays.
      const name = store.addSound(added, uses(file.name) <= (now.voice === file.name ? 1 : 0));
      if (name) set(name);
    } catch (e) {
      store.setStatus(`The sound wasn't added: ${(e as Error).message}`);
    }
  };
  const play = () => {
    playing.current?.stop();
    if (!data) return;
    playing.current = startSfx(data);
    void playing.current.started.then((ok) => { if (!ok) store.setStatus(`${voice} can't be played in this browser`); });
  };
  const remove = () => {
    if (!voice || !window.confirm(`Delete the sound "${voice}" from the project? ${uses(voice)} line(s) or trap(s) use it and will play nothing. This can't be undone.`)) return;
    playing.current?.stop();
    store.removeSound(voice);
    set("");
  };
  return (
    <>
      <Row label="Voice" title="A recording of this line, which plays when the line opens. It is kept in the project, and Export for game puts it in the zip">
        <Select
          className={base.grow} value={voice ?? ""}
          options={[{ value: "", label: "None" }, ...(voice && !data ? [{ value: voice, label: `${voice} (missing)` }] : []), ...sounds.map((s) => ({ value: s.name, label: s.name }))]}
          onChange={set}
        />
      </Row>
      <div className={base.row}>
        <button onClick={() => void choose()} title="Add a sound file to the project and use it for this line">Choose file…</button>
        {data && <button onClick={play}>Play</button>}
        {data && <button onClick={remove} title="Delete the file from the project">Delete file</button>}
      </div>
    </>
  );
}

function LineFields({ flow, line, onChange, setKeys, store }: { flow: DialogueFlow; line: DialogueLine; onChange: OnFlow; setKeys: ReadonlySet<string>; store: EditorStore }) {
  const next = stepTitle(flow, line.next);
  return (
    <>
      <div className={base.palGroup}>Line <span className={base.muted}>{line.id}</span></div>
      <Row label="Text" title="A blank line starts a new page.">
        <TextArea rows={5} value={line.pages} onChange={(v) => onChange(updateLine(flow, line.id, { pages: v }))} />
      </Row>
      <div className={base.help}>A blank line starts a new page. {TOKEN_HELP}</div>
      <UnsetTokens texts={[line.pages]} setKeys={setKeys} />
      <VoiceField flow={flow} line={line} onChange={onChange} store={store} />
      {(line.opening || line.once) && (
        <Row label="Once">
          <Checkbox className={base.grow} checked={line.once} onChange={(on) => onChange(updateLine(flow, line.id, { once: on }))} label="Only once (skipped after it has played)" />
        </Row>
      )}
      {!line.opening && <div className={base.help}>Only another line or a choice leads here: its condition and Once are ignored.</div>}
      {line.choices.length === 0 && (
        <Row label="Leads to" title="The line that follows when the player goes on, without a choice">
          <span className={base.grow}>{next !== undefined ? next : line.next ? "missing line" : "ends the talk"}</span>
          {next === undefined && <button disabled={flow.lines.length >= MAX_DIALOGUE_LINES} onClick={() => onChange(addNextLine(flow, line.id, freeSpot(flow, { x: line.x + COL, y: line.y }, LINE_H)))}>New line</button>}
          {line.next && <button onClick={() => onChange(disconnectNext(flow, line.id))}>End talk</button>}
        </Row>
      )}
      <div className={base.row}>
        {line.choices.length === 0 && <button onClick={() => onChange(addChoice(flow, line.id))}>Add choices</button>}
        <button onClick={() => onChange(setOpening(flow, line.id, !line.opening))}>{line.opening ? "Take off Start" : "Put on Start"}</button>
        <button onClick={() => onChange(removeLine(flow, line.id))} title="Its choices go too, unless another line shares them. Lines and choices leading to it end the talk instead">Delete line</button>
        {line.opening && <ItemButtons mini {...priorityButtons(flow, line.id, onChange)} />}
      </div>
    </>
  );
}

/** A line's choices block: each choice's label, token change and where it leads. */
function ChoicesFields({ flow, line, onChange, setKeys }: { flow: DialogueFlow; line: DialogueLine; onChange: OnFlow; setKeys: ReadonlySet<string> }) {
  const setChoice = (j: number, patch: Partial<DialogueChoice>) =>
    onChange(updateLine(flow, line.id, { choices: line.choices.map((c, k) => (k === j ? { ...c, ...patch } : c)) }));
  const at = line.choicesAt ?? line;
  const sharing = choicesLines(flow, line.id);
  const newLine = (j: number) => onChange(addLineFromChoice(flow, line.id, j, freeSpot(flow, { x: at.x + COL, y: at.y }, LINE_H)));
  return (
    <>
      <div className={base.palGroup}>Choices of <span className={base.muted}>{sharing.map((l) => l.id).join(", ")}</span></div>
      {sharing.length > 1 && <div className={base.help}>These lines share this block: an edit changes it for all of them. Delete a line&apos;s wire to take only that line off it.</div>}
      <div className={base.help}>{TOKEN_HELP}</div>
      <UnsetTokens texts={line.choices.map((c) => c.label)} setKeys={setKeys} />
      {line.choices.map((c, j) => {
        const target = stepTitle(flow, c.goto);
        return (
          <div key={j} className={base.fxEntry}>
            <Row label={`Choice ${j + 1}`} extra={<ItemButtons mini remove={{ title: "Remove this choice", onClick: () => onChange(removeChoice(flow, line.id, j)) }} />}>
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
            <Row label="Action" title="For the game: the talkaction event names it when this choice is taken">
              <Select
                className={base.grow} value={c.action === undefined || CHOICE_ACTIONS.includes(c.action) ? c.action ?? "" : "other"}
                options={[{ value: "", label: "None" }, { value: "buy", label: "Buy" }, { value: "sell", label: "Sell" }, { value: "other", label: "Other" }]}
                // Like a new token's key, Other starts from a name to change.
                onChange={(v) => setChoice(j, { action: v === "" ? undefined : v === "other" ? "action" : v })}
              />
            </Row>
            {c.action !== undefined && !CHOICE_ACTIONS.includes(c.action) && (
              <Row label="Name">
                <TextInput value={c.action} placeholder="action name" validate={(v) => v.trim() !== ""} onChange={(v) => setChoice(j, { action: v.trim() })} />
              </Row>
            )}
            <Row label="Leads to">
              {target !== undefined && <span className={base.grow}>{target} <span className={base.muted}>{c.goto}</span></span>}
              {c.goto === null && <span className={`${base.grow} ${base.muted}`}>ends talk</span>}
              {c.goto !== null && target === undefined && <span className={`${base.grow} ${base.warn}`}>missing line {c.goto}</span>}
              {target === undefined && <button disabled={flow.lines.length >= MAX_DIALOGUE_LINES} onClick={() => newLine(j)} title="Add the dialogue block this choice leads to">New line</button>}
              {c.goto !== null && <button onClick={() => onChange(disconnectChoice(flow, line.id, j))} title="This choice ends the talk">End talk</button>}
            </Row>
          </div>
        );
      })}
      {line.choices.some((c) => c.action) && <div className={base.help}>An action tells the game what the player chose, such as to open its shop. The preview only names it.</div>}
      <div className={base.row}>
        <button disabled={line.choices.length >= MAX_LINE_CHOICES} onClick={() => onChange(addChoice(flow, line.id))}>Add choice</button>
        <button onClick={() => onChange(clearChoices(flow, line.id))}>Delete choices</button>
      </div>
    </>
  );
}

/** A branch: what it compares, and where Yes and No lead. */
function BranchFields({ flow, branch, onChange, setKeys }: { flow: DialogueFlow; branch: DialogueBranch; onChange: OnFlow; setKeys: ReadonlySet<string> }) {
  const set = (patch: Partial<Pick<DialogueBranch, "value" | "op" | "compare">>) => onChange(updateBranch(flow, branch.id, patch));
  const needsValue = opNeedsValue(branch.op);
  return (
    <>
      <div className={base.palGroup}>Branch <span className={base.muted}>{branch.id}</span></div>
      <Row label="Value" title="The value to check: a quest token in braces, or text with tokens in it">
        <TextInput value={branch.value} placeholder="{token}" onChange={(v) => set({ value: v })} />
      </Row>
      <Row label="Operator">
        <Select<DialogueCompareOp>
          className={base.grow} value={branch.op} options={COMPARE_OPS.map((op) => ({ value: op, label: COMPARE_OP_SYMBOL[op] }))}
          onChange={(op) => set({ op })}
        />
      </Row>
      {needsValue && (
        <Row label="Compare with" title="true / false, a number, text, or another quest token in braces">
          <TextInput value={branch.compare} placeholder="true, 10, text or {token}" onChange={(v) => set({ compare: v })} />
        </Row>
      )}
      <div className={base.help}>
        Put a quest token&apos;s name in braces to use its value: {"{gold}"}. {needsValue
          ? "A token that isn't set counts as empty. <, ≤, > and ≥ need a number on both sides, or the answer is No."
          : "Is set: the value is not false, 0 or empty."}
      </div>
      <UnsetTokens texts={[branch.value, branch.compare]} setKeys={setKeys} />
      {(["yes", "no"] as const).map((side) => {
        const to = branch[side];
        const target = stepTitle(flow, to);
        const at = { x: branch.x + COL, y: branch.y };
        return (
          <Row key={side} label={side === "yes" ? "Yes" : "No"} title={side === "yes" ? "Where the talk goes on when the comparison holds" : "Where the talk goes on when it doesn't hold"}>
            <span className={`${base.grow} ${to === null ? base.muted : target === undefined ? base.warn : ""}`}>{to === null ? "ends talk" : target ?? `missing line ${to}`}</span>
            {target === undefined && <button disabled={flow.lines.length >= MAX_DIALOGUE_LINES} onClick={() => onChange(addLineFromBranch(flow, branch.id, side, freeSpot(flow, at, LINE_H)))}>New line</button>}
            {to !== null && <button onClick={() => onChange(disconnectBranch(flow, branch.id, side))}>End talk</button>}
          </Row>
        );
      })}
      <div className={base.row}>
        <button onClick={() => onChange(removeBranch(flow, branch.id))} title="Lines and choices leading to it end the talk instead">Delete branch</button>
      </div>
    </>
  );
}

function ConditionFields({ flow, node, onChange, tokenKeys }: { flow: DialogueFlow; node: DialogueConditionNode; onChange: OnFlow; tokenKeys: readonly string[] }) {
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

export function DialogueSidePanel({ flow, selected, onChange, tokenKeys, setKeys, store }: {
  store: EditorStore;
  flow: DialogueFlow;
  selected: string | null;
  onChange: OnFlow;
  tokenKeys: readonly string[];
  /** The keys something in the project sets. */
  setKeys: ReadonlySet<string>;
}) {
  const problems = dialogueProblems(flow);
  const line = selected?.startsWith("line:") ? flow.lines.find((l) => `line:${l.id}` === selected) : undefined;
  const choicesOf = selected?.startsWith("choices:") ? flow.lines.find((l) => l.choices.length > 0 && `choices:${l.id}` === selected) : undefined;
  const branch = selected?.startsWith("branch:") ? flow.branches?.find((b) => `branch:${b.id}` === selected) : undefined;
  const node = selected?.startsWith("cond:") ? flow.nodes.find((n) => `cond:${n.id}` === selected) : undefined;
  let body;
  if (line) body = <LineFields key={line.id} flow={flow} line={line} onChange={onChange} setKeys={setKeys} store={store} />;
  else if (choicesOf) body = <ChoicesFields key={choicesOf.id} flow={flow} line={choicesOf} onChange={onChange} setKeys={setKeys} />;
  else if (branch) body = <BranchFields key={branch.id} flow={flow} branch={branch} onChange={onChange} setKeys={setKeys} />;
  else if (node) body = <ConditionFields key={node.id} flow={flow} node={node} onChange={onChange} tokenKeys={tokenKeys} />;
  else if (selected === "start") body = <><div className={base.palGroup}>Start: the first of these whose condition holds plays</div><Priority flow={flow} onChange={onChange} /></>;
  else {
    body = (
      <div className={base.help}>
        <p>Click a node to edit it. Start lists the lines a talk can open with, in priority order: the first whose condition holds plays. Reorder with ▲ / ▼.</p>
        <p>Drag a dialogue block&apos;s output to empty space for its choices, or onto another block to go straight on to it without a choice. Several dialogue blocks can lead to the same choices block: drag each one&apos;s output onto it. Drag a choice to empty space for the next dialogue block, or onto a block to connect to it. Select a wire or node and press Delete to remove it: a block or choice without a wire ends the talk there.</p>
        <p>To split the talk by a quest token, use Add branch: drag a dialogue block&apos;s output or a choice onto it (as many as you like), type the comparison, and drag its Yes and No outputs on. The player sees nothing of it.</p>
        <p>A line's &quot;if&quot; pin takes a condition. Add a comparator (a quest token test) and wire its pin to the line, or wire comparators into AND / OR / NOT gates and the gate into the line. A line with nothing wired there always matches. Gates work like the map&apos;s logic gates; NOT with several inputs is NOR. One condition node can feed several lines and gates.</p>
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
