/**
 * What music sounds like to someone under water: a low-pass takes the highs away, and the lows stay. It slides there and
 * back, as a jump would click.
 */

/** What is above this (Hz) fades away under water, by 24 dB an octave. */
export const MUFFLE_HZ = 500;
/** Seconds for most of the way: down at once with the splash, up a little slower as the water runs out of the ears. */
export const MUFFLE_DOWN = 0.12, MUFFLE_UP = 0.25;
/** The resonance (dB) of two filters in a row that make one steep one without a peak. */
const STEEP = [-5.33, 2.32];

export interface Muffle {
  /** Connect the sound to this. */
  input: AudioNode;
  set(on: boolean): void;
  dispose(): void;
}

export function createMuffle(context: AudioContext, output: AudioNode): Muffle {
  // Open at the highest frequency there is, where a low-pass takes nothing away.
  const top = context.sampleRate / 2;
  const filters = STEEP.map((q) => {
    const f = context.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = top;
    f.Q.value = q;
    return f;
  });
  filters[0].connect(filters[1]);
  filters[1].connect(output);
  let muffled = false;
  return {
    input: filters[0],
    set(on) {
      if (on === muffled) return;
      muffled = on;
      // By cents, so that every octave takes as long. It starts from where it is, also halfway through the last slide.
      for (const f of filters) f.detune.setTargetAtTime(on ? 1200 * Math.log2(MUFFLE_HZ / top) : 0, context.currentTime, on ? MUFFLE_DOWN : MUFFLE_UP);
    },
    dispose() { for (const f of filters) f.disconnect(); },
  };
}
