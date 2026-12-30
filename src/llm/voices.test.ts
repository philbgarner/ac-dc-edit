import { describe, expect, it } from "vitest";
import { normaliseDialogue } from "../model/dialogue";
import { updateLine } from "../model/dialogueEdit";
import { createProject } from "../model/ops";
import { EditorStore } from "../model/store";
import type { SoundDef } from "../model/sound";
import { characterFor, parseVoiceCast, parseVoiceProgress, spokenText, voiceOrders, voiceRows, wordsOf, type VoiceCharacter, type VoiceLine } from "./voices";
import { recordVoices, stopVoices, type VoiceSetup } from "./voiceSession";

const S = { url: "http://127.0.0.1:8765", model: "" };
const ogg = (bytes: string) => btoa(bytes);
const sound = (name: string, bytes: string): SoundDef => ({ name, data: `data:audio/ogg;base64,${ogg(bytes)}` });
const line = (id: string, text: string, more: Partial<VoiceLine> = {}): VoiceLine => ({ id, text, mood: "", status: "done", note: "", bytes: 4, recorded: 1, wanted: 1, ...more });
const who = (name: string, lines: VoiceLine[] = []): VoiceCharacter => ({ name, voice: "leo", mood: "Dour", takes: 5, lines });
const flowOf = (...lines: { id: string; pages: string; voice?: string }[]) => normaliseDialogue({ lines: lines.map((l) => ({ opening: true, choices: [], x: 0, y: 0, ...l })) });

describe("spokenText", () => {
  it("leaves out tokens and acts out or drops stage directions", () => {
    expect(spokenText("Nice to see you again, {character-name}.")).toBe("Nice to see you again.");
    expect(spokenText("Greetings {character-name}. You couldn't.")).toBe("Greetings. You couldn't.");
    expect(spokenText("*chuckles* Why, it's right there.  Thank you. ")).toBe("<chuckle> Why, it's right there. Thank you.");
    expect(spokenText("*sneering* Yes the King")).toBe("Yes the King");
    expect(spokenText("I will *never* go.\n\nNever!")).toBe("I will never go. Never!");
    expect(spokenText("{met ? Hello again. : Who are you?}")).toBe("Who are you?");
    expect(spokenText("When it's high...wait, you can't")).toBe("When it's high...wait, you can't");
    expect(wordsOf(spokenText("..."))).toBe("");
  });
  it("wordsOf ignores tags, case and punctuation", () => {
    expect(wordsOf("<chuckle> Why, it’s HERE!")).toBe(wordsOf("why it's here"));
    expect(wordsOf("Seven")).not.toBe(wordsOf("Eleven"));
  });
});

describe("voiceRows", () => {
  const guard = who("Guard", [line("who-goes-there", "Who goes there?<cough>"), line("halt-there", "Halt there!"), line("old-one", "Something old."), line("not-yet", "Not yet.", { status: "waiting", bytes: 0 })]);
  it("tells what each line needs", () => {
    const flow = flowOf(
      { id: "l1", pages: "Who goes there?", voice: "who-goes-there.ogg" }, // held, same size
      { id: "l2", pages: "Halt there!" },
      { id: "l3", pages: "Something new.", voice: "old-one.ogg" },
      { id: "l4", pages: "Not yet." },
      { id: "l5", pages: "Stranger!" },
      { id: "l6", pages: "Mine.", voice: "my-own.ogg" },
      { id: "l7", pages: "..." },
      { id: "l8", pages: "stranger" },
    );
    const rows = voiceRows(flow, guard, [sound("who-goes-there.ogg", "1234"), sound("my-own.ogg", "zz"), sound("stranger-1.ogg", "zz")]);
    expect(rows.map((r) => [r.lineId, r.id, r.state])).toEqual([
      ["l1", "who-goes-there", "current"], ["l2", "halt-there", "ready"], ["l3", "old-one", "changed"], ["l4", "not-yet", "waiting"],
      ["l5", "stranger-1-2", "none"], ["l6", "mine-1", "other"], ["l8", "stranger-1-2", "none"],
    ]);
    expect(rows[0].text).toBe("Who goes there?<cough>"); // barrow's own way of saying it
    expect(rows[2].text).toBe("Something new.");
    expect(voiceRows(flow, guard, [sound("who-goes-there.ogg", "12345")])[0].state).toBe("ready"); // another take
    expect(voiceRows(flow, guard, [])[0].state).toBe("ready"); // the project lost the file
  });
  it("orders each recording once, again only when it is up to date and untouched", () => {
    const rows = voiceRows(flowOf({ id: "a", pages: "Halt there!", voice: "halt-there.ogg" }, { id: "b", pages: "New one" }, { id: "c", pages: "New one!" }), guard, [sound("halt-there.ogg", "1234")]);
    expect(voiceOrders(rows)).toEqual([{ id: "halt-there", text: "Halt there!", mood: "", again: true }, { id: "new-one", text: "New one", mood: "", again: false }]);
    expect(voiceOrders([{ ...rows[0], text: "Halt <laugh> there!" }])[0].again).toBe(false);
  });
});

