import { useState } from "react";
import type { EditorStore } from "../../model/store";
import { FLUID_LEVELS_PER_STEP, MAX_START_WATER } from "../../model/fluids";
import { MAX_HEIGHT_STEPS, SKY_CEIL } from "../../model/sky";
import type { Brush, BrushMode } from "../../model/types";
import { MAX_TEXTURE_LAYERS } from "../../model/ops";
import { addLayer, setSurfaceMode, surfaceLabel, surfaceMode, type Surface, type SurfaceMode } from "../../model/brushSurface";
import type { RotationChoice } from "../../model/cellRotation";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { tileLabel } from "../../ui/labels";
import { AddRow } from "../controls/AddRow";
import { Checkbox } from "../controls/Checkbox";
import { InlineRename } from "../controls/InlineRename";
import { IntInput } from "../controls/Inputs";
import { ItemButtons } from "../controls/ItemButtons";
import { Panel, Row } from "../controls/Panel";
import { Select } from "../controls/Select";
import { SpritePicker } from "../controls/SpritePicker";
import base from "../../styles/base.module.css";
import styles from "../../styles/paint.module.css";

const MODES: { id: BrushMode; label: string; title: string }[] = [
  { id: "dig", label: "Dig", title: "Open cells (1)" },
  { id: "wall", label: "Wall", title: "Fill cells with rock (2)" },
  { id: "floor", label: "Floor", title: "Set floor/ceiling height on open cells (3)" },
];

const SHAPES = [{ id: "square", label: "Square" }, { id: "circle", label: "Circle" }] as const;

type TileKey = "floorTile" | "wallTile" | "ceilTile" | "topTile";
type RotKey = "floorRot" | "wallRot" | "ceilRot" | "topRot";

const ROTATIONS: { value: RotationChoice | "keep"; label: string }[] = [
  { value: "keep", label: "keep" },
  { value: 0, label: "0°" },
  { value: 1, label: "90°" },
  { value: 2, label: "180°" },
  { value: 3, label: "270°" },
  { value: "random", label: "Random" },
];

/**
 * One surface on one line: its texture (keep = leave the cells' alone; else replace their stack with
 * the level default, no cap (Top only) or these layers, drawn bottom first over the level default),
 * a layer button, and its rotation. The layers are listed under it.
 */
function SurfaceLine({ store, atlas, k, rot, label, title, rotTitle }: {
  store: EditorStore; atlas: AtlasBundle | null; k: TileKey; rot: RotKey; label: string; title: string; rotTitle: string;
}) {
  const tileNames = atlas?.tileNames ?? [];
  const firstTile = tileNames[0] ?? "";
  const s: Surface | undefined = store.brush[k];
  const t = store.brush[rot] ?? { enabled: false, value: 0 };
  const layers = s?.value ?? [];
  const write = (next: Surface) => store.updateBrush({ [k]: next } as Partial<Brush>);
  // What picking the layers would give: the remembered ones, or one of the first tile (nothing without an atlas).
  const asLayers = setSurfaceMode(s, "layers", firstTile);
  const options: { value: SurfaceMode; label: string }[] = [
    { value: "keep", label: "keep" },
    { value: "default", label: "level default" },
    ...(k === "topTile" ? [{ value: "none" as const, label: "none" }] : []),
    ...(asLayers.value?.length ? [{ value: "layers" as const, label: surfaceLabel(asLayers) }] : []),
  ];
  return (
    <>
      <div className={styles.brushSurface}>
        <label title={title}>{label}</label>
        <Select className={base.grow} value={surfaceMode(s)} title={title} options={options} onChange={(mode) => write(setSurfaceMode(s, mode, firstTile))} />
        <button disabled={layers.length >= MAX_TEXTURE_LAYERS} title={`Add a layer on top (up to ${MAX_TEXTURE_LAYERS})`} aria-label={`Add a ${label.toLowerCase()} layer`} onClick={() => write(addLayer(s, firstTile, MAX_TEXTURE_LAYERS))}>+</button>
        <Select
          className={styles.brushRotation} value={t.enabled ? t.value : "keep"} title={`${label} rotation. ${rotTitle}`} options={ROTATIONS}
          onChange={(v) => store.updateBrush({ [rot]: v === "keep" ? { ...t, enabled: false } : { enabled: true, value: v } })}
        />
      </div>
      {surfaceMode(s) === "layers" && (
        <div className={styles.brushLayers}>
          <LayerRows store={store} atlas={atlas} label={`${label} texture`} value={layers} setLayers={(value) => write({ enabled: true, value })} />
        </div>
      )}
    </>
  );
}

