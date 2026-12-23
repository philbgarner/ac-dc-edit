import type { EditorStore } from "../../model/store";
import { CHIPS } from "../../model/objectFilter";
import { Menu } from "../controls/Menu";
import PaletteCheckControl from "../controls/PaletteCheckControl";
import FilterChips from "./FilterChips";
import base from "../../styles/base.module.css";
import styles from "../../styles/viewport.module.css";

/** The strip above the map: what the map shows (none of it is saved in the project), and the level's name and size. */
export default function ViewStrip({ store }: { store: EditorStore }) {
  const lv = store.level;
  const shown = CHIPS.length - store.hiddenChips.size;
  const toggle = (label: string, key: "showTargets" | "tilt" | "showTops", title: string) => (
    <button className={store[key] ? base.active : ""} aria-pressed={store[key]} title={title} onClick={() => { store[key] = !store[key]; store.changed(); }}>{label}</button>
  );
  return (
    <div className={styles.viewStrip}>
      <Menu label={`Show ${shown}/${CHIPS.length} ▾`} title="Which kinds of object the map shows. Hidden kinds aren't drawn and can't be selected" active={shown < CHIPS.length}>
        {() => <FilterChips store={store} />}
      </Menu>
      {toggle("Targets", "showTargets", "Show where every trap's effect lands (N)")}
      {toggle("Tilt", "tilt", "Tilted 3D view (T)")}
      {toggle("Tops", "showTops", "Tops (U): draw the open cells' top caps too (the cap seen from above, on the outside of their ceilings). Rock always shows its top. Not saved")}
      <PaletteCheckControl label="Palette check" on={store.paletteCheck.on} tolerance={store.paletteCheck.tolerance} onChange={(on, tolerance) => store.setPaletteCheck(on, tolerance)} />
      <span className={styles.viewLevel} title={`${lv.name} · ${lv.width}×${lv.height}`}>{lv.name} · {lv.width}×{lv.height}</span>
    </div>
  );
}
