import { loadMultiAtlas, packedAtlasResolver } from "atomic-core";
import type { AtlasConfig, AtlasEntry } from "./DataContext";

export interface TileRoleAssignments {
  floorTile: string;
  wallTile: string;
  ceilTile: string;
  floorSkirtTile: string;
  ceilSkirtTile: string;
}

/** Packs all staged atlas entries into one live AtlasConfig. Shared by AtlasImportModal and AtlasEditorModal. */
export async function bakeAtlasConfig(
  entries: AtlasEntry[],
  roles: TileRoleAssignments,
): Promise<AtlasConfig> {
  const sources = entries.map((e) => ({
    imageUrl: e.objectUrl,
    atlasJson: e.json,
  }));
  const packed = await loadMultiAtlas(sources, { showLoadingScreen: false });
  const resolver = packedAtlasResolver(packed);
  const spriteNames = [...new Set(entries.flatMap((e) => e.spriteNames))].sort();
  return { packed, resolver, spriteNames, ...roles };
}
