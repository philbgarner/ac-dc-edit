import type { EditorStore } from "../../model/store";
import type { PlacedObject } from "../../model/types";
import { PAL } from "../../palette";
import { getTrapType, isTriggerType } from "../../traps/registry";
import { objectLabel } from "../../traps/simulate";
import { stackAt } from "../../model/stack";
import base from "../../styles/base.module.css";
import styles from "../../styles/objects.module.css";

/** The map colour the object's kind is drawn in (the same one the SVG overlay and filter chips use). */
function kindColour(o: PlacedObject): string {
  return o.kind === "playerStart" ? PAL.playerStart
    : o.kind === "stairs" ? PAL.stairs
    : o.kind === "monster" ? PAL.monster
    : o.kind === "npc" ? PAL.npc
    : o.kind === "decoration" ? PAL.decoration
    : o.kind === "loot" ? PAL.loot
    : o.kind === "item" ? PAL.item
    : isTriggerType(getTrapType(o.trapType)) ? PAL.trigger : PAL.trap;
}

/**
 * Inspector section listing everything stacked on the selected object's cell, top first, so the
 * intended piece can be picked or sent to the top. Renders nothing for fewer than 2 entries or
 * when more than one object is selected.
 */
export default function CellStack({ store }: { store: EditorStore }) {
  const o = store.selectedObject;
  if (!o || store.selectedObjectIds.length !== 1) return null;
  const stack = store.stackTopFirst(o.x, o.z);
  if (stack.length < 2) return null;
  // The real top ignores the filter chips: the game clicks against every object.
  const topId = stackAt(store.level.objects, o.x, o.z)[0]?.id;
  return (
    <div className={styles.stackList} title="Everything on this cell, top first. A game click on a shared wall, floor or ceiling picks the top one.">
      <div className={base.muted}>Stacked here ({stack.length})</div>
      {stack.map((k) => (
        <div key={k.id} className={`${styles.stackRow} ${k.id === o.id ? base.listItemActive : ""}`} onClick={() => store.selectObject(k.id)}>
          <span className={styles.stackIcon} style={{ background: kindColour(k) }} />
          <span className={base.grow}>{objectLabel(k)}</span>
          {k.id === topId && <span className={base.muted}>top</span>}
          <button
            className={styles.stackBtn}
            disabled={k.id === topId}
            title="Move this object to the top of the stack"
            onClick={(e) => {
              e.stopPropagation();
              store.sendToTop(k.id);
            }}
          >
            Send to top
          </button>
        </div>
      ))}
    </div>
  );
}
