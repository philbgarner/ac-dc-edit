import { describe, expect, it } from "vitest";
import type { GameAudio } from "../audio/context";
import type { SfxHandle, SfxPlayer } from "../audio/player";
import type { ObjectSounds, ProjectSfx, SfxDef } from "../model/sfx";
import { createEmitter } from "./events";
import type { SessionEvents, SoundSource } from "./session";
import { attachSfx, MAX_AMBIENT } from "./sfxDriver";

interface Play { def: SfxDef; gain: number; loop: boolean; stopped: number | true | null; sets: number[] }

function setup(sfx: ProjectSfx = {}) {
  const events = createEmitter<SessionEvents>();
  const objects = new Map<string, SoundSource>();
  const party = { levelId: "A", x: 0, z: 0 };
  const plays: Play[] = [];
  const running = new Set<() => void>();
  const st = { ready: true, stoppedAll: 0 };
  const player: SfxPlayer = {
    play(def, { gain = 1, loop = false } = {}): SfxHandle {
      const p: Play = { def, gain, loop, stopped: null, sets: [] };
      if (st.ready) plays.push(p);
      return { started: Promise.resolve(st.ready), ended: Promise.resolve(), stop: (fade) => { p.stopped = fade ?? true; }, set: (_d, g) => { p.sets.push(g); } };
    },
    playFile: async () => true,
    stopAll: () => { st.stoppedAll++; },
  };
  const audio = { onRunning: (fn: () => void) => { running.add(fn); return () => running.delete(fn); } } as unknown as GameAudio;
  const driver = attachSfx(
    { on: events.on, getState: () => party as never, soundSource: (id) => objects.get(id) ?? null, soundObjects: () => [...objects].filter(([, o]) => o.sounds?.ambient).map(([id]) => id) },
    { sfx: () => sfx, audio, player },
  );
  const put = (id: string, x: number, sounds?: ObjectSounds, live = true) => { objects.set(id, { x, z: 0, live, ...(sounds ? { sounds } : {}) }); };
  const emit = async (type: keyof SessionEvents, e: object = {}) => {
    events.emit(type, { levelId: party.levelId, turn: 1, ...e } as never);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const run = async () => { st.ready = true; for (const fn of running) fn(); for (let i = 0; i < 5; i++) await Promise.resolve(); };
  return { objects, party, plays, driver, st, put, emit, run, running };
}
const on = (plays: Play[]) => plays.filter((p) => p.stopped === null).map((p) => p.def.sound);
const open = (id: string, x: number) => ({ id, x, z: 0, change: "open" });

describe("attachSfx: events", () => {
  it("plays the project's sound, softer with distance, and nothing past its range", async () => {
    const { plays, emit } = setup({ doorOpen: { sound: "door.ogg", range: 4 }, partyDie: { sound: "die.ogg" } });
    for (const x of [0, 1, 4, 9]) await emit("door", open("d", x));
    await emit("death");
    await emit("spellcast");
    expect(plays.map((p) => [p.def.sound, p.gain, p.loop])).toEqual([["door.ogg", 1, false], ["door.ogg", 0.75, false], ["die.ogg", 1, false]]);
  });
  it("an object's own sound comes first, with its settings; a silent one plays nothing", async () => {
    const { plays, emit, put } = setup({ doorOpen: { sound: "door.ogg", range: 2 }, doorClose: { sound: "shut.ogg" } });
    put("creaky", 4, { doorOpen: { sound: "creak.ogg" } });
    put("quiet", 0, { doorOpen: { sound: "" } });
    await emit("door", open("creaky", 4));
    await emit("door", open("quiet", 0));
    await emit("door", { ...open("creaky", 4), change: "close" });
    expect(plays.map((p) => [p.def.sound, p.gain])).toEqual([["creak.ogg", 0.5], ["shut.ogg", 0.5]]);
  });
  it("uses the object's cell when the event has none, and full volume without any place", async () => {
    const { plays, emit, put } = setup({ lootOpen: { sound: "chest.ogg" } });
    put("chest", 6);
    await emit("loot", { id: "chest" });
    await emit("loot", { id: "gone" });
    expect(plays.map((p) => p.gain)).toEqual([0.25, 1]);
  });
  it("a held sound that loops stops with its event; another plays out", async () => {
    const { plays, emit } = setup({ resting: { sound: "rest.ogg", loop: true }, underwater: { sound: "splash.ogg" } });
    await emit("rest", { id: "r", phase: "start" });
    await emit("underwater", { under: true });
    expect(plays.map((p) => p.loop)).toEqual([true, false]);
    await emit("rest", { id: "r", phase: "end" });
    await emit("underwater", { under: false });
    expect(on(plays)).toEqual(["splash.ogg"]);
    await emit("underwater", { under: true });
    expect(on(plays)).toEqual(["splash.ogg"]);
    expect(plays).toHaveLength(3);
  });
});

describe("attachSfx: ambient sounds", () => {
  const fire: ObjectSounds = { ambient: { sound: "fire.ogg" } };
  it("start near, follow the party, and stop out of range or when the light goes out", async () => {
    const { plays, emit, put, party } = setup();
    put("torch", 6, fire);
    await emit("levelchange", { reason: "start", x: 0, z: 0 });
    expect(plays.map((p) => [p.def.sound, p.gain, p.loop])).toEqual([["fire.ogg", 0.25, true]]);
    party.x = 4;
    await emit("turn", party);
    expect(plays[0].sets).toEqual([0.75]);
    party.x = -2;
    await emit("turn", party);
    expect(plays[0].stopped).toBe(0.25);
    party.x = 6;
    await emit("turn", party);
    expect(plays).toHaveLength(2);
    put("torch", 6, fire, false);
    await emit("light", { id: "torch", on: false, x: 6, z: 0 });
    expect(on(plays)).toEqual([]);
  });
  it("go on through a rebuild of the level, and start over on another", async () => {
    const { plays, emit, put, party } = setup();
    put("torch", 1, fire);
    await emit("levelchange", { reason: "start", x: 0, z: 0 });
    await emit("levelchange", { reason: "rebuild", x: 0, z: 0 });
    expect(plays).toHaveLength(1);
    party.levelId = "B";
    await emit("levelchange", { reason: "stairs", x: 0, z: 0 });
    expect(plays.map((p) => p.stopped)).toEqual([0.25, null]);
  });
  it("play the 8 loudest", async () => {
    const { plays, emit, put } = setup();
    for (let i = 0; i < 10; i++) put(`o${i}`, 1 + i * 0.5, { ambient: { sound: `s${i}.ogg` } });
    put("loud", 6, { ambient: { sound: "loud.ogg", volume: 2, range: 16 } });
    await emit("levelchange", { reason: "start", x: 0, z: 0 });
    expect(plays).toHaveLength(MAX_AMBIENT);
    expect(plays.map((p) => p.def.sound)).toEqual(["loud.ogg", "s0.ogg", "s1.ogg", "s2.ogg", "s3.ogg", "s4.ogg", "s5.ogg", "s6.ogg"]);
  });
  it("loops asked for before the first click start with it; one-shots don't", async () => {
    const { plays, emit, put, st, run } = setup({ underwater: { sound: "deep.ogg", loop: true }, step: { sound: "step.ogg" } });
    st.ready = false;
    put("torch", 0, fire);
    await emit("levelchange", { reason: "start", x: 0, z: 0 });
    await emit("underwater", { under: true });
    await emit("turn", { x: 1, z: 0 });
    await run();
    expect(plays.map((p) => p.def.sound).sort()).toEqual(["deep.ogg", "fire.ogg"]);
    // The page was hidden and is back: what plays goes on.
    await run();
    expect(plays).toHaveLength(2);
  });
});

it("destroy() stops everything and hears nothing more", async () => {
  const { plays, emit, put, driver, st, running } = setup({ death: { sound: "x.ogg" }, partyDie: { sound: "die.ogg" } } as ProjectSfx);
  put("torch", 0, { ambient: { sound: "fire.ogg" } });
  const pending = emit("turn", { x: 0, z: 0 });
  driver.destroy();
  await pending;
  await emit("death");
  await emit("turn", { x: 0, z: 0 });
  expect(plays).toEqual([]);
  expect([st.stoppedAll, running.size]).toEqual([1, 0]);
});
