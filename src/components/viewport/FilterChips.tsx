import type { EditorStore } from "../../model/store";
import { CHIPS } from "../../model/objectFilter";
import { PAL } from "../../palette";
import styles from "../../styles/viewport.module.css";

const HELP = "Hidden kinds aren't drawn and can't be selected";

/** The Show menu's kind toggles: All, None, then a chip per kind (editor-only, remembered in this browser). */
export default function FilterChips({ store }: { store: EditorStore }) {
  const hidden = store.hiddenChips;
  return (
    <div className={styles.showMenu} title={HELP}>
      <button className={styles.chip} disabled={!hidden.size} onClick={() => store.showAllChips()} title={`Show every kind. ${HELP}`}>All</button>
      <button className={styles.chip} disabled={hidden.size === CHIPS.length} onClick={() => store.hideAllChips()} title={`Hide every kind. ${HELP}`}>None</button>
      {CHIPS.map((c) => {
        const off = hidden.has(c.id);
        return (
          <button
            key={c.id}
            className={`${styles.chip} ${off ? styles.chipOff : ""}`}
            aria-pressed={!off}
            onClick={() => store.setChipHidden(c.id, !off)}
            title={`${c.label}: ${off ? "hidden, click to show" : "shown, click to hide"}. ${HELP}`}
          >
            <span className={styles.chipSwatch} style={{ background: PAL[c.colour] }} />
            {c.label}
          </button>
        );
      })}
    </div>
  );
}
