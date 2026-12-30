/**
 * Sounds in an <audio> element: spoken lines, and what the player (./player) can't decode. A sound is a file name under a base folder (the editor uses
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

export interface PlainSound {
  started: Promise<boolean>;
  /** Settles when it has played to its end. */
  ended: Promise<void>;
  setVolume(volume: number): void;
  /** Hold it, or let it go on. */
  pause(on: boolean): void;
  stop(): void;
}

/** Play a sound, plainly. `started` is false (it never throws) if it can't be loaded or played. Stopped before it started, it counts as played. */
export function startSfx(sound: string, volume = 1, base = EDITOR_SFX_BASE): PlainSound {
  const url = sfxUrl(sound, base);
  let el = cache.get(url);
  if (!el) {
    el = new Audio(url);
    el.preload = "auto";
    cache.set(url, el);
  }
  const a = el.cloneNode() as HTMLAudioElement;
  const setVolume = (v: number) => {
    a.volume = Math.max(0, Math.min(1, v));
    a.muted = v <= 0; // iOS ignores `volume`, but not this
  };
  setVolume(volume);
  let stopped = false;
  let held = false;
  const ended = new Promise<void>((resolve) => { a.addEventListener("ended", () => resolve(), { once: true }); });
  const play = async () => {
    try {
      await a.play();
      return true;
    } catch {
      if (stopped || held) return true;
      cache.delete(url); // let a fixed file be retried
      return false;
    }
  };
  return {
    started: play(), ended, setVolume,
    pause(on) {
      if (stopped || held === on) return;
      held = on;
      if (on) a.pause();
      else if (!a.ended) void a.play().catch(() => { /* not now */ });
    },
    stop: () => { stopped = true; a.pause(); },
  };
}
