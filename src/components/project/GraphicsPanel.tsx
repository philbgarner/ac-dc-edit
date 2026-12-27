import { bandsFromFog } from "atomic-core";
import type { EditorStore } from "../../model/store";
import type { GraphicsSettings } from "../../model/types";
import { clampBumpAmount, clampCornerShading, DEFAULT_GRAPHICS } from "../../model/ops";
import { clampUnderwater } from "../../model/underwater";
import { DEFAULT_LOOK_DOWN, DEFAULT_LOOK_UP } from "../../model/cameraPitch";
import { firstPersonView, TILE_SIZE } from "../../engine/liveLevel";
import { eyeFromOffset, MAX_EYE_CELLS, MAX_OFFSET_SIDE_CELLS, MAX_OFFSET_Y_CELLS, MIN_EYE_CELLS, MIN_OFFSET_Y_CELLS, offsetToTenths, tenthsToOffset } from "../../model/cameraOffset";
import { Checkbox } from "../controls/Checkbox";
import { Panel, Row } from "../controls/Panel";
import { NumberRow } from "../controls/NumberRow";
import { Select } from "../controls/Select";
import { Section } from "../controls/Section";
import { isSectionOpen } from "../../model/layoutPrefs";
import base from "../../styles/base.module.css";

/** Project-wide first-person rendering settings (used by the preview and the game export). */
export default function GraphicsPanel({ store }: { store: EditorStore }) {
  const g = store.project.graphics;
  const set = (patch: Partial<GraphicsSettings>) => {
    const next = { ...g, ...patch };
    // Keep near ≤ far, nudging whichever field wasn't edited.
    if (next.fogNear > next.fogFar) {
      if (patch.fogNear !== undefined) next.fogFar = next.fogNear;
      else next.fogNear = next.fogFar;
    }
    store.project.graphics = next;
    store.changed();
  };
  const lit = firstPersonView(g);
  const bands = bandsFromFog(lit.fogNear, lit.fogFar, TILE_SIZE);
  const isDefault = (Object.keys(DEFAULT_GRAPHICS) as (keyof GraphicsSettings)[]).every((k) => g[k] === DEFAULT_GRAPHICS[k]);

  const eye = eyeFromOffset({ x: g.cameraOffsetX, y: g.cameraOffsetY, z: g.cameraOffsetZ });
  const sideMax = MAX_OFFSET_SIDE_CELLS * 10;

  return (
    <Panel title="Graphics" extra={<button disabled={isDefault} onClick={() => set({ ...DEFAULT_GRAPHICS })} title="Back to the default settings">Reset</button>}>
      <NumberRow
        label="Fog near" unit="cells" title="Cells from the player where the brightest texture variant (light0) ends"
        value={g.fogNear} min={0} max={64} onChange={(v) => set({ fogNear: v })}
      />
      <NumberRow
        label="Fog far" unit="cells" title="Cells from the player where the darkest variant (light3) ends; beyond is black"
        value={g.fogFar} min={0} max={64} onChange={(v) => set({ fogFar: v })}
      />
      <NumberRow
        label="Camera pitch" unit="° down" title="How far the first-person camera looks down; more keeps the ceiling from feeling close"
        value={g.cameraPitch} min={0} max={90} onChange={(v) => set({ cameraPitch: v })}
      />
      <Row label="Look up/down" title="Lets the player tilt the view in play: Page Up / Page Down, right-button drag, Home to recentre">
        <Checkbox checked={g.lookControls !== false} onChange={(on) => set({ lookControls: on })} />
      </Row>
      <NumberRow
        label="Look up limit" unit="°" title="How far up the view can tilt. The range is widened to include Camera pitch, and also applies to the game's own setCameraPitch"
        value={g.lookUpLimit ?? DEFAULT_LOOK_UP} min={0} max={90} onChange={(v) => set({ lookUpLimit: v })}
      />
      <NumberRow
        label="Look down limit" unit="°" title="How far down the view can tilt. The range is widened to include Camera pitch, and also applies to the game's own setCameraPitch"
        value={g.lookDownLimit ?? DEFAULT_LOOK_DOWN} min={0} max={90} onChange={(v) => set({ lookDownLimit: v })}
      />
      <Row label="Camera" title="Linear: fixed-duration steps that stop exactly (no end-of-move creep). Smooth: per-frame ease-out">
        <Select
          value={g.cameraMotion ?? DEFAULT_GRAPHICS.cameraMotion!} onChange={(cameraMotion) => set({ cameraMotion })}
          options={[{ value: "linear", label: "Linear" }, { value: "exponential", label: "Smooth ease-out" }]}
        />
      </Row>
      <NumberRow
        label="Move time" unit="ms" title="Linear camera: milliseconds for a one-tile step"
        value={g.cameraMoveMs ?? DEFAULT_GRAPHICS.cameraMoveMs!} min={20} max={1000} onChange={(v) => set({ cameraMoveMs: v })}
      />
      <NumberRow
        label="Turn time" unit="ms" title="Linear camera: milliseconds for a 90 degree turn"
        value={g.cameraTurnMs ?? DEFAULT_GRAPHICS.cameraTurnMs!} min={20} max={1000} onChange={(v) => set({ cameraTurnMs: v })}
      />
      <div className={base.help}>
        Bands: {bands.map((b, i) => `light${i} ≤ ${b}`).join(" · ")}. Applies to the preview (P) and game export.
      </div>
      <Section title="Fine tuning" summary="8" open={isSectionOpen(store.layout, "project.fineTuning")} onToggle={(open) => store.setSectionOpen("project.fineTuning", open)}>
        <NumberRow
          label="Camera right" unit="tenths of a cell" title="Moves the first-person camera to the right of the party (negative is left). 0 is the normal view"
          value={offsetToTenths(g.cameraOffsetX)} min={-sideMax} max={sideMax} onChange={(v) => set({ cameraOffsetX: tenthsToOffset(v) })}
        />
        <NumberRow
          label="Camera up" unit="tenths of a cell" title="Raises the first-person camera (negative lowers it). 0 is the normal view. A higher camera usually wants more pitch"
          value={offsetToTenths(g.cameraOffsetY)} min={Math.round(MIN_OFFSET_Y_CELLS * 10)} max={Math.round(MAX_OFFSET_Y_CELLS * 10)} onChange={(v) => set({ cameraOffsetY: tenthsToOffset(v) })}
        />
        <NumberRow
          label="Camera back" unit="tenths of a cell" title="Pulls the first-person camera back behind the party (negative moves it forward). 0 is the normal view"
          value={offsetToTenths(g.cameraOffsetZ)} min={-sideMax} max={sideMax} onChange={(v) => set({ cameraOffsetZ: tenthsToOffset(v) })}
        />
        <div className={base.muted}>Eye: {eye.height} up, {eye.back} back, {eye.side} right</div>
        <div className={base.help}>
          A large offset can put the camera inside a wall or outside the map. Right and back go up to {MAX_OFFSET_SIDE_CELLS} cells; the eye stays between {MIN_EYE_CELLS} and {MAX_EYE_CELLS} cells high. Nothing further from the camera than twice Fog far is drawn, so raise Fog far for a distant camera.
        </div>
        <NumberRow
          label="Wall offset" unit="tenths of a cell" title="Walls are lit as if this much further away than the floor in front of them, so a wall at the end of a corridor bands with its neighbours"
          value={Math.round(g.wallLightOffset * 10)} min={0} max={20} onChange={(v) => set({ wallLightOffset: v / 10 })}
        />
        <Row label="Draw tops in play" title="Draw the cell tops (the caps seen from above) in the preview and the exported game. They only show with the camera raised above the ceiling; untick for a raised camera that should see into the level">
          <Checkbox checked={g.drawTops !== false} onChange={(on) => set({ drawTops: on })} />
        </Row>
        <NumberRow
          label="Bump amount" unit="%" title="Strength of texture-pack height maps in the 3D views (100% = as painted, 0 = off)"
          value={Math.round((g.bumpAmount ?? 1) * 100)} min={0} max={200} onChange={(v) => set({ bumpAmount: clampBumpAmount(v / 100) })}
        />
        <NumberRow
          label="AO" unit="%" title="Ambient occlusion: darkens the corners where walls meet, in the preview and the exported game (0 = off)"
          value={Math.round((g.cornerShading ?? 0) * 100)} min={0} max={100} onChange={(v) => set({ cornerShading: clampCornerShading(v / 100) })}
        />
        <Row label="Mipmaps" title="Less shimmer and a softer look on distant walls, floors, ceilings and doors, in the preview and the exported game. Near ones don't change">
          <Checkbox checked={g.mipmaps === true} onChange={(on) => set({ mipmaps: on })} />
        </Row>
        <NumberRow
          label="Underwater view" unit="%" title="How strongly the view turns tinted, murky and swaying while the camera is below water or another flowing fluid, in the preview and the exported game (0 = off)"
          value={Math.round(clampUnderwater(g.underwater) * 100)} min={0} max={100} onChange={(v) => set({ underwater: clampUnderwater(v / 100) })}
        />
        <Row label="Underwater sway" title="Let the picture sway slowly under water. Untick if it makes players feel sick">
          <Checkbox checked={g.underwaterSway !== false} onChange={(on) => set({ underwaterSway: on })} />
        </Row>
      </Section>
    </Panel>
  );
}
