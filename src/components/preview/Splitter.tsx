import { useRef, type PointerEvent } from "react";
import { clampPaneSize, isSideDock, type Dock } from "./usePreviewPrefs";
import styles from "../../styles/preview.module.css";

/**
 * Drag handle between the game and the debug pane (pointer capture, so the drag survives leaving
 * the handle). Reports the pane's new size, clamped to MIN_PANE..60% of the window.
 */
export default function Splitter({ dock, size, onResize }: { dock: Dock; size: number; onResize: (size: number) => void }) {
  const drag = useRef<{ start: number; size: number } | null>(null);
  const side = isSideDock(dock);
  const coord = (e: PointerEvent) => (side ? e.clientX : e.clientY);
  // Dragging toward the pane shrinks it.
  const sign = dock === "left" || dock === "top" ? 1 : -1;
  return (
    <div
      className={`${styles.splitter} ${side ? styles.splitterV : styles.splitterH}`}
      role="separator"
      aria-orientation={side ? "vertical" : "horizontal"}
      title="Drag to resize the debugger"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: coord(e), size };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const viewport = side ? window.innerWidth : window.innerHeight;
        onResize(clampPaneSize(d.size + sign * (coord(e) - d.start), viewport));
      }}
      onPointerUp={(e) => {
        drag.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => { drag.current = null; }}
    />
  );
}
