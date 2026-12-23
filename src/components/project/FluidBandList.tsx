/**
 * Editing a fluid look (src/model/fluids.ts) for the voxel water: the "Surface textures" list (each
 * band a starting level, the atlas frames its top cycles through and their foreground colour), the
 * shade (background) colour beneath the glyphs and its opacity, the flow speed, and the foam where
 * the fluid falls. Shared by the Fluids panel (project types) and the Level tab's per-level
 * overrides.
 */
import { useEffect, useState } from "react";
import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import {
  bandRangeLabels, DEFAULT_FOAM, FLUID_LEVELS_PER_STEP, foamLabel, MAX_BAND_FRAMES, MAX_FLUID_BANDS, MAX_FRAME_MS, MAX_FROM_LEVEL, normaliseBands,
  type FluidBandDef, type FluidFoam, type FluidLook,
} from "../../model/fluids";
import { Checkbox } from "../controls/Checkbox";
import { Row } from "../controls/Panel";
import { FloatInput, IntInput } from "../controls/Inputs";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { SpritePicker, SpriteThumb } from "../controls/SpritePicker";
import { ItemButtons } from "../controls/ItemButtons";
import { NumberRow } from "../controls/NumberRow";
import base from "../../styles/base.module.css";

/**
 * A band's top as the surface draws it: the shade beneath at `shadeOpacity`, its frames cycling every
 * `frameMs` on top, tinted by the foreground colour (multiply).
 */
function BandSwatch({ atlas, frames, colour, shadeColour, shadeOpacity, frameMs }: {
  atlas: AtlasBundle | null;
  frames: readonly string[];
  colour?: string;
  shadeColour: string | null;
  shadeOpacity: number;
  frameMs: number;
}) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (frames.length < 2 || frameMs <= 0) return;
    const t = window.setInterval(() => setTick((n) => n + 1), frameMs);
    return () => window.clearInterval(t);
  }, [frames.length, frameMs]);
  const frame = frames[frameMs > 0 ? tick % frames.length : 0] ?? "";
  return (
    <span style={{ position: "relative", display: "inline-block", width: 24, height: 24, flex: "none", isolation: "isolate" }} title={`${frames.join(", ")}; colour ${colour ?? "white"}; shade ${shadeColour ?? "none"}${shadeColour ? ` at ${shadeOpacity}` : ""}`}>
      {shadeColour && <span style={{ position: "absolute", inset: 0, background: shadeColour, opacity: shadeOpacity, pointerEvents: "none" }} />}
      <span style={{ position: "absolute", inset: 0 }}><SpriteThumb atlas={atlas} name={frame} size={24} /></span>
      {colour && <span style={{ position: "absolute", inset: 0, background: colour, mixBlendMode: "multiply", pointerEvents: "none" }} />}
    </span>
  );
}

