// An NPC's dialogue lines matched with the lines of a character in barrow: what each says aloud, which recording is
// its own, and whether it needs one. Pure.
import type { DialogueFlow } from "../model/dialogue";
import { dialogueTextKeys, fillDialogueText } from "../model/dialogueText";
import type { SoundDef } from "../model/sound";
import { stringList } from "./barrowClient";

export type VoiceStatus = "waiting" | "recording" | "checking" | "mixing" | "done" | "listen" | "failed";
export interface VoiceLine { id: string; text: string; mood: string; status: VoiceStatus; note: string; /** The size of a finished recording, else 0. */ bytes: number; recorded: number; wanted: number }
export interface VoiceCharacter { name: string; voice: string; mood: string; takes: number; lines: VoiceLine[] }
export interface VoiceCast { characters: VoiceCharacter[]; moods: string[]; maxLine: number }
export interface VoiceProgress { character: string; running: boolean; progress: number; secondsLeft: number | null; error: string; lines: VoiceLine[] }
/** What barrow is asked to record. */
export interface VoiceOrder { id: string; text: string; mood: string; again: boolean }

const STATUSES: readonly string[] = ["waiting", "recording", "checking", "mixing", "done", "listen", "failed"];
export const isFinished = (l: Pick<VoiceLine, "status">): boolean => l.status === "done" || l.status === "listen";

// ── Reading barrow's replies (untrusted) ────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj) : []);

/** An id is also a file name in the project, so nothing else may stand in it. */
const isVoiceId = (id: string) => /^[A-Za-z0-9][\w-]{0,99}$/.test(id);

const lines = (v: unknown): VoiceLine[] => list(v).filter((l) => isVoiceId(str(l.id))).map((l) => ({
  id: str(l.id), text: str(l.text), mood: str(l.mood), note: str(l.note), bytes: num(l.bytes), recorded: num(l.recorded), wanted: num(l.wanted),
  status: STATUSES.includes(str(l.status)) ? (l.status as VoiceStatus) : "waiting",
}));

export function parseVoiceCast(v: unknown): VoiceCast {
  const o = obj(v);
  return {
    characters: list(o.characters).filter((c) => str(c.name)).map((c) => ({ name: str(c.name), voice: str(c.voice), mood: str(c.mood), takes: num(c.takes), lines: lines(c.lines) })),
    moods: stringList(o.moods),
    maxLine: num(o.max_line) || 600,
  };
}

export function parseVoiceProgress(v: unknown): VoiceProgress {
  const o = obj(v);
  return {
    character: str(o.character), running: o.running === true, progress: Math.min(1, num(o.progress)), error: str(o.error), lines: lines(o.lines),
    secondsLeft: typeof o.seconds_left === "number" ? num(o.seconds_left) : null,
  };
}

// ── The words ───────────────────────────────────────────────────────────────────────

/** Sounds a voice can make, by how a stage direction names them. */
const SOUNDS: readonly [RegExp, string][] = [
  [/chuckl|snicker|giggl/i, "chuckle"], [/laugh|cackl/i, "laugh"], [/sigh/i, "sigh"], [/cough|clears? (his|her|their|its)? ?throat/i, "cough"],
  [/snif/i, "sniffle"], [/groan|moan/i, "groan"], [/yawn/i, "yawn"], [/gasp/i, "gasp"],
];

/** `*chuckles*` becomes the voice's own sound, another direction (`*sneering*`) goes, and an emphasised word stays. */
function direction(inside: string): string {
  const sound = SOUNDS.find(([re]) => re.test(inside));
  if (sound) return ` <${sound[1]}> `;
  return /^\w+(s|ing|ly)\b/i.test(inside.trim()) ? " " : inside;
}

/** What is said aloud of a line's text: on one row, quest tokens as if none were set, stage directions as sounds. */
export function spokenText(pages: string): string {
  return fillDialogueText(pages, () => undefined)
    .replace(/\*([^*\n]+)\*/g, (_, inside: string) => direction(inside))
    .replace(/\s+/g, " ")
    .replace(/ ([,.!?;:])/g, "$1") // what a token that shows nothing leaves behind
    .replace(/[,;:]+([,.!?;:])/g, "$1")
    .replace(/^[\s,;:]+/, "")
    .trim();
}

/** The bare words, to tell whether two texts say the same: tags such as <chuckle>, capitals and punctuation don't count. */
export const wordsOf = (text: string): string =>
  (text.toLowerCase().replace(/<[^>]*>|\[[^\]]*\]/g, " ").replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");

// ── Matching lines ──────────────────────────────────────────────────────────────────

/**
 * - `none`: no recording yet. `changed`: the line's words are no longer those recorded. `waiting`: barrow has the words but no finished recording.
 * - `ready`: barrow has a finished recording that the project doesn't hold yet. `current`: the project holds it.
 * - `other`: the line plays a sound that isn't this character's in barrow.
 */
