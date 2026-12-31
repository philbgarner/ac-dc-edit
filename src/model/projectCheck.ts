/**
 * The project check: what is wrong, or looks wrong, with how the levels fit together. Pure.
 *
 * Where the party can get to is worked out generously, so that what is reported is worth a look: furniture and
 * monsters never bar the way, hidden walls are found, and timers, receivers and quest token triggers always go off.
 * Only rock, locked doors and illusory walls that never open are in the way.
 */
import type { CellRef, Level, Link, PlacedObject, Project } from "./types";
import { knowsArea, levelCue, levelPiece, musicOf, stemSounds } from "./music";
import { isSoundFileName, missingSounds, sfxSoundNames, soundData } from "./sound";
import { itemIdsOf } from "./items";
import { normaliseDialogue } from "./dialogue";
import { destinationOf, EXIT_LABELS, exitsOf, playerStartOf, travelKind, type Exit } from "./dungeonLinks";
import { levelBelow, openCell } from "./pitFall";
import { isCheckpoint, isDestructible } from "../traps/registry";
import { isGate } from "../traps/gates";
import { monsterCanCast } from "../traps/monsterMind";
import { footprintCells } from "../traps/target";
import { doorKeyIds, doorTokenRequirements } from "../runtime/keys";
import { tideTokenOf } from "../runtime/tide";
import { parseTokenRequirements, setTokenKeys, startingTokens } from "../runtime/tokens";

export interface Problem {
  /** "error": it can't work. "warning": it may be meant that way. */
  severity: "error" | "warning";
  message: string;
  /** Where to look. Null = the project as a whole. */
  levelId: string | null;
  objectId?: string;
}

/** The link actions that get a locked door open. */
const OPENS: ReadonlySet<string> = new Set(["activate", "toggle", "enable", "open", "unlock"]);
/** These go off without the party being near. */
const GOES_OFF_ALONE: ReadonlySet<string | undefined> = new Set(["timer", "receiver", "tokenTrigger", "gateNot"]);
const STEPS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

const isDoor = (o: PlacedObject) => o.kind === "trap" && o.trapType === "door";

/** Doors that are locked at the start, also by a door lock of an old project. */
function lockedDoors(level: Level): PlacedObject[] {
  return level.objects.filter((o) => isDoor(o) && o.props.startsOpen !== true && (o.props.startsLocked === true || lockOn(level, o) !== undefined));
}

/** The link actions that set an ending off, and those that switch a disabled one on. */
const ACTIVATES: ReadonlySet<string> = new Set(["activate"]);
const ENABLES: ReadonlySet<string> = new Set(["enable", "unlock", "toggle"]);

const isEnding = (o: PlacedObject) => o.kind === "trap" && o.trapType === "ending";

const lockOn = (level: Level, door: CellRef) =>
  level.objects.find((o) => o.kind === "trap" && o.trapType === "doorLock" && o.x === door.x && o.z === door.z && o.props.startsLocked !== false);

/** What a link could set off to open the door, however many links away. */
function openersOf(level: Level, door: PlacedObject): PlacedObject[] {
  const targets = new Set([door.id, lockOn(level, door)?.id]);
  return sourcesOf(level, level.links.filter((l) => targets.has(l.to) && OPENS.has(l.action)));
}

/** Where these links come from, however many links away. */
function sourcesOf(level: Level, links: readonly Link[]): PlacedObject[] {
  const ids = new Set(links.map((l) => l.from));
  // A set takes in what is added while it is walked.
  for (const id of ids) for (const l of level.links) if (l.to === id) ids.add(l.from);
  return level.objects.filter((o) => ids.has(o.id));
}

/** The items the party can take out of this. */
function itemsIn(o: PlacedObject): string[] {
  if (o.kind === "loot") return itemIdsOf(o.props);
  if (o.kind === "item") return typeof o.props.itemId === "string" && o.props.itemId ? [o.props.itemId] : [];
  return o.kind === "monster" || isDestructible(o) ? itemIdsOf({ itemIds: o.props.dropItemIds }) : [];
}

