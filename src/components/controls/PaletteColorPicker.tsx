import { useEffect, useRef, useState } from "react";
import { isHexColor, isOffPalette, normaliseHex, paletteIndexOf } from "./paletteColor";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

export interface PaletteColorPickerProps {
  value: string | undefined;
  onChange: (hex: string | undefined) => void;
  /** The swatches offered (a level's palette). */
  palette: readonly string[];
  /** The values differ across a multi-selection: shows "mixed" until a colour is picked. */
  mixed?: boolean;
  /** Offer a "none" cell that sets the value to undefined. */
  allowNone?: boolean;
  noneLabel?: string;
  disabled?: boolean;
  title?: string;
  /** Hide the hex text beside the swatch; it goes in the tooltip. */
  compact?: boolean;
}

/**
 * A colour field over a palette: a swatch button that opens a grid of the palette's colours, plus a
 * "custom..." cell for any hex (flagged off-palette). No store dependency, so any editor can reuse it.
 */
export function PaletteColorPicker({ value, onChange, palette, mixed, allowNone, noneLabel = "none", disabled, title, compact }: PaletteColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState("");
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const shown = mixed ? undefined : value;
  const off = isOffPalette(palette, shown);

  const close = () => { setOpen(false); setCustom(false); };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (pop.current?.contains(t) || btn.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey, true); };
  }, [open]);

  const toggle = () => {
    if (disabled) return;
    if (!open && btn.current) {
      const r = btn.current.getBoundingClientRect();
      setPos({ left: Math.max(4, Math.min(r.left, window.innerWidth - 230)), top: Math.min(r.bottom + 2, window.innerHeight - 260) });
    }
    setOpen(!open);
    setCustom(false);
  };

  const pick = (hex: string | undefined) => { onChange(hex); close(); };
  const typed = normaliseHex(text);
  // Typing applies only a full #rrggbb, so "#abc" on the way to "#abcdef" isn't taken as shorthand;
  // Enter applies whatever is valid, shorthand included.
  const applyText = (t: string) => {
    setText(t);
    if (isHexColor(t.trim())) pick(normaliseHex(t));
  };

  // The native colour input fires React's onChange on every drag step; commit only on its native
  // `change` event (the OS picker closed), as ColourPalettePanel does.
  const nativeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = nativeInput.current;
    if (!el) return;
    const onNativeChange = () => { onChange(el.value); setOpen(false); setCustom(false); };
    el.addEventListener("change", onNativeChange);
    return () => el.removeEventListener("change", onNativeChange);
  }, [custom, open, onChange]);

  const valueText = `${mixed ? "mixed" : shown ?? noneLabel}${off ? " (off palette)" : ""}`;
  const swatchStyle = (hex: string) => ({ background: hex });
  const selected = (hex: string) => !mixed && shown !== undefined && hex.toLowerCase() === shown.toLowerCase();

  return (
    <span className={styles.colorPick}>
      <button
        ref={btn} type="button" className={`${styles.colorBtn} ${shown === undefined ? styles.colorNone : ""}`}
        style={shown !== undefined ? { background: shown } : undefined}
        disabled={disabled} title={compact && title ? `${title}: ${valueText}` : title ?? (mixed ? "mixed" : shown ?? noneLabel)} onClick={toggle}
      >
        {mixed ? "?" : off ? <span className={styles.colorOff}>!</span> : null}
      </button>
      {!compact && <span className={base.muted}>{valueText}</span>}
      {open && (
        <div ref={pop} className={styles.colorPop} style={{ left: pos.left, top: pos.top }}>
          <div className={styles.colorGrid}>
            {allowNone && (
              <button type="button" className={`${styles.colorCell} ${styles.colorNone} ${shown === undefined && !mixed ? base.swatchPrimary : ""}`} title={noneLabel} onClick={() => pick(undefined)} />
            )}
            {off && shown !== undefined && (
              <button type="button" className={`${styles.colorCell} ${base.swatchPrimary}`} style={swatchStyle(shown)} title={`${shown} (off palette)`} onClick={() => pick(shown)}>
                <span className={styles.colorOff}>!</span>
              </button>
            )}
            {palette.map((c) => (
              <button
                key={c} type="button" title={c}
                className={`${styles.colorCell} ${selected(c) && paletteIndexOf(palette, c) >= 0 ? base.swatchPrimary : ""}`}
                style={swatchStyle(c)} onClick={() => pick(c)}
              />
            ))}
            <button type="button" className={styles.colorCustomBtn} onClick={() => { setCustom(!custom); setText(shown ?? ""); }}>custom...</button>
          </div>
          {custom && (
            <div className={styles.colorCustom}>
              <input ref={nativeInput} type="color" defaultValue={shown !== undefined && normaliseHex(shown) ? normaliseHex(shown) : "#000000"} />
              <input
                autoFocus placeholder="#rrggbb" value={text}
                className={text !== "" && typed === undefined ? base.invalid : ""}
                onChange={(e) => applyText(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && typed !== undefined) pick(typed);
                }}
              />
            </div>
          )}
        </div>
      )}
    </span>
  );
}
