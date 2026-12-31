/**
 * Music: the pieces a project holds, made in undersong's studio, and which one a level plays. Pure.
 *
 * A piece's events are ours: `enter` and `leave` with the name of a music area, `battle` and `battleend`. Rooms and Area
 * triggers hold a music area's name, not an id, so a piece can be replaced without touching the map.
 */
import { parseTokenRequirements, tokensSatisfy, type TokenValue } from "../runtime/tokens";
import { addRule, chooseStems, DEFAULT_ECHO, DEFAULT_REVERB, heardSounds, parseProject, PROJECT_VERSION, type Cue, type HeardSound } from "undersong";

export interface MusicCue {
  /** `cue.id` is ours (newId("cue")), and each stem's `assetId` is the name of a sound in Project.sounds. An arrangement has none: it plays other stems. */
  cue: Cue;
  /** Who made it, in their own words. Absent = none. */
  credits?: string;
  /** The id of the state a fight switches to. Absent = a fight changes nothing, unless the piece has a battle rule of its own. */
  battle?: string;
  /** A fight silences the layers of the music areas. Absent = its music is added to them. */
  battleAlone?: true;
  /** Areas that also sound while something is so, wherever the party stands. One per area. Absent = none. */
  when?: MusicCondition[];
}

/** `hp`: while the party lives with at most this part of its max HP, 0.01 to 0.99. Without it, `tokens`: while any of these holds, as a door's (`tide=high`). */
export interface MusicCondition { area: string; hp?: number; tokens?: string }

export interface ProjectMusic {
  cues: MusicCue[];
  /** The piece of levels that choose none. Absent = silence. */
  defaultCue?: string;
}

/** What a level plays of a piece: only these stems and arrangements (their ids). It counts only while the level plays that piece. */
export interface MusicPick { cue: string; stems: string[] }

/** The two choices of a level: its piece, and what plays of it. */
export interface LevelMusic { music?: string | null; musicPick?: MusicPick }

export const MAX_CUES = 64;
/** The events a piece is sent. */
export const MUSIC_EVENTS = { enter: "enter", leave: "leave", battle: "battle", battleEnd: "battleend" } as const;

export interface MusicAreaChoice { name: string; label: string }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A piece as undersong had it before 0.3, in today's form: an arrangement was a "composition", and the stems shared the
 * piece's echo and reverb, each with only an amount of its own. One of today's stays as it is.
 */
function upToDate({ echo, reverb, ...cue }: Record<string, unknown>): Record<string, unknown> {
  const effect = (amount: unknown, base: object, shared: unknown) => (typeof amount === "number" ? { ...base, ...(isRecord(shared) ? shared : {}), amount } : amount);
  return {
    ...cue,
    stems: (cue.stems as unknown[]).map((s) => {
      if (!isRecord(s)) return s;
      const { composition, ...stem } = s;
      return {
        ...stem,
        ...(composition !== undefined ? { arrangement: composition } : {}),
        ...(stem.echo !== undefined ? { echo: effect(stem.echo, DEFAULT_ECHO, echo) } : {}),
        ...(stem.reverb !== undefined ? { reverb: effect(stem.reverb, DEFAULT_REVERB, reverb) } : {}),
      };
    }),
  };
}

/** One piece from untrusted data; undefined when undersong can't play it. */
export function cleanCue(v: unknown): Cue | undefined {
  if (!isRecord(v) || !Array.isArray(v.stems)) return undefined;
  const ids = new Set<string>();
  for (const s of v.stems as unknown[]) if (isRecord(s) && typeof s.assetId === "string") ids.add(s.assetId);
  // undersong only reads whole projects. Our sound names may not suit its rules for file names, so it gets others.
  const assets = [...ids].map((id, i) => ({ id, file: `${i}.ogg` }));
  try {
    return parseProject(JSON.stringify({ format: "undersong", version: PROJECT_VERSION, assets, cues: [upToDate(v)] })).cues[0];
  } catch {
    return undefined;
  }
}

/** The conditions of a piece, cleaned: the first of each area that the piece has. */
export function normaliseConditions(v: unknown, cue: Cue): MusicCondition[] | undefined {
  const out = new Map<string, MusicCondition>();
  for (const c of Array.isArray(v) ? (v as unknown[]) : []) {
    if (!isRecord(c) || typeof c.area !== "string" || out.has(c.area) || !knowsArea(cue, c.area)) continue;
    const { area, hp, tokens } = c;
    if (typeof hp === "number" && Number.isFinite(hp)) out.set(area, { area, hp: Math.min(0.99, Math.max(0.01, hp)) });
    else if (typeof tokens === "string") out.set(area, { area, tokens });
  }
  return out.size ? [...out.values()] : undefined;
}

/** The areas whose condition holds now. */
export const conditionAreas = (m: MusicCue, now: { hp: number; maxHp: number; token: (key: string) => TokenValue | undefined }): string[] =>
  (m.when ?? []).filter(({ hp, tokens }) => (hp !== undefined ? now.hp > 0 && now.hp <= hp * now.maxHp : tokensSatisfy(parseTokenRequirements(tokens).requirements, now.token))).map((c) => c.area);