it("characterFor goes by the recordings, then by the name", () => {
  const cast = [who("Asgrid Haze", [line("hello-there", "Hello there")]), who("Kazagraxis")];
  const none = flowOf({ id: "a", pages: "Hi" });
  expect(characterFor("Kazagraxis the Sagacious", none, cast)).toBe("Kazagraxis");
  expect(characterFor("Kaz", none, cast)).toBeNull();
  expect(characterFor("Kazagraxis", flowOf({ id: "a", pages: "Hi", voice: "hello-there.ogg" }), cast)).toBe("Asgrid Haze");
});

it("reads only what it can use of barrow's replies", () => {
  expect(parseVoiceCast(null)).toEqual({ characters: [], moods: [], maxLine: 600 });
  expect(parseVoiceCast({ characters: [{ name: "A", lines: [{ id: "../x", text: "no" }, { id: "x-1", status: "odd" }] }, 3] }).characters[0].lines).toEqual([line("x-1", "", { status: "waiting", bytes: 0, recorded: 0, wanted: 0 })]);
  expect(parseVoiceProgress({ running: "yes", progress: 7, seconds_left: null })).toEqual({ character: "", running: false, progress: 1, error: "", lines: [], secondsLeft: null });
});

describe("recordVoices", () => {
  function setup() {
    const project = createProject();
    const level = project.levels[0];
    level.objects.push({ id: "npc1", kind: "npc", x: 1, z: 1, facing: 0, props: { name: "Guard", dialogue: flowOf({ id: "a", pages: "Who goes there?" }, { id: "b", pages: "Halt there!" }) } });
    const store = new EditorStore();
    store.replaceProject(project);
    const flow = () => normaliseDialogue(store.levelById(level.id)!.objects.find((o) => o.id === "npc1")!.props.dialogue);
    const voice: VoiceSetup = { settings: S, levelId: level.id, objectId: "npc1", npc: "Guard", character: "Guard", rows: voiceRows(flow(), who("Guard"), []) };
    return { store, flow, voice };
  }
  /** A barrow that finishes one more line each time it is asked. */
  function barrow(over: { status?: (i: number) => string; error?: string; missFirst?: number; onPoll?: () => void } = {}) {
    let lines: { id: string }[] = [];
    let polls = 0;
    const sent: string[] = [];
    const state = (done: number) => ({ ok: true, character: "Guard", running: done < lines.length && !over.error, progress: 0.5, seconds_left: 60, error: over.error ?? "", lines: lines.map((l, i) => ({ ...l, status: i < done ? over.status?.(i) ?? "done" : "waiting", note: "odd word" })) });
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const fake = (async (url: string, init?: RequestInit) => {
      sent.push(`${init?.method} ${new URL(url).pathname}`);
      const body = init?.body ? JSON.parse(init.body as string) : {};
      if (url.endsWith("/audio")) return answer(200, { ok: true, data: ogg(`sound of ${body.id}`) });
      if (init?.method === "POST" && url.endsWith("/batch")) { lines = body.lines; return answer(200, state(over.error ? 1 : 0)); }
      if (over.missFirst && over.missFirst-- > 0) throw new TypeError("offline");
      over.onPoll?.();
      return answer(200, state(++polls));
    }) as unknown as typeof fetch;
    return { fetch: fake, wait: async () => {}, sent };
  }
  it("adds the recordings to the project and to the lines, as one undo step", async () => {
    const { store, flow, voice } = setup();
    const b = barrow({ missFirst: 2 });
    await recordVoices(store, voice, b);
    expect(flow().lines.map((l) => l.voice)).toEqual(["who-goes-there.ogg", "halt-there.ogg"]);
    expect(store.project.sounds).toEqual([sound("who-goes-there.ogg", "sound of who-goes-there"), sound("halt-there.ogg", "sound of halt-there")]);
    expect(store.voices).toMatchObject({ running: false, failed: false, message: "2 of 2 lines now have their recording." });
    store.undo();
    expect(flow().lines.map((l) => l.voice)).toEqual([undefined, undefined]);
  });
  it("uses what is finished when it was stopped or a line failed, and says so", async () => {
    const stopped = setup();
    await recordVoices(stopped.store, stopped.voice, barrow({ error: "stopped" }));
    expect(stopped.flow().lines.map((l) => l.voice)).toEqual(["who-goes-there.ogg", undefined]);
    expect(stopped.store.voices).toMatchObject({ failed: true, message: "1 of 2 lines now has its recording: stopped." });
    const failed = setup();
    await recordVoices(failed.store, failed.voice, barrow({ status: (i) => (i ? "failed" : "listen") }));
    expect(failed.store.voices?.message).toBe("1 of 2 lines now has its recording: odd word: listen to the one marked below.");
  });
  it("remembers a line that says something else on purpose, until its text or its sound changes", async () => {
    const { store, flow, voice } = setup();
    const rows = voice.rows.map((r, i) => (i ? r : { ...r, text: "Who is that?" }));
    await recordVoices(store, { ...voice, rows }, barrow());
    expect(flow().lines.map((l) => l.voiceFor)).toEqual(["who goes there", undefined]);
    const cast = who("Guard", [line("who-goes-there", "Who is that?", { bytes: "sound of who-goes-there".length })]);
    const row = () => voiceRows(flow(), cast, store.project.sounds ?? [])[0];
    expect(row()).toMatchObject({ state: "current", text: "Who is that?" });
    const typed = updateLine(flow(), "a", { pages: "Who goes here?" });
    expect(voiceRows(typed, cast, store.project.sounds ?? [])[0]).toMatchObject({ state: "changed", text: "Who goes here?" });
    expect(updateLine(flow(), "a", { voice: "halt-there.ogg" }).lines[0].voiceFor).toBeUndefined();
  });
  it("keeps a sound that something else plays, and copes with a line deleted meanwhile", async () => {
    const { store, flow, voice } = setup();
    store.addSound({ name: "halt-there.ogg", data: `data:audio/ogg;base64,${ogg("a trap's")}` }, false);
    store.level.objects.push({ id: "t", kind: "trap", trapType: "alarm", x: 2, z: 2, props: { sound: "halt-there.ogg" } });
    const onPoll = () => {
      const npc = store.level.objects.find((o) => o.id === "npc1")!;
      npc.props = { ...npc.props, dialogue: { ...flow(), lines: flow().lines.filter((l) => l.id !== "a") } };
    };
    await recordVoices(store, voice, barrow({ onPoll }));
    expect(flow().lines.map((l) => [l.id, l.voice])).toEqual([["b", "halt-there-2.ogg"]]);
    expect(store.project.sounds?.map((s) => s.name)).toEqual(["halt-there.ogg", "halt-there-2.ogg"]);
  });
  it("adds nothing to another project, and reports a barrow that is away", async () => {
    const { store, voice } = setup();
    await recordVoices(store, voice, barrow({ onPoll: () => store.replaceProject(createProject()) }));
    expect(store.project.sounds).toBeUndefined();
    const other = setup();
    await recordVoices(other.store, other.voice, { fetch: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch });
    expect(other.store.voices).toMatchObject({ running: false, failed: true });
    expect(other.store.voices?.message).toContain("barrow serve");
    const b = barrow();
    await stopVoices(other.store, S, b);
    expect(b.sent).toEqual(["POST /v1/voice/stop"]);
  });
});
