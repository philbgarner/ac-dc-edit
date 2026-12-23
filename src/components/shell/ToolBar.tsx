import type { EditorStore, Tool } from "../../model/store";
import base from "../../styles/base.module.css";
import styles from "../../styles/shell.module.css";

export const TOOLS: { id: Tool; icon: string; title: string; key: string }[] = [
  { id: "paint", icon: "✎", title: "Brush (B): drag to dig / wall / set heights", key: "KeyB" },
  { id: "rectFill", icon: "▭", title: "Rectangle (R): drag a filled rectangle with the brush", key: "KeyR" },
  { id: "flood", icon: "◍", title: "Fill (F): flood-fill a contiguous area with the brush", key: "KeyF" },
  { id: "eyedropper", icon: "⌖", title: "Eyedropper (I): load a cell into the brush", key: "KeyI" },
  { id: "marquee", icon: "⬚", title: "Marquee select (M): drag a rectangle, Shift adds, click to deselect (Esc)", key: "KeyM" },
  { id: "lasso", icon: "➰", title: "Lasso select (L): draw a shape, Shift adds, click to deselect (Esc)", key: "KeyL" },
  { id: "select", icon: "↖", title: "Select / move objects (V): click an object to select it, Shift-click adds or removes one, drag from an empty cell to select a rectangle (Shift adds). Drag a selected object to move the whole group; drag a tripwire's or area's nodes to reshape it", key: "KeyV" },
  { id: "place", icon: "✚", title: "Place object (O): pick a type in the palette; tripwires/areas: drag from start to end. With an object selected, clicking places a copy of it; with several selected, it stamps a copy of the whole group (the last selected lands on the clicked cell)", key: "KeyO" },
  { id: "link", icon: "⤳", title: "Link (K): drag from a trigger onto its target. To link an object to another on its own cell (an egg to its monster), select it first, then drag onto its own cell", key: "KeyK" },
];

const SEP_AFTER = new Set<Tool>(["eyedropper", "lasso"]);

export default function ToolBar({ store }: { store: EditorStore }) {
  return (
    <div className={styles.tools}>
      {TOOLS.map((t) => (
        <div key={t.id}>
          <button className={`${styles.toolBtn} ${store.tool === t.id ? base.active : ""}`} title={t.title} onClick={() => store.setTool(t.id)}>
            {t.icon}
          </button>
          {SEP_AFTER.has(t.id) && <div className={styles.toolSep} />}
        </div>
      ))}
    </div>
  );
}