/** The quest tokens this can set. */
function tokensFrom(o: PlacedObject): string[] {
  if (o.kind === "npc") return normaliseDialogue(o.props.dialogue).lines.flatMap((line) => line.choices.flatMap((c) => (c.token ? [c.token.key] : [])));
  return o.kind === "trap" && o.trapType === "questToken" && typeof o.props.key === "string" && o.props.key.trim() ? [o.props.key.trim()] : [];
}

export interface Reach {
  /** The party can stand on it. */
  cell(levelId: string, x: number, z: number): boolean;
  /** The party can stand on it or beside it. */
  object(levelId: string, o: PlacedObject): boolean;
  level(levelId: string): boolean;
  /** The party can set this ending off: stand on it, or, once something is linked to it, get to what activates it. */
  ends(level: Level, o: PlacedObject): boolean;
  /** The ids of the locked doors that can be opened. */
  opened: ReadonlySet<string>;
  items: ReadonlySet<string>;
  tokens: ReadonlySet<string>;
}

/** Everywhere the party can get to from the player start, with every key, token and lever it finds on the way. */
export function reachOf(levels: readonly Level[]): Reach {
  const seen = new Map(levels.map((l) => [l.id, new Uint8Array(l.width * l.height)]));
  const byId = new Map(levels.map((l) => [l.id, l]));
  const entered = new Set<string>();
  const opened = new Set<string>();
  const items = new Set<string>();
  const tokens = new Set(Object.keys(startingTokens(levels)));
  const exits = new Map<string, Exit[]>();
  /** Closed cells: how many locked doors and walls stand on each. */
  const closed = new Map(levels.map((l) => [l.id, new Set<number>()]));
  const locked: { level: Level; door: PlacedObject; openers: PlacedObject[] }[] = [];

  for (const level of levels) {
    for (const e of exitsOf(levels, level)) {
      const key = `${level.id}:${e.from.x},${e.from.z}`;
      exits.set(key, [...(exits.get(key) ?? []), e]);
    }
    for (const o of level.objects) {
      const never = o.kind === "trap" && o.trapType === "illusoryWall" && o.props.blocksMovement !== false && o.props.dispelledBy === "never";
      if (never && !level.links.some((l) => l.to === o.id)) closed.get(level.id)!.add(o.z * level.width + o.x);
    }
    for (const door of lockedDoors(level)) {
      closed.get(level.id)!.add(door.z * level.width + door.x);
      locked.push({ level, door, openers: openersOf(level, door) });
    }
  }

  const cell = (levelId: string, x: number, z: number) => {
    const l = byId.get(levelId);
    return !!l && x >= 0 && z >= 0 && x < l.width && z < l.height && seen.get(levelId)![z * l.width + x] === 1;
  };
  const beside = (levelId: string, c: CellRef) => cell(levelId, c.x, c.z) || STEPS.some(([dx, dz]) => cell(levelId, c.x + dx, c.z + dz));
  const object = (levelId: string, o: PlacedObject) => beside(levelId, o) || footprintCells(o).some((c) => beside(levelId, c));

  /** One that something is linked to goes off by its links alone. */
  const works = (levelId: string, o: PlacedObject) => GOES_OFF_ALONE.has(o.trapType) || (!isGate(o) && object(levelId, o));
  const ends = (level: Level, o: PlacedObject) => {
    const links = level.links.filter((l) => l.to === o.id);
    const linked = (actions: ReadonlySet<string>) =>
      entered.has(level.id) && sourcesOf(level, links.filter((l) => actions.has(l.action))).some((s) => works(level.id, s));
    if (o.props.startsEnabled === false && !linked(ENABLES)) return false;
    return links.length ? linked(ACTIVATES) : cell(level.id, o.x, o.z);
  };

  const queue: { level: Level; x: number; z: number }[] = [];
  /** `arrive`: put there, so it doesn't matter what is on the cell. */
  const visit = (level: Level, x: number, z: number, arrive = false) => {
    if (x < 0 || z < 0 || x >= level.width || z >= level.height) return;
    const i = z * level.width + x;
    const cells = seen.get(level.id)!;
    if (cells[i] || (!arrive && (level.cells.solid[i] || closed.get(level.id)!.has(i)))) return;
    cells[i] = 1;
    entered.add(level.id);
    queue.push({ level, x, z });
  };
  const flood = () => {
    for (let c = queue.pop(); c; c = queue.pop()) {
      for (const [dx, dz] of STEPS) visit(c.level, c.x + dx, c.z + dz);
      for (const { to } of exits.get(`${c.level.id}:${c.x},${c.z}`) ?? []) visit(byId.get(to.levelId)!, to.x, to.z, true);
    }
  };

  const start = playerStartOf(levels);
  if (start) visit(start.level, start.object.x, start.object.z, true);
  // Each round opens at least one door more, so it ends.
  for (let more = true; more; ) {
    flood();
    for (const level of levels) {
      if (!entered.has(level.id)) continue;
      for (const o of level.objects) {
        // It doesn't matter where a Sea stands.
        const tide = tideTokenOf(o);
        if (tide) tokens.add(tide);
        const gives = itemsIn(o);
        const sets = tokensFrom(o);
        if (!gives.length && !sets.length) continue;
        // A token setter can be linked to something far away.
        if (!object(level.id, o) && !(o.kind === "trap" && level.links.some((l) => l.to === o.id))) continue;
        for (const id of gives) items.add(id);
        for (const key of sets) tokens.add(key);
      }
    }
    more = false;
    for (const { level, door, openers } of locked) {
      if (opened.has(door.id)) continue;
      if (!doorKeyIds(door).some((id) => items.has(id)) && !doorTokenRequirements(door).some((r) => tokens.has(r.key)) && !openers.some((o) => works(level.id, o))) continue;
      opened.add(door.id);
      closed.get(level.id)!.delete(door.z * level.width + door.x);
      if (beside(level.id, door)) visit(level, door.x, door.z);
      more = true;
    }
  }
  return { cell, object, level: (id) => entered.has(id), ends, opened, items, tokens };
}

