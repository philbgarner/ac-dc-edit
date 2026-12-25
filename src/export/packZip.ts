/**
 * Texture packs in one zip: "Export pack" (one pack) and "Export all packs" (a backup of every pack). Each pack is
 * a `<name>.json`, `<name>.png` and, with heights, `<name>.height.png`, as packFiles writes them. Pure (bytes in,
 * bytes out).
 */
import { zipSync, type Zippable } from "fflate";
import { addPackFiles, packsIn, unzipJsonAndPng, type PackFiles } from "./gameZip";

export interface NamedPack {
  name: string;
  files: PackFiles;
}

/** The names must differ (ignoring case, for the systems that do when unzipping). */
export function buildPackZip(packs: readonly NamedPack[]): Uint8Array {
  const files: Zippable = {};
  for (const p of packs) addPackFiles(files, p.name, p.files);
  return zipSync(files);
}

/** Every pack in the zip, named after its JSON file. A game's zip works too. Throws a readable Error. */
export function readPackZip(bytes: Uint8Array): NamedPack[] {
  const packs = packsIn(unzipJsonAndPng(bytes)).packs.map(({ path, read }) => ({
    name: path.slice(path.lastIndexOf("/") + 1).replace(/\.json$/i, ""),
    files: read(),
  }));
  if (!packs.length) throw new Error("The zip file has no texture pack in it");
  return packs;
}
