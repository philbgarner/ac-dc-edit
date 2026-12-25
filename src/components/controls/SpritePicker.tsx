import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { EditorStore } from "../../model/store";
import { asciiLabel } from "../../engine/asciiGlyphs";
import Modal from "./Modal";
import { addRecent, ALL_GROUP, countGroups, defaultGroup, groupOf, matchSprites, moveHighlight, parseRecent } from "./spritePicking";
import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

const SIZE_KEY = "Roguelike.spritePicker.thumbSize";
const RECENT_KEY = "Roguelike.spritePicker.recent";
/** Cells drawn at first, and added each time the grid is scrolled near its end (a pack can hold thousands). */
const PAGE = 300;
const PREVIEW_SIZE = 128;
/** The "no sprite" choice's value; can't collide with an atlas name. */
const NONE = "\u0000none";
/** The fully transparent sprite: "no sprite" shows as an empty square, not as the missing "?". */
const EMPTY = "SB_BLANK";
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
 * Atlas sprite chooser: a thumbnail + name that opens a window with a folder list, a searchable grid of
 * thumbnails, recent choices and a large preview. Used everywhere an atlas name is picked.
 */
export function SpritePicker({ store, atlas, names, value, onChange, blankLabel, blankSprite, labelOf = asciiLabel, title = "Choose a sprite", none, mixed }: SpritePickerProps) {
  const [open, setOpen] = useState(false);
  // Keep the editor's single-key shortcuts out of the way while open; a window we opened from keeps them off after.
  useEffect(() => {
    if (!open) return;
    const before = store.modalOpen;
    store.modalOpen = true;
    return () => { store.modalOpen = before; };
  }, [open, store]);
  const missing = !!value && !names.includes(value);
  const noneLabel = none?.label ?? "(none)";
  const noSprite = !!none?.active;
  const label = mixed ? "mixed" : noSprite ? noneLabel : value ? `${labelOf(value)}${missing ? " (missing)" : ""}` : (blankLabel ?? "(none)");
  return (
    <>
      <button className={`${base.grow} ${styles.spritePick}`} title={`${mixed ? "Mixed: the selected objects differ; choosing sets it on all" : noSprite ? noneLabel : value || blankLabel || "(none)"} — click to choose`} onClick={() => setOpen(true)}>
        <SpriteThumb atlas={atlas} name={mixed ? "" : noSprite ? EMPTY : value || blankSprite || ""} size={24} />
        <span className={`${styles.spritePickName} ${missing && !noSprite && !mixed ? base.warn : value && !noSprite && !mixed ? "" : base.muted}`}>{label}</span>
      </button>
      {open && (
        <SpritePickerDialog
          atlas={atlas} names={names} value={noSprite ? NONE : value} labelOf={labelOf} title={title}
          blank={blankLabel === undefined ? undefined : { label: blankLabel, sprite: blankSprite ?? "" }}
          none={none && { label: noneLabel, onPick: () => { none.onPick(); setOpen(false); } }}
          onPick={(n) => { onChange(n); setOpen(false); }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

interface Choice { value: string; label: string; sprite: string; title: string }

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
  const [recent] = useState(() => parseRecent(localStorage.getItem(RECENT_KEY)));

  const pack = useMemo(() => new Set(atlas?.packSpriteNames ?? []), [atlas]);
  const groups = useMemo(() => [...countGroups(names, (n) => groupOf(n, pack)).keys()], [names, pack]);
  const [group, setGroup] = useState(() => defaultGroup(groups, value && names.includes(value) ? groupOf(value, pack) : null));
  // A search looks in every folder until one is clicked.
  const [narrowed, setNarrowed] = useState(false);
  const searching = query.trim() !== "";
  const scope = searching && !narrowed ? ALL_GROUP : group;

  const matches = useMemo(() => matchSprites(names, query, labelOf), [names, query, labelOf]);
  const counts = useMemo(() => countGroups(matches, (n) => groupOf(n, pack)), [matches, pack]);
  const choices = useMemo<Choice[]>(() => [
    ...(blank && !searching ? [{ value: "", label: blank.label, sprite: blank.sprite, title: blank.label }] : []),
    ...(none && !searching ? [{ value: NONE, label: none.label, sprite: EMPTY, title: "No sprite: draws nothing in play" }] : []),
    ...matches.filter((n) => scope === ALL_GROUP || groupOf(n, pack) === scope).map((n) => ({ value: n, label: labelOf(n), sprite: n, title: n })),
    // The labels are the owner's literals: only their text matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [blank?.label, blank?.sprite, none?.label, searching, matches, scope, pack, labelOf]);

  const [at, setAt] = useState(() => choices.findIndex((c) => c.value === value));
  const [hover, setHover] = useState<Choice | null>(null);
  const [pages, setPages] = useState(1);
  /** The arrow keys left the search box for the grid: Left and Right move the highlight, not the text cursor. */
  const [inGrid, setInGrid] = useState(false);
  const limit = Math.max(pages * PAGE, at + PAGE);
  const recentShown = searching ? [] : recent.filter((n) => names.includes(n));

  const searchBox = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const highlighted = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  // The current choice opens in the middle; after that the highlight is only kept in view.
  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: opened.current ? "nearest" : "center" });
    opened.current = true;
  }, [at]);

  /** A new list: from its top, with `index` highlighted. */
  const relist = (index: number) => {
    setAt(index);
    setHover(null);
    setPages(1);
    setInGrid(false);
    grid.current?.scrollTo({ top: 0 });
  };
  const search = (q: string) => {
    if (!q.trim()) setNarrowed(false);
    setQuery(q);
    relist(q.trim() ? 0 : -1);
  };
  const openGroup = (g: string) => {
    setGroup(g);
    setNarrowed(true);
    searchBox.current?.focus(); // so the arrow keys and Enter work on the new list
    relist(searching ? 0 : -1);
  };
  const pick = (v: string) => {
    if (v === NONE) { none?.onPick(); return; }
    if (v) localStorage.setItem(RECENT_KEY, JSON.stringify(addRecent(recent, v)));
    onPick(v);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // the editor and a running preview must not act on the picker's keys
    const inSearch = e.target instanceof HTMLInputElement && e.target.type !== "range";
    if (e.target instanceof HTMLInputElement && !inSearch) return; // the size slider's own arrows
    const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
    const sideways = (e.key === "ArrowLeft" || e.key === "ArrowRight") && (!inSearch || inGrid || !query);
    if (vertical || sideways) {
      e.preventDefault();
      const columns = grid.current ? getComputedStyle(grid.current).gridTemplateColumns.split(" ").length : 1;
      setAt(moveHighlight(at, e.key, columns, choices.length));
      setHover(null);
      setInGrid(true);
    } else if (e.key === "Enter" && inSearch && choices[at]) {
      e.preventDefault();
      pick(choices[at].value);
    }
  };

  const shown = hover ?? choices[at] ?? null;
  const sprite = shown?.sprite && shown.sprite !== EMPTY ? atlas?.packed.getByName(shown.sprite) : undefined;
  const pixels = sprite && atlas ? `${Math.round(sprite.uvW * atlas.packed.texture.width)} × ${Math.round(sprite.uvH * atlas.packed.texture.height)} px` : "";
  const found = scope === ALL_GROUP ? matches.length : counts.get(scope) ?? 0;

  return (
    <Modal
      title={title}
      onClose={onClose}
      onKeyDown={onKeyDown}
      className={styles.modalPicker}
      footer={<span className={base.muted}>{found} of {names.length} sprites · Arrow keys move, Enter chooses, Esc closes</span>}
    >
      <div className={styles.pickerBar}>
        <input
          ref={searchBox}
          className={base.grow}
          autoFocus
          placeholder="Search all folders…"
          aria-label="Search sprites"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <label className={styles.pickerSize} title="Thumbnail size">
          <span className={base.muted}>Size</span>
          <input type="range" min={MIN_SIZE} max={MAX_SIZE} step={8} value={size} onChange={(e) => setSize(clampSize(+e.target.value))} />
        </label>
      </div>
      <div className={styles.pickerBody}>
        <div className={styles.pickerSide}>
          <div className={styles.pickerFolders} role="group" aria-label="Folders">
            {groups.map((g) => (
              <button
                key={g} className={g === scope ? base.active : ""} aria-pressed={g === scope} title={g}
                disabled={searching && !counts.get(g)} onClick={() => openGroup(g)}
              >
                <span>{g}</span>
                <span className={base.muted}>{counts.get(g) ?? 0}</span>
              </button>
            ))}
          </div>
          <div className={styles.pickerPreview}>
            <SpriteThumb atlas={atlas} name={shown?.sprite ?? ""} size={PREVIEW_SIZE} />
            <span className={styles.pickerPreviewName}>{shown?.title ?? "Nothing highlighted"}</span>
            <span className={base.muted}>{pixels || "\u00a0"}</span>
          </div>
        </div>
        <div className={styles.pickerMain}>
          {recentShown.length > 0 && (
            <div className={styles.pickerRecent}>
              <span className={base.muted}>Recent</span>
              {recentShown.map((n) => (
                <button
                  key={n} title={n} aria-label={labelOf(n)} className={n === value ? base.active : ""} onClick={() => pick(n)}
                  onPointerEnter={() => setHover({ value: n, label: labelOf(n), sprite: n, title: n })} onPointerLeave={() => setHover(null)}
                >
                  <SpriteThumb atlas={atlas} name={n} size={32} />
                </button>
              ))}
            </div>
          )}
          <div
            ref={grid}
            className={styles.pickerGrid}
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size + 16}px, 1fr))` }}
            onPointerLeave={() => setHover(null)}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (limit < choices.length && el.scrollTop + el.clientHeight * 2 > el.scrollHeight) setPages(Math.ceil(limit / PAGE) + 1);
            }}
          >
            {choices.slice(0, limit).map((c, i) => (
              <button
                key={c.value || "\u0000blank"}
                ref={i === at ? highlighted : undefined}
                className={`${styles.pickerCell} ${c.value === value ? base.active : ""} ${i === at ? styles.pickerAt : ""}`}
                title={c.title}
                onClick={() => pick(c.value)}
                onPointerEnter={() => setHover(c)}
              >
                <SpriteThumb atlas={atlas} name={c.sprite} size={size} />
                <span>{c.label}</span>
              </button>
            ))}
            {(!choices.length || !names.length) && <div className={`${base.muted} ${styles.pickerNone}`}>{names.length ? "No sprites match." : "No pictures to choose from yet. Add some with Textures…"}</div>}
          </div>
        </div>
      </div>
    </Modal>
  );
}
