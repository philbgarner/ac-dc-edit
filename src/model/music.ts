/**
 * Music: the pieces a project holds, made in undersong's studio, and which one a level plays. Pure.
 *
 * A piece's events are ours: `enter` and `leave` with the name of a music area, `battle` and `battleend`. Rooms and Area
 * triggers hold a music area's name, not an id, so a piece can be replaced without touching the map.
 */
import { addRule, parseProject, type Cue } from "undersong";

export interface MusicCue {
  /** `cue.id` is ours (newId("cue")), and each stem's `assetId` is the name of a sound in Project.sounds. */
  cue: Cue;
  /** Who made it, in their own words. Absent = none. */
  credits?: string;
  /** The id of the state a fight switches to. Absent = a fight changes nothing, unless the piece has a battle rule of its own. */
  battle?: string;
  /** A fight silences the layers of the music areas. Absent = its music is added to them. */
  battleAlone?: true;
}

export interface ProjectMusic {
  cues: MusicCue[];
  /** The piece of levels that choose none. Absent = silence. */
  defaultCue?: string;
}

export const MAX_CUES = 64;
/** The events a piece is sent. */
export const MUSIC_EVENTS = { enter: "enter", leave: "leave", battle: "battle", battleEnd: "battleend" } as const;

export interface MusicAreaChoice { name: string; label: string }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One piece from untrusted data; undefined when undersong can't play it. */
export function cleanCue(v: unknown): Cue | undefined {
  if (!isRecord(v) || !Array.isArray(v.stems)) return undefined;
  const ids = new Set<string>();
  for (const s of v.stems as unknown[]) if (isRecord(s) && typeof s.assetId === "string") ids.add(s.assetId);
  // undersong only reads whole projects. Our sound names may not suit its rules for file names, so it gets others.
  const assets = [...ids].map((id, i) => ({ id, file: `${i}.ogg` }));
  try {
    return parseProject(JSON.stringify({ format: "undersong", version: 1, assets, cues: [v] })).cues[0];
  } catch {
    return undefined;
  }
}

/** A project's music, cleaned; undefined when no piece is left. */
export function normaliseMusic(v: unknown): ProjectMusic | undefined {
  if (!isRecord(v) || !Array.isArray(v.cues)) return undefined;
  const cues = new Map<string, MusicCue>();
  for (const raw of v.cues as unknown[]) {
    if (cues.size >= MAX_CUES) break;
    const cue = isRecord(raw) ? cleanCue(raw.cue) : undefined;
    if (!cue || cues.has(cue.id)) continue;
    const { credits, battle, battleAlone } = raw as Record<string, unknown>;
    cues.set(cue.id, {
      cue,
      ...(typeof credits === "string" && credits.trim() ? { credits } : {}),
      ...(cue.states.some((s) => s.id === battle) ? { battle: battle as string } : {}),
      ...(battleAlone === true ? { battleAlone } : {}),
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

/** The piece a level plays; undefined = silence. */
export function levelCue(music: ProjectMusic | undefined, level: { music?: string | null }): MusicCue | undefined {
  if (level.music === null) return undefined;
  return cueById(music, level.music) ?? cueById(music, music?.defaultCue);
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

/** The stems that are heard and how loud, as undersong mixes them. `areas`: the last one entered first. */
export function heardStems(m: MusicCue, now: { areas: readonly string[]; battle: boolean }): Map<string, number> {
  const cue = playableCue(m);
  const { areas, battle } = heldOf(m, now);
  // The latest first, and of one event the last rule. A fight's place doesn't matter: it goes over all.
  const held = [
    ...(battle ? cue.rules.filter((r) => r.on === MUSIC_EVENTS.battle).reverse() : []),
    ...areas.flatMap((a) => cue.rules.filter((r) => r.on === MUSIC_EVENTS.enter && (r.target === undefined || r.target === a)).reverse()),
  ].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  const states = [...held.map((r) => r.state), cue.initial].flatMap((id) => cue.states.find((s) => s.id === id) ?? []);
  const section = states.find((s) => s.section !== undefined)?.section;
  const out = new Map<string, number>();
  for (const s of cue.stems) {
    if (s.section !== undefined && s.section !== section) continue;
    const asked = states.find((st) => Object.prototype.hasOwnProperty.call(st.mix, s.id))?.mix[s.id] ?? (s.section === undefined ? 0 : 1);
    if (asked * s.volume > 0) out.set(s.id, asked * s.volume);
  }
  return out;
}

/** Has it a state that can't be ended, only replaced? */
export const hasLatch = (cue: Cue): boolean => cue.rules.some((r) => r.off === undefined);

/** The names of the sounds a piece plays, once each. */
export const stemSounds = (m: MusicCue): string[] => [...new Set(m.cue.stems.map((s) => s.assetId))];

/** The Music field of a room or an Area trigger: a music area's name, "" = none. */
export const musicOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Only the pieces some level plays; undefined when there are none. */
export function usedMusic(music: ProjectMusic | undefined, levels: readonly { music?: string | null }[]): ProjectMusic | undefined {
  if (!music) return undefined;
  const used = new Set(levels.map((l) => levelCue(music, l)));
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
