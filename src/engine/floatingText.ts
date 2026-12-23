/**
 * Floating damage / healing numbers, the pure parts (no React, no atomic-core): turning text into
 * `ascii/NNN` glyph names, laying the glyphs out, the rise-and-fade curve, and the queue that
 * staggers several numbers on one target. liveLevel's floating-text driver draws them.
 *
 * Text is never executed or interpreted: host text only ever becomes names looked up in a fixed
 * table (CP437), unknown characters are dropped, and the length is capped.
 */
import { ASCII_CODES, CP437_CHARS, asciiName } from "./asciiGlyphs";

/** How long a number lives (ms), from its start to fully faded. */
export const FLOAT_MS = 900;
/** How far a number rises over its life, in cells. */
export const FLOAT_RISE_CELLS = 0.6;
/** A number on a target that already has one waiting starts this long after the previous start (ms). */
export const STAGGER_MS = 150;
/** Fraction of the life a number stays fully opaque; it then fades linearly to 0. */
export const FADE_START = 0.3;
/** The most characters (spaces included) one number shows. */
export const MAX_TEXT_CHARS = 12;

/** Character → `ascii/NNN` name, for the characters CP437 has a glyph for. A Map: host text is a key here. */
const GLYPH_OF = new Map<string, string>();
for (const code of ASCII_CODES) {
  const ch = CP437_CHARS[code];
  if (ch !== undefined && !GLYPH_OF.has(ch)) GLYPH_OF.set(ch, asciiName(code));
}

/**
 * `text` as one slot per character: a glyph name, or null for a space (an advance with no sprite).
 * Anything that isn't a string gives []; characters with no glyph are dropped; leading and trailing
 * spaces are trimmed and runs of spaces collapse to one; at most MAX_TEXT_CHARS slots are kept.
 */
export function glyphSlots(text: unknown): (string | null)[] {
  if (typeof text !== "string") return [];
  const out: (string | null)[] = [];
  for (const ch of text) {
    if (out.length >= MAX_TEXT_CHARS) break;
    if (ch === " ") {
      if (out.length && out[out.length - 1] !== null) out.push(null);
      continue;
    }
    const name = GLYPH_OF.get(ch);
    if (name !== undefined) out.push(name);
  }
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}

/** The glyph names of `text` (see glyphSlots; spaces have no name and are left out). */
export const glyphNames = (text: unknown): string[] => glyphSlots(text).filter((s): s is string => s !== null);

/** Centred horizontal offsets (cells) of `count` glyphs, `advance` cells apart: the middle of the text is at 0. */
export function layout(count: number, advance: number): number[] {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * advance);
}

/** Where a number is `elapsedMs` after its start: height risen (cells), opacity 0..1, and whether it has finished. */
export interface FloatProgress {
  rise: number;
  alpha: number;
  done: boolean;
}

export function progressAt(elapsedMs: number): FloatProgress {
  const e = Number.isFinite(elapsedMs) ? elapsedMs : 0;
  const t = Math.min(1, Math.max(0, e / FLOAT_MS));
  const rise = FLOAT_RISE_CELLS * (1 - (1 - t) * (1 - t));
  const alpha = t <= FADE_START ? 1 : Math.max(0, 1 - (t - FADE_START) / (1 - FADE_START));
  return { rise, alpha, done: e >= FLOAT_MS };
}

/**
 * Per-target queue of number start times. `schedule(id, now)` returns when a number for `id`
 * should start: now, or STAGGER_MS after the previous one for that target if that is later.
 * Targets are keyed in a Map (ids come from the host and the document); finished entries are
 * forgotten on the next call.
 */
export interface StaggerQueue {
  schedule(id: string, now: number): number;
  clear(): void;
  readonly size: number;
}

export function createStaggerQueue(): StaggerQueue {
  const lastStart = new Map<string, number>();
  return {
    schedule(id, now) {
      for (const [k, s] of lastStart) if (s + FLOAT_MS <= now) lastStart.delete(k);
      const prev = lastStart.get(id);
      const start = prev === undefined ? now : Math.max(now, prev + STAGGER_MS);
      lastStart.set(id, start);
      return start;
    },
    clear: () => lastStart.clear(),
    get size() { return lastStart.size; },
  };
}
