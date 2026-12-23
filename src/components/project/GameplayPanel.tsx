import type { EditorStore } from "../../model/store";
import type { GameplaySettings, PlayMode } from "../../model/types";
import { levelPalette } from "../../palette";
import { DEFAULT_CLICK_RANGE, DEFAULT_FLOATING_COLOURS, DEFAULT_GAMEPLAY, effectiveMode, floatingColoursOf, gameplayWithDefaults, MAX_CLICK_RANGE, MIN_CLICK_RANGE } from "../../model/ops";
import { Checkbox } from "../controls/Checkbox";
import { Panel, Row } from "../controls/Panel";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { NumberRow } from "../controls/NumberRow";
import { Select } from "../controls/Select";
import { PLAY_MODE_OPTIONS } from "../../ui/labels";
import base from "../../styles/base.module.css";

/** Project-wide play settings (used by the preview and the game export). */
export default function GameplayPanel({ store }: { store: EditorStore }) {
  const g = store.project.gameplay;
  const set = (patch: Partial<GameplaySettings>) => {
    // Cleaned like a saved file: a floating-number field set back to undefined (or its default) is dropped.
    store.project.gameplay = gameplayWithDefaults({ ...g, ...patch });
    store.changed();
  };
  const mode = effectiveMode(g);
  // `realtime` stays in sync so older runtimes reading a newer export still behave.
  const setMode = (m: PlayMode) => set({ mode: m, realtime: m !== "turnBased" });
  const floatColours = floatingColoursOf(g);
  const floatingOn = g.floatingNumbers !== false;
  const isDefault = mode === effectiveMode(DEFAULT_GAMEPLAY) && g.tickMs === DEFAULT_GAMEPLAY.tickMs && (g.clickRange ?? DEFAULT_CLICK_RANGE) === DEFAULT_CLICK_RANGE
    && floatingOn && (["damage", "heal", "neutral"] as const).every((k) => floatColours[k] === DEFAULT_FLOATING_COLOURS[k]);
  const palette = levelPalette(store.level);

  return (
    <Panel title="Gameplay" extra={<button disabled={isDefault} onClick={() => set({ ...DEFAULT_GAMEPLAY, floatingNumbers: undefined, floatingDamageColour: undefined, floatingHealColour: undefined, floatingNeutralColour: undefined })} title="Back to the default settings">Reset</button>}>
      <Row label="Mode" title="How time passes in the preview and the exported game">
        <Select<PlayMode> value={mode} options={PLAY_MODE_OPTIONS} onChange={setMode} />
      </Row>
      <NumberRow
        label="Tick" unit="ms" title="Realtime: an idle turn passes after this long without input. Acting ends the tick early"
        value={g.tickMs} min={16} max={2000} onChange={(v) => set({ tickMs: v })}
      />
      <div className={base.help}>
        {mode === "auto"
          ? `While exploring, a turn passes every ${g.tickMs} ms the player stands still. When a monster engages (see its Engage range), combat starts: initiative is rolled and a turn passes only when the player acts, until no monster is fighting.`
          : mode === "realtime"
            ? `While the player stands still a turn passes every ${g.tickMs} ms, so trap timers and delays run in real time, in combat too. Moving, interacting or waiting ends the tick at once.`
            : "Turn-based: a turn passes only when the player moves, interacts or waits."}{" "}
        Applies to the preview (P) and game export.
      </div>
      <NumberRow
        label="Click range" unit="cells" title="How far away a click can use a door, furniture, chest, sign or floor trigger"
        value={g.clickRange ?? DEFAULT_CLICK_RANGE} min={MIN_CLICK_RANGE} max={MAX_CLICK_RANGE} onChange={(v) => set({ clickRange: v })}
      />
      <div className={base.help}>
        Clicking a door, furniture, chest, sign or floor interact trigger this close and in view uses it from where the party stands (it costs a turn; the party doesn't move or turn). Wall levers and buttons still need the party's cell.
      </div>
      <Row label="Floating numbers" title="A number floats up above a monster, furniture or the party sprite when it takes damage or is healed">
        <Checkbox checked={floatingOn} onChange={(on) => set({ floatingNumbers: on ? undefined : false })} />
      </Row>
      <Row label="Damage colour" title="Colour of damage numbers">
        <PaletteColorPicker value={floatColours.damage} palette={palette} onChange={(h) => h !== undefined && set({ floatingDamageColour: h === DEFAULT_FLOATING_COLOURS.damage ? undefined : h })} />
      </Row>
      <Row label="Heal colour" title="Colour of healing numbers">
        <PaletteColorPicker value={floatColours.heal} palette={palette} onChange={(h) => h !== undefined && set({ floatingHealColour: h === DEFAULT_FLOATING_COLOURS.heal ? undefined : h })} />
      </Row>
      <Row label="Neutral colour" title="Colour of zero damage, &quot;Miss&quot; and numbers the host shows without a colour">
        <PaletteColorPicker value={floatColours.neutral} palette={palette} onChange={(h) => h !== undefined && set({ floatingNeutralColour: h === DEFAULT_FLOATING_COLOURS.neutral ? undefined : h })} />
      </Row>
      <div className={base.help}>
        Hits, misses, traps, poison, potions and smashed furniture float a number (the party's as one total above the party sprite, which needs a camera offset in Graphics). Untick to turn the automatic numbers off; a game can still show its own. Colours don't follow palette edits.
      </div>
    </Panel>
  );
}
