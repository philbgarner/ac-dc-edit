import { useEffect, useState, type KeyboardEventHandler, type ReactNode } from "react";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

/** The open windows, innermost last: Esc closes only that one (a sprite picker over New Game, say). */
const stack: symbol[] = [];

export default function Modal({ title, onClose, children, footer, className, onKeyDown }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string; onKeyDown?: KeyboardEventHandler;
}) {
  const [id] = useState(() => Symbol("modal"));
  useEffect(() => {
    stack.push(id);
    return () => { stack.splice(stack.indexOf(id), 1); };
  }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape" && stack[stack.length - 1] === id) {
        e.stopImmediatePropagation(); // or the window below, now innermost, would close too
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, id]);
  return (
    <div className={styles.modalBackdrop} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`${styles.modal} ${className ?? ""}`} role="dialog" aria-label={title} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className={base.panelHead}>
          <span className={base.grow}>{title}</span>
          <button onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        {children}
        {footer && <div className={styles.modalFoot}>{footer}</div>}
      </div>
    </div>
  );
}
