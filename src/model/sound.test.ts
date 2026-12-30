import { describe, expect, it } from "vitest";
import { layeredCue, loopCue } from "../audio/testing/studioCue";
import { stemSounds } from "./music";
import { isSoundFileName, missingSounds, normaliseSounds, soundSize, soundBytes, soundData, soundDataUrl, soundUses, withSound, type SoundDef } from "./sound";
import type { Project } from "./types";

const def = (name: string, ...bytes: number[]): SoundDef => ({ name, data: soundDataUrl(name, new Uint8Array(bytes)) });

describe("sounds", () => {
  it("a file's bytes survive the data URL, also a big file's", () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
    const data = soundDataUrl("a.OGG", bytes);
    expect(data.startsWith("data:audio/ogg;base64,")).toBe(true);
    expect(soundBytes(data)).toEqual(bytes);
    expect(() => soundDataUrl("a.txt", bytes)).toThrow(/isn't a sound file/);
  });
  it("tells plain sound file names from paths, URLs and other files", () => {
    for (const s of ["hi.ogg", "Oh, a visitor!.mp3", "a.b.wav"]) expect(isSoundFileName(s)).toBe(true);
    for (const s of ["Bob/hi.ogg", "..\\hi.ogg", "https://x.test/a.ogg", "hi.txt", "hi", " hi.ogg", ""]) expect(isSoundFileName(s)).toBe(false);
  });
  it("cleans a saved list", () => {
    const a = def("a.ogg", 1);
    expect(normaliseSounds([a, { ...a }, null, 3, { name: "b.ogg", data: "http://x" }, { name: "../c.ogg", data: a.data }, { name: "d.ogg" }])).toEqual([a]);
    expect(normaliseSounds([])).toBeUndefined();
    expect(normaliseSounds("x")).toBeUndefined();
  });
  it("finds a sound by name", () => {
    expect(soundData([def("a.ogg", 1)], " a.ogg ")).toBe(def("a.ogg", 1).data);
    expect(soundData(undefined, "a.ogg")).toBeUndefined();
  });
  it("lists the voices and trap sounds of the levels, once per use", () => {
    const objects = [
      { kind: "npc", props: { dialogue: { lines: [{ pages: "Hi", voice: "a.ogg" }, { pages: "Bye" }, { pages: "Oh", voice: "a.ogg" }] } } },
      { kind: "trap", props: { sound: " alarm.wav " } }, { kind: "trap", props: { sound: "" } },
    ];
    expect(soundUses({ levels: [{ objects }] } as unknown as Project)).toEqual(["a.ogg", "a.ogg", "alarm.wav"]);
  });
});

describe("sounds of the sound effects", () => {
  it("counts them after the level's voices, per object, then the project's", () => {
    const objects = [
      { kind: "decoration", props: { sounds: { ambient: { sound: "fire.ogg" }, lightOn: { sound: "" }, lightOff: { sound: "puff.ogg" } } } },
      { kind: "trap", props: { sound: "alarm.wav", sounds: { trap: { sound: "fire.ogg" } } } }, { kind: "trap", props: { sounds: { trap: null, plate: { sound: 3 } } } },
    ];
    expect(soundUses({ levels: [{ objects }], sfx: { step: { sound: "step.ogg" }, blocked: { sound: "fire.ogg" } } } as unknown as Project))
      .toEqual(["fire.ogg", "puff.ogg", "alarm.wav", "fire.ogg", "step.ogg", "fire.ogg"]);
  });
  it("counts those of every piece of music, played or not", () => {
    const music = { cues: [{ cue: layeredCue("a") }, { cue: loopCue("b") }] };
    expect(soundUses({ levels: [], music })).toEqual([...stemSounds(music.cues[0]), ...stemSounds(music.cues[1])]);
  });
  it("lists the missing ones once", () => {
    expect(missingSounds([def("a.ogg", 1)], ["b.ogg", "a.ogg", "b.ogg", "c.ogg"])).toEqual(["b.ogg", "c.ogg"]);
    expect(missingSounds(undefined, [])).toEqual([]);
  });
  it("knows a file's size from its data URL", () => {
    for (const n of [1, 2, 3, 4, 100]) expect(soundSize(soundDataUrl("a.ogg", new Uint8Array(n)))).toBe(n);
  });
});

describe("withSound", () => {
  const list = [def("hi.ogg", 1), def("hi-2.ogg", 2)];
  it("keeps one copy of the same file", () => {
    expect(withSound(list, def("hi.ogg", 1), false)).toEqual({ sounds: list, name: "hi.ogg" });
  });
  it("replaces a file with a new take, or numbers it", () => {
    expect(withSound(list, def("hi.ogg", 9), true)).toEqual({ sounds: [def("hi.ogg", 9), list[1]], name: "hi.ogg" });
    const added = withSound(list, def("hi.ogg", 9), false);
    expect(added.name).toBe("hi-3.ogg");
    expect(added.sounds).toEqual([...list, { name: "hi-3.ogg", data: def("hi.ogg", 9).data }]);
  });
});
