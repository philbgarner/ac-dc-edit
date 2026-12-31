import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { levelFluidLook, mergeFluidLook } from "../../model/fluids";
import { levelPiece, levelStems, stemChoices, type StemChoice } from "../../model/music";
import { DEFAULT_MAX_STEP, MAX_MAX_STEP } from "../../model/maxStep";
import { SURFACE_ROWS } from "../../model/levelSettings";
import { isSectionOpen } from "../../model/layoutPrefs";
import { DEFAULT_BACKGROUND, levelDepth, MAX_LEVEL_DEPTH } from "../../model/ops";
import { levelPalette } from "../../palette";
import { Checkbox } from "../controls/Checkbox";
import { IntInput } from "../controls/Inputs";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { Panel, Row } from "../controls/Panel";
import { Section } from "../controls/Section";
import { Select } from "../controls/Select";
import { FluidLookFields } from "../project/FluidBandList";
import DefaultTextureSelect from "./DefaultTextureSelect";
import SkyPanel from "./SkyPanel";
import base from "../../styles/base.module.css";

/** What to know about a stem before ticking it. */
function noteOf({ arrangement, areas, within }: StemChoice): string {
  const notes = [arrangement && "arrangement", areas.length > 0 && `in area ${areas.join(", ")}`, within.length > 0 && "already in the arrangement"].filter(Boolean);
  return notes.length ? ` (${notes.join("; ")})` : "";
}

