import type { ReactNode } from "react";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

/**
 * A collapsible group. Its body stays mounted while closed, so nothing typed in it is lost. (The
 * debugger keeps its own Section, which unmounts.) `summary` is muted text on the right ("4",
 * "0 changed"); `extra` (buttons) sits beside the toggle, not inside it.
 */
export function Section({ title, open, onToggle, extra, summary, children }: {
  title: ReactNode; open: boolean; onToggle: (open: boolean) => void; extra?: ReactNode; summary?: ReactNode; children: ReactNode;
}) {
  return (
    <div className={`${base.panel} ${base.section}`}>
      <div className={base.panelHead}>
        <button type="button" className={styles.sectionToggle} aria-expanded={open} onClick={() => onToggle(!open)}>
          <span>{open ? "▾" : "▸"}</span>
          <span className={styles.sectionTitle}>{title}</span>
          {summary !== undefined && <span className={styles.sectionSummary}>{summary}</span>}
        </button>
        {extra}
      </div>
      <div hidden={!open}>
        <div className={base.panelBody}>{children}</div>
      </div>
    </div>
  );
}
