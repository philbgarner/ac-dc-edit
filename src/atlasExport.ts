import type { TextureAtlasJson } from "atomic-core";
import type { AtlasConfig, AtlasEntry } from "./DataContext";

function canvasToBlob(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Blob> {
  if (canvas instanceof HTMLCanvasElement) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))));
    });
  }
  return canvas.convertToBlob();
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Reconstructs a TexturePacker-shaped JSON from the currently baked/active atlas and downloads it alongside its PNG. */
export async function exportAtlasConfig(config: AtlasConfig, baseName = "atlas"): Promise<void> {
  const texture = config.packed.texture;
  const atlasW = texture.width;
  const atlasH = texture.height;

  const frames: TextureAtlasJson["frames"] = {};
  for (const [name, sprite] of config.packed.sprites) {
    const w = Math.round(sprite.uvW * atlasW);
    const h = Math.round(sprite.uvH * atlasH);
    const x = Math.round(sprite.uvX * atlasW);
    const y = Math.round(sprite.uvY * atlasH);
    frames[name] = {
      frame: { x, y, w, h },
      rotated: false,
      rotation: sprite.rotation,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h },
      sourceSize: { w, h },
      pivot: sprite.pivot,
    };
  }

  const json: TextureAtlasJson = {
    frames,
    meta: { image: `${baseName}.png`, size: { w: atlasW, h: atlasH }, scale: 1 },
  };

  const pngBlob = await canvasToBlob(texture);
  downloadBlob(pngBlob, `${baseName}.png`);
  const jsonBlob = new Blob([JSON.stringify(json)], { type: "application/json" });
  downloadBlob(jsonBlob, `${baseName}.json`);
}

/** Downloads one loaded atlas entry using its own original PNG/JSON — no repacking, no other entries' sprites mixed in. */
export function exportAtlasEntry(entry: AtlasEntry): void {
  downloadBlob(entry.pngBlob, entry.pngName);
  const jsonBlob = new Blob([JSON.stringify(entry.json)], { type: "application/json" });
  downloadBlob(jsonBlob, entry.jsonName);
}
