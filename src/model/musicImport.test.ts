import { packProject, parseProject, serializeProject, unpackProject, type Project } from "undersong";
import { describe, expect, it } from "vitest";
import { layeredCue } from "../audio/testing/studioCue";
import { normaliseMusic, stemSounds, type MusicCue } from "./music";
import { planMusicImport, type MusicImport } from "./musicImport";
import { MAX_SOUND_BYTES, MAX_SOUNDS, soundBytes, soundDataUrl, type SoundDef } from "./sound";

/** What the studio saves: asset ids that aren't the file names, and always the same cue id and name. */
function studio(over: Partial<Project> = {}): Project {
  const cue = layeredCue("my-music");
  return {
    assets: cue.stems.map((s) => ({ id: `asset-${s.id}`, file: s.assetId! })),
    cues: [{ ...cue, stems: cue.stems.map((s) => ({ ...s, assetId: `asset-${s.id}` })) }], ...over,
  };
}
const audioOf = (p: Project, first = 1) => new Map(p.assets.map((a, i) => [a.id, new Uint8Array([first, i])]));
let n = 0;
const have = (sounds: SoundDef[] = [], over: { uses?: string[]; replace?: MusicCue } = {}) => ({ sounds, uses: [], newId: () => `cue-${++n}`, ...over });
const def = (name: string, ...bytes: number[]): SoundDef => ({ name, data: soundDataUrl(name, new Uint8Array(bytes)) });
const done = (r: ReturnType<typeof planMusicImport>): MusicImport => {
  if (!r.ok) throw new Error(r.problems.join());
  return r;
};
const FILES = ["pad.ogg", "a1.ogg", "a2.ogg", "a3.ogg", "a4.ogg"];

describe("importing with audio", () => {
  it("reads a studio zip: the sounds, the stems by sound name, a fresh id, the credits", async () => {
    const file = studio({ credits: "By Ann" });
    const blobs = new Map([...audioOf(file)].map(([id, b]) => [id, new Blob([b as Uint8Array<ArrayBuffer>])]));
    const { project, audio } = await unpackProject(await packProject(file, blobs));
    const bytes = new Map<string, Uint8Array>();
    for (const [id, b] of audio) bytes.set(id, new Uint8Array(await b.arrayBuffer()));
    const r = done(planMusicImport(project, bytes, have([def("hi.ogg", 9)])));
    expect(r.sounds.map((s) => s.name)).toEqual(["hi.ogg", ...FILES]);
    expect([...soundBytes(r.sounds[1].data)]).toEqual([1, 0]);
    expect(r.cues[0].cue.id).toMatch(/^cue-/);
    expect(r.cues[0]).toMatchObject({ credits: "By Ann", cue: { name: "My music" } });
    expect(stemSounds(r.cues[0])).toEqual(FILES);
    expect(r.missing).toEqual([]);
  });
  it("loops cut out of one recording share its sound, and stay cut when they are saved", () => {
    const file = studio();
    const [cue] = file.cues;
    const from: Record<string, number> = { a1: 2.5, a2: 6.5 };
    const stems = cue.stems.map((s) => (from[s.id] ? { ...s, assetId: "asset-pad", from: from[s.id], bars: 2 } : s));
    const cut = { ...file, cues: [{ ...cue, stems }] };
    const r = done(planMusicImport(cut, audioOf(cut), have()));
    expect(stemSounds(r.cues[0])).toEqual(["pad.ogg", "a3.ogg", "a4.ogg"]);
    const saved = normaliseMusic(JSON.parse(JSON.stringify({ cues: r.cues })))!.cues[0].cue.stems;
    expect(saved.map((s) => [s.assetId, s.from, s.bars]).slice(0, 3)).toEqual([["pad.ogg", undefined, undefined], ["pad.ogg", 2.5, 2], ["pad.ogg", 6.5, 2]]);
  });

  it("a second file called My music gets an id of its own; the same audio isn't stored twice", () => {
    const file = studio();
    const first = done(planMusicImport(file, audioOf(file), have()));
    const second = done(planMusicImport(file, audioOf(file), have(first.sounds, { uses: stemSounds(first.cues[0]) })));
    expect(second.cues[0].cue.id).not.toBe(first.cues[0].cue.id);
    expect(second.sounds).toEqual(first.sounds);
  });
  it("a file named like a voice gets a number", () => {
    const file = studio();
    const voice = def("a1.ogg", 7, 7);
    const r = done(planMusicImport(file, audioOf(file), have([voice], { uses: ["a1.ogg"] })));
    expect(r.sounds[0]).toEqual(voice);
    expect(stemSounds(r.cues[0])).toEqual(["pad.ogg", "a1-2.ogg", "a2.ogg", "a3.ogg", "a4.ogg"]);
  });
});

