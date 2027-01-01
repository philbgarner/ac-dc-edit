import { validateCue } from "undersong";
import { describe, expect, it } from "vitest";
import { layeredCue, liveCue, loopCue } from "../audio/testing/studioCue";
import {
  cleanCue, conditionAreas, hasLatch, heardStems, knowsArea, levelCue, levelStems, normaliseMusicPick, stemChoices, MAX_CUES, musicAreaOptions, musicAreas, normaliseLevelMusic, normaliseMusic, playableCue, stemSounds, usedMusic,
  type ProjectMusic,
} from "./music";

const music = (over: Partial<ProjectMusic> = {}): ProjectMusic => ({ cues: [{ cue: layeredCue("a") }, { cue: loopCue("b") }], defaultCue: "a", ...over });

describe("conditions", () => {
  const when = [{ area: "3", hp: 0.3 }, { area: "4", tokens: "tide=high, flood" }];
  it("are cleaned: one per area the piece has, hp within its limits", () => {
    const clean = (v: unknown) => normaliseMusic({ cues: [{ cue: layeredCue("a"), when: v }] })!.cues[0].when;
    expect(clean(when)).toEqual(when);
    expect(clean([{ area: "3", hp: 7 }, { area: "3", hp: 0.5 }, { area: "9", hp: 0.5 }, { area: "1" }, null, { hp: 1 }])).toEqual([{ area: "3", hp: 0.99 }]);
    for (const v of [undefined, [], "x", [{ area: "1", hp: NaN }]]) expect(clean(v)).toBeUndefined();
  });
  it("hold by the party's HP while it lives, or by any of the tokens", () => {
    const on = (hp: number, tokens: Record<string, string | boolean> = {}) => conditionAreas({ cue: layeredCue(), when }, { hp, maxHp: 10, token: (k) => tokens[k] });
    expect([on(4), on(3), on(0)]).toEqual([[], ["3"], []]);
    expect([on(9, { tide: "low" }), on(9, { tide: "high" }), on(1, { flood: true })]).toEqual([[], ["4"], ["3", "4"]]);
    expect(conditionAreas({ cue: layeredCue() }, { hp: 1, maxHp: 10, token: () => true })).toEqual([]);
  });
});

