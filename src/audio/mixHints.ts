/**
 * What may go wrong when a piece's layers are heard together: too loud, two basses at once, a part that doesn't fit the
 * bars. Hints for the Dungeon window, which should rather miss something than cry wolf. Pure: samples in, text out.
 */
import { barSeconds, fitLength, type Grid } from "undersong";
import { heardParts, heardStems, type MusicCue } from "../model/music";

/** Samples a second that a sound is looked at in. Enough for its peaks and its bass. */
export const HINT_RATE = 22050;
/** Seconds of sound that count as one moment. */
const MOMENT = 0.1;
/** Over full volume by this (1 dB), for this share of the time, is worth a hint. */
const OVER = 1.12, OVER_SHARE = 0.02;
/** Bass is what is below this, in Hz. */
const BASS_HZ = 150;
/** Two basses: both at least this loud (-30 dB) and within 9 dB of each other, for half of the time that either sounds. */
const BASS_LEVEL = 10 ** (-30 / 20), BASS_RATIO = 10 ** (-9 / 20), BASS_SHARE = 0.5;
/** Seconds that a part may miss whole bars by: mp3 files are always off by a little. */
const OFF_BY = 0.1;

/** A sound, made small enough to compare. */
export interface SoundSketch {
  /** Its real length in seconds. */
  duration: number;
  /** One channel at HINT_RATE. */
  samples: Float32Array;
  /** The mean square of its bass, per moment. */
  bass: Float32Array;
}

export function sketchSound(channels: readonly Float32Array[], duration: number): SoundSketch {
  const length = channels[0]?.length ?? 0;
  const samples = new Float32Array(length);
  for (const channel of channels) for (let i = 0; i < length; i++) samples[i] += channel[i] / channels.length;
  // Four one-pole low-passes in a row, or a loud note well above it would pass for a bass.
  const k = 1 - Math.exp((-2 * Math.PI * BASS_HZ) / HINT_RATE);
  const step = Math.round(MOMENT * HINT_RATE);
  const bass = new Float32Array(Math.ceil(length / step));
  let a = 0, b = 0, c = 0, d = 0;
  for (let i = 0; i < length; i++) {
    a += k * (samples[i] - a);
    b += k * (a - b);
    c += k * (b - c);
    d += k * (c - d);
    bass[Math.floor(i / step)] += (d * d) / step;
  }
  return { duration, samples, bass };
}

/** The sound from `from` seconds on, for a loop that is cut out of a recording. Measured anew, or bass before the cut would ring on in it. */
const sketchFrom = ({ duration, samples }: SoundSketch, from: number): SoundSketch =>
  sketchSound([samples.subarray(Math.round(from * HINT_RATE))], Math.max(0, duration - from));

/** `bars`: those it is heard in, out of `of`, in an arrangement. */
interface Part { sketch: SoundSketch; volume: number; /** The length of its loop in bars, if the piece says it. */ own?: number; bars?: readonly number[]; of?: number }

/** The length of a part's loop. The tail that its file has after it is left out here. */
const ownSeconds = (grid: Grid, { sketch, own }: Part) => fitLength(grid, sketch.duration, own).seconds;

/** `length` steps of a part that repeats every `loop` steps, silent where its file is shorter. */
const at = (data: Float32Array, i: number, loop: number) => data[i % loop] ?? 0;

/** Seconds until a part repeats: its sound, or the arrangement it is in. */
const loopSeconds = (grid: Grid, p: Part) => (p.of ? p.of * barSeconds(grid) : ownSeconds(grid, p));

/** Is a part heard at step `i`, of which there are `rate` a second? */
function heardAt(grid: Grid, { bars, of }: Part, rate: number): (i: number) => boolean {
  if (!bars || !of || bars.length >= of) return () => true;
  const on = new Set(bars), bar = barSeconds(grid) * rate;
  return (i) => on.has(Math.floor(i / bar + 1e-6) % of);
}

/** How far these go over full volume together, in dB; 0 = not enough to hear. */
export function tooLoud(grid: Grid, parts: readonly Part[]): number {
  const step = Math.round(MOMENT * HINT_RATE);
  const loops = parts.map((p) => Math.round(ownSeconds(grid, p) * HINT_RATE));
  const length = Math.max(0, ...parts.map((p) => Math.round(loopSeconds(grid, p) * HINT_RATE)));
  const mix = new Float32Array(length);
  parts.forEach((part, n) => {
    const { sketch, volume } = part, heard = heardAt(grid, part, HINT_RATE);
    for (let i = 0; i < length; i++) if (heard(i)) mix[i] += at(sketch.samples, i, loops[n]) * volume;
  });
  let peak = 0, over = 0, moments = 0;
  for (let from = 0; from < length; from += step, moments++) {
    let most = 0;
    for (let i = from; i < Math.min(length, from + step); i++) most = Math.max(most, Math.abs(mix[i]));
    if (most > OVER) over++;
    peak = Math.max(peak, most);
  }
  return over > 0 && over / moments >= OVER_SHARE ? 20 * Math.log10(peak) : 0;
}

