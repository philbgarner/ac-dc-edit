/**
 * The player's party: everyone who stands on the player's square, fighting as one. It has one HP
 * pool (clamped 0..maxHp) plus numeric stats: the melee stats the session reads (ac, attackBonus,
 * damageDice, damageDie, damageBonus) and any host-defined ones ("torch", ...) it stores and
 * reports but doesn't interpret. Framework-free and renderer-free, so it's unit-testable; the
 * session (./session) turns the callbacks into "stat"/"hp" events and decides when the party is
 * dead (HP 0).
 */

import { DAMAGE_TYPES, isDamageType, type DamageType } from "../model/damage";

/** How the party starts (built from the player start's props plus the host's LoadOptions). */
export interface PartyDef {
  /** Maximum HP (a whole number, at least 1). */
  maxHp: number;
  /** Starting HP. Default: maxHp. */
  hp?: number;
  /** Numeric stats, e.g. { ac: 4, attackBonus: 2, torch: 3 }. */
  stats?: Record<string, number>;
  /** The type of the party's melee damage (not a stat: stats are numbers). Default: slashing. */
  damageType?: DamageType;
}

/** The party's current state (a copy; changing it does nothing). */
export interface PartyState {
  hp: number;
  maxHp: number;
  /** hp is 0. */
  down: boolean;
  stats: Record<string, number>;
}

/** One stat changed. `stat` is "hp", "maxHp" or another stat name. */
export interface StatChange {
  stat: string;
  value: number;
  /** The previous value (undefined when the stat didn't exist before). */
  prev: number | undefined;
}

/** The party's HP or maxHp changed. */
export interface HpChange {
  hp: number;
  maxHp: number;
  prev: number;
}

/** The party as a checkpoint saves it (Party.snapshot). */
export interface PartySnapshot {
  hp: number;
  maxHp: number;
  stats: Record<string, number>;
}

export interface Party {
  state(): PartyState;
  /** Set any stat. "hp" is clamped to 0..maxHp, "maxHp" to >= 1 (lowering it lowers hp too). Throws on a bad name or a non-finite value. */
  setStat(stat: string, value: number): void;
  /** Take `amount` off the pool (at most the HP left); `lethal` drops it to 0. Returns the HP actually lost and the result. */
  damage(amount: number, opts?: { lethal?: boolean }): { amount: number; hp: number; maxHp: number };
  /** Add up to `amount` HP, capped at maxHp. Returns the HP gained. */
  heal(amount: number): number;
  /** Back to the starting definition. */
  reset(): void;
  /** The saved values (plain JSON data, for a checkpoint). */
  snapshot(): PartySnapshot;
  /**
   * Put the saved values back (a checkpoint). Validated first (nothing changes on a throw). Fires
   * hp/stat changes only for values that differ; stats the save lacks are removed (no event, as reset()).
   */
  restore(snap: PartySnapshot): void;
}

/** The melee stats the session reads from the pool's stats, with their defaults (a 1d6 blow, AC 9, +0). */
export const COMBAT_STAT_DEFAULTS = { ac: 9, attackBonus: 0, damageDice: 1, damageDie: 6, damageBonus: 0 } as const;

/** The player start's party stats as partyStatsOf (traps/registry) cleans them. */
export interface StartStats {
  hp: number;
  ac: number;
  attackBonus: number;
  dice: { count: number; sides: number; modifier: number };
  damageType?: DamageType;
}

/**
 * The party's definition from the player start's stats and the host's overrides: `maxHp` (default the
 * start's hp), `hp` (default maxHp) and `stats`, merged over the start's (so `{ ac: 4 }` keeps its
 * damage). The start's damage dice become the damageDice / damageDie / damageBonus stats.
 */
export function partyDefOf(start: StartStats, host: { maxHp?: number; hp?: number; stats?: Record<string, number>; damageType?: DamageType } = {}): PartyDef {
  const stats: Record<string, number> = {
    ac: start.ac, attackBonus: start.attackBonus,
    damageDice: start.dice.count, damageDie: start.dice.sides, damageBonus: start.dice.modifier,
  };
  if (host.stats !== undefined) {
    checkStats(host.stats, "stats");
    for (const [k, v] of Object.entries(host.stats)) stats[k] = v;
  }
  const damageType = host.damageType !== undefined ? host.damageType : start.damageType;
  return { maxHp: host.maxHp ?? start.hp, ...(host.hp !== undefined ? { hp: host.hp } : {}), stats, ...(damageType !== undefined ? { damageType } : {}) };
}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const RESERVED = new Set(["hp", "maxHp", "__proto__", "constructor", "prototype"]);

function finite(n: unknown, what: string): number {
  if (typeof n !== "number" || !Number.isFinite(n)) throw new Error(`Roguelike: ${what} must be a finite number (got ${String(n)})`);
  return n;
}

