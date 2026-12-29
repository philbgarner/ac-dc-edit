import { describe, expect, it } from "vitest";
import { isSoundFileName, normaliseSounds, soundBytes, soundData, soundDataUrl, soundUses, withSound, type SoundDef } from "./sound";
import type { Level } from "./types";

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
    expect(soundUses([{ objects } as unknown as Level])).toEqual(["a.ogg", "a.ogg", "alarm.wav"]);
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