/** One row per layer of a brush texture stack: pick, reorder, remove. */
function LayerRows({ store, atlas, label, value, setLayers }: { store: EditorStore; atlas: AtlasBundle | null; label: string; value: string[]; setLayers: (v: string[]) => void }) {
  const tileNames = atlas?.tileNames ?? [];
  const swap = (i: number, j: number) => {
    const v = [...value];
    [v[i], v[j]] = [v[j], v[i]];
    setLayers(v);
  };
  return (
    <>
      {value.map((name, i) => (
        <div key={i} className={base.row} title={i === 0 ? "Bottom layer, drawn straight over the level default" : "Drawn over the layers below; transparent pixels show through"}>
          <span className={`${base.label} ${base.help}`}>{i === 0 ? "1 (bottom)" : String(i + 1)}</span>
          <SpritePicker
            store={store} atlas={atlas} names={tileNames} value={name} labelOf={tileLabel} title={`${label} — layer ${i + 1}`}
            onChange={(v) => setLayers(value.map((n, j) => (j === i ? v : n)))}
          />
          <ItemButtons
            up={{ title: "Move up (drawn later)", disabled: i === value.length - 1, onClick: () => swap(i, i + 1) }}
            down={{ title: "Move down (drawn earlier)", disabled: i === 0, onClick: () => swap(i, i - 1) }}
            remove={{ title: "Remove layer", onClick: () => setLayers(value.filter((_, j) => j !== i)) }}
          />
        </div>
      ))}
    </>
  );
}

const SURFACE_ROT_TITLE = "Turns the texture clockwise as seen looking at it. Random gives each painted cell its own turn. keep = leave turns alone.";

