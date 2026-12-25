import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { EditorStore } from "../../model/store";
import type { LevelDefaultTextures } from "../../model/types";
import { tileLabel } from "../../ui/labels";
import { Row } from "../controls/Panel";
import { SpritePicker } from "../controls/SpritePicker";

/** What a surface draws when the pack's tile isn't in the atlas. */
const PLACEHOLDER: Record<keyof LevelDefaultTextures, string> = { floorTile: "SB_FLOOR", wallTile: "SB_WALL", ceilTile: "SB_CEIL", topTile: "SB_BLANK" };

/** One surface's level default texture: the pack default, None (top only) or an atlas tile. */
export default function DefaultTextureSelect({ store, surface, label, value, atlas, title, onChange }: {
  store: EditorStore; surface: keyof LevelDefaultTextures; label: string; value: string | null | undefined;
  atlas: AtlasBundle | null; title: string; onChange: (v: string | null | undefined) => void;
}) {
  const isTop = surface === "topTile";
  const packName = atlas?.[surface] ?? "";
  return (
    <Row label={`${label} texture`} title={title}>
      <SpritePicker
        store={store} atlas={atlas} names={atlas?.tileNames ?? []} value={value ?? ""} labelOf={tileLabel} title={`${label} texture`}
        blankLabel={`Pack default${packName ? ` (${tileLabel(packName)})` : isTop ? " (None)" : ""}`} blankSprite={packName && atlas?.packed.getByName(packName) ? packName : PLACEHOLDER[surface]}
        none={isTop ? { label: "None", active: value === null, onPick: () => onChange(null) } : undefined}
        onChange={(v) => onChange(v || undefined)}
      />
    </Row>
  );
}
