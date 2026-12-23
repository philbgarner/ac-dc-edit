/**
 * Sound effects. A sound is a file name under a base folder (the editor uses
 * public/sfx/, the runtime its `sfxBase` option) or any URL. Elements are
 * cached per source and cloned per play so overlapping triggers don't cut
 * each other off.
 */
const cache = new Map<string, HTMLAudioElement>();

/** Where the editor's bare sound names live. */
export const EDITOR_SFX_BASE = `${import.meta.env.BASE_URL}sfx/`;

/** Resolve a sound setting to a URL: bare names live under `base`. */
export function sfxUrl(sound: string, base = EDITOR_SFX_BASE): string {
  const s = sound.trim();
  if (/^(https?:|data:|blob:|\/)/.test(s)) return s;
  return `${base.endsWith("/") || !base ? base : `${base}/`}${s}`;
}

/** Play a sound; resolves false (instead of throwing) if it can't be loaded or played. */
export async function playSfx(sound: string, volume = 1, base = EDITOR_SFX_BASE): Promise<boolean> {
  const url = sfxUrl(sound, base);
  let el = cache.get(url);
  if (!el) {
    el = new Audio(url);
    el.preload = "auto";
    cache.set(url, el);
  }
  const a = el.cloneNode() as HTMLAudioElement;
  a.volume = Math.max(0, Math.min(1, volume));
  try {
    await a.play();
    return true;
  } catch {
    cache.delete(url); // let a fixed file be retried
    return false;
  }
}