export default function BrushPanel({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const b = store.brush;
  const water = b.water ?? { enabled: false, value: FLUID_LEVELS_PER_STEP };
  const topH = b.topH ?? { enabled: false, value: 0 };
  const autoTop = topH.enabled && topH.value === null;
  const openSky = b.ceilH.enabled && b.ceilH.value === SKY_CEIL;
  const rooms = Object.values(store.level.rooms);
  const [renaming, setRenaming] = useState<string | null>(null);
  const wallMode = b.mode === "wall";
  const known = b.room.value === 0 || rooms.some((r) => r.id === b.room.value);

  const pickRoom = (v: string | number) => {
    if (v === "keep") store.updateBrush({ room: { ...b.room, enabled: false } });
    else store.updateBrush({ room: { enabled: true, value: v === "new" ? store.newRoom().id : Number(v) } });
  };

  return (
    <>
      <Panel title="Brush">
        <div className={base.row}>
          {MODES.map((m) => (
            <button key={m.id} className={b.mode === m.id ? base.active : ""} title={m.title} onClick={() => store.updateBrush({ mode: m.id })}>
              {m.label}
            </button>
          ))}
        </div>
        <Row label="Size" title="[ and ] change size">
          <IntInput value={b.size} min={1} max={9} onChange={(size) => store.updateBrush({ size })} />
          {SHAPES.map((s) => (
            <button key={s.id} className={b.shape === s.id ? base.active : ""} aria-pressed={b.shape === s.id} title={`${s.label} brush`} onClick={() => store.updateBrush({ shape: s.id })}>{s.label}</button>
          ))}
        </Row>
        <Row label="Room" title="keep = leave room ids alone. 'none' assigns the null room.">
          <Select<string | number>
            className={base.grow} value={b.room.enabled ? b.room.value : "keep"} onChange={pickRoom}
            options={[
              { value: "keep", label: "keep" },
              { value: 0, label: "none (null room)" },
              ...(b.room.enabled && !known ? [{ value: b.room.value, label: `(missing room ${b.room.value})` }] : []),
              ...rooms.map((r) => ({ value: r.id, label: `${r.id}: ${r.name}` })),
              { value: "new", label: "+ new room…" },
            ]}
          />
        </Row>
        {!wallMode && (
          <>
            <div className={base.palGroup}>Heights and water</div>
            <div className={styles.brushHeights}>
              <span title="Floor height. Signed steps; + raises the floor; 6 steps = one cell. Unticked = leave it alone">
                <Checkbox label="Floor" checked={b.floorH.enabled} onChange={(on) => store.updateBrush({ floorH: { ...b.floorH, enabled: on } })} />
                <IntInput value={b.floorH.value} unset={!b.floorH.enabled} min={-MAX_HEIGHT_STEPS} max={MAX_HEIGHT_STEPS} onChange={(v) => store.updateBrush({ floorH: { enabled: true, value: v } })} />
              </span>
              <span title="Ceiling height. Signed steps; + lowers the ceiling, - raises it; 6 steps = one cell. Unticked = leave it alone">
                <Checkbox label="Ceiling" checked={b.ceilH.enabled} onChange={(on) => store.updateBrush({ ceilH: { value: openSky ? 0 : b.ceilH.value, enabled: on } })} />
                {!openSky && <IntInput value={b.ceilH.value} unset={!b.ceilH.enabled} min={-MAX_HEIGHT_STEPS} max={MAX_HEIGHT_STEPS} onChange={(v) => store.updateBrush({ ceilH: { enabled: true, value: v } })} />}
              </span>
            </div>
            <Checkbox
              label="Open sky" checked={openSky} title="No ceiling: the level's sky (Level tab) shows above the painted cells. Unticked = a normal ceiling"
              onChange={(on) => store.updateBrush({ ceilH: { enabled: true, value: on ? SKY_CEIL : 0 } })}
            />
            <div className={styles.brushHeights}>
              <span title={`Water on the cell when the game starts, in levels over its floor: ${FLUID_LEVELS_PER_STEP} = one floor step, deep enough to drown in. 0 = dry. It flows downhill from the first turn on. Unticked = leave it alone`}>
                <Checkbox label="Water" checked={water.enabled} onChange={(on) => store.updateBrush({ water: { ...water, enabled: on } })} />
                <IntInput value={water.value} unset={!water.enabled} min={0} max={MAX_START_WATER} onChange={(value) => store.updateBrush({ water: { enabled: true, value } })} />
              </span>
            </div>
          </>
        )}
        {wallMode && (
          <>
            <div className={base.palGroup}>Height</div>
            <div className={styles.brushHeights}>
              <span title="How high the top of the rock sits, in the steps of a ceiling height: + lowers it, - raises it; 6 steps = one cell. Paint the ceiling height of the cells beside it to line them up. Where it stands over its neighbours its sides show the wall texture. Unticked = leave it alone">
                <Checkbox label="Ceiling" checked={topH.enabled} onChange={(on) => store.updateBrush({ topH: { value: topH.value ?? 0, enabled: on } })} />
                {!autoTop && <IntInput value={topH.value ?? 0} unset={!topH.enabled} min={-MAX_HEIGHT_STEPS} max={MAX_HEIGHT_STEPS} onChange={(value) => store.updateBrush({ topH: { enabled: true, value } })} />}
              </span>
            </div>
            <Checkbox
              label="Automatic" checked={autoTop} title="The top of the rock follows the highest ceiling beside it, as it does until you give it a height"
              onChange={(on) => store.updateBrush({ topH: { enabled: true, value: on ? null : 0 } })}
            />
          </>
        )}
        <div className={base.palGroup}>Textures and rotation</div>
        {!wallMode && (
          <>
            <SurfaceLine store={store} atlas={atlas} k="floorTile" rot="floorRot" label="Floor" title="keep = leave floor textures alone. level default = back to the level default" rotTitle={SURFACE_ROT_TITLE} />
            <SurfaceLine store={store} atlas={atlas} k="ceilTile" rot="ceilRot" label="Ceiling" title="keep = leave ceiling textures alone. level default = back to the level default" rotTitle={SURFACE_ROT_TITLE} />
          </>
        )}
        <SurfaceLine
          store={store} atlas={atlas} k="wallTile" rot="wallRot" label="Wall"
          title={wallMode ? "Texture for the rock this brush places" : "Textures the walls bordering the painted cells"}
          rotTitle={`Turns the texture clockwise as seen looking at it: one turn for every side of ${wallMode ? "the wall" : "the walls bordering the painted cells"}. Random gives each cell its own turn. keep = leave turns alone.`}
        />
        <SurfaceLine
          store={store} atlas={atlas} k="topTile" rot="topRot" label="Top"
          title="The cap seen from above, on rock and on the outside of ceilings. Written on every cell under the brush, solid or open. keep = leave tops alone. level default = back to the level default; none = no cap, whatever the defaults say"
          rotTitle="Turns the top texture clockwise as seen from above, on every cell under the brush. Random gives each cell its own turn. keep = leave turns alone."
        />
      </Panel>

      <Panel title="Brush palette">
        <div className={base.list}>
          {store.project.brushes.map((br) => (
            <div key={br.id} className={`${base.listItem} ${br.id === b.id ? base.listItemActive : ""}`} onClick={() => store.loadBrush(br.id)}>
              {renaming === br.id ? (
                <InlineRename className={base.grow} value={br.name} onDone={(name) => { if (name !== null) store.renameBrush(br.id, name); setRenaming(null); }} />
              ) : (
                <span className={base.grow} title="Double-click to rename" onDoubleClick={(e) => { e.stopPropagation(); setRenaming(br.id); }}>{br.name}</span>
              )}
              <span className={base.muted}>{br.mode} {br.size}×{br.size}{br.room.enabled ? ` r${br.room.value}` : ""}</span>
              <button title="Rename brush" onClick={(e) => { e.stopPropagation(); setRenaming(br.id); }}>✎</button>
              <button title="Clone brush" onClick={(e) => { e.stopPropagation(); store.cloneBrush(br.id); }}>⧉</button>
              <button title="Delete brush" onClick={(e) => { e.stopPropagation(); store.deleteBrush(br.id); }}>✕</button>
            </div>
          ))}
        </div>
        <AddRow placeholder="Name for current brush" button="Save" onAdd={(name) => store.saveBrush(name.trim())} />
      </Panel>
    </>
  );
}