function checkStats(stats: unknown, what: string): void {
  if (!stats || typeof stats !== "object" || Array.isArray(stats)) throw new Error(`Roguelike: ${what} must be an object`);
  for (const [k, v] of Object.entries(stats)) {
    if (RESERVED.has(k)) throw new Error(`Roguelike: ${what} can't hold a stat named "${k}"${k === "hp" || k === "maxHp" ? " (use hp/maxHp)" : ""}`);
    finite(v, `${what} "${k}"`);
  }
}

/**
 * Check a saved party (throws a readable Error): an object { hp, maxHp, stats } with finite
 * numbers, maxHp at least 1.
 */
export function validatePartySnapshot(snap: unknown): asserts snap is PartySnapshot {
  if (!snap || typeof snap !== "object" || Array.isArray(snap)) throw new Error("Roguelike: saved party must be an object { hp, maxHp, stats }");
  const m = snap as Record<string, unknown>;
  if (finite(m.maxHp, "saved party maxHp") < 1) throw new Error("Roguelike: saved party maxHp must be at least 1");
  finite(m.hp, "saved party hp");
  checkStats(m.stats, "saved party stats");
}

/** Validate the party definition (throws with a readable message). */
export function validateParty(def: PartyDef): void {
  if (!def || typeof def !== "object" || Array.isArray(def)) throw new Error("Roguelike: the party definition must be an object { maxHp, hp?, stats? }");
  if (finite(def.maxHp, "maxHp") < 1) throw new Error("Roguelike: maxHp must be at least 1");
  if (def.hp !== undefined) finite(def.hp, "hp");
  if (def.stats !== undefined) checkStats(def.stats, "stats");
  if (def.damageType !== undefined && !isDamageType(def.damageType))
    throw new Error(`Roguelike: damageType must be one of ${DAMAGE_TYPES.join(", ")} (got "${String(def.damageType)}")`);
}

export function createParty(
  def: PartyDef,
  onStat: (c: StatChange) => void = () => {},
  onHp: (c: HpChange) => void = () => {},
): Party {
  validateParty(def);
  const fresh = (): PartySnapshot => {
    const maxHp = Math.max(1, Math.round(def.maxHp));
    return { maxHp, hp: Math.max(0, Math.min(maxHp, Math.round(def.hp ?? maxHp))), stats: { ...def.stats } };
  };
  const m = fresh();

  function setHp(n: number) {
    const next = Math.max(0, Math.min(m.maxHp, Math.round(n)));
    if (next === m.hp) return;
    const prev = m.hp;
    m.hp = next;
    onStat({ stat: "hp", value: next, prev });
    onHp({ hp: next, maxHp: m.maxHp, prev });
  }

  function setMaxHp(n: number) {
    const next = Math.max(1, Math.round(n));
    if (next === m.maxHp) return;
    const prev = m.maxHp;
    m.maxHp = next;
    onStat({ stat: "maxHp", value: next, prev });
    if (m.hp > next) setHp(next);
    else onHp({ hp: m.hp, maxHp: next, prev: m.hp });
  }

  function set(stat: string, value: number) {
    if (stat === "hp") return setHp(value);
    if (stat === "maxHp") return setMaxHp(value);
    const prev = own(m.stats, stat) ? m.stats[stat] : undefined;
    if (prev === value) return;
    m.stats[stat] = value;
    onStat({ stat, value, prev });
  }

  /** maxHp first, so the hp isn't clamped by the current maximum; stats not in `s` are dropped silently. */
  function putBack(s: PartySnapshot) {
    setMaxHp(s.maxHp);
    setHp(s.hp);
    for (const k of Object.keys(m.stats)) if (!own(s.stats, k)) delete m.stats[k];
    for (const [k, v] of Object.entries(s.stats)) set(k, v);
  }

  return {
    state: () => ({ hp: m.hp, maxHp: m.maxHp, down: m.hp <= 0, stats: { ...m.stats } }),
    setStat(stat, value) {
      if (typeof stat !== "string" || !stat) throw new Error("Roguelike: stat name must be a non-empty string");
      if (stat === "__proto__" || stat === "constructor" || stat === "prototype") throw new Error(`Roguelike: a stat can't be named "${stat}"`);
      set(stat, finite(value, `stat "${stat}"`));
    },
    damage(amount, opts = {}) {
      const before = m.hp;
      const dmg = Math.max(0, Number.isFinite(amount) ? amount : 0);
      if (before > 0) setHp(opts.lethal ? 0 : m.hp - dmg);
      return { amount: before - m.hp, hp: m.hp, maxHp: m.maxHp };
    },
    heal(amount) {
      const before = m.hp;
      const n = Math.max(0, Number.isFinite(amount) ? amount : 0);
      setHp(m.hp + n);
      return m.hp - before;
    },
    reset: () => putBack(fresh()),
    snapshot: () => ({ hp: m.hp, maxHp: m.maxHp, stats: { ...m.stats } }),
    restore(snap) {
      validatePartySnapshot(snap);
      putBack({ hp: snap.hp, maxHp: snap.maxHp, stats: { ...snap.stats } });
    },
  };
}