/** A project's music, cleaned; undefined when no piece is left. */
export function normaliseMusic(v: unknown): ProjectMusic | undefined {
  if (!isRecord(v) || !Array.isArray(v.cues)) return undefined;
  const cues = new Map<string, MusicCue>();
  for (const raw of v.cues as unknown[]) {
    if (cues.size >= MAX_CUES) break;
    const cue = isRecord(raw) ? cleanCue(raw.cue) : undefined;
    if (!cue || cues.has(cue.id)) continue;
    const { credits, battle, battleAlone, when: rawWhen } = raw as Record<string, unknown>;
    const when = normaliseConditions(rawWhen, cue);
    cues.set(cue.id, {
      cue,
      ...(typeof credits === "string" && credits.trim() ? { credits } : {}),
      ...(cue.states.some((s) => s.id === battle) ? { battle: battle as string } : {}),
      ...(battleAlone === true ? { battleAlone } : {}),
      ...(when ? { when } : {}),
    });
  }
  if (!cues.size) return undefined;
  return { cues: [...cues.values()], ...(typeof v.defaultCue === "string" && cues.has(v.defaultCue) ? { defaultCue: v.defaultCue } : {}) };
}

/** A level's choice: a piece's id, null = Silence, undefined = the project's default (also for a piece that isn't there). */
export function normaliseLevelMusic(v: unknown, music: ProjectMusic | undefined): string | null | undefined {
  if (v === null) return null;
  return typeof v === "string" && music?.cues.some((m) => m.cue.id === v) ? v : undefined;
}

const cueById = (music: ProjectMusic | undefined, id: string | undefined) => (id === undefined ? undefined : music?.cues.find((m) => m.cue.id === id));

/** A level's pick from a piece, cleaned: in the piece's own order, without what it doesn't have. Undefined = all of it, as it was made. */
export function normaliseMusicPick(v: unknown, music: ProjectMusic | undefined): MusicPick | undefined {
  if (!isRecord(v) || typeof v.cue !== "string" || !Array.isArray(v.stems)) return undefined;
  const wanted = new Set(v.stems as unknown[]);
  const stems = (cueById(music, v.cue)?.cue.stems ?? []).filter((s) => wanted.has(s.id)).map((s) => s.id);
  return stems.length ? { cue: v.cue, stems } : undefined;
}

/** The whole piece a level plays something of; undefined = silence. */
export function levelPiece(music: ProjectMusic | undefined, level: LevelMusic): MusicCue | undefined {
  if (level.music === null) return undefined;
  return cueById(music, level.music) ?? cueById(music, music?.defaultCue);
}

/** What plays of that piece: the ids of stems and arrangements, or null = all of it, as it was made. */
export function levelStems(music: ProjectMusic | undefined, level: LevelMusic): string[] | null {
  const piece = levelPiece(music, level);
  return piece && level.musicPick?.cue === piece.cue.id ? (normaliseMusicPick(level.musicPick, music)?.stems ?? null) : null;
}

/** A piece with only these stems and arrangements in it; null = all. */
export const pickedCue = (m: MusicCue, stems: readonly string[] | null | undefined): MusicCue => (stems?.length ? { ...m, cue: chooseStems(m.cue, stems) } : m);

/** The piece a level plays, with only what the level picked of it; undefined = silence. */
export function levelCue(music: ProjectMusic | undefined, level: LevelMusic): MusicCue | undefined {
  const piece = levelPiece(music, level);
  return piece && pickedCue(piece, levelStems(music, level));
}

export interface StemChoice {
  id: string;
  name: string;
  arrangement: boolean;
  /** The music areas that bring it in; empty = it plays all the time, or would when it is picked. */
  areas: string[];
  /** The names of the arrangements among `picked` that play it. It isn't heard by itself next to those. */
  within: string[];
}

/** What a level can pick from a piece: the arrangements first, then the other stems. */
export function stemChoices(m: MusicCue, picked: readonly string[] = []): StemChoice[] {
  const { stems, states, rules, initial } = m.cue;
  const plays = (state: string | undefined, id: string, section: string | undefined) => states.some((s) => s.id === state && (section === undefined || s.section === section) && (s.mix[id] ?? (section === undefined ? 0 : 1)) > 0);
  const all = stems.map(({ id, name, arrangement, section }): StemChoice => ({
    id, name, arrangement: !!arrangement,
    areas: plays(initial, id, section) ? [] : [...new Set(rules.flatMap((r) => (r.on === MUSIC_EVENTS.enter && r.target && plays(r.state, id, section) ? [r.target] : [])))],
    within: stems.filter((s) => picked.includes(s.id) && s.arrangement?.tracks.some((t) => t.stem === id && t.bars.length > 0)).map((s) => s.name),
  }));
  return [...all.filter((s) => s.arrangement), ...all.filter((s) => !s.arrangement)];
}

