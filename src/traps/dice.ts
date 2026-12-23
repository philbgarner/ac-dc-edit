/** Random source returning [0, 1) — atomic-core's makeRng(seed) satisfies this. */
export type Rng = () => number;

export interface Dice {
  count: number;
  sides: number;
  modifier: number;
}

const DICE_RE = /^\s*(\d*)\s*[dD]\s*(\d+)\s*(?:([+-])\s*(\d+))?\s*$/;
const FLAT_RE = /^\s*([+-]?\d+)\s*$/;

/** Parse "2d6", "d8", "1d4+1", "3d6 - 2" or a flat number like "5". Returns null if invalid. */
export function parseDice(text: string): Dice | null {
  const flat = FLAT_RE.exec(text);
  if (flat) return { count: 0, sides: 0, modifier: parseInt(flat[1], 10) };
  const m = DICE_RE.exec(text);
  if (!m) return null;
  const count = m[1] === "" ? 1 : parseInt(m[1], 10);
  const sides = parseInt(m[2], 10);
  if (count < 1 || count > 100 || sides < 1 || sides > 1000) return null;
  const modifier = m[3] ? (m[3] === "-" ? -1 : 1) * parseInt(m[4], 10) : 0;
  return { count, sides, modifier };
}

export function isValidDice(text: string): boolean {
  return parseDice(text) !== null;
}

export function formatDice(d: Dice): string {
  if (d.count === 0) return String(d.modifier);
  const mod = d.modifier ? (d.modifier > 0 ? `+${d.modifier}` : `${d.modifier}`) : "";
  return `${d.count}d${d.sides}${mod}`;
}

export function rollDie(sides: number, rng: Rng): number {
  return 1 + Math.floor(rng() * sides);
}

/** Roll a dice expression. Invalid text rolls 0. Never returns below 0. */
export function rollDice(text: string, rng: Rng): number {
  const d = parseDice(text);
  if (!d) return 0;
  let total = d.modifier;
  for (let i = 0; i < d.count; i++) total += rollDie(d.sides, rng);
  return Math.max(0, total);
}

export function diceRange(text: string): [number, number] | null {
  const d = parseDice(text);
  if (!d) return null;
  return [Math.max(0, d.count + d.modifier), Math.max(0, d.count * d.sides + d.modifier)];
}
