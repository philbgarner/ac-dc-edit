import type { EditorStore } from "../../model/store";
import type { CheckpointRow } from "../../model/checkpointList";
import { Menu, MenuItem } from "../controls/Menu";
import styles from "../../styles/controls.module.css";

/**
 * ▶ Preview, plus a ▾ caret listing every checkpoint in every level (grouped by level): picking one
 * starts a fresh preview on the checkpoint's cell, facing its way.
 */
export default function PreviewSplitButton({ store }: { store: EditorStore }) {
  const rows = store.checkpoints();
  const groups: { levelId: string; levelName: string; rows: CheckpointRow[] }[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (last?.levelId === r.levelId) last.rows.push(r);
    else groups.push({ levelId: r.levelId, levelName: r.levelName, rows: [r] });
  }

  return (
    <div className={styles.splitButton}>
      <button onClick={() => store.startPreview()} title="Walk the level in first person (P; Shift+P starts at the hovered cell)">▶ Preview</button>
      <Menu caret align="right" label="▾" disabled={!rows.length} title={rows.length ? "Start a fresh preview at a checkpoint" : "No checkpoints placed"}>
        {(close) => groups.map((g) => (
          <div key={g.levelId}>
            <div className={styles.splitMenuGroup}>{g.levelName}</div>
            {g.rows.map((r) => <MenuItem key={r.id} onPick={() => { close(); store.startPreviewAt(r); }}>{r.label}</MenuItem>)}
          </div>
        ))}
      </Menu>
    </div>
  );
}
