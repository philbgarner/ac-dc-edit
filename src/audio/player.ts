/**
 * Plays sound effects through a GameAudio's effects channel: decoded once per file, with the pitch and filters of their
 * SfxDef. A file that can't be read or decoded (a URL on another site) plays through an <audio> element instead, plainly.
 */
import { pitchRate, SFX_DEFAULTS, type SfxDef } from "../model/sfx";
import type { GameAudio } from "./context";
import { startSfx } from "./sfx";

export interface SfxHandle {
  /** False when it couldn't be played, also because no click or key has started the audio yet. Stopped or skipped, it counts as played. */
  started: Promise<boolean>;
  /** Settles once it no longer plays, or never will. */
  ended: Promise<void>;
  /** Fade out over `fade` seconds (default 0.05) and stop. */
  stop(fade?: number): void;
  /** Change the volume and the filters it has while it plays. Another sound, pitch or set of filters needs a new play(). */
  set(def: SfxDef, gain: number): void;
}

export interface SfxPlayer {
  /** `gain` (default 1) comes on top of the sound's own volume. */
  play(def: SfxDef, opts?: { gain?: number; loop?: boolean }): SfxHandle;
  /** A sound with no settings: a broadcast's Sound, or playSfx(). */
  playFile(name: string): Promise<boolean>;
  stopAll(): void;
}

export interface SfxPlayerOptions {
  audio: GameAudio;
  /** The file, or null when it can't be read. */
  bytes: (name: string) => Promise<ArrayBuffer | null>;
  url: (name: string) => string;
  /** Something that changes when the file of that name does (the editor's files can). */
  version?: (name: string) => unknown;
  random?: () => number;
}

/** One-shots at once; the oldest makes room. */
export const MAX_SHOTS = 24;
/** Seconds in which the same sound, set the same, plays only once and at its loudest, so ten monsters stepping together aren't ten times as loud. */
const SAME_GAP = 0.03;
const FILTERS = ["lowpass", "highpass"] as const;
/** What makes two plays the same sound: everything but how loud it is. */
const sameKey = (d: SfxDef) => JSON.stringify([d.sound, d.pitch, d.vary, d.lowpass, d.highpass]);

export function createSfxPlayer({ audio, bytes, url, version, random = Math.random }: SfxPlayerOptions): SfxPlayer {
  const buffers = new Map<string, { version: unknown; buffer: Promise<AudioBuffer | null> }>();
  const lastStart = new Map<string, { time: number; loudness: number; stop: (fade?: number) => void }>();
  /** Stops everything that plays or is about to. */
  const active = new Set<(fade?: number) => void>();
  /** The one-shots that play, oldest first, and those in an <audio> element. */
  const shots: ((fade?: number) => void)[] = [];
  const elements: ((fade?: number) => void)[] = [];

  const makeRoom = (list: ((fade?: number) => void)[]) => { while (list.length >= MAX_SHOTS) list.shift()!(); };
  const drop = (list: unknown[], item: unknown) => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); };

  function bufferOf(ctx: AudioContext, name: string): Promise<AudioBuffer | null> {
    const v = version?.(name);
    const cached = buffers.get(name);
    if (cached && cached.version === v) return cached.buffer;
    const entry = { version: v, buffer: Promise.resolve<AudioBuffer | null>(null) };
    buffers.set(name, entry);
    const load = async () => {
      try {
        const file = await bytes(name);
        // A copy: decoding empties the buffer it is given.
        if (file) return await ctx.decodeAudioData(file.slice(0));
      } catch { /* not a file this browser can play */ }
      if (buffers.get(name) === entry) buffers.delete(name); // a fixed file can be tried again
      return null;
    };
    return (entry.buffer = load());
  }

  function play(first: SfxDef, { gain: firstGain = 1, loop = false }: { gain?: number; loop?: boolean } = {}): SfxHandle {
    let def = first;
    let gain = firstGain;
    let stopped = false;
    let halt: ((fade: number) => void) | null = null;
    let adjust: (() => void) | null = null;
    let end = () => {};
    const ended = new Promise<void>((resolve) => { end = resolve; });
    const loudness = () => (def.volume ?? 1) * gain;

    const stop = (fade = 0.05) => {
      if (stopped) return;
      stopped = true;
      active.delete(stop);
      halt?.(fade);
      end();
    };

    const run = async (): Promise<boolean> => {
      if (!(await audio.ready())) return stopped;
      const ctx = audio.context();
      const buffer = ctx && (await bufferOf(ctx, first.sound));
      const bus = audio.bus("effects");
      if (stopped) return true;
      if (!ctx || !bus) return false;
      if (!loop) {
        const key = sameKey(first);
        const last = lastStart.get(key);
        if (last && ctx.currentTime - last.time < SAME_GAP) {
          if (loudness() <= last.loudness) return true;
          last.stop(0.005); // this one is nearer
        }
        lastStart.set(key, { time: ctx.currentTime, loudness: loudness(), stop });
      }
      if (!buffer) {
        if (loop) return false;
        // It doesn't go through the bus, so it follows the volume, the mute and the hidden page by itself.
        const level = () => (audio.muted ? 0 : Math.min(1, loudness() * audio.volume("effects")));
        const el = startSfx(url(first.sound), level(), "");
        const off = audio.onChange(() => { el.setVolume(level()); el.pause(audio.paused); });
        const done = () => {
          off();
          active.delete(stop);
          drop(elements, stop);
          end();
        };
        adjust = () => el.setVolume(level());
        halt = () => { el.stop(); done(); };
        makeRoom(elements);
        elements.push(stop);
        void el.ended.then(done);
        const ok = await el.started;
        if (!ok) done();
        return ok;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      source.playbackRate.value = pitchRate(first, random);
      const filters = FILTERS.filter((type) => first[type] !== undefined).map((type) => {
        const node = ctx.createBiquadFilter();
        node.type = type;
        node.frequency.value = def[type] ?? SFX_DEFAULTS[type];
        return { type, node };
      });
      const out = ctx.createGain();
      out.gain.value = loudness();
      const chain: AudioNode[] = [source, ...filters.map((f) => f.node), out];
      chain.forEach((node, i) => node.connect(chain[i + 1] ?? bus));

      adjust = () => {
        out.gain.setTargetAtTime(loudness(), ctx.currentTime, 0.1);
        for (const { type, node } of filters) node.frequency.setTargetAtTime(def[type] ?? SFX_DEFAULTS[type], ctx.currentTime, 0.1);
      };
      halt = (fade) => {
        const now = ctx.currentTime;
        out.gain.cancelScheduledValues(now);
        out.gain.setValueAtTime(out.gain.value, now);
        out.gain.linearRampToValueAtTime(0, now + fade);
        source.stop(now + fade);
      };
      source.onended = () => {
        for (const node of chain) node.disconnect();
        active.delete(stop);
        end();
        drop(shots, stop);
      };
      if (!loop) {
        makeRoom(shots);
        shots.push(stop);
      }
      source.start();
      return true;
    };

    active.add(stop);
    const started = run().catch(() => false).then((ok) => {
      if (!halt) { // nothing came of it
        active.delete(stop);
        end();
      }
      return ok;
    });
    return {
      started,
      ended,
      stop,
      set(next, nextGain) {
        def = next;
        gain = nextGain;
        if (!stopped) adjust?.();
      },
    };
  }

  return {
    play,
    playFile: (name) => play({ sound: name.trim() }).started,
    stopAll() {
      for (const stop of [...active]) stop();
    },
  };
}
