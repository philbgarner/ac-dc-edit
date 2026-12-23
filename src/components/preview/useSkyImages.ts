import { useEffect, useRef, useState } from "react";
import { decodeSky, type SkyImages } from "../../engine/skyTexture";
import type { SkyDef } from "../../model/sky";

const NONE: ReadonlyMap<string, SkyImages> = new Map();

/** The project's skies decoded, by id. A new map each time one finishes; skies whose images didn't change keep theirs. */
export function useSkyImages(skies: readonly SkyDef[] | undefined): ReadonlyMap<string, SkyImages> {
  const done = useRef(new Map<SkyDef["faces"], SkyImages>());
  const [images, setImages] = useState(NONE);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = new Map<string, SkyImages>();
      const cache = new Map<SkyDef["faces"], SkyImages>();
      for (const s of skies ?? []) {
        let img = done.current.get(s.faces);
        try {
          img ??= await decodeSky(s.faces);
        } catch (e) {
          console.warn(`Sky "${s.name}":`, e);
          continue;
        }
        if (cancelled) return;
        cache.set(s.faces, img);
        next.set(s.id, img);
      }
      done.current = cache;
      if (!cancelled) setImages((old) => (old.size === next.size && [...next].every(([id, img]) => old.get(id) === img) ? old : next));
    })();
    return () => { cancelled = true; };
  }, [skies]);
  return images;
}