/** The music areas a piece has, to pick from. */
export function musicAreas(m: MusicCue): MusicAreaChoice[] {
  const out = new Map<string, MusicAreaChoice>();
  for (const { on, target, state } of m.cue.rules) {
    if (on !== MUSIC_EVENTS.enter || !target || out.has(target)) continue;
    const name = m.cue.states.find((s) => s.id === state)?.name ?? target;
    out.set(target, { name: target, label: state === m.battle ? `${name} (battle)` : name });
  }
  return [...out.values()];
}

/** Does walking into this music area change the piece? */
export const knowsArea = (cue: Cue, name: string): boolean =>
  cue.rules.some((r) => r.on === MUSIC_EVENTS.enter && (r.target === undefined || r.target === name));

/** The piece as it is played: with a rule for its battle music, over all others. Its own battle rules go over them too. */
export function playableCue(m: MusicCue): Cue {
  const { cue, battle } = m;
  const isFight = (r: { on: string }) => r.on === MUSIC_EVENTS.battle;
  const rules = cue.rules.filter((r) => !isFight(r));
  if (battle === undefined || !cue.states.some((s) => s.id === battle)) {
    const top = Math.max(0, ...rules.map((r) => r.priority ?? 0));
    if (!cue.rules.some((r) => isFight(r) && (r.priority ?? 0) <= top)) return cue;
    return { ...cue, rules: cue.rules.map((r) => (isFight(r) ? { ...r, priority: top + 1 + Math.max(0, r.priority ?? 0) } : r)) };
  }
  let id = "battle-music";
  for (let n = 2; rules.some((r) => r.id === id); n++) id = `battle-music-${n}`;
  return addRule({ ...cue, rules }, {
    id, on: MUSIC_EVENTS.battle, off: MUSIC_EVENTS.battleEnd, state: battle, quantize: "bar",
    // The studio's own fades: a long one between loops would hide the first beat.
    fade: cue.sections?.length ? 0.02 : 0.5,
    priority: 1 + Math.max(0, ...rules.map((r) => r.priority ?? 0)),
  });
}

/** Has it music for a fight, chosen here or its own? */
export const hasBattle = (m: MusicCue): boolean => playableCue(m).rules.some((r) => r.on === MUSIC_EVENTS.battle);

/** What of this the piece plays: the areas it knows (in the order given) and the fight. */
export function heldOf(m: MusicCue, now: { areas: readonly string[]; battle: boolean }): { areas: string[]; battle: boolean } {
  const battle = now.battle && hasBattle(m);
  return { areas: battle && m.battleAlone ? [] : now.areas.filter((a) => knowsArea(m.cue, a)), battle };
}

/** The sounds that are heard, by themselves or in an arrangement. `areas`: the last one entered first. */
export function heardParts(m: MusicCue, now: { areas: readonly string[]; battle: boolean }): HeardSound[] {
  const { areas, battle } = heldOf(m, now);
  return heardSounds(playableCue(m), [...areas.reverse().map((a) => [MUSIC_EVENTS.enter, a] as const), ...(battle ? [[MUSIC_EVENTS.battle] as const] : [])]);
}

/** The stems that are heard and how loud, by their ids. */
export function heardStems(m: MusicCue, now: { areas: readonly string[]; battle: boolean }): Map<string, number> {
  const out = new Map<string, number>();
  for (const { stem, volume } of heardParts(m, now)) out.set(stem, (out.get(stem) ?? 0) + volume);
  return out;
}

/** Has it a state that can't be ended, only replaced? */
export const hasLatch = (cue: Cue): boolean => cue.rules.some((r) => r.off === undefined);

/** The names of the sounds a piece plays, once each. */
export const stemSounds = (m: MusicCue): string[] => [...new Set(m.cue.stems.flatMap((s) => s.assetId ?? []))];

/** The Music field of a room or an Area trigger: a music area's name, "" = none. */
export const musicOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Only the pieces some level plays; undefined when there are none. */
export function usedMusic(music: ProjectMusic | undefined, levels: readonly LevelMusic[]): ProjectMusic | undefined {
  if (!music) return undefined;
  const used = new Set(levels.map((l) => levelPiece(music, l)));
  const cues = music.cues.filter((m) => used.has(m));
  if (!cues.length) return undefined;
  return { cues, ...(cueById({ cues }, music.defaultCue) ? { defaultCue: music.defaultCue } : {}) };
}

/** What a Music field offers on a level with this piece. A value the piece doesn't know stays in the list. */
export function musicAreaOptions(piece: MusicCue | undefined, value: string): { value: string; label: string }[] {
  const areas = piece ? musicAreas(piece) : [];
  return [
    { value: "", label: "(none)" },
    ...areas.map((a) => ({ value: a.name, label: a.label })),
    ...(value && !areas.some((a) => a.name === value) ? [{ value, label: piece && knowsArea(piece.cue, value) ? value : `${value} (not in this level's music)` }] : []),
  ];
}
