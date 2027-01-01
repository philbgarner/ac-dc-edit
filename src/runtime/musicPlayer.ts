/**
 * Plays the project's music with undersong: one piece at a time, in the state the session's `music` event asks for.
 *
 * The engine holds every music area the party is in, and the fight, and mixes them: layers add up, and of whole loops
 * the last one entered plays, or the fight's. A new one is always sent before an old one ends, so that both land on the
 * same bar with nothing in between. engine.reset() isn't used: it drops to the first state at once.
 */
import { createEngine, type Engine } from "undersong";
import { createMuffle } from "../audio/muffle";
import { hasLatch, heldOf, MUSIC_EVENTS, pickedCue, playableCue, stemSounds, type MusicCue } from "../model/music";

/** Seconds from one piece to another, or to silence. */
export const MUSIC_FADE = 2;

/** `stems`: what plays of the piece, null or absent = all of it. `areas`: all the party is in, the last one entered first. */
export interface MusicTarget { cue: string | null; stems?: readonly string[] | null; areas: readonly string[]; battle: boolean; restarted?: boolean }

export interface MusicPlayerOptions {
  context: AudioContext;
  /** The music channel: volume and mute are its business. */
  output: AudioNode;
  cue(id: string): MusicCue | undefined;
  /** A sound's bytes by its name; rejects when there is none. */
  bytes(name: string): Promise<ArrayBuffer>;
  /** A sound that couldn't be loaded; once per name. */
  onMissing?(name: string): void;
  /** For tests. */
  createEngine?: typeof createEngine;
}

export interface MusicPlayer {
  play(target: MusicTarget): void;
  /** The camera is under water, which muffles whatever plays. */
  setUnder(on: boolean): void;
  stop(): void;
  dispose(): void;
}

/** What the engine holds. `areas`: the oldest first. */
interface Held { areas: string[]; battle: boolean }

/** The events that take the engine from one to the other: what begins first, then what ends, then what comes to lie on top. */
export function musicEvents(from: Held, to: Held): [event: string, id: string][] {
  const { enter, leave, battle, battleEnd } = MUSIC_EVENTS;
  const added = to.areas.filter((a) => !from.areas.includes(a));
  const order = [...from.areas.filter((a) => to.areas.includes(a)), ...added];
  // The engine puts the last one entered on top. Those that lie wrong are entered again; the rest isn't touched.
  let right = 0;
  for (const a of order) if (a === to.areas[right]) right++;
  return [
    ...(to.battle && !from.battle ? [[battle, ""] as [string, string]] : []),
    ...added.map((a): [string, string] => [enter, a]),
    ...from.areas.filter((a) => !to.areas.includes(a)).map((a): [string, string] => [leave, a]),
    ...to.areas.slice(right).flatMap((a): [string, string][] => [[leave, a], [enter, a]]),
    ...(from.battle && !to.battle ? [[battleEnd, ""] as [string, string]] : []),
  ];
}

/** A piece that plays, or that waits for the context to run. */
interface Deck {
  id: string;
  /** What plays of the piece. */
  stems: string;
  sounds: string[];
  engine: Engine;
  gain: GainNode;
  /** It has a state that can't be ended. */
  latch: boolean;
  piece: MusicCue;
  held: Held;
  started: boolean;
  /** When it began to fade in; null = it started at full volume. */
  fadeIn: number | null;
}

