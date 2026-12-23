/**
 * When a number box applies its text (IntInput and FloatInput). Pure, so the rules are tested without
 * a DOM. An unchanged number is never applied: every apply is an undo step, and clears redo.
 */
export interface NumberRule { min: number; max: number; integer: boolean }

/** The number in `text`, or null. integer: parseInt(text, 10); else parseFloat(text). Not finite = null. */
export function readNumber(text: string, rule: NumberRule): number | null {
  const num = rule.integer ? parseInt(text, 10) : parseFloat(text);
  return Number.isFinite(num) ? num : null;
}

/**
 * Does a number equal to the one shown still count as a choice? Yes when the box shows no value (`mixed`), and
 * when it shows a stand-in for one that isn't set (`unset`: an automatic depth, an unticked height) and the user
 * typed in it or pressed Enter. Clicking in and out never counts.
 */
export function appliesUnchanged(mixed: boolean, unset: boolean, entered: boolean): boolean {
  return mixed || (unset && entered);
}

/** While typing: the value to apply now, or null (blank, out of range, or, unless `force`, what the field already holds). */
export function typedNumber(text: string, rule: NumberRule, current: number, force: boolean): number | null {
  const num = readNumber(text, rule);
  if (num === null || num < rule.min || num > rule.max || (!force && num === current)) return null;
  return num;
}

/** On blur or Enter. `apply`: the value to send, or null. `reset`: put the current value's text back. `force`: see appliesUnchanged. */
export function committedNumber(text: string, rule: NumberRule, current: number, force: boolean): { apply: number | null; reset: boolean } {
  const num = readNumber(text, rule);
  if (num === null) return { apply: null, reset: true };
  const clamped = Math.min(Math.max(num, rule.min), rule.max);
  if (!force && clamped === current) return { apply: null, reset: true };
  return { apply: clamped, reset: false };
}