const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(" or ");

/** Why a locked door never opens. */
function doorProblem(project: Pick<Project, "levels" | "items">, level: Level, door: PlacedObject): Pick<Problem, "severity" | "message"> {
  const { levels } = project;
  const keys = doorKeyIds(door);
  const tokens = [...new Set(doorTokenRequirements(door).map((r) => r.key))];
  const openers = openersOf(level, door);
  if (!keys.length && !tokens.length && !openers.length) return { severity: "error", message: "Locked, and nothing opens it: no key, no quest token and no link." };
  const nameOf = (id: string) => project.items.find((i) => i.id === id)?.name ?? id;
  const placed = new Set(levels.flatMap((l) => l.objects.flatMap(itemsIn)));
  const set = setTokenKeys(levels);
  const why: string[] = [];
  const add = (all: string[], known: (id: string) => boolean, unknown: string, away: string) => {
    const [there, missing] = [all.filter(known), all.filter((id) => !known(id))];
    if (there.length) why.push(`${away} ${quoted(there.map(nameOf))}`);
    if (missing.length) why.push(`${unknown} ${quoted(missing.map(nameOf))}`);
  };
  add(keys, (id) => placed.has(id), "no level has the key", "the party can't get to the key");
  add(tokens, (key) => set.has(key), "no level sets the token", "the party can't get to what sets the token");
  if (openers.length) why.push("the party can't get to what is linked to it");
  // The game itself can give a key or set a token that no level has.
  const byGame = keys.some((id) => !placed.has(id)) || tokens.some((key) => !set.has(key));
  return { severity: byGame ? "warning" : "error", message: `Stays locked: ${why.join("; ")}.${byGame ? " Fine if your game gives it." : ""}` };
}

