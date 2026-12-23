/**
 * Initiative and encounter tracking for turn-based combat. Pure and
 * framework-free: the rng is injected, the arithmetic is a host callback, so
 * it's unit-tested on its own. The session feeds it the simulator's engaged
 * monsters after every turn (see session.ts).
 *
 * The party rolls once, as one entity (everyone stands on one square). A step
 * is "the party acts, then the monsters act", so in the steady state the
 * monsters that scored below the party act first (right after the party), then
 * those that scored above it (before the party's next action). The opening
 * strike covers the monsters above the party in round one.
 */
import { isValidDice, rollDice, type Rng } from "../traps/dice";

export type InitiativeEntity =
  | { kind: "party"; id: "party" }
  | { kind: "monster"; id: string; name: string; hitDice: number; props: Record<string, unknown> };

export interface InitiativeOptions {
  /** Dice notation for the roll (src/traps/dice.ts). Default "1d20"; invalid text falls back to it. */
  dice?: string;
  /** Turn a roll into a score. Default: (entity, roll) => roll (pure random). Non-finite results count as the roll. */
  score?: (entity: InitiativeEntity, roll: number) => number;
  /** Who wins a party–monster tie: "party" (default), "monster", or "reroll" (both roll again until it breaks; after 10 tries the party wins). */
  ties?: "party" | "monster" | "reroll";
  /** Monsters that engage mid-fight: "roll" (default: roll and slot in by score) or "last" (act after everyone). */
  joiners?: "roll" | "last";
}

export interface InitiativeEntry {
  /** "party" or a monster object id. */
  id: string;
  kind: "party" | "monster";
  /** The party, or the monster's name. */
  name: string;
  roll: number;
  score: number;
}

export interface EncounterChange {
  /** Combat just began (the first engaged monster). */
  started: boolean;
  /** Combat just ended (nothing is engaged any more). */
  ended: boolean;
  /** Monsters that joined a fight already on (not reported on `started`). */
  joined: string[];
  /** Monsters that left the fight (died, gave up, lost the party). */
  left: string[];
}

export interface Encounter {
  readonly active: boolean;
  /** Feed the engaged set after every step (monsters in placement order, plus optionally the party entity). */
  update(engaged: readonly InitiativeEntity[]): EncounterChange;
  /** Current order, first to act first; the party is one entry. Empty when not active. */
  order(): InitiativeEntry[];
  /** Monster ids that act before the party (the opening strike). */
  ahead(): string[];
  /** Monster order to pass as TurnInput.order: those below the party first, then those above. */
  monsterOrder(): string[];
  /** Forget the fight; the next one rolls fresh. */
  end(): void;
}

export const DEFAULT_INITIATIVE_DICE = "1d20";
const MAX_REROLLS = 10;

interface Slot extends InitiativeEntry {
  /** Ties with the party: does this monster go first? */
  beatsParty: boolean;
  /** Joined with joiners: "last": acts after everyone, in join order. */
  last: boolean;
  joinSeq: number;
}

export function createEncounter(opts: InitiativeOptions, rng: Rng): Encounter {
  const dice = opts.dice && isValidDice(opts.dice) ? opts.dice : DEFAULT_INITIATIVE_DICE;
  const ties = opts.ties ?? "party";
  const joiners = opts.joiners ?? "roll";
  const scoreOf = (e: InitiativeEntity, roll: number) => {
    const s = opts.score ? opts.score(e, roll) : roll;
    return Number.isFinite(s) ? s : roll;
  };
  const roll = (e: InitiativeEntity) => {
    const r = rollDice(dice, rng);
    return { roll: r, score: scoreOf(e, r) };
  };

  let active = false;
  let party: Slot | null = null;
  let partyEntity: InitiativeEntity = { kind: "party", id: "party" };
  const monsters = new Map<string, Slot>();
  /** Placement order (index in the latest engaged list), for monster–monster ties. */
  let place = new Map<string, number>();
  let joinSeq = 0;

  /** Break a party–monster tie at the same score. */
  function beats(e: InitiativeEntity, score: number): boolean {
    if (!party || score !== party.score) return false;
    if (ties === "monster") return true;
    if (ties === "party") return false;
    for (let i = 0; i < MAX_REROLLS; i++) {
      const p = roll(partyEntity).score;
      const m = roll(e).score;
      if (m !== p) return m > p;
    }
    return false;
  }

  function slotFor(e: Extract<InitiativeEntity, { kind: "monster" }>, last: boolean): Slot {
    const r = roll(e);
    return { id: e.id, kind: "monster", name: e.name, ...r, beatsParty: last ? false : beats(e, r.score), last, joinSeq: joinSeq++ };
  }

  /** Higher score first; equal scores: the tie rule against the party, then placement order. */
  function compare(a: Slot, b: Slot): number {
    if (a.score !== b.score) return b.score - a.score;
    if (a.kind === "party") return b.beatsParty ? 1 : -1;
    if (b.kind === "party") return a.beatsParty ? -1 : 1;
    if (a.beatsParty !== b.beatsParty) return a.beatsParty ? -1 : 1;
    return (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0);
  }

  function sorted(): Slot[] {
    if (!active || !party) return [];
    const ranked = [party, ...[...monsters.values()].filter((s) => !s.last)].sort(compare);
    const last = [...monsters.values()].filter((s) => s.last).sort((a, b) => a.joinSeq - b.joinSeq);
    return [...ranked, ...last];
  }

  const strip = (s: Slot): InitiativeEntry => ({ id: s.id, kind: s.kind, name: s.name, roll: s.roll, score: s.score });

  function reset() {
    active = false;
    party = null;
    monsters.clear();
    place = new Map();
    joinSeq = 0;
  }

  return {
    get active() { return active; },
    update(engaged) {
      const change: EncounterChange = { started: false, ended: false, joined: [], left: [] };
      const p = engaged.find((e) => e.kind === "party");
      if (p) partyEntity = p;
      const foes = engaged.filter((e): e is Extract<InitiativeEntity, { kind: "monster" }> => e.kind === "monster");
      if (!foes.length) {
        if (active) {
          change.ended = true;
          change.left = [...monsters.keys()];
          reset();
        }
        return change;
      }
      place = new Map(foes.map((f, i) => [f.id, i]));
      if (!active) {
        active = true;
        change.started = true;
        party = { id: "party", kind: "party", name: "party", ...roll(partyEntity), beatsParty: false, last: false, joinSeq: joinSeq++ };
        for (const f of foes) monsters.set(f.id, slotFor(f, false));
        return change;
      }
      const ids = new Set(foes.map((f) => f.id));
      for (const id of [...monsters.keys()]) {
        if (ids.has(id)) continue;
        monsters.delete(id);
        change.left.push(id);
      }
      for (const f of foes) {
        if (monsters.has(f.id)) continue;
        monsters.set(f.id, slotFor(f, joiners === "last"));
        change.joined.push(f.id);
      }
      return change;
    },
    order: () => sorted().map(strip),
    ahead() {
      const all = sorted();
      const i = all.findIndex((s) => s.kind === "party");
      return all.slice(0, Math.max(0, i)).map((s) => s.id);
    },
    monsterOrder() {
      const all = sorted();
      const i = all.findIndex((s) => s.kind === "party");
      if (i < 0) return [];
      return [...all.slice(i + 1), ...all.slice(0, i)].map((s) => s.id);
    },
    end: reset,
  };
}
