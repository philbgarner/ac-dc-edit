// The form of a prompt-made level (usePromptLevel's state); the dialog's own fields go under it as children.
import type { ReactNode } from "react";
import type { PromptLevel } from "./usePromptLevel";
import PromptSuggestions from "./PromptSuggestions";
import { DensityRow, SeedRow } from "./BarrowFields";
import { ItemOptionRow } from "./ItemIdeas";
import { Row } from "../controls/Panel";
import { IntInput, TextInput } from "../controls/Inputs";
import { Select } from "../controls/Select";
import { ITEMS_ROUTE, SUGGEST_ROUTE } from "../../llm/barrowClient";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

const DIFFICULTIES = ([1, 2, 3] as const).map((n) => ({ value: n, label: String(n) }));

export default function PromptLevelFields({ p, children }: { p: PromptLevel; children?: ReactNode }) {
  const {
    prompt, setPrompt, theme, setTheme, avoid, setAvoid, avoidList, rooms, setRooms, density, setDensity, difficulty, setDifficulty,
    seed, setSeed, makeItems, setMakeItems, itemCount, setItemCount, shown, setShown, queue, barrow,
  } = p;
  return (
    <fieldset disabled={p.phase === "running"} className={styles.promptFields}>
      <label className={base.list}>
        <span>Prompt</span>
        <textarea className={styles.promptText} rows={4} value={prompt} placeholder="a flooded crypt where the dead guard a sleeping thing" onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <PromptSuggestions
        kind="level" value={prompt} context={{ level: "", rooms: [], theme: theme.trim(), items: [] }} avoid={avoidList()} shown={shown}
        onShown={(t) => setShown((old) => [...old, ...t.filter((x) => !old.includes(x))])}
        onPick={setPrompt} queue={queue} settings={barrow.settings} canAsk={barrow.healthOk && barrow.hasRoute(SUGGEST_ROUTE)}
      />
      <Row label="Theme" title="Sent as the mood (optional)">
        <TextInput value={theme} placeholder="drowned crypt, recently flooded" onChange={setTheme} />
      </Row>
      <Row label="Avoid" title="Comma list of things to leave out (also filters the traps and monsters offered)">
        <TextInput value={avoid} placeholder="fire, bright magic" onChange={setAvoid} />
      </Row>
      <Row label="Rooms">
        <IntInput value={rooms} min={2} max={12} onChange={setRooms} />
      </Row>
      <DensityRow value={density} onChange={setDensity} />
      <Row label="Difficulty">
        <Select<1 | 2 | 3> value={difficulty} options={DIFFICULTIES} onChange={setDifficulty} />
      </Row>
      <ItemOptionRow on={makeItems} count={itemCount} available={barrow.hasRoute(ITEMS_ROUTE)} onToggle={setMakeItems} onCount={setItemCount} />
      <SeedRow value={seed} onChange={setSeed} title="The same seed and prompt ask barrow for the same brief, and pick the same layout" />
      {children}
    </fieldset>
  );
}