/** Do these two layers both hold a bass, at the same time? */
export function bassesClash(grid: Grid, a: readonly Part[], b: readonly Part[]): boolean {
  const loopOf = (p: Part) => Math.max(1, Math.round(ownSeconds(grid, p) / MOMENT));
  const length = Math.max(0, ...[...a, ...b].map((p) => Math.round(loopSeconds(grid, p) / MOMENT)));
  const levels = (parts: readonly Part[]) => {
    const loops = parts.map(loopOf), heard = parts.map((p) => heardAt(grid, p, 1 / MOMENT));
    return Array.from({ length }, (_, i) => Math.sqrt(parts.reduce((sum, p, n) => sum + (heard[n](i) ? at(p.sketch.bass, i, loops[n]) * p.volume ** 2 : 0), 0)));
  };
  const [one, two] = [levels(a), levels(b)];
  let either = 0, both = 0;
  for (let i = 0; i < length; i++) {
    const [low, high] = one[i] < two[i] ? [one[i], two[i]] : [two[i], one[i]];
    if (high >= BASS_LEVEL) either++;
    if (low >= BASS_LEVEL && low >= high * BASS_RATIO) both++;
  }
  return either > 0 && both / either >= BASS_SHARE;
}

/** The hints for these areas together, and with the fight when `battle`. A sound without a sketch is left out. */
export function mixHints(piece: MusicCue, areas: readonly string[], battle: boolean, sketches: ReadonlyMap<string, SoundSketch>): string[] {
  const { cue } = piece;
  const cut = new Map<string, SoundSketch>();
  const sketchOf = (id: string) => {
    const stem = cue.stems.find((s) => s.id === id), sketch = sketches.get(stem?.assetId ?? "");
    if (!sketch || !stem?.from) return sketch;
    const own = cut.get(id) ?? sketchFrom(sketch, stem.from);
    cut.set(id, own);
    return own;
  };
  const all = heardParts(piece, { areas, battle }).concat(heardParts(piece, { areas, battle: false }));
  const partsOf = (stems: ReadonlyMap<string, number>) => [...stems].flatMap(([id, volume]): Part[] => {
    const sketch = sketchOf(id), own = cue.stems.find((s) => s.id === id)?.bars, part = all.find((p) => p.stem === id);
    return sketch ? [{ sketch, volume, ...(own ? { own } : {}), ...(part?.bars ? { bars: part.bars, of: part.of } : {}) }] : [];
  });
  const out: string[] = [];
  const base = heardStems(piece, { areas: [], battle: false });
  const alone = heardStems(piece, { areas, battle: false });
  const fight = battle ? heardStems(piece, { areas, battle: true }) : alone;

  const over = areas.length > 1 ? tooLoud(cue, partsOf(alone)) : 0;
  const loud = (dB: number) => `up to ${dB.toFixed(1)} dB over full volume, which distorts. Turn stems down in the studio.`;
  if (over) out.push(`Too loud together: ${loud(over)}`);
  else if (battle) {
    const inFight = tooLoud(cue, partsOf(fight));
    if (inFight) out.push(`Too loud together in a fight: ${loud(inFight)}`);
  }

  // What each adds of its own, and still sounds in the whole mix.
  const layer = (name: string, own: ReadonlyMap<string, number>, mix: ReadonlyMap<string, number>) => ({ name, stems: new Map([...mix].filter(([id]) => own.has(id) && !base.has(id))) });
  const layers = [
    ...areas.map((a) => layer(`area ${a}`, heardStems(piece, { areas: [a], battle: false }), fight)),
    ...(battle ? [layer("the fight", heardStems(piece, { areas: [], battle: true }), fight)] : []),
  ];
  layers.forEach((a, i) => layers.slice(i + 1).forEach((b) => {
    const apart = (x: typeof a, y: typeof a) => partsOf(new Map([...x.stems].filter(([id]) => !y.stems.has(id))));
    if (bassesClash(cue, apart(a, b), apart(b, a))) out.push(`Two basses at once: ${a.name} and ${b.name} are both strong below ${BASS_HZ} Hz, which can sound muddy.`);
  }));

  for (const s of cue.stems) {
    const sketch = fight.has(s.id) || alone.has(s.id) ? sketchOf(s.id) : undefined;
    if (!sketch) continue;
    // What is longer has a tail, which rings on over the start.
    const { bars, offBy } = fitLength(cue, sketch.duration, s.bars);
    if (offBy < -OFF_BY) out.push(`${s.name} is ${(-offBy).toFixed(2)} s shorter than ${bars} bar${bars === 1 ? "" : "s"}, so it has a gap where it repeats.`);
  }
  return out;
}