/** The active level's own settings: depth, background, default textures and how the fluids look on it. */
export default function LevelSettingsPanel({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const level = store.level;
  const autoDepth = store.project.levels.findIndex((l) => l.id === level.id) + 1 || 1;
  const depth = levelDepth(store.project.levels, level.id);
  const pieces = store.project.music?.cues ?? [];
  const defaultPiece = levelPiece(store.project.music, {});
  const piece = levelPiece(store.project.music, level);
  const picked = levelStems(store.project.music, level) ?? [];
  // One that was deleted plays the default.
  const chosen = pieces.find((m) => m.cue.id === level.music);
  const changedLooks = store.fluids.filter((t) => levelFluidLook(level, t.id)).length;

  return (
    <Panel title={level.name}>
      <Row label="Level depth" title={`Depth of "${level.name}" (the current level) for item quality rolls`}>
        <IntInput value={depth} unset={level.depth === undefined} min={1} max={MAX_LEVEL_DEPTH} onChange={(v) => store.setLevelDepth(level.id, v)} />
        <button disabled={level.depth === undefined} onClick={() => store.setLevelDepth(level.id, undefined)} title="Use the level's position in the level list">Reset to auto</button>
      </Row>
      <div className={base.help}>
        Deeper levels roll better item qualities. Auto = its position ({autoDepth}){level.depth === undefined ? "" : `; set to ${level.depth}`}.
      </div>
      <Row label="Background colour" title={`First-person background for "${level.name}": what shows past the draw distance`}>
        <PaletteColorPicker
          value={level.background} palette={levelPalette(level)} allowNone noneLabel={`Default (${DEFAULT_BACKGROUND})`}
          onChange={(h) => store.setLevelBackground(level.id, h)}
        />
      </Row>
      <div className={base.help}>
        What the first-person view shows past the draw distance (also its clear colour). There is no fog: distant cells flatten to this colour. Applies to the preview, play and exports.
      </div>
      <Row label="Ambient light (%)" title={`How bright "${level.name}" is without lights`}>
        <IntInput value={Math.round((level.ambientLight ?? 1) * 100)} unset={level.ambientLight === undefined} min={0} max={100} onChange={(v) => store.setLevelAmbient(level.id, v / 100)} />
        <button disabled={level.ambientLight === undefined} onClick={() => store.setLevelAmbient(level.id, undefined)} title="Back to 100%, fully lit">Reset</button>
      </Row>
      <div className={base.help}>
        How bright the level is without lights. 100% = fully lit, as before. Lower it so furniture with Gives light shows.
      </div>
      <Row label="Limit floor steps" title={`The largest floor height difference the party and monsters can walk across on "${level.name}", up or down`}>
        <Checkbox checked={level.maxStep !== undefined} onChange={(on) => store.setLevelMaxStep(level.id, on ? DEFAULT_MAX_STEP : undefined)} label="limit" />
        {level.maxStep !== undefined && <IntInput value={level.maxStep} min={0} max={MAX_MAX_STEP} onChange={(v) => store.setLevelMaxStep(level.id, v)} />}
      </Row>
      <div className={base.help}>
        The party, monsters and NPCs can't walk between cells whose floor heights differ by more than this, up or down. Same steps as the brush's Floor height; 0 = level ground only. Off = any difference. Furniture can be pushed down a bigger drop, but not up one.
      </div>
      <Row label="Music" title={`The piece of music "${level.name}" plays. Import music in the Audio tab`}>
        <Select
          className={base.grow} value={level.music === null ? "silence" : chosen ? `cue:${chosen.cue.id}` : "default"}
          options={[
            { value: "default", label: `Project default (${defaultPiece?.cue.name ?? "silence"})` },
            { value: "silence", label: "Silence" },
            ...pieces.map((m) => ({ value: `cue:${m.cue.id}`, label: m.cue.name })),
          ]}
          onChange={(v) => store.setLevelMusic(level.id, v === "silence" ? null : v === "default" ? undefined : v.slice("cue:".length))}
        />
      </Row>
      {piece && piece.cue.stems.length > 1 && (
        <Section title="What plays" summary={picked.length ? `${picked.length} picked` : "all, as made"} open={isSectionOpen(store.layout, "level.stems")} onToggle={(open) => store.setSectionOpen("level.stems", open)}>
          <div className={base.help}>
            Tick arrangements, single tracks or any mix of them. With no tick the piece plays as it was made in the studio. What belongs to a music area is still heard only there.
          </div>
          {stemChoices(piece, picked).map((s) => (
            <div key={s.id}>
              <Checkbox
                checked={picked.includes(s.id)} label={<>{s.name}<span className={base.muted}>{noteOf(s)}</span></>}
                title={`Play "${s.name}" on "${level.name}"${s.areas.length ? `, while the party is in music area ${s.areas.join(" or ")}` : ""}${s.within.length ? `. ${s.within.join(" and ")} plays it already, so it isn't heard a second time` : ""}`}
                onChange={(on) => store.setLevelStems(level.id, on ? [...picked, s.id] : picked.filter((id) => id !== s.id))}
              />
            </div>
          ))}
          <button disabled={!picked.length} onClick={() => store.setLevelStems(level.id, [])} title="Play the piece as it was made">Clear ticks</button>
        </Section>
      )}
      <SkyPanel store={store} />
      {SURFACE_ROWS.map(({ key, label }) => (
        <DefaultTextureSelect
          key={key} store={store} surface={key} label={label} value={level.defaultTextures?.[key]} atlas={atlas}
          title={key === "topTile"
            ? `Default top texture for "${level.name}": the cap seen from above, on rock and on the outside of ceilings (cells with no top of their own). None = no caps`
            : `Default ${label.toLowerCase()} texture for "${level.name}" (cells with no texture of their own)`}
          onChange={(v) => store.setLevelDefaultTexture(level.id, key, v)}
        />
      ))}
      <div className={base.help}>
        This level's default surfaces, for cells without a brush texture. Painted cells keep their own texture (layered over this one). Top is the cap seen from above (on rock in the edit view, and in play with a raised camera); None draws no caps.
      </div>
      <Section title="Fluid looks (this level)" summary={`${changedLooks} changed`} open={isSectionOpen(store.layout, "level.fluidLooks")} onToggle={(open) => store.setSectionOpen("level.fluidLooks", open)}>
        {store.fluids.map((t) => {
          const over = levelFluidLook(level, t.id);
          const look = mergeFluidLook(t, over);
          return (
            <div key={t.id}>
              <Row label={t.name} title={`Override how ${t.name} looks on "${level.name}" (surface textures, shade colour and opacity, flow speed, foam). Flows and damage stay project-wide`}>
                <Checkbox checked={!!over} onChange={(on) => store.setLevelFluidLook(t.id, on ? look : null)} label="override" />
              </Row>
              {over && (
                <div style={{ paddingLeft: 12 }}>
                  <FluidLookFields store={store} atlas={atlas} look={look} flows={t.flows} onChange={(patch) => store.setLevelFluidLook(t.id, { ...look, ...patch })} />
                </div>
              )}
            </div>
          );
        })}
        <div className={base.help}>
          Overrides replace the project's look (from the Fluids panel) on this level only; an overridden texture list replaces the whole list, and so does the foam (unticking it turns foam off on this level).
        </div>
      </Section>
    </Panel>
  );
}