/** The level band list editor. Every edit is re-normalised, so the levels stay ascending. */
export function FluidBandList({ store, atlas, look, onChange }: {
  store: EditorStore;
  atlas: AtlasBundle | null;
  look: FluidLook;
  onChange: (bands: FluidBandDef[]) => void;
}) {
  const bands = look.bands;
  const names = atlas?.spriteNames ?? [];
  const set = (next: FluidBandDef[]) => onChange(normaliseBands(next));
  const setBand = (i: number, b: FluidBandDef) => set(bands.map((k, n) => (n === i ? b : k)));
  const labels = bandRangeLabels(bands);
  const add = () => {
    const last = bands[bands.length - 1];
    const frame = last?.frames[0] ?? atlas?.floorTile ?? names[0] ?? "";
    if (!frame) return;
    const fromLevel = last ? Math.min(MAX_FROM_LEVEL, last.fromLevel + 3) : 1;
    set([...bands, { fromLevel, frames: [frame] }]);
  };
  // Moving a band swaps its frames and glyph colour with its neighbour's; the levels stay in place.
  const look_ = (b: FluidBandDef) => ({ frames: b.frames, ...(b.colour ? { colour: b.colour } : {}) });
  const swap = (i: number, j: number) => set(bands.map((b, k) => (k === i ? { fromLevel: b.fromLevel, ...look_(bands[j]) } : k === j ? { fromLevel: b.fromLevel, ...look_(bands[i]) } : b)));
  const moveFrame = (i: number, f: number, g: number) => {
    const frames = [...bands[i].frames];
    [frames[f], frames[g]] = [frames[g], frames[f]];
    setBand(i, { ...bands[i], frames });
  };
  return (
    <div>
      {bands.length === 0 && <div className={base.muted}>No textures: drawn as flat blocks of the shade colour.</div>}
      {bands.map((b, i) => (
        <div key={i} style={{ borderTop: "1px solid var(--border, #444)", paddingTop: 4, marginTop: 4 }}>
          {/* Header: the band's swatch, name and level range, with its move and remove buttons. */}
          <div className={base.row} title={`Band ${i + 1}: the top of water at level ${labels[i]} (${FLUID_LEVELS_PER_STEP} levels per floor step)`}>
            <BandSwatch atlas={atlas} frames={b.frames} colour={b.colour} shadeColour={look.shadeColour} shadeOpacity={look.shadeOpacity} frameMs={look.frameMs} />
            <b>Band {i + 1}</b>
            <span className={base.muted} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>levels {labels[i]}</span>
            <ItemButtons
              up={{ title: "Move up (swaps frames and colour; the levels stay)", disabled: i === 0, onClick: () => swap(i, i - 1) }}
              down={{ title: "Move down (swaps frames and colour; the levels stay)", disabled: i === bands.length - 1, onClick: () => swap(i, i + 1) }}
              remove={{ title: "Remove band", onClick: () => set(bands.filter((_, n) => n !== i)) }}
            />
          </div>
          <Row label="From level" title="The lowest water level that shows this band (the first band always starts at 1)">
            {i === 0
              ? <input type="number" value={1} disabled style={{ width: 52 }} title="The first band starts at level 1" />
              : <IntInput value={b.fromLevel} min={2} max={MAX_FROM_LEVEL} onChange={(v) => setBand(i, { ...b, fromLevel: v })} />}
          </Row>
          <Row label="Glyph colour" title={`Band ${i + 1} glyph colour: multiplied with its frames' pixels (white = unchanged)`}>
            <PaletteColorPicker value={b.colour} palette={store.activePalette} allowNone noneLabel="white" onChange={(h) => setBand(i, { fromLevel: b.fromLevel, frames: b.frames, ...(h ? { colour: h } : {}) })} />
          </Row>
          {/* One row per flow frame: the picker shrinks (its name is clipped) so the buttons always fit. */}
          {b.frames.map((frame, f) => (
            <div key={f} className={base.row}>
              <span className={base.muted} style={{ flex: "none", width: 18, textAlign: "right" }} title={`Flow frame ${f + 1}`}>{f + 1}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                <SpritePicker store={store} atlas={atlas} names={names} value={frame} title={`Band ${i + 1}, flow frame ${f + 1}`} onChange={(v) => setBand(i, { ...b, frames: b.frames.map((k, n) => (n === f ? v : k)) })} />
              </span>
              <ItemButtons
                up={{ title: "Move this frame earlier", disabled: f === 0, onClick: () => moveFrame(i, f, f - 1) }}
                down={{ title: "Move this frame later", disabled: f === b.frames.length - 1, onClick: () => moveFrame(i, f, f + 1) }}
                remove={{ title: "Remove this frame", disabled: b.frames.length === 1, onClick: () => setBand(i, { ...b, frames: b.frames.filter((_, n) => n !== f) }) }}
              />
            </div>
          ))}
          <button disabled={b.frames.length >= MAX_BAND_FRAMES} onClick={() => setBand(i, { ...b, frames: [...b.frames, b.frames[b.frames.length - 1]] })} title={`Add a flow frame (at most ${MAX_BAND_FRAMES})`}>+ frame</button>
        </div>
      ))}
      <button disabled={bands.length >= MAX_FLUID_BANDS || (!names.length && !bands.length)} onClick={add} title={`Add a level band (at most ${MAX_FLUID_BANDS})`}>Add band</button>
    </div>
  );
}

/** Foam over the type's shade: its frames cycling (tinted by its colour), or a flat wash, at its opacity. */
function FoamSwatch({ atlas, foam, shadeColour, shadeOpacity }: { atlas: AtlasBundle | null; foam: FluidFoam; shadeColour: string | null; shadeOpacity: number }) {
  return (
    <span style={{ position: "relative", display: "inline-block", width: 24, height: 24, flex: "none", isolation: "isolate" }} title={`Foam: ${foam.frames.length ? foam.frames.join(", ") : "flat wash"}; colour ${foam.colour} at ${foam.opacity}`}>
      {shadeColour && <span style={{ position: "absolute", inset: 0, background: shadeColour, opacity: shadeOpacity, pointerEvents: "none" }} />}
      <span style={{ position: "absolute", inset: 0, opacity: foam.opacity }}>
        {foam.frames.length
          ? <BandSwatch atlas={atlas} frames={foam.frames} colour={foam.colour} shadeColour={null} shadeOpacity={0} frameMs={foam.frameMs} />
          : <span style={{ position: "absolute", inset: 0, background: foam.colour }} />}
      </span>
    </span>
  );
}

