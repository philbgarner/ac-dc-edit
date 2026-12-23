import { useEffect, useRef, useState, type ReactNode } from "react";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

/**
 * A button that opens a menu under it; Escape or a press outside closes it. `active` lights the button
 * even when closed; `caret` styles it as the ▾ half of a split button. `children` gets `close`.
 */
export function Menu({ label, title, disabled, active, align = "left", caret, children }: {
  label: ReactNode; title?: string; disabled?: boolean; active?: boolean; align?: "left" | "right"; caret?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    // Capture phase, so the editor's own Escape (deselect) doesn't run as well.
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className={styles.menu} ref={ref}>
      <button
        className={`${caret ? styles.splitCaret : ""} ${open || active ? base.active : ""}`}
        disabled={disabled} title={title} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}
      >
        {label}
      </button>
      {open && !disabled && (
        <div className={`${styles.splitMenu} ${align === "left" ? styles.menuLeft : ""}`} role="menu">{children(() => setOpen(false))}</div>
      )}
    </div>
  );
}

/** One entry. It doesn't close the menu: the caller's `onPick` does, with `close`. */
export function MenuItem({ onPick, shortcut, title, disabled, checked, children }: {
  onPick: () => void; shortcut?: string; title?: string; disabled?: boolean; checked?: boolean; children: ReactNode;
}) {
  return (
    <button
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={checked}
      className={styles.splitMenuItem} title={title} disabled={disabled} onClick={onPick}
    >
      {checked !== undefined && <span className={styles.menuTick}>{checked ? "✓" : ""}</span>}
      {children}
      {shortcut && <span className={styles.menuShortcut}>{shortcut}</span>}
    </button>
  );
}
