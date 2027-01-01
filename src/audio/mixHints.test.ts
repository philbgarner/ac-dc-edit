import { expect, it } from "vitest";
import { HINT_RATE, mixHints, sketchSound, type SoundSketch } from "./mixHints";
import { layeredCue, liveCue } from "./testing/studioCue";

/** 4 s is two bars of the test piece. `on`: the share of each second that it sounds. */
const tone = (hz: number, level: number, { seconds = 4, on = 1 } = {}): SoundSketch =>
  sketchSound([Float32Array.from({ length: Math.round(seconds * HINT_RATE) }, (_, i) => ((i / HINT_RATE) % 1 < on ? level * Math.sin((2 * Math.PI * hz * i) / HINT_RATE) : 0))], seconds);
const sounds = (o: Record<string, SoundSketch>) => new Map(Object.entries(o).map(([n, s]) => [`${n}.ogg`, s]));
const piece = { cue: layeredCue(), battle: "s4" };
const quiet = { pad: tone(600, 0.1), a1: tone(700, 0.1), a2: tone(800, 0.1), a4: tone(900, 0.1) };

it("says nothing about layers that go together, nor about sounds it doesn't have", () => {
  expect(mixHints(piece, ["1", "2"], true, sounds(quiet))).toEqual([]);
  expect(mixHints(piece, ["1", "2"], true, new Map())).toEqual([]);
  // A bass and a tune, and two tunes of the same height: fine.
  expect(mixHints(piece, ["1", "2"], false, sounds({ ...quiet, a1: tone(60, 0.4), a2: tone(700, 0.4) }))).toEqual([]);
});

it("too loud together: from about 1 dB over, and says how much", () => {
  const loud = (level: number) => mixHints(piece, ["1", "2"], false, sounds({ ...quiet, a1: tone(500, level), a2: tone(500, level) }));
  expect(loud(0.45)).toEqual([]); // 0.9, and the pad only just goes over
  expect(loud(1)).toEqual([expect.stringMatching(/^Too loud together: up to 6\.\d dB/)]);
  expect(mixHints(piece, ["1"], true, sounds({ ...quiet, a1: tone(500, 0.9), a4: tone(500, 0.9) }))).toEqual([expect.stringMatching(/^Too loud together in a fight: up to 5\.\d dB/)]);
  // A stem's own volume counts.
  const soft = { cue: { ...piece.cue, stems: piece.cue.stems.map((s) => ({ ...s, volume: 0.3 })) } };
  expect(mixHints(soft, ["1", "2"], false, sounds({ ...quiet, a1: tone(500, 1), a2: tone(500, 1) }))).toEqual([]);
});

it("two basses: only when both hold on at the same time", () => {
  const bass = (o: Record<string, SoundSketch>, areas = ["1", "2"], battle = false) => mixHints(piece, areas, battle, sounds({ ...quiet, ...o }));
  expect(bass({ a1: tone(60, 0.3), a2: tone(80, 0.3) })).toEqual([expect.stringMatching(/^Two basses at once: area 1 and area 2/)]);
  expect(bass({ a1: tone(60, 0.3), a4: tone(80, 0.3) }, ["1"], true)).toEqual([expect.stringMatching(/area 1 and the fight/)]);
  expect(bass({ a1: tone(60, 0.3), a2: tone(80, 0.3, { on: 0.2 }) })).toEqual([]); // a kick drum
  expect(bass({ a1: tone(60, 0.4), a2: tone(80, 0.03) })).toEqual([]); // one far below the other
  expect(bass({ pad: tone(60, 0.3), a1: tone(80, 0.3) })).toEqual([]); // the composer hears that one in every area
});

it("a part that doesn't fit whole bars", () => {
  const at = (seconds: number, bars?: number) => {
    const cue = { ...piece.cue, stems: piece.cue.stems.map((s) => (s.id === "a1" && bars ? { ...s, bars } : s)) };
    return mixHints({ cue }, ["1", "2"], false, sounds({ ...quiet, a1: tone(700, 0.1, { seconds }) }));
  };
  expect(at(4.05)).toEqual([]); // an mp3
  expect([at(4.5), at(5.9, 2)]).toEqual([[], []]); // a tail
  expect(at(4, 3)).toEqual(["a1 is 2.00 s shorter than 3 bars, so it has a gap where it repeats."]);
  expect(at(1.7)).toEqual(["a1 is 0.30 s shorter than 1 bar, so it has a gap where it repeats."]);
});

it("a tail doesn't count as a part of the loop", () => {
  const cue = { ...piece.cue, stems: piece.cue.stems.map((s) => ({ ...s, bars: 1 })) };
  // Loud only after its one bar of 2 s.
  const late = (level: number) => ({ ...sketchSound([Float32Array.from({ length: 3 * HINT_RATE }, (_, i) => (i < 2 * HINT_RATE ? 0 : level))], 3) });
  expect(mixHints({ cue }, ["1", "2"], false, sounds({ ...quiet, a1: late(1), a2: late(1) }))).toEqual([]);
});

it("goes by the bars of an arrangement", () => {
  const cue = liveCue();
  // Two loud ones in one: too loud only when they share a bar.
  const mix = (bars: number[]) => ({ cue: { ...cue, stems: cue.stems.map((s) => (s.arrangement ? { ...s, arrangement: { bars: 2, tracks: [{ stem: "pad", volume: 1, bars: [0] }, { stem: "tune", volume: 1, bars }] } } : s)) } });
  const loud = sounds({ pad: tone(500, 0.9), tune: tone(500, 0.9), a1: tone(700, 0.1) });
  expect(mixHints(mix([1]), ["1", "2"], false, loud)).toEqual([]);
  expect(mixHints(mix([0]), ["1", "2"], false, loud)).toEqual([expect.stringMatching(/^Too loud together/)]);
});

it("a loop cut out of a recording is judged by its own part", () => {
  // A recording that is a loud bass for 4 s, then quiet and high for 4 s.
  const samples = Float32Array.from({ length: 8 * HINT_RATE }, (_, i) => (i < 4 * HINT_RATE ? Math.sin((2 * Math.PI * 60 * i) / HINT_RATE) : 0.1 * Math.sin((2 * Math.PI * 700 * i) / HINT_RATE)));
  const song = sketchSound([samples], 8);
  const at = (from: number) => mixHints({ cue: { ...piece.cue, stems: piece.cue.stems.map((s) => (s.id === "a1" || s.id === "a2" ? { ...s, assetId: "song.ogg", from, bars: 2 } : s)) } }, ["1", "2"], false, sounds({ ...quiet, song }));
  expect(at(0)).toEqual([expect.stringMatching(/^Too loud together/), expect.stringMatching(/^Two basses at once/)]);
  expect(at(4)).toEqual([]);
  // 1 s is missing at its end.
  expect(at(5)).toEqual([expect.stringMatching(/^a1 is 1\.00 s shorter than 2 bars/), expect.stringMatching(/^a2 is 1\.00 s shorter/)]);
});
