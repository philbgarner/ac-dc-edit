// The "New items" option and the reviewed list of generated items, for the dialogs that ask barrow for them. No store access.
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { MAX_NEW_ITEMS, itemSummary, newItems, type ItemIdea } from "../../llm/itemIdeas";
import { Checkbox } from "../controls/Checkbox";
import { IntInput } from "../controls/Inputs";
import { Row } from "../controls/Panel";
import { SpriteThumb } from "../controls/SpritePicker";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

export function ItemOptionRow({ on, count, available, onToggle, onCount }: { on: boolean; count: number; available: boolean; onToggle: (on: boolean) => void; onCount: (n: number) => void }) {
  const ticked = on && available;
  return (
    <Row
      label="New items"
      title={available ? "Asks barrow for new items that suit the level, plus a key. You choose which to keep" : "This barrow can't make items; update barrow"}
    >
      <Checkbox label="Generate items for the theme" checked={ticked} disabled={!available} onChange={onToggle} />
      {ticked && <IntInput value={count} min={1} max={MAX_NEW_ITEMS} onChange={onCount} />}
    </Row>
  );
}

/** `off` holds the ids of the unticked items; the look is shown for `palette`. */
export function ItemIdeaList({ ideas, off, palette, atlas, onToggle }: { ideas: readonly ItemIdea[]; off: ReadonlySet<string>; palette: readonly string[]; atlas: AtlasBundle | null; onToggle: (id: string, on: boolean) => void }) {
  if (!ideas.length) return null;
  const ticked = ideas.filter((i) => !off.has(i.def.id)).length;
  return (
    <div className={base.list}>
      <div>New items ({ticked} of {ideas.length}):</div>
      <div className={`${base.list} ${styles.itemIdeas}`}>
        {newItems(ideas, palette).map(({ def }) => (
          <label key={def.id} className={base.row}>
            <Checkbox checked={!off.has(def.id)} onChange={(on) => onToggle(def.id, on)} />
            <SpriteThumb atlas={atlas} name={def.sprite} size={24} />
            {def.tint && <span className={styles.lookSwatch} style={{ background: def.tint }} title={`tinted ${def.tint}`} />}
            <span className={base.grow}>{def.name} <span className={base.muted}>{itemSummary(def)}</span></span>
          </label>
        ))}
      </div>
    </div>
  );
}
