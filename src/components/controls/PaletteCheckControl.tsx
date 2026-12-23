import type { PointerEvent } from "react";
import { clampTolerance, PALETTE_CHECK_MAX_TOLERANCE } from "../../engine/paletteCheck";
import { Checkbox } from "./Checkbox";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

interface Props {
  on: boolean;
  tolerance: number;
  onChange: (on: boolean, tolerance: number) => void;
  className?: string;
  /** Default: with what magenta means. */
  label?: string;
}

/**
 * The palette check toggle (magenta = off-palette pixel) and its tolerance slider, shown while the
 * check is on. Used by the editor's 3D view and the preview; neither saves it.
 */
export default function PaletteCheckControl({ on, tolerance, onChange, className, label = "Palette check (magenta = off-palette)" }: Props) {
  // Inputs mustn't keep focus: a focused input counts as typing, which mutes the game and editor keys.
  const dropFocus = (e: PointerEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (el instanceof HTMLInputElement) setTimeout(() => el.blur(), 0);
  };
  return (
    <div className={`${styles.paletteCheck} ${className ?? ""}`} onPointerUp={dropFocus}>
      <Checkbox className={base.debugCheck} title="Draw every pixel that isn't one of this level's palette colours magenta (not saved)" checked={on} onChange={(v) => onChange(v, tolerance)} label={label} />
      {on && (
        <label className={base.debugCheck} title="Tolerance: how far (0-255 steps) a colour channel may be from a palette colour and still pass">
          <input
            type="range" min={0} max={PALETTE_CHECK_MAX_TOLERANCE} step={1} value={tolerance}
            onChange={(e) => onChange(on, clampTolerance(+e.target.value))}
          />
          <span className={styles.paletteCheckValue}>±{tolerance}</span>
        </label>
      )}
    </div>
  );
}