/** Every problem: those of the project first, then level by level. */
export function checkProject(project: Pick<Project, "levels" | "items" | "sounds" | "sfx" | "music">): Problem[] {
  const { levels } = project;
  const out: Problem[] = [];
  const start = playerStartOf(levels);
  if (!start) out.push({ severity: "error", levelId: null, message: "No level has a player start." });
  const saves = levels.some((l) => l.objects.some(isCheckpoint));
  if (!saves) out.push({ severity: "warning", levelId: null, message: "No level has a checkpoint, so the game is never saved." });

  const notThere = (names: readonly string[]) => {
    const missing = missingSounds(project.sounds, names);
    return missing.length ? `The project doesn't have the sound${missing.length === 1 ? "" : "s"} ${missing.map((n) => `"${n}"`).join(", ")}` : "";
  };
  const effects = notThere(sfxSoundNames(project.sfx));
  if (effects) out.push({ severity: "warning", levelId: null, message: `${effects} of the Audio tab. Fine if your game has the file.` });

  for (const piece of project.music?.cues ?? []) {
    const silent = notThere(stemSounds(piece));
    if (silent) out.push({ severity: "warning", levelId: null, message: `${silent} of the music "${piece.cue.name}". Fine if your game has the file.` });
    for (const { area, hp, tokens } of piece.when ?? []) {
      if (hp !== undefined) continue;
      const add = (message: string) => out.push({ severity: "warning", levelId: null, message: `Area ${area} of the music "${piece.cue.name}" ${message}` });
      const { requirements, errors } = parseTokenRequirements(tokens);
      const unset = [...new Set(requirements.map((r) => r.key))].filter((key) => !setTokenKeys(levels).has(key));
      if (errors.length) add(`can't read ${errors.join(", ")} (use name, name=value or name>=n).`);
      else if (!requirements.length) add("waits for a quest token, but none is filled in.");
      if (unset.length) add(`waits for the quest token ${unset.map((k) => `"${k}"`).join(", ")}, which nothing sets. Fine if your game does.`);
    }
  }

  const reach = reachOf(levels);
  const exits = new Map(levels.map((l) => [l.id, exitsOf(levels, l)]));
  const anyEnding = levels.some((l) => l.objects.some((o) => isEnding(o) && reach.ends(l, o)));

  for (const level of levels) {
    const add = (severity: Problem["severity"], message: string, objectId?: string) =>
      out.push({ severity, message, levelId: level.id, ...(objectId ? { objectId } : {}) });

    if (start && !reach.level(level.id)) {
      const ways = levels.filter((l) => l !== level).flatMap((l) => exits.get(l.id)!.filter((e) => e.to.levelId === level.id));
      const cutOff = ways.find((e) => reach.level(e.levelId));
      if (!ways.length) add("error", "Nothing leads to this level.");
      else if (cutOff) {
        const from = levels.find((l) => l.id === cutOff.levelId)!;
        out.push({ severity: "error", levelId: from.id, objectId: cutOff.object.id, message: `The party can't get to ${cutOff.kind === "stairs" ? "these" : "this"} ${EXIT_LABELS[cutOff.kind].toLowerCase()}, the way to "${level.name}".` });
      } else add("error", "Only levels that the party can't get to lead here.");
    }
    if (saves && !level.objects.some(isCheckpoint)) add("warning", "This level has no checkpoint.");

    if (typeof level.music === "string" && !project.music?.cues.some((m) => m.cue.id === level.music)) {
      add("warning", "Its music was deleted, so it plays the project's default.");
    }
    const whole = levelPiece(project.music, level), pick = level.musicPick;
    const lost = whole && pick?.cue === whole.cue.id ? pick.stems.filter((id) => !whole.cue.stems.some((s) => s.id === id)) : [];
    if (whole && lost.length) add("warning", `Its music "${whole.cue.name}" no longer has ${lost.map((id) => `"${id}"`).join(", ")}, which this level picked. Look at the ticks in the Level tab.`);
    const piece = levelCue(project.music, level);
    const noArea = (name: string) =>
      (piece && name && !knowsArea(piece.cue, name) ? `Music area "${name}" isn't in "${piece.cue.name}", so it changes nothing.` : "");
    for (const room of Object.values(level.rooms)) {
      const why = noArea(musicOf(room.music));
      if (why) add("warning", `${room.name}: ${why}`);
    }

    for (const o of level.objects) {
      const lost = o.kind === "trap" && o.trapType === "areaTrigger" ? noArea(musicOf(o.props.music)) : "";
      if (lost) add("warning", lost, o.id);

      if (o.kind === "playerStart" && start && o !== start.object) add("warning", `This player start isn't used: the game begins on "${start.level.name}".`, o.id);

      if (o.kind === "monster" && typeof o.props.castItemId === "string" && o.props.castItemId) {
        const item = project.items.find((i) => i.id === o.props.castItemId);
        if (!item) add("warning", "Casts from an item that isn't in the catalogue. Fine if your game adds it.", o.id);
        else if (!item.spell) add("warning", `Casts nothing: "${item.name}" has no spell.`, o.id);
        else if (!monsterCanCast(item.spell)) add("warning", `Casts nothing: monsters can't use the spell of "${item.name}" (only Damage and Heal).`, o.id);
      }

      if (o.kind === "npc") {
        const missing = normaliseDialogue(o.props.dialogue).lines.filter((l) => l.voice && soundData(project.sounds, l.voice) === undefined);
        if (missing.length) add("warning", `The project doesn't have the voice of ${missing.map((l) => `line ${l.id} ("${l.voice}")`).join(", ")}. Fine if your game has the file.`, o.id);
      }

      // A path or a URL is the game's own business.
      const own = typeof o.props.sound === "string" && isSoundFileName(o.props.sound.trim()) ? [o.props.sound.trim()] : [];
      const silent = notThere([...own, ...sfxSoundNames(o.props.sounds)]);
      if (silent) add("warning", `${silent}. Fine if your game has the file.`, o.id);

      const kind = travelKind(o);
      if (kind) {
        const to = destinationOf(o);
        const target = to && levels.find((l) => l.id === to.levelId);
        if (!to) add("error", "Leads nowhere: it has no destination.", o.id);
        else if (!target) add("error", "Leads to a level that was deleted.", o.id);
        else if (to.x < 0 || to.z < 0 || to.x >= target.width || to.z >= target.height) add("error", `Leads outside "${target.name}".`, o.id);
        else {
          if (!openCell(target, to.x, to.z)) add("error", `Leads into solid rock on "${target.name}", at (${to.x}, ${to.z}).`, o.id);
          if (kind === "stairs" && target !== level && !exits.get(target.id)!.some((e) => e.to.levelId === level.id)) {
            add("warning", `One way: nothing on "${target.name}" leads back here.`, o.id);
          }
        }
      }
      if (o.kind === "trap" && o.trapType === "pit") {
        const below = levelBelow(levels, level.id);
        if (below && !exits.get(level.id)!.some((e) => e.object === o)) add("warning", `Drops nobody: "${below.name}" is solid rock below it.`, o.id);
      }
    }
    if (start) {
      for (const o of level.objects) {
        if (!isEnding(o) || reach.ends(level, o)) continue;
        const links = level.links.filter((l) => l.to === o.id);
        const why = links.length && !links.some((l) => ACTIVATES.has(l.action))
          ? "Never goes off: something is linked to this ending, but no link activates it."
          : anyEnding ? "The party can't reach this ending." : "The party can't reach this ending, or any other.";
        add(anyEnding ? "warning" : "error", why, o.id);
      }
    }
    for (const door of lockedDoors(level)) {
      if (reach.opened.has(door.id)) continue;
      const { severity, message } = doorProblem(project, level, door);
      const hopeless = !doorKeyIds(door).length && !doorTokenRequirements(door).length && !openersOf(level, door).length;
      // Behind another locked door, that other one is the problem.
      if (hopeless || reach.object(level.id, door)) add(severity, message, door.id);
    }
  }
  return out;
}