export function createMusicPlayer(options: MusicPlayerOptions): MusicPlayer {
  const { context } = options;
  const muffle = createMuffle(context, options.output);
  const makeEngine = options.createEngine ?? createEngine;
  const buffers = new Map<string, Promise<AudioBuffer>>();
  const reported = new Set<string>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const leaving = new Set<Deck>();
  let wanted: MusicTarget = { cue: null, areas: [], battle: false };
  let deck: Deck | null = null;
  let loading: { id: string; stems: string; sounds: string[] } | null = null;
  let disposed = false;

  function buffer(name: string): Promise<AudioBuffer> {
    let b = buffers.get(name);
    if (!b) {
      b = (async () => context.decodeAudioData(await options.bytes(name)))();
      buffers.set(name, b);
    }
    return b;
  }

  /** The decoded sound; null, and out of the cache, when it can't be had. */
  async function load(name: string): Promise<AudioBuffer | null> {
    const b = buffer(name);
    try {
      return await b;
    } catch {
      if (buffers.get(name) === b) buffers.delete(name);
      if (!disposed && !reported.has(name)) {
        reported.add(name);
        options.onMissing?.(name);
      }
      return null;
    }
  }

  /** Forget the sounds that neither the piece that plays nor the one that loads needs. */
  function dropBuffers() {
    const used = new Set([...(deck?.sounds ?? []), ...(loading?.sounds ?? [])]);
    for (const name of [...buffers.keys()]) if (!used.has(name)) buffers.delete(name);
  }

  function follow(d: Deck, target: MusicTarget) {
    const { areas, battle } = heldOf(d.piece, target);
    const next: Held = { areas: areas.reverse(), battle };
    for (const [event, id] of musicEvents(d.held, next)) d.engine.send(event, id);
    d.held = next;
  }

  function drop(d: Deck) {
    leaving.delete(d);
    d.engine.dispose();
    d.gain.disconnect();
  }

  function fadeOut(d: Deck) {
    if (!d.started) return drop(d); // never heard
    const now = context.currentTime, end = now + MUSIC_FADE;
    const from = d.fadeIn === null ? 1 : Math.min(1, (now - d.fadeIn) / MUSIC_FADE);
    d.gain.gain.cancelScheduledValues(now);
    d.gain.gain.setValueAtTime(from, now);
    d.gain.gain.linearRampToValueAtTime(0, end);
    leaving.add(d);
    // By the context's clock, which stands still while the tab is hidden.
    const check = () => {
      const left = end - context.currentTime;
      if (left <= 0) return drop(d);
      const t = setTimeout(() => { timers.delete(t); check(); }, Math.max(100, left * 1000));
      timers.add(t);
    };
    check();
  }

  /** engine.start() would resume the context by itself, which is for a click or key to do. */
  function begin() {
    if (!deck || deck.started || context.state !== "running") return;
    deck.started = true;
    deck.engine.start();
  }

  function silence() {
    loading = null;
    const old = deck;
    deck = null;
    if (old) fadeOut(old);
    dropBuffers();
  }

  /** Take other stems of the piece that plays. It goes on where it is, so the beat is kept. */
  function repick(d: Deck, piece: MusicCue, stems: string, loaded: readonly (readonly [string, AudioBuffer | null])[]) {
    const cue = playableCue(piece);
    const known = new Set(d.sounds);
    // Decoded already, so the engine has it before the next sound: no need to wait.
    for (const [name, b] of loaded) if (b && !known.has(name)) void d.engine.setAudio(name, b).catch(() => {});
    d.engine.setCue(cue);
    Object.assign(d, { piece, stems, latch: hasLatch(cue), sounds: stemSounds(piece) });
    loading = null;
    follow(d, wanted);
    for (const name of known) if (!d.sounds.includes(name)) d.engine.removeAudio(name);
    dropBuffers();
  }

  async function open(piece: MusicCue, stems: string, carryOn: Deck | null) {
    const job = { id: piece.cue.id, stems, sounds: stemSounds(piece) };
    loading = job;
    const latest = () => !disposed && loading === job;
    const loaded = await Promise.all(job.sounds.map(async (name) => [name, await load(name)] as const));
    if (!latest()) return;
    if (carryOn && deck === carryOn) return repick(carryOn, piece, stems, loaded);
    if (!loaded.some(([, b]) => b)) return silence();
    const cue = playableCue(piece);
    const gain = context.createGain();
    gain.connect(muffle.input);
    const next: Deck = { id: job.id, stems, sounds: job.sounds, piece, latch: hasLatch(cue), held: { areas: [], battle: false }, engine: makeEngine({ context, destination: gain }), gain, started: false, fadeIn: null };
    try {
      next.engine.setCue(cue);
      await Promise.all(loaded.map(([name, b]) => b && next.engine.setAudio(name, b)));
    } catch (e) {
      drop(next);
      if (latest()) silence();
      throw e;
    }
    if (!latest()) return drop(next);
    loading = null;
    const old = deck;
    deck = next;
    follow(next, wanted);
    if (old?.started) {
      next.fadeIn = context.currentTime;
      gain.gain.setValueAtTime(0, next.fadeIn);
      gain.gain.linearRampToValueAtTime(1, next.fadeIn + MUSIC_FADE);
    }
    if (old) fadeOut(old);
    dropBuffers();
    begin();
  }

  context.addEventListener("statechange", begin);

  function play(target: MusicTarget) {
    if (disposed) return;
    wanted = { ...target };
    const whole = target.cue === null ? undefined : options.cue(target.cue);
    if (!whole) return silence();
    const stems = JSON.stringify(target.stems?.length ? target.stems : null);
    // It uses `wanted` when it is ready. First, as a fresh copy of the piece that plays may be on its way.
    if (loading?.id === target.cue && loading.stems === stems) return;
    const carryOn = deck?.id === target.cue && !(target.restarted && deck.latch) ? deck : null;
    if (carryOn?.stems === stems) {
      loading = null;
      dropBuffers();
      return follow(carryOn, target);
    }
    open(pickedCue(whole, target.stems), stems, carryOn).catch((e: unknown) => console.warn("Roguelike: couldn't play the music", e));
  }

  return {
    play,
    setUnder: (on) => muffle.set(on),
    stop: () => play({ cue: null, areas: [], battle: false }),
    dispose() {
      if (disposed) return;
      disposed = true;
      loading = null;
      context.removeEventListener("statechange", begin);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const d of [...leaving, ...(deck ? [deck] : [])]) drop(d);
      deck = null;
      muffle.dispose();
      buffers.clear();
    },
  };
}
