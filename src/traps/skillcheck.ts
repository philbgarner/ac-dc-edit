/**
 * Skill checks: the pass/fail rolls the simulator makes (disarm, spotting, saves, to-hit) and the
 * session's rest-point ambush roll (d6 over), described as one plain object so a host can show a single "check passed / failed" result
 * (dice popup, sound). Pure and framework-free: the simulator builds these and hands them to
 * its `onCheck` option; the session raises them as the "skillcheck" event.
 */

export type SkillCheckKind = "disarm" | "detect" | "save" | "attack" | "ambush";

/**
 * One roll and its result.
 *
 * `direction` "under" succeeds when `roll <= target` (disarm, detect); "over" when
 * `roll + bonus >= target` (saves, every to-hit). Party and monster to-hit also have the natural-20-always-hits
 * and natural-1-always-misses rule (blade traps don't: theirs is plain roll + bonus), so `success` is
 * authoritative: never recompute it from the numbers.
 * `roll` is the raw die; it is absent when nothing was rolled (a host-forced or certain disarm).
 */
export interface SkillCheck {
  check: SkillCheckKind;
  success: boolean;
  /** Who rolled: the party (disarm, detect, saves, party attacks), a monster, or a trap (blades). */
  actor: "party" | "monster" | "trap";
  dice: "d2" | "d6" | "d20";
  direction: "under" | "over";
  target: number;
  roll?: number;
  bonus?: number;
  /** The trap or monster the check belongs to (the attacker for attacks). */
  sourceId?: string;
  /** The one attacked (attacks only). */
  targetId?: string;
  /** The source object's cell. */
  x: number;
  z: number;
  text: string;
}

/** What the builders take: a SkillCheck without the parts they work out. */
export interface CheckInput {
  check: SkillCheckKind;
  actor: SkillCheck["actor"];
  dice: SkillCheck["dice"];
  target: number;
  roll?: number;
  bonus?: number;
  /** Overrides the result worked out from the numbers (needed for to-hit's natural 1 and 20). */
  success?: boolean;
  sourceId?: string;
  targetId?: string;
  x: number;
  z: number;
  /** The start of the text, e.g. "Save vs poison". */
  label: string;
  /** Words for the result (default "passed" and "failed"). */
  pass?: string;
  fail?: string;
}

function build(i: CheckInput, direction: SkillCheck["direction"], success: boolean, need: string): SkillCheck {
  const bonus = i.bonus;
  const result = success ? i.pass ?? "passed" : i.fail ?? "failed";
  const sign = bonus ? `${bonus > 0 ? "+" : ""}${bonus}` : "";
  const text = i.roll === undefined ? `${i.label}: automatic - ${result}` : `${i.label}: rolled ${i.roll}${sign} (needs ${need}) - ${result}`;
  return {
    check: i.check, success, actor: i.actor, dice: i.dice, direction, target: i.target,
    ...(i.roll !== undefined ? { roll: i.roll } : {}),
    ...(bonus !== undefined ? { bonus } : {}),
    ...(i.sourceId !== undefined ? { sourceId: i.sourceId } : {}),
    ...(i.targetId !== undefined ? { targetId: i.targetId } : {}),
    x: i.x, z: i.z, text,
  };
}

/** A roll-under check: passes on `roll <= target` unless `success` says otherwise. */
export function underCheck(i: CheckInput): SkillCheck {
  return build(i, "under", i.success ?? (i.roll !== undefined && i.roll <= i.target), `${i.target} or less`);
}

/** A roll-over check: passes on `roll + bonus >= target` unless `success` says otherwise. */
export function overCheck(i: CheckInput): SkillCheck {
  return build(i, "over", i.success ?? (i.roll !== undefined && i.roll + (i.bonus ?? 0) >= i.target), `${i.target}+`);
}
