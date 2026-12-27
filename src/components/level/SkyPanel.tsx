import { useState } from "react";
import { skyFaceFromFile } from "../../engine/skyTexture";
import { isSectionOpen } from "../../model/layoutPrefs";
import { pickFiles } from "../../model/persistence";
import { levelPalette } from "../../palette";
import { DEFAULT_RAIN, MAX_RAIN_AMOUNT, MAX_RAIN_SPEED, type RainSettings } from "../../model/rain";
import { levelSky, matchSkyFiles, MAX_SKIES, MAX_SKY_WALLS, SKY_FACE_LABELS, SKY_FACES, type SkyDef, type SkyFace } from "../../model/sky";
import type { EditorStore } from "../../model/store";
import { Checkbox } from "../controls/Checkbox";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { InlineRename } from "../controls/InlineRename";
import { NumberRow } from "../controls/NumberRow";
import { Row } from "../controls/Panel";
import { Section } from "../controls/Section";
import { Select } from "../controls/Select";
import base from "../../styles/base.module.css";
import styles from "../../styles/level.module.css";

const ACCEPT = "image/png,image/jpeg,image/webp";
/** Round the horizon, then up and down. */
const SLOTS: readonly SkyFace[] = ["nz", "px", "pz", "nx", "py", "ny"];

/** Which way up the two level images go. */
const JOINS = new Map<SkyFace, string>([["py", " (its bottom edge meets North's top)"], ["ny", " (its top edge meets North's bottom)"]]);

