/** Test only: pieces shaped like those of undersong's studio, with the areas "1" to "4". */
import type { Cue, MixState } from "undersong";

const AREAS = ["1", "2", "3", "4"];
const rules = (fade: number) => AREAS.map((n) => ({ id: `r${n}`, on: "enter", off: "leave", target: n, state: `s${n}`, quantize: "bar" as const, fade }));

/** One loop with a layer per area. A bar is 2 s. */
export function layeredCue(id = "cue-1", over: Partial<Cue> = {}): Cue {
  const layers = AREAS.map((n) => `a${n}`);
  const states: MixState[] = [
    { id: "base", name: "Base", mix: { pad: 1, ...Object.fromEntries(layers.map((l) => [l, 0])) } },
    ...AREAS.map((n) => ({ id: `s${n}`, name: `Area ${n}`, mix: { [`a${n}`]: 1 } })),
  ];
  return {
    id, name: "My music", bpm: 120, beatsPerBar: 4, bars: 2,
    stems: ["pad", ...layers].map((s) => ({ id: s, name: s, assetId: `${s}.ogg`, volume: 1 })),
    states, initial: "base", rules: rules(0.5), ...over,
  };
}

/** A loop of its own per area. */
export function loopCue(id = "cue-2"): Cue {
  const names = ["base", ...AREAS];
  return {
    id, name: "Loops", bpm: 120, beatsPerBar: 4, bars: 2,
    stems: names.map((n) => ({ id: `l${n}`, name: n, assetId: `loop${n}.ogg`, volume: 1, section: `x${n}` })),
    sections: names.map((n) => ({ id: `x${n}`, name: n, bars: 2 })),
    states: names.map((n) => ({ id: n === "base" ? n : `s${n}`, name: n, mix: { [`l${n}`]: 1 }, section: `x${n}` })),
    initial: "base", rules: rules(0.02),
  };
}

/** An arrangement of the pad (bar 1 of 2) and of layer "a1", which is heard in it only in area 1. Nothing else plays "tune" and "a1". */
export function liveCue(id = "cue-3"): Cue {
  const stems = ["pad", "a1", "tune"].map((s) => ({ id: s, name: s, assetId: `${s}.ogg`, volume: 1 }));
  return {
    id, name: "Live", bpm: 120, beatsPerBar: 4, bars: 2,
    stems: [...stems, { id: "mix", name: "Mix", volume: 1, arrangement: { bars: 2, tracks: [{ stem: "pad", volume: 0.5, bars: [0] }, { stem: "a1", volume: 0.5, bars: [0, 1], states: ["s1"] }] } }],
    states: [{ id: "base", name: "Base", mix: { mix: 1 } }, ...AREAS.map((n) => ({ id: `s${n}`, name: `Area ${n}`, mix: (n === "1" ? { a1: 1 } : {}) as MixState["mix"] }))],
    initial: "base", rules: rules(0.5),
  };
}