export type VoiceState = "none" | "changed" | "waiting" | "ready" | "current" | "other";
export interface VoiceRow {
  lineId: string;
  /** The line's id in barrow, and its file's name there and in the project. */
  id: string;
  state: VoiceState;
  /** What to say, and the mood ("" is the character's own). */
  text: string;
  mood: string;
  /** The bare words of the text on screen. */
  words: string;
  /** What barrow has recorded or last had, when it knows the line. */
  known: VoiceLine | null;
  /** The text shows quest tokens, which a recording can't follow. */
  tokens: boolean;
}

const stem = (file: string) => file.replace(/\.[^.]*$/, "");
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const voiceFile = (id: string) => `${id}.ogg`;

/** A sound's size without decoding it. */
function soundSize(data: string): number {
  const at = data.indexOf(",") + 1;
  return Math.floor(((data.length - at) * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
}

/** A new id, from the first words like barrow's own; it always has a hyphen, or barrow reads it as speech. */
function newId(text: string, taken: ReadonlySet<string>): string {
  const plain = text.toLowerCase().replace(/<[^>]*>|['’]/g, "").match(/[a-z0-9]+/g) ?? [];
  const words = plain.slice(0, 6).map((w) => w.slice(0, 14));
  const name = words.length > 1 ? words.join("-") : `${words[0] ?? "line"}-1`;
  let id = name;
  for (let n = 2; taken.has(id); n++) id = `${name}-${n}`;
  return id;
}

/** A row for each line with something to say, in the flow's order. */
export function voiceRows(flow: DialogueFlow, character: VoiceCharacter, sounds: readonly SoundDef[]): VoiceRow[] {
  const taken = new Set([...character.lines.map((l) => l.id), ...sounds.map((s) => stem(s.name))].map((id) => id.toLowerCase()));
  /** Two lines that say the same share a recording. */
  const byWords = new Map(character.lines.map((l) => [wordsOf(l.text), l.id]).reverse() as [string, string][]);
  const rows: VoiceRow[] = [];
  for (const line of flow.lines) {
    const text = spokenText(line.pages);
    const words = wordsOf(text);
    if (!words) continue;
    const own = line.voice ? character.lines.find((l) => same(l.id, stem(line.voice!))) : undefined;
    let id = own?.id ?? byWords.get(words);
    if (id === undefined) { id = newId(text, taken); taken.add(id); byWords.set(words, id); }
    const known = character.lines.find((l) => l.id === id) ?? null;
    const says = known !== null && (wordsOf(known.text) === words || (own !== undefined && line.voiceFor === words));
    const held = line.voice ? sounds.find((s) => s.name === line.voice) : undefined;
    let state: VoiceState;
    if (line.voice && held && !own) state = "other";
    else if (!known) state = "none";
    else if (!says) state = "changed";
    else if (!isFinished(known)) state = "waiting";
    else state = held && soundSize(held.data) === known.bytes ? "current" : "ready";
    rows.push({ lineId: line.id, id, state, text: says ? known.text : text, mood: known?.mood ?? "", words, known, tokens: dialogueTextKeys(line.pages).length > 0 });
  }
  return rows;
}

/** The character that already speaks this NPC's lines, else the one that is called like it, else none. */
export function characterFor(npc: string, flow: DialogueFlow, characters: readonly VoiceCharacter[]): string | null {
  const speaks = (c: VoiceCharacter) => flow.lines.filter((l) => l.voice && c.lines.some((k) => same(k.id, stem(l.voice!)))).length;
  const best = characters.map((c) => ({ name: c.name, n: speaks(c) })).sort((a, b) => b.n - a.n)[0];
  if (best?.n) return best.name;
  const name = wordsOf(npc);
  const called = (c: VoiceCharacter) => { const other = wordsOf(c.name); return other === name ? 2 : other && name && (`${name} `.startsWith(`${other} `) || `${other} `.startsWith(`${name} `)) ? 1 : 0; };
  return characters.map((c) => ({ name: c.name, n: called(c) })).filter((c) => c.n).sort((a, b) => b.n - a.n)[0]?.name ?? null;
}

/** What a ticked row asks for. One that is up to date and unchanged is recorded again. */
export function voiceOrders(rows: readonly VoiceRow[]): VoiceOrder[] {
  const out = new Map<string, VoiceOrder>();
  for (const r of rows) {
    if (out.has(r.id)) continue;
    const text = r.text.replace(/\s+/g, " ").trim();
    out.set(r.id, { id: r.id, text, mood: r.mood, again: r.state === "current" && text === r.known?.text && r.mood === r.known.mood });
  }
  return [...out.values()];
}