/** The level's sky: which one, its six images, the extra walls around it, and painting it over the whole level. */
export default function SkyPanel({ store }: { store: EditorStore }) {
  const level = store.level;
  const skies = store.project.skies ?? [];
  const sky = levelSky(skies, level);
  const [renaming, setRenaming] = useState(false);

  const addNew = () => {
    const id = store.addSky(`Sky ${skies.length + 1}`);
    if (id) store.setLevelSky(level.id, { skyId: id });
  };
  const remove = (s: SkyDef) => {
    const used = store.project.levels.filter((l) => l.skyId === s.id).length;
    if (window.confirm(`Delete the sky "${s.name}"? ${used} level(s) use it and will show none. This can't be undone.`)) store.removeSky(s.id);
  };

  /** Read the files and set their faces, on the sky as it is once they are read. */
  const setFaces = async (id: string, files: ReadonlyMap<SkyFace, File>, unmatched: readonly string[] = []) => {
    const added: SkyDef["faces"] = {};
    const failed: string[] = [];
    for (const [face, file] of files) {
      try {
        added[face] = await skyFaceFromFile(file);
      } catch (e) {
        failed.push(`${file.name}: ${(e as Error).message}`);
      }
    }
    const now = store.project.skies?.find((s) => s.id === id);
    if (now && Object.keys(added).length) store.updateSky(id, { faces: { ...now.faces, ...added } });
    const parts = [`${Object.keys(added).length} sky image(s) set`, ...failed];
    if (unmatched.length) parts.push(`no direction in the name, or one already taken: ${unmatched.join(", ")}`);
    store.setStatus(parts.join("; "));
  };
  const choose = async (id: string, face: SkyFace) => {
    const [file] = await pickFiles(ACCEPT, false);
    if (file) await setFaces(id, new Map([[face, file]]));
  };
  const chooseSeveral = async (id: string) => {
    const files = await pickFiles(ACCEPT);
    if (!files.length) return;
    const { faces, unmatched } = matchSkyFiles(files.map((f) => f.name));
    await setFaces(id, new Map([...faces].map(([face, i]) => [face, files[i]])), unmatched);
  };
  const clear = (s: SkyDef, face: SkyFace) => store.updateSky(s.id, { faces: Object.fromEntries(SKY_FACES.filter((f) => f !== face && s.faces[f]).map((f) => [f, s.faces[f]])) });

  const rain = level.rain;
  const setRain = (patch: Partial<RainSettings>) => store.setLevelSky(level.id, { rain: { ...DEFAULT_RAIN, ...rain, ...patch } });

  return (
    <Section title="Sky" summary={sky ? sky.name : "none"} open={isSectionOpen(store.layout, "level.sky")} onToggle={(open) => store.setSectionOpen("level.sky", open)}>
      <Row label="Sky" title={`The sky "${level.name}" shows where its cells have no ceiling (paint them with the brush's Open sky)`}>
        <Select
          className={base.grow} value={sky?.id ?? ""} onChange={(id) => { setRenaming(false); store.setLevelSky(level.id, { skyId: id || null }); }}
          options={[{ value: "", label: "None (background colour)" }, ...skies.map((s) => ({ value: s.id, label: s.name }))]}
        />
      </Row>
      <div className={base.row}>
        <button onClick={addNew} disabled={skies.length >= MAX_SKIES} title={skies.length >= MAX_SKIES ? `A project holds at most ${MAX_SKIES} skies` : "Add a sky to the project and show it on this level"}>New</button>
        {sky && !renaming && <button onClick={() => setRenaming(true)}>Rename</button>}
        {sky && <button onClick={() => remove(sky)} title="Delete this sky from the project">Delete</button>}
      </div>
      {sky && renaming && <InlineRename key={sky.id} value={sky.name} onDone={(name) => { setRenaming(false); if (name) store.updateSky(sky.id, { name }); }} />}
      {sky && (
        <>
          <div className={styles.skySlots}>
            {SLOTS.map((face) => (
              <div key={face} className={styles.skySlot}>
                <span>{SKY_FACE_LABELS[face]}</span>
                {sky.faces[face] ? <img src={sky.faces[face]} alt={`${SKY_FACE_LABELS[face]} image`} /> : <div className={styles.skyEmpty}>empty</div>}
                <div>
                  <button onClick={() => void choose(sky.id, face)} title={`Choose the ${SKY_FACE_LABELS[face]} image${JOINS.get(face) ?? ""}`}>Choose</button>
                  <button disabled={!sky.faces[face]} onClick={() => clear(sky, face)} title={`Clear the ${SKY_FACE_LABELS[face]} image`}>✕</button>
                </div>
              </div>
            ))}
          </div>
          <div className={base.row}>
            <button onClick={() => void chooseSeveral(sky.id)} title="Pick up to six files at once. Each goes where its name says: north, east, south, west, up, down; front (= north), right, back, left, top, bottom; or a cube map's px, nx, py, ny, pz (= front), nz">Choose several…</button>
          </div>
        </>
      )}
      <NumberRow
        label="Sky wall height" unit="rows" title="Extra rows of wall above the ceiling line around open sky cells"
        value={level.skyWalls ?? 0} min={0} max={MAX_SKY_WALLS} onChange={(v) => store.setLevelSky(level.id, { skyWalls: v })}
      />
      <Checkbox
        label="Hide outer walls" checked={!!level.hideOuterWalls} title="Don't draw the walls at the edge of the map, so the sky or the background colour shows there. They still block the way. The straight-down view keeps showing them"
        onChange={(on) => store.setLevelSky(level.id, { hideOuterWalls: on })}
      />
      <Checkbox
        label="Rain" checked={!!rain} title="Rain falls over this level's open sky cells, in the preview, the game and Tilt. It only changes how the level looks"
        onChange={(on) => (on ? setRain({}) : store.setLevelSky(level.id, { rain: null }))}
      />
      {rain && (
        <>
          <NumberRow label="Rain amount" unit="drops" title="Drops in the air for each cell of floor and cell of height" value={rain.amount} min={1} max={MAX_RAIN_AMOUNT} onChange={(v) => setRain({ amount: v })} />
          <NumberRow label="Rain speed" unit="cells/s" title="How fast the drops fall" value={rain.speed} min={1} max={MAX_RAIN_SPEED} onChange={(v) => setRain({ speed: v })} />
          <Row label="Rain colour"><PaletteColorPicker value={rain.colour} palette={levelPalette(level)} onChange={(h) => h && setRain({ colour: h })} /></Row>
        </>
      )}
      <div className={base.row}>
        <button onClick={() => store.setCeilingEverywhere(true)} title="Open every floor cell of this level to the sky">Open sky everywhere</button>
        <button onClick={() => store.setCeilingEverywhere(false)} title="Give every open sky cell of this level a normal ceiling again">Ceiling everywhere</button>
      </div>
      <div className={base.help}>
        Images must be square and are scaled to 256 pixels. Set the Background colour to match the horizon: distant walls fade to it. A missing image shows the background colour.
      </div>
    </Section>
  );
}
