/**
 * The level's colour palette (the Level tab): a swatch grid of the active level's
 * palette, edit / add / remove / reset to VGA 16, "Apply to every level", and an image drop that
 * builds the palette from the image's colours (first 255, in reading order).
 */
import { useState, type DragEvent } from "react";
import type { EditorStore } from "../../model/store";
import { decodeRawImage } from "../../engine/rawImage";
import { MAX_PALETTE_COLORS, levelPalette, paletteFromPixels } from "../../palette";
import { Panel } from "../controls/Panel";
import base from "../../styles/base.module.css";
import styles from "../../styles/level.module.css";

/** Images larger than this (per side) are read from their top-left part only. */
const MAX_DROP_SIDE = 4096;

/**
 * A ref that commits a colour input on its native "change" (the picker closed), not on every
 * "input" while dragging (React's onChange), so a drag is one undo step.
 */
const onNativeChange = (commit: (value: string) => void) => (el: HTMLInputElement | null) => {
  if (el) el.onchange = () => commit(el.value);
};

const samePalette = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((c, i) => c === b[i]);

export default function ColourPalettePanel({ store }: { store: EditorStore }) {
  const level = store.level;
  const palette = store.activePalette;
  const [selected, setSelected] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const sel = selected !== null && selected < palette.length ? selected : null;
  const allSame = store.project.levels.every((l) => samePalette(levelPalette(l), palette));

  const applyToAll = () => {
    if (!window.confirm("Use this palette on every level? Colours used on other levels snap to their nearest colour in it.")) return;
    store.applyPaletteToAllLevels([...palette]);
  };

  async function readImage(file: File) {
    if (!file.type.startsWith("image/")) {
      store.setStatus("Drop an image file to read its colours");
      return;
    }
    let bitmap: ImageBitmap;
    try {
      bitmap = await decodeRawImage(file);
    } catch {
      store.setStatus("Couldn't read that image");
      return;
    }
    const w = Math.min(bitmap.width, MAX_DROP_SIDE), h = Math.min(bitmap.height, MAX_DROP_SIDE);
    const cropped = w < bitmap.width || h < bitmap.height;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx || w === 0 || h === 0) {
      bitmap.close();
      store.setStatus("Couldn't read that image");
      return;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    // One past the cap, to tell "exactly 255" from "more".
    const found = paletteFromPixels(ctx.getImageData(0, 0, w, h).data, MAX_PALETTE_COLORS + 1);
    if (found.length === 0) {
      store.setStatus("The image has no opaque pixels; the palette is unchanged");
      return;
    }
    const colours = found.slice(0, MAX_PALETTE_COLORS);
    store.setLevelPalette(level.id, colours);
    setSelected(null);
    const notes = [
      found.length > MAX_PALETTE_COLORS ? `Read the first ${MAX_PALETTE_COLORS} colours` : `Read ${colours.length} colour${colours.length === 1 ? "" : "s"}`,
      ...(cropped ? [`from the top-left ${MAX_DROP_SIDE}×${MAX_DROP_SIDE} pixels`] : []),
    ];
    store.setStatus(`${notes.join(" ")} into the level palette`);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) void readImage(file);
  };

  return (
    <div
      className={dragOver ? styles.paletteDrop : undefined}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
      onDrop={onDrop}
    >
      <Panel title="Colour palette">
        <div className={base.paletteGrid}>
          {palette.map((hex, i) => (
            <div
              key={hex}
              title={hex}
              className={`${base.paletteSwatch} ${i === sel ? base.swatchPrimary : ""}`}
              style={{ background: hex }}
              onClick={() => setSelected(i === sel ? null : i)}
            />
          ))}
        </div>
        <div className={base.row}>
          <span className={`${base.muted} ${base.grow}`}>{palette.length} colour{palette.length === 1 ? "" : "s"}</span>
          <span title={palette.length >= MAX_PALETTE_COLORS ? `At most ${MAX_PALETTE_COLORS} colours` : "Add a colour"}>
            <button
              disabled={palette.length >= MAX_PALETTE_COLORS}
              onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement | null)?.click()}
            >+</button>
            <input
              type="color"
              style={{ display: "none" }}
              defaultValue="#ffffff"
              ref={onNativeChange((v) => store.addPaletteColour(level.id, v))}
            />
          </span>
          <button title="Back to the standard VGA 16 colours" onClick={() => { store.resetLevelPalette(level.id); setSelected(null); }}>Reset to VGA 16</button>
        </div>
        {sel !== null && (
          <div className={base.row}>
            <input
              key={`${sel}:${palette[sel]}`}
              type="color"
              title="Change this colour (everything on this level that uses it follows)"
              defaultValue={palette[sel]}
              ref={onNativeChange((v) => store.editPaletteSwatch(level.id, sel, v))}
            />
            <span className={base.grow}>{palette[sel]}</span>
            <button
              disabled={palette.length <= 1}
              title="Remove this colour (its uses move to the nearest colour left)"
              onClick={() => { store.removePaletteColour(level.id, sel); setSelected(null); }}
            >Remove</button>
          </div>
        )}
        <div className={base.help}>
          This level's colours: what colour fields pick from and what the palette check tests. Changing a colour changes
          everything on this level that uses it; removing one moves its uses to the nearest colour left. Drop an image here to
          use its colours (the first {MAX_PALETTE_COLORS}, in reading order, with no reduction).
        </div>
        <div className={base.row}>
          <button
            disabled={store.project.levels.length < 2 || allSame}
            title="Use this level's palette on every level (asks first)"
            onClick={applyToAll}
          >Apply to every level</button>
        </div>
      </Panel>
    </div>
  );
}
