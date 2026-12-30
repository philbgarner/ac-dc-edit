/**
 * One AudioContext for a whole game (or the editor), with a volume for each channel. Browsers only let a page make sound
 * after a click or a key, so it starts at the first one. Everything works without Web Audio too, silently.
 */
export type AudioChannel = "effects" | "music";
export const AUDIO_CHANNELS: readonly AudioChannel[] = ["effects", "music"];

export interface GameAudio {
  /** The one context, made on first use; null when the browser has none, or after destroy(). */
  context(): AudioContext | null;
  /** Where a channel's sound goes: a gain node that has its volume and mute. */
  bus(channel: AudioChannel): GainNode | null;
  /** Running already, or started by a click or key that is being handled now. */
  ready(): Promise<boolean>;
  /** Called each time the context starts running. Returns an unsubscribe function. */
  onRunning(fn: () => void): () => void;
  /** Called when a volume, the mute or `paused` changes, for sound that doesn't go through a bus. Returns an unsubscribe function. */
  onChange(fn: () => void): () => void;
  /** 0 to 1, clamped. Throws on another channel, or anything but a finite number. */
  setVolume(channel: AudioChannel, volume: number): void;
  setMuted(on: boolean): void;
  volume(channel: AudioChannel): number;
  readonly muted: boolean;
  /** The page is hidden, so the sound waits. */
  readonly paused: boolean;
  destroy(): void;
}

export interface GameAudioOptions {
  /** The effects volume to begin with. Default 1. */
  effects?: number;
  create?: () => AudioContext;
  win?: EventTarget;
  doc?: Pick<Document, "hidden"> & EventTarget;
}

const UNLOCKS = ["pointerdown", "pointerup", "keydown"] as const;
/** A start that takes longer than this (ms) is waiting for another click: ready() gives up on it. */
const START_WAIT = 500;

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const shown = (v: unknown) => (typeof v === "string" ? `"${v}"` : v === null ? "null" : typeof v === "number" ? String(v) : typeof v);

export function createGameAudio(opts: GameAudioOptions = {}): GameAudio {
  const create = opts.create ?? (typeof AudioContext === "undefined" ? null : () => new AudioContext());
  const win = opts.win ?? (typeof window === "undefined" ? undefined : window);
  const doc = opts.doc ?? (typeof document === "undefined" ? undefined : document);
  const volumes: Record<AudioChannel, number> = {
    effects: typeof opts.effects === "number" && Number.isFinite(opts.effects) ? clamp01(opts.effects) : 1,
    music: 1,
  };
  const running = new Set<() => void>();
  const changed = new Set<() => void>();
  let muted = false;
  let destroyed = false;
  let ctx: AudioContext | null = null;
  let buses: Record<AudioChannel, GainNode> | null = null;
  let starting: Promise<void> | null = null;
  /** The page was hidden while it ran, so it goes on once the page is back. */
  let paused = false;

  const level = (channel: AudioChannel) => (muted ? 0 : volumes[channel]);
  const tell = () => { for (const fn of [...changed]) fn(); };
  const apply = () => {
    if (ctx && buses) for (const c of AUDIO_CHANNELS) buses[c].gain.setTargetAtTime(level(c), ctx.currentTime, 0.02);
    tell();
  };
  const stopListening = () => { for (const type of UNLOCKS) win?.removeEventListener(type, unlock, { capture: true }); };
  const listen = () => { for (const type of UNLOCKS) win?.addEventListener(type, unlock, { capture: true, passive: true }); };
  const onState = () => {
    if (destroyed || !ctx) return;
    // Paused, or interrupted (iOS does that for a phone call): the next click or key can start it again.
    if (ctx.state !== "running") return listen();
    stopListening();
    for (const fn of [...running]) fn();
  };
  const makeBus = (c: AudioContext, channel: AudioChannel) => {
    const g = c.createGain();
    g.gain.value = level(channel);
    g.connect(c.destination);
    return g;
  };
  const context = () => {
    if (ctx || destroyed || !create) return ctx;
    try {
      ctx = create();
    } catch {
      return null; // the browser refuses another one
    }
    buses = { effects: makeBus(ctx, "effects"), music: makeBus(ctx, "music") };
    ctx.addEventListener("statechange", onState);
    if (ctx.state === "running") stopListening();
    return ctx;
  };
  const resume = (c: AudioContext) => {
    const p: Promise<void> = c.resume().catch(() => { /* not now */ }).then(() => { if (starting === p) starting = null; });
    starting = p;
  };
  const start = () => {
    const c = context();
    // Also from Safari's "interrupted", which the types may not know.
    if (c && c.state !== "running" && c.state !== "closed" && !doc?.hidden) resume(c);
  };
  function unlock() { start(); }
  const onVisibility = () => {
    if (!ctx || destroyed) return;
    if (doc?.hidden) {
      if (ctx.state !== "running") return;
      paused = true;
      void ctx.suspend().catch(() => {});
      tell();
    } else if (paused) {
      paused = false;
      resume(ctx);
      tell();
    }
  };
  listen();
  doc?.addEventListener("visibilitychange", onVisibility);

  return {
    context,
    bus: (channel) => (context() ? buses![channel] : null),
    async ready() {
      const c = context();
      if (!c) return false;
      if (c.state === "running") return true;
      // The click or key that asks for this sound may have come before anything listened for it.
      if (!starting && typeof navigator !== "undefined" && navigator.userActivation?.isActive) start();
      if (!starting) return false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([starting, new Promise<void>((done) => { timer = setTimeout(done, START_WAIT); })]);
      clearTimeout(timer);
      return !destroyed && (c.state as AudioContextState) === "running";
    },
    onRunning(fn) {
      running.add(fn);
      return () => { running.delete(fn); };
    },
    onChange(fn) {
      changed.add(fn);
      return () => { changed.delete(fn); };
    },
    setVolume(channel, volume) {
      if (!AUDIO_CHANNELS.includes(channel)) throw new Error(`Roguelike: setVolume(channel, volume) needs a channel, "effects" or "music" (got ${shown(channel)})`);
      if (typeof volume !== "number" || !Number.isFinite(volume)) throw new Error(`Roguelike: setVolume(channel, volume) needs a volume from 0 to 1 (got ${shown(volume)})`);
      volumes[channel] = clamp01(volume);
      apply();
    },
    setMuted(on) {
      if (typeof on !== "boolean") throw new Error(`Roguelike: setMuted(on) needs true or false (got ${shown(on)})`);
      muted = on;
      apply();
    },
    volume: (channel) => volumes[channel],
    get muted() { return muted; },
    get paused() { return paused; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopListening();
      doc?.removeEventListener("visibilitychange", onVisibility);
      running.clear();
      changed.clear();
      ctx?.removeEventListener("statechange", onState);
      void ctx?.close().catch(() => {});
      ctx = null;
      buses = null;
    },
  };
}