describe("replacing", () => {
  const file = studio({ credits: "Old" });
  const old = done(planMusicImport(file, audioOf(file), have()));
  const replace: MusicCue = { ...old.cues[0], battle: "s4", battleAlone: true };
  const uses = stemSounds(replace);

  it("writes over its own sounds only, and keeps the id, the battle music and the credits", () => {
    const r = done(planMusicImport(studio(), audioOf(file, 2), have(old.sounds, { uses: [...uses, "a1.ogg"], replace })));
    expect(r.cues[0]).toMatchObject({ credits: "Old", battle: "s4", battleAlone: true, cue: { id: replace.cue.id } });
    expect(stemSounds(r.cues[0])).toEqual(["pad.ogg", "a1-2.ogg", "a2.ogg", "a3.ogg", "a4.ogg"]);
    const first = (name: string) => soundBytes(r.sounds.find((s) => s.name === name)!.data)[0];
    expect(["pad.ogg", "a1.ogg", "a1-2.ogg"].map(first)).toEqual([2, 1, 2]);
    expect(r.notes).toEqual([]);
  });
  it("says so when the battle state is gone", () => {
    const cue = layeredCue("x");
    const less = studio({ cues: [{ ...studio().cues[0], states: cue.states.slice(0, 4), rules: cue.rules.slice(0, 3) }] });
    const r = done(planMusicImport(less, audioOf(less), have(old.sounds, { uses, replace })));
    expect(r.cues[0]).not.toHaveProperty("battle");
    const both = done(planMusicImport(less, audioOf(less), have(old.sounds, { uses, replace: { ...old.cues[0], when: [{ area: "1", hp: 0.3 }, { area: "4", hp: 0.3 }] } })));
    expect(both.cues[0].when).toEqual([{ area: "1", hp: 0.3 }]);
    expect(both.notes).toEqual(["The new file has no area 4, so what it was on for is gone"]);
    expect(r.notes).toEqual(["Choose the battle music again: the new file has no such state"]);
  });
  it("refuses a file with more pieces", () => {
    const two = studio({ cues: [studio().cues[0], { ...studio().cues[0], id: "other" }] });
    expect(planMusicImport(two, audioOf(two), have(old.sounds, { uses, replace }))).toEqual({ ok: false, problems: ["The file has 2 pieces; import it as new instead"] });
    expect(done(planMusicImport(two, audioOf(two), have())).cues).toHaveLength(2);
  });
});

it("a .undersong.json matches the project's sounds, whatever their case, and lists the rest", () => {
  const file = parseProject(serializeProject(studio()));
  const r = done(planMusicImport(file, null, have([def("PAD.ogg", 1), def("a1.ogg", 1)])));
  expect(stemSounds(r.cues[0])).toEqual(["PAD.ogg", "a1.ogg", "a2.ogg", "a3.ogg", "a4.ogg"]);
  expect(r.missing).toEqual(["a2.ogg", "a3.ogg", "a4.ogg"]);
  expect(r.sounds).toHaveLength(2);
});

describe("refusals", () => {
  it("no music", () => {
    expect(planMusicImport({ assets: [], cues: [] }, new Map(), have())).toEqual({ ok: false, problems: ["The file has no music in it"] });
  });
  it("names every file it can't use, and leaves the sounds alone", () => {
    const file = studio();
    const assets = file.assets.map((a, i) => (i === 0 ? { ...a, file: "pad.aac" } : a));
    const audio = audioOf(file);
    audio.set("asset-a1", new Uint8Array());
    audio.set("asset-a2", new Uint8Array(MAX_SOUND_BYTES + 1));
    const sounds = [def("hi.ogg", 1)];
    expect(planMusicImport({ ...file, assets }, audio, have(sounds))).toEqual({ ok: false, problems: [
      "pad.aac isn't a kind of sound file the project can use; save it as OGG", "a1.ogg is empty", "a2.ogg is 4.1 MB; a sound can be 4 MB at most",
    ] });
    expect(sounds).toHaveLength(1);
  });
  it("too many sounds", () => {
    const full = Array.from({ length: MAX_SOUNDS - 4 }, (_, i) => ({ name: `s${i}.ogg`, data: "data:audio/ogg;base64,AQ==" }));
    const file = studio();
    expect(planMusicImport(file, audioOf(file), have(full))).toMatchObject({ ok: false });
    expect(planMusicImport(file, audioOf(file), have(full.slice(1)))).toMatchObject({ ok: true });
  });
});

describe("a .undersong.json", () => {
  it("is refused when it names a kind of file the project can't hold", () => {
    const whole = studio();
    const file = { ...whole, assets: whole.assets.map((x, i) => (i === 1 ? { ...x, file: "flute.aac" } : x)) };
    expect(planMusicImport(file, null, have())).toEqual({ ok: false, problems: ["flute.aac isn't a kind of sound file the project can use; save it as OGG"] });
  });
});
