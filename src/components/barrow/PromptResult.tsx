// barrow's answer, for review: the brief, and the new items to tick with a button to ask for others.
import type { PromptLevel, PromptLevelResult } from "./usePromptLevel";
import { Warnings } from "./BarrowFields";
import { ItemIdeaList } from "./ItemIdeas";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

export default function PromptResult({ p, palette, atlas }: { p: PromptLevel; palette: readonly string[]; atlas: AtlasBundle | null }) {
  if (!p.result) return null;
  return (
    <>
      <BriefView result={p.result} itemWarnings={p.itemWarnings} />
      {(p.useItems || p.ideas.length > 0) && (
        <fieldset disabled={p.phase === "running"} className={styles.promptFields}>
          <ItemIdeaList ideas={p.ideas} off={p.itemsOff} palette={palette} atlas={atlas} onToggle={p.toggleItem} />
          {p.itemsError && <div className={base.warn}>{p.itemsError}</div>}
          <div className={base.row}>
            <button title="Ask for other items for this brief (a new seed)" onClick={p.retryItems}>
              {p.ideas.length ? "New items" : "Try items again"}
            </button>
          </div>
        </fieldset>
      )}
    </>
  );
}

function BriefView({ result, itemWarnings }: { result: PromptLevelResult; itemWarnings: readonly string[] }) {
  const { brief, warnings, seconds } = result;
  return (
    <div className={base.list}>
      <strong>{brief.title}</strong>
      {brief.theme && <div className={base.muted}>{brief.theme}</div>}
      <div>Rooms ({brief.rooms.length}):</div>
      <ul className={styles.proposalList}>
        {brief.rooms.map((r) => (
          <li key={r.id} title={r.description || undefined}>{r.name} · {r.type === "none" ? "no type" : r.type}</li>
        ))}
      </ul>
      <div>Hazards: {brief.hazards.length}</div>
      <div>Monsters: {brief.monsters.length ? brief.monsters.join(", ") : "none"}</div>
      <div>Loot: {brief.loot}</div>
      {seconds !== undefined && <div className={base.muted}>Generated in {seconds.toFixed(1)} s</div>}
      <Warnings items={[...warnings, ...itemWarnings]} />
    </div>
  );
}
