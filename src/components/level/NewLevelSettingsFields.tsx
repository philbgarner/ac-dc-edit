import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { EditorStore } from "../../model/store";
import {
  MAX_NEW_LEVEL_SIDE, MIN_LEVEL_SIDE, paletteChoiceIndex, SURFACE_ROWS, withDefaultTexture, type NewLevelSettings, type PaletteChoice,
} from "../../model/levelSettings";
import { IntInput } from "../controls/Inputs";
import { Row } from "../controls/Panel";
import { Select } from "../controls/Select";
import DefaultTextureSelect from "./DefaultTextureSelect";
import styles from "../../styles/level.module.css";

/** A new level's size, palette and default textures. */
export default function NewLevelSettingsFields({ store, value, onChange, atlas, palettes }: {
  store: EditorStore;
  value: NewLevelSettings; onChange: (v: NewLevelSettings) => void;
  atlas: AtlasBundle | null; palettes: readonly PaletteChoice[];
}) {
  const i = paletteChoiceIndex(palettes, value.palette);
  return (
    <>
      <Row label="Level size">
        <IntInput value={value.width} min={MIN_LEVEL_SIDE} max={MAX_NEW_LEVEL_SIDE} onChange={(width) => onChange({ ...value, width })} />×
        <IntInput value={value.height} min={MIN_LEVEL_SIDE} max={MAX_NEW_LEVEL_SIDE} onChange={(height) => onChange({ ...value, height })} />
      </Row>
      <Row label="Palette" title="The new level's colours: room colours, colour fields and the palette check. Art is not recoloured.">
        <Select<number>
          value={i}
          options={[
            ...(i === -1 ? [{ value: -1, label: `Custom (${value.palette.length} colours)` }] : []),
            ...palettes.map((p, n) => ({ value: n, label: p.label })),
          ]}
          onChange={(n) => { if (n >= 0) onChange({ ...value, palette: [...palettes[n].colours] }); }}
        />
      </Row>
      <div className={styles.palettePreview}>
        {value.palette.map((hex) => <span key={hex} title={hex} style={{ background: hex }} />)}
      </div>
      {SURFACE_ROWS.map(({ key, label }) => (
        <DefaultTextureSelect
          key={key} store={store} surface={key} label={label} value={value.defaultTextures[key]} atlas={atlas}
          title={`The new level's default ${label.toLowerCase()} texture`}
          onChange={(v) => onChange({ ...value, defaultTextures: withDefaultTexture(value.defaultTextures, key, v) })}
        />
      ))}
    </>
  );
}