describe("cleaning", () => {
  it("keeps good pieces as they are, with sound names that undersong refuses as file names", () => {
    const odd = layeredCue("a");
    const cue = { ...odd, stems: odd.stems.map((s, i) => ({ ...s, assetId: i < 2 ? "what? 1.ogg" : `Ä${i}<b>.ogg` })) };
    const m = { cues: [{ cue, credits: "By me", battle: "s4", battleAlone: true as const }, { cue: loopCue("b") }], defaultCue: "b" };
    expect(normaliseMusic(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });
  it("drops bad pieces, second ones with an id, a lost battle state, blank credits and a lost default", () => {
    const bad = { ...layeredCue("bad"), bpm: "fast" };
    const lost = { ...layeredCue("lost"), initial: "nowhere" };
    expect(normaliseMusic({ cues: [null, 3, { cue: bad }, { cue: lost }, { cue: layeredCue("a"), battle: "s9", credits: "  " }, { cue: loopCue("a") }], defaultCue: "bad" }))
      .toEqual({ cues: [{ cue: layeredCue("a") }] });
  });
  it("gives nothing for anything else", () => {
    for (const v of [undefined, null, 3, "x", [], {}, { cues: {} }, { cues: [] }, { cues: [{}] }]) expect(normaliseMusic(v)).toBeUndefined();
    for (const v of [null, { stems: "x" }, { stems: [null] }, { ...layeredCue(), stems: [{}] }]) expect(cleanCue(v)).toBeUndefined();
  });
  it("keeps the first 64", () => {
    const cues = Array.from({ length: MAX_CUES + 2 }, (_, i) => ({ cue: layeredCue(`c${i}`) }));
    expect(normaliseMusic({ cues })!.cues).toHaveLength(MAX_CUES);
  });
  it("a level's choice", () => {
    expect([null, "b", "gone", undefined, 3].map((v) => normaliseLevelMusic(v, music()))).toEqual([null, "b", undefined, undefined, undefined]);
    expect(normaliseLevelMusic("a", undefined)).toBeUndefined();
    expect(normaliseLevelMusic(null, undefined)).toBeNull();
  });
});

it("levelCue: the default, a choice, Silence, a deleted piece, no default", () => {
  const id = (m: ProjectMusic | undefined, level: { music?: string | null }) => levelCue(m, level)?.cue.id;
  expect([{}, { music: "b" }, { music: null }, { music: "gone" }].map((l) => id(music(), l))).toEqual(["a", "b", undefined, "a"]);
  const none = music({ defaultCue: undefined });
  expect([{}, { music: "b" }, { music: "gone" }].map((l) => id(none, l))).toEqual([undefined, "b", undefined]);
  expect(id(undefined, {})).toBeUndefined();
});

it("musicAreas lists the studio's areas once, and says which is the battle's", () => {
  const cue = layeredCue();
  const twice = { ...cue, rules: [...cue.rules, { ...cue.rules[0], id: "again", state: "s2" }] };
  expect(musicAreas({ cue: twice, battle: "s4" })).toEqual([
    { name: "1", label: "Area 1" }, { name: "2", label: "Area 2" }, { name: "3", label: "Area 3" }, { name: "4", label: "Area 4 (battle)" },
  ]);
});

it("knowsArea: a rule for the name, or for every name", () => {
  const cue = layeredCue();
  expect([knowsArea(cue, "2"), knowsArea(cue, "crypt")]).toEqual([true, false]);
  expect(knowsArea({ ...cue, rules: [{ ...cue.rules[0], target: undefined }] }, "crypt")).toBe(true);
});

describe("playableCue", () => {
  it("adds a battle rule over every other, in place of the piece's own", () => {
    const cue = layeredCue();
    const own = { ...cue, rules: [{ ...cue.rules[0], id: "battle-music", priority: 5 }, { ...cue.rules[1], id: "own", on: "battle", target: undefined }] };
    const played = playableCue({ cue: own, battle: "s4" });
    expect(played.rules).toEqual([own.rules[0], { id: "battle-music-2", on: "battle", off: "battleend", state: "s4", quantize: "bar", fade: 0.5, priority: 6 }]);
    expect(validateCue(played)).toEqual([]);
    expect(own.rules).toHaveLength(2);
  });
  it("fades quickly between loops", () => {
    expect(playableCue({ cue: loopCue(), battle: "s4" }).rules.slice(-1)[0]).toMatchObject({ id: "battle-music", fade: 0.02, priority: 1 });
  });
  it("leaves a piece without battle music alone", () => {
    const cue = layeredCue();
    expect(playableCue({ cue })).toBe(cue);
    expect(playableCue({ cue, battle: "gone" })).toBe(cue);
    // Its own battle rule goes over the areas, which are all held.
    const own = { ...cue, rules: [{ ...cue.rules[0], priority: 2 }, { ...cue.rules[1], id: "own", on: "battle", target: undefined }] };
    expect(playableCue({ cue: own }).rules.map((r) => r.priority)).toEqual([2, 3]);
    expect(playableCue({ cue: { ...own, rules: [own.rules[0], { ...own.rules[1], priority: 5 }] } }).rules[1].priority).toBe(5);
  });
});

it("hasLatch and stemSounds", () => {
  const cue = layeredCue();
  expect(hasLatch(cue)).toBe(false);
  expect(hasLatch({ ...cue, rules: [...cue.rules, { ...cue.rules[0], id: "x", off: undefined }] })).toBe(true);
  expect(stemSounds({ cue: { ...cue, stems: [cue.stems[1], cue.stems[0], { ...cue.stems[2], assetId: "a1.ogg" }] } })).toEqual(["a1.ogg", "pad.ogg"]);
});

it("usedMusic keeps what the levels play, in project order", () => {
  const m = music();
  expect(usedMusic(m, [{ music: "b" }, {}])).toEqual(m);
  expect(usedMusic(m, [{ music: "b" }])).toEqual({ cues: [m.cues[1]] });
  expect(usedMusic(m, [{ music: null }])).toBeUndefined();
  expect(usedMusic(undefined, [{}])).toBeUndefined();
});

it("musicAreaOptions: the piece's areas, and a value it doesn't have", () => {
  const values = (o: { value: string }[]) => o.map((x) => x.value);
  expect(values(musicAreaOptions({ cue: layeredCue() }, "2"))).toEqual(["", "1", "2", "3", "4"]);
  expect(musicAreaOptions({ cue: layeredCue() }, "crypt").slice(-1)[0]).toEqual({ value: "crypt", label: "crypt (not in this level's music)" });
  expect(musicAreaOptions(undefined, "3")).toEqual([{ value: "", label: "(none)" }, { value: "3", label: "3 (not in this level's music)" }]);
  expect(musicAreaOptions(undefined, "")).toEqual([{ value: "", label: "(none)" }]);
});

describe("arrangements, and what a level plays of a piece", () => {
  const live = { cues: [{ cue: liveCue("a") }, { cue: layeredCue("b") }], defaultCue: "a" };
  const heard = (level: Parameters<typeof levelCue>[1], ...areas: string[]) => Object.fromEntries(heardStems(levelCue(live, level)!, { areas, battle: false }));
  const pick = (...stems: string[]) => ({ musicPick: { cue: "a", stems } });

  it("an arrangement is kept, and needs only the sounds of its stems", () => {
    expect(normaliseMusic(JSON.parse(JSON.stringify(live)))).toEqual(live);
    expect(stemSounds(live.cues[0])).toEqual(["pad.ogg", "a1.ogg", "tune.ogg"]);
    expect(stemSounds(levelCue(live, pick("mix"))!)).toEqual(["pad.ogg", "a1.ogg"]);
  });

  it("a piece saved before undersong 0.3 is brought up to date", () => {
    const { stems, ...cue } = liveCue("a");
    const old = {
      ...cue, echo: { beats: 1, repeat: 0.5 },
      stems: stems.map(({ arrangement, ...s }) => ({ ...s, ...(arrangement ? { composition: arrangement } : {}), ...(s.id === "tune" ? { echo: 0.3, reverb: 0.2 } : {}) })),
    };
    const now = { ...cue, stems: stems.map((s) => (s.id === "tune" ? { ...s, echo: { amount: 0.3, beats: 1, repeat: 0.5 }, reverb: { amount: 0.2, seconds: 2, size: 1, tone: 0.7 } } : s)) };
    expect(normaliseMusic({ cues: [{ cue: old }] })).toEqual({ cues: [{ cue: now }] });
    expect(normaliseMusic({ cues: [{ cue: now }] })).toEqual({ cues: [{ cue: now }] });
  });

  it("a track is heard only in its area, by itself or in the arrangement", () => {
    expect([heard({}), heard({}, "1")]).toEqual([{ pad: 0.5 }, { pad: 0.5, a1: 0.5 }]);
    expect([heard(pick("a1")), heard(pick("a1"), "1")]).toEqual([{}, { a1: 1 }]);
    expect(heard(pick("mix", "tune"), "1")).toEqual({ pad: 0.5, a1: 0.5, tune: 1 });
  });

  it("a track can be silent in an area, and stays so when it is saved", () => {
    const cue = liveCue("a");
    const stems = cue.stems.map((s) => (s.arrangement ? { ...s, arrangement: { ...s.arrangement, tracks: s.arrangement.tracks.map((t) => (t.stem === "pad" ? { ...t, except: ["s2"] } : t)) } } : s));
    const music = normaliseMusic(JSON.parse(JSON.stringify({ cues: [{ cue: { ...cue, stems } }], defaultCue: "a" })))!;
    expect(music.cues[0].cue.stems).toEqual(stems);
    const at = (...areas: string[]) => Object.fromEntries(heardStems(levelCue(music, pick("mix"))!, { areas, battle: false }));
    expect([at("1"), at("1", "2"), at("2")]).toEqual([{ pad: 0.5, a1: 0.5 }, { a1: 0.5 }, {}]);
  });

  it("a pick counts only for its own piece", () => {
    expect(levelStems(live, pick("tune", "gone", "mix"))).toEqual(["tune", "mix"]);
    expect(levelStems(live, { music: "b", ...pick("tune") })).toBeNull();
    expect([normaliseMusicPick({ cue: "a", stems: ["gone"] }, live), normaliseMusicPick({ cue: "x", stems: ["pad"] }, live), normaliseMusicPick("a", live)]).toEqual([undefined, undefined, undefined]);
    expect(usedMusic(live, [pick("mix")])!.cues).toEqual([live.cues[0]]);
  });

  it("the choices: arrangements first, with their areas and what they play", () => {
    expect(stemChoices(live.cues[0], ["mix"]).map((s) => [s.id, s.arrangement, s.areas, s.within])).toEqual([
      ["mix", true, [], []], ["pad", false, [], ["Mix"]], ["a1", false, ["1"], ["Mix"]], ["tune", false, [], []],
    ]);
    expect(stemChoices({ cue: loopCue("l") }).map((s) => s.areas)).toEqual([[], ["1"], ["2"], ["3"], ["4"]]);
  });
});
