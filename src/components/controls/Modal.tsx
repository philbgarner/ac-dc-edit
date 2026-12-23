import { useEffect, type ReactNode } from "react";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

export default function Modal({ title, onClose, children, footer, className }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className={styles.modalBackdrop} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`${styles.modal} ${className ?? ""}`} role="dialog" aria-label={title}>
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