/** The foam section: on/off, the drop it starts from, colour, opacity, frames and frame speed. */
function FoamFields({ store, atlas, look, flows, onChange }: {
  store: EditorStore;
  atlas: AtlasBundle | null;
  look: FluidLook;
  flows: boolean;
  onChange: (foam: FluidFoam | null) => void;
}) {
  if (!flows) return <div className={base.muted}>Only flowing fluids foam.</div>;
  const foam = look.foam;
  const names = atlas?.spriteNames ?? [];
  const set = (patch: Partial<FluidFoam>) => foam && onChange({ ...foam, ...patch });
  const steps = foam ? Math.round((foam.minDrop / FLUID_LEVELS_PER_STEP) * 10) / 10 : 0;
  return (
    <>
      <Row label="Foam" title="Foam on the cell where this fluid falls, with a falling sheet down the cliff face, fading out once it stops falling">
        <Checkbox checked={!!foam} onChange={(on) => onChange(on ? { ...DEFAULT_FOAM, frames: [] } : null)} label="foam under falling water" />
      </Row>
      {foam && (
        <>
          <div className={base.row}>
            <FoamSwatch atlas={atlas} foam={foam} shadeColour={look.shadeColour} shadeOpacity={look.shadeOpacity} />
            <span className={base.muted} style={{ flex: 1, minWidth: 0 }}>{foamLabel(foam)}</span>
          </div>
          <NumberRow
            label="From a drop of" title={`Foam where the fluid falls at least this many levels (${FLUID_LEVELS_PER_STEP} levels = 1 floor step), surface to surface`}
            unit={`levels (${steps} step${steps === 1 ? "" : "s"})`} value={foam.minDrop} min={1} max={MAX_FROM_LEVEL} onChange={(v) => set({ minDrop: v })}
          />
          <Row label="Foam colour" title="Tints the foam frames, or is the wash colour without frames">
            <PaletteColorPicker value={foam.colour} palette={store.activePalette} onChange={(h) => h && set({ colour: h })} />
          </Row>
          <Row label="Foam opacity" title="How strongly the foam covers the fluid's top, and the falling sheet's opacity: 0 = invisible, 1 = solid">
            <FloatInput value={foam.opacity} min={0} max={1} step={0.05} onChange={(v) => set({ opacity: v })} />
          </Row>
          {foam.frames.length === 0 && <div className={base.muted}>No frames: flat colour wash.</div>}
          {foam.frames.map((frame, f) => (
            <div key={f} className={base.row}>
              <span className={base.muted} style={{ flex: "none", width: 18, textAlign: "right" }} title={`Foam frame ${f + 1}`}>{f + 1}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                <SpritePicker store={store} atlas={atlas} names={names} value={frame} title={`Foam frame ${f + 1}`} onChange={(v) => set({ frames: foam.frames.map((k, n) => (n === f ? v : k)) })} />
              </span>
              <ItemButtons remove={{ title: "Remove this frame", onClick: () => set({ frames: foam.frames.filter((_, n) => n !== f) }) }} />
            </div>
          ))}
          <button
            disabled={foam.frames.length >= MAX_BAND_FRAMES || (!foam.frames.length && !names.length)}
            onClick={() => set({ frames: [...foam.frames, foam.frames[foam.frames.length - 1] ?? names[0]] })}
            title={`Add a foam frame (at most ${MAX_BAND_FRAMES})`}
          >+ foam frame</button>
          <Row label="Foam speed" title="Milliseconds per foam frame; the falling sheet scrolls one tile every 4 frames. 0 = still">
            <IntInput value={foam.frameMs} min={0} max={MAX_FRAME_MS} onChange={(v) => set({ frameMs: v })} />
          </Row>
        </>
      )}
    </>
  );
}

/** Surface textures, colour shading, shade opacity, flow speed and foam of one look. `flows`: the type flows (only flowing types foam). */
export function FluidLookFields({ store, atlas, look, flows, onChange }: {
  store: EditorStore;
  atlas: AtlasBundle | null;
  look: FluidLook;
  flows: boolean;
  onChange: (patch: Partial<FluidLook>) => void;
}) {
  const palette = store.activePalette;
  return (
    <>
      <div className={base.help}><b>Surface textures</b> (on the top of the water only)</div>
      <FluidBandList store={store} atlas={atlas} look={look} onChange={(bands) => onChange({ bands })} />
      <Row label="Shade colour" title="The background drawn beneath the glyphs (where their pixels are transparent) at the opacity below, and the flat colour when there are no textures. None: the floor shows through. Project-wide: palette edits don't change it">
        <PaletteColorPicker value={look.shadeColour ?? undefined} palette={palette} allowNone noneLabel="none" onChange={(h) => onChange({ shadeColour: h ?? null })} />
      </Row>
      <Row label="Shade opacity" title="Opacity of the shade beneath the glyphs: 0 = invisible, 1 = solid">
        <FloatInput value={look.shadeOpacity} min={0} max={1} step={0.05} onChange={(v) => onChange({ shadeOpacity: v })} />
      </Row>
      <Row label="Flow speed" title="Milliseconds per flow frame (each band cycles through its frames); 0 = still">
        <IntInput value={look.frameMs} min={0} max={MAX_FRAME_MS} onChange={(v) => onChange({ frameMs: v })} />
      </Row>
      <div className={base.help}><b>Foam</b> (where it falls)</div>
      <FoamFields store={store} atlas={atlas} look={look} flows={flows} onChange={(foam) => onChange({ foam })} />
      <div className={base.help}>
        The water draws as blocks: {FLUID_LEVELS_PER_STEP} levels per floor step, with sharp steps between cells. Level {FLUID_LEVELS_PER_STEP} is one floor step, the depth a contained flood fills to; a flooded pit 2 steps deep reaches {FLUID_LEVELS_PER_STEP * 3}.
      </div>
    </>
  );
}
