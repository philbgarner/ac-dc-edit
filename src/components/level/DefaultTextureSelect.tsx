import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { LevelDefaultTextures } from "../../model/types";
import { tileLabel } from "../../ui/labels";
import { Row } from "../controls/Panel";
import { Select } from "../controls/Select";

/** The select value for a None level default (top only); can't collide with an atlas name. */
const NONE_VALUE = "\u0000none";

/** One surface's level default texture: the pack default, None (top only) or an atlas tile. */
export default function DefaultTextureSelect({ surface, label, value, atlas, title, onChange }: {
  surface: keyof LevelDefaultTextures; label: string; value: string | null | undefined;
  atlas: AtlasBundle | null; title: string; onChange: (v: string | null | undefined) => void;
}) {
  const names = atlas?.tileNames ?? [];
  const isTop = surface === "topTile";
  const packName = atlas?.[surface] ?? "";
  return (
    <Row label={`${label} texture`} title={title}>
      <Select
        value={value === null ? NONE_VALUE : (value ?? "")}
        onChange={(v) => onChange(v === NONE_VALUE ? null : v || undefined)}
        options={[
          { value: "", label: `Pack default${packName ? ` (${tileLabel(packName)})` : isTop ? " (None)" : ""}` },
          ...(isTop ? [{ value: NONE_VALUE, label: "None" }] : []),
          ...(typeof value === "string" && !names.includes(value) ? [{ value, label: `${tileLabel(value)} (missing)` }] : []),
          ...names.map((n) => ({ value: n, label: tileLabel(n) })),
        ]}
      />
    </Row>
  );
}
