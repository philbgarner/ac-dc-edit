import { useEffect, useMemo, useRef, useState } from "react";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { EditorStore } from "../../model/store";
import { asciiLabel } from "../../engine/asciiGlyphs";
import Modal from "./Modal";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

const SIZE_KEY = "Roguelike.spritePicker.thumbSize";
const MIN_SIZE = 24;
const MAX_SIZE = 128;
const clampSize = (n: number) => Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(n)));

/** One atlas sprite drawn at `size` px (whole-pixel scaling, centred). Unknown names show "?". */
export function SpriteThumb({ atlas, name, size }: { atlas: AtlasBundle | null; name: string; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.imageSmoothingEnabled = false;
    const sp = name && atlas ? atlas.packed.getByName(name) : undefined;
    if (!sp || !atlas) {
      ctx.fillStyle = "#847e87";
      ctx.font = `bold ${Math.round(size * 0.5)}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("?", size / 2, size / 2);
      return;
    }
    const tex = atlas.packed.texture;
    const sw = sp.uvW * tex.width;
    const sh = sp.uvH * tex.height;
    // Rotated sprites are displayed turned `rotation`° clockwise.
    const turned = sp.rotation % 180 !== 0;
    const fit = Math.min(size / (turned ? sh : sw), size / (turned ? sw : sh));
    const s = fit >= 1 ? Math.floor(fit) : fit;
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate((sp.rotation * Math.PI) / 180);
    ctx.drawImage(tex as CanvasImageSource, sp.uvX * tex.width, sp.uvY * tex.height, sw, sh, (-sw * s) / 2, (-sh * s) / 2, sw * s, sh * s);
    ctx.restore();
  }, [atlas, name, size]);
  return <canvas ref={ref} width={size} height={size} className={styles.spriteThumb} style={{ width: size, height: size }} />;
}

/** Filter group for a sprite name: texture pack, placeholders, or its folder. */
function groupOf(name: string, pack: Set<string>): string {
  const dir = name.lastIndexOf("/") > 0 ? name.slice(0, name.lastIndexOf("/")) : "";
  if (pack.has(name)) return dir ? `Texture pack: ${dir}` : "Texture pack";
  if (name.startsWith("SB_")) return "Placeholders";
  return dir || "Other";
}

/** The folder the picker opens on when it can (the brightest texture variants). */
const DEFAULT_DIR = "tiles/light0";

/**
 * Group the picker opens on: the current choice's group if it lives outside the default folder (so
 * it stays in view), else the tiles/light0 group (plain or texture-pack), else "All".
 */
export function defaultGroup(groups: string[], valueGroup: string | null): string {
  const isDefault = (g: string) => g === DEFAULT_DIR || g === `Texture pack: ${DEFAULT_DIR}`;
  if (valueGroup && !isDefault(valueGroup) && groups.includes(valueGroup)) return valueGroup;
  if (valueGroup && isDefault(valueGroup)) return valueGroup;
  return groups.find(isDefault) ?? "All";
}

export interface SpritePickerProps {
  store: EditorStore;
  atlas: AtlasBundle | null;
  /** Names to choose from. */
  names: string[];
  value: string;
  onChange: (name: string) => void;
  /** Offer a blank choice with this label (e.g. "(placeholder)"). */
  blankLabel?: string;
  /** Sprite to show for the blank choice (what will actually be drawn). */
  blankSprite?: string;
  /** Display name for a sprite. Default: the name itself, except ASCII glyphs read like `@ 064`. */
  labelOf?: (name: string) => string;
  title?: string;
  /**
   * Offer a "no sprite" choice (draws nothing; distinct from blank). `active` is whether it's the
   * current value; picking it calls `onPick` (the owner stores `null`).
   */
  none?: { label?: string; active: boolean; onPick: () => void };
  /** The selected objects differ: the button reads "mixed" (multi-select Inspector). */
  mixed?: boolean;
}

/**
 * Atlas sprite chooser: a thumbnail + name that opens a searchable grid of
 * thumbnails (filter by group, adjustable thumbnail size). Used everywhere an
 * atlas name is picked.
 */
export function SpritePicker({ store, atlas, names, value, onChange, blankLabel, blankSprite, labelOf = asciiLabel, title = "Choose a sprite", none, mixed }: SpritePickerProps) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const show = (v: boolean) => {
    store.modalOpen = v; // keep the editor's single-key shortcuts out of the way
    openRef.current = v;
    setOpen(v);
  };
  // Don't leave the shortcuts switched off if we're unmounted while open.
  useEffect(() => () => { if (openRef.current) store.modalOpen = false; }, [store]);
  const missing = !!value && !names.includes(value);
  const noneLabel = none?.label ?? "(none)";
  const noSprite = !!none?.active;
  const label = mixed ? "mixed" : noSprite ? noneLabel : value ? `${labelOf(value)}${missing ? " (missing)" : ""}` : (blankLabel ?? "(none)");
  return (
    <>
      <button className={`${base.grow} ${styles.spritePick}`} title={`${mixed ? "Mixed: the selected objects differ; choosing sets it on all" : noSprite ? noneLabel : value || blankLabel || "(none)"} — click to choose`} onClick={() => show(true)}>
        <SpriteThumb atlas={atlas} name={mixed || noSprite ? "" : value || blankSprite || ""} size={24} />
        <span className={`${styles.spritePickName} ${missing && !noSprite && !mixed ? base.warn : value && !noSprite && !mixed ? "" : base.muted}`}>{label}</span>
      </button>
      {open && (
        <SpritePickerDialog
          atlas={atlas} names={names} value={noSprite ? "\u0000none" : value} labelOf={labelOf} title={title}
          blank={blankLabel === undefined ? undefined : { label: blankLabel, sprite: blankSprite ?? "" }}
          none={none && { label: noneLabel, onPick: () => { none.onPick(); show(false); } }}
          onPick={(n) => { onChange(n); show(false); }}
          onClose={() => show(false)}
        />
      )}
    </>
  );
}

function SpritePickerDialog({ atlas, names, value, labelOf, title, blank, none, onPick, onClose }: {
  atlas: AtlasBundle | null;
  names: string[];
  value: string;
  labelOf: (name: string) => string;
  title: string;
  blank?: { label: string; sprite: string };
  none?: { label: string; onPick: () => void };
  onPick: (name: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [size, setSize] = useState(() => clampSize(Number(localStorage.getItem(SIZE_KEY)) || 48));
  useEffect(() => localStorage.setItem(SIZE_KEY, String(size)), [size]);

  const pack = useMemo(() => new Set(atlas?.packSpriteNames ?? []), [atlas]);
  const groups = useMemo(() => ["All", ...new Set(names.map((n) => groupOf(n, pack)))], [names, pack]);
  const [group, setGroup] = useState(() => defaultGroup(groups, value && names.includes(value) ? groupOf(value, pack) : null));
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = names.filter((n) => (group === "All" || groupOf(n, pack) === group) && terms.every((t) => n.toLowerCase().includes(t) || labelOf(n).toLowerCase().includes(t)));

  // Bring the current choice into view when the dialog opens.
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => current.current?.scrollIntoView({ block: "center" }), []);

  const cell = (name: string, display: string, thumb: string, key: string) => (
    <button
      key={key}
      ref={name === value ? current : undefined}
      className={`${styles.pickerCell} ${name === value ? base.active : ""}`}
      title={name || display}
      onClick={() => onPick(name)}
    >
      <SpriteThumb atlas={atlas} name={thumb} size={size} />
      <span>{display}</span>
    </button>
  );

  return (
    <Modal
      title={title}
      onClose={onClose}
      className={styles.modalPicker}
      footer={<span className={base.muted}>{shown.length} of {names.length} sprites · Enter picks the first match</span>}
    >
      <div className={styles.pickerBar}>
        <input
          className={base.grow}
          autoFocus
          placeholder="Search names…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) onPick(shown[0]); }}
        />
        <select value={group} onChange={(e) => setGroup(e.target.value)} title="Show one group">
          {groups.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <label className={styles.pickerSize} title="Thumbnail size">
          <span className={base.muted}>Size</span>
          <input type="range" min={MIN_SIZE} max={MAX_SIZE} step={8} value={size} onChange={(e) => setSize(clampSize(+e.target.value))} />
        </label>
      </div>
      <div className={styles.pickerGrid} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size + 16}px, 1fr))` }}>
        {blank && !terms.length && cell("", blank.label, blank.sprite, "\u0000blank")}
        {none && !terms.length && (
          <button
            key={"\u0000none"}
            ref={value === "\u0000none" ? current : undefined}
            className={`${styles.pickerCell} ${value === "\u0000none" ? base.active : ""}`}
            title="No sprite: draws nothing in play"
            onClick={none.onPick}
          >
            <SpriteThumb atlas={atlas} name="" size={size} />
            <span>{none.label}</span>
          </button>
        )}
        {shown.map((n) => cell(n, labelOf(n), n, n))}
        {!shown.length && <div className={base.muted}>No sprites match.</div>}
      </div>
    </Modal>
  );
}
