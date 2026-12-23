/** One of the brush's textures (floor, ceiling, wall, top) as a single drop-down: keep, level default, none or layers. */
export interface Surface {
  enabled: boolean;
  /** The layers, bottom first; [] = the level default, null = no texture at all (the top only). */
  value: string[] | null;
}

export type SurfaceMode = "keep" | "default" | "none" | "layers";

export function surfaceMode(s: Surface | undefined): SurfaceMode {
  if (!s?.enabled) return "keep";
  if (s.value === null) return "none";
  return s.value.length > 0 ? "layers" : "default";
}

/** Switch the mode. `keep` remembers the layers, and `layers` brings them back (else starts with `firstTile`, if there is one). */
export function setSurfaceMode(s: Surface | undefined, mode: SurfaceMode, firstTile: string): Surface {
  switch (mode) {
    case "keep": return { enabled: false, value: s ? s.value : [] };
    case "default": return { enabled: true, value: [] };
    case "none": return { enabled: true, value: null };
    case "layers": return { enabled: true, value: s?.value?.length ? [...s.value] : firstTile ? [firstTile] : [] };
  }
}

/** One more layer on top, a copy of the last one; unchanged at `max`. */
export function addLayer(s: Surface | undefined, firstTile: string, max: number): Surface {
  const v = s?.value ?? [];
  if (v.length >= max) return { enabled: true, value: [...v] };
  const next = v[v.length - 1] ?? firstTile;
  return { enabled: true, value: next ? [...v, next] : [...v] };
}

export function surfaceLabel(s: Surface | undefined): string {
  switch (surfaceMode(s)) {
    case "keep": return "keep";
    case "default": return "level default";
    case "none": return "none";
    case "layers": { const n = s!.value!.length; return `${n} layer${n === 1 ? "" : "s"}`; }
  }
}
