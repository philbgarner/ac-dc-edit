/**
 * The session-wide quest token dictionary: string keys mapped to a string, number or
 * boolean. Framework-free and renderer-free, so it's unit-testable; the session
 * (./session) turns the change callback into "tokenchange" and "broadcast" events.
 * Also the pure helpers around it: op maths, authored-text parsing, door requirements
 * and the player start's starting tokens.
 */
import type { Level } from "../model/types";
import { normaliseDialogue } from "../model/dialogue";
import { conditionKeys } from "../model/dialogueCondition";
import { dialogueTextKeys } from "../model/dialogueText";
import { tideTokenOf } from "./tide";

export type TokenValue = string | number | boolean;
export type TokenOp = "set" | "clear" | "increment" | "decrement";

/** One token changed. `op` is "set" for direct writes and "clear" when the key was deleted. */
export interface TokenChange {
  key: string;
  /** The new value (undefined = the key was deleted). */
  value: TokenValue | undefined;
  prev: TokenValue | undefined;
  op: TokenOp;
  sourceId?: string;
}

export interface Tokens {
  get(key: string): TokenValue | undefined;
  /** A plain-object copy. */
  all(): Record<string, TokenValue>;
  /** Write a token; `undefined` deletes it. Equal values change nothing. Throws on a blank key or bad value. */
  set(key: string, value: TokenValue | undefined, sourceId?: string): void;
  /** Apply an op (see applyTokenOp). */
  apply(key: string, op: TokenOp, value?: TokenValue, sourceId?: string): void;
  /** Back to the initial tokens, without firing changes. */
  reset(): void;
  /** Replace every token with a saved record (a checkpoint), without firing changes. Validated first (see validateTokenRecord). */
  restore(record: Record<string, TokenValue>): void;
}

/** Check a saved token record (throws a readable Error): a plain object of non-blank keys to token values. */
export function validateTokenRecord(v: unknown): asserts v is Record<string, TokenValue> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Roguelike: saved tokens must be an object of key → value");
  for (const [k, x] of Object.entries(v)) {
    if (!k.trim()) throw new Error("Roguelike: a saved token key must be a non-empty string");
    checkValue(k, x);
  }
}

/** Is this a storable token value (string, finite number or boolean)? */
export function isTokenValue(v: unknown): v is TokenValue {
  return typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
}

function cleanKey(key: unknown): string {
  const k = typeof key === "string" ? key.trim() : "";
  if (!k) throw new Error("Roguelike: a token key must be a non-empty string");
  return k;
}

function checkValue(key: string, v: unknown): TokenValue {
  if (!isTokenValue(v)) throw new Error(`Roguelike: token "${key}" must be a string, a finite number or a boolean (got ${String(v)})`);
  return v;
}

/** The result of an op on the current value (undefined = no value / delete). Pure. */
export function applyTokenOp(current: TokenValue | undefined, op: TokenOp, value?: TokenValue): TokenValue | undefined {
  switch (op) {
    case "set": return value;
    case "clear": return undefined;
    default: {
      const amount = typeof value === "number" && Number.isFinite(value) ? value : 1;
      const base = typeof current === "number" ? current : 0;
      return op === "increment" ? base + amount : base - amount;
    }
  }
}

export function createTokens(initial: Record<string, TokenValue> = {}, onChange: (c: TokenChange) => void = () => {}): Tokens {
  const start = new Map<string, TokenValue>();
  for (const [k, v] of Object.entries(initial)) start.set(cleanKey(k), checkValue(k, v));
  let map = new Map(start);

  function write(rawKey: string, value: TokenValue | undefined, op: TokenOp, sourceId?: string) {
    const key = cleanKey(rawKey);
    if (value !== undefined) checkValue(key, value);
    const prev = map.get(key);
    if (prev === value) return;
    if (value === undefined) map.delete(key);
    else map.set(key, value);
    onChange({ key, value, prev, op: value === undefined ? "clear" : op, ...(sourceId !== undefined ? { sourceId } : {}) });
  }

  return {
    get: (key) => map.get(typeof key === "string" ? key.trim() : key),
    all: () => Object.fromEntries(map),
    set: (key, value, sourceId) => write(key, value, "set", sourceId),
    apply(key, op, value, sourceId) {
      const k = cleanKey(key);
      const next = applyTokenOp(map.get(k), op, value);
      write(k, next, op, sourceId);
    },
    reset() { map = new Map(start); },
    restore(record) {
      validateTokenRecord(record);
      map = new Map(Object.entries(record).map(([k, v]) => [k.trim(), v]));
    },
  };
}

/** Authored text to a value: "true"/"false" (any case) are booleans, plain decimals numbers, the rest trimmed text. */
export function parseTokenValue(text: string): TokenValue {
  const t = String(text).trim();
  const lower = t.toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

/** A value as the editor shows it (the inverse of parseTokenValue for typical values). */
export function formatTokenValue(v: TokenValue): string {
  return String(v);
}

export type TokenRequirement =
  | { kind: "truthy"; key: string; text: string }
  | { kind: "equals"; key: string; value: TokenValue; text: string }
  | { kind: "atLeast"; key: string; min: number; text: string };

/** Parse a door's "Opened by tokens" text: comma-separated `name`, `name=value` or `name>=n`. Malformed entries go to `errors`. */
export function parseTokenRequirements(text: unknown): { requirements: TokenRequirement[]; errors: string[] } {
  const requirements: TokenRequirement[] = [];
  const errors: string[] = [];
  if (typeof text !== "string") return { requirements, errors };
  for (const raw of text.split(",")) {
    const entry = raw.trim();
    if (!entry) continue;
    const ge = entry.indexOf(">=");
    if (ge >= 0) {
      const key = entry.slice(0, ge).trim();
      const n = entry.slice(ge + 2).trim();
      if (!key || !/^-?\d+(\.\d+)?$/.test(n)) { errors.push(entry); continue; }
      requirements.push({ kind: "atLeast", key, min: Number(n), text: entry });
      continue;
    }
    const eq = entry.indexOf("=");
    if (eq >= 0) {
      const key = entry.slice(0, eq).trim();
      const v = entry.slice(eq + 1).trim();
      if (!key || !v) { errors.push(entry); continue; }
      requirements.push({ kind: "equals", key, value: parseTokenValue(v), text: entry });
      continue;
    }
    if (/[<>!]/.test(entry)) { errors.push(entry); continue; }
    requirements.push({ kind: "truthy", key: entry, text: entry });
  }
  return { requirements, errors };
}

/** The first requirement that holds, or null. Any one is enough; an empty list never holds. */
export function firstSatisfied(reqs: readonly TokenRequirement[], getToken: (key: string) => TokenValue | undefined): TokenRequirement | null {
  for (const r of reqs) if (holds(r, getToken)) return r;
  return null;
}

/** Does one requirement hold? truthy: set and not false, 0 or ""; equals: exactly the value; atLeast: a number at least min. */
function holds(r: TokenRequirement, getToken: (key: string) => TokenValue | undefined): boolean {
  const v = getToken(r.key);
  if (r.kind === "truthy") return v !== undefined && v !== false && v !== 0 && v !== "";
  if (r.kind === "equals") return v === r.value;
  return typeof v === "number" && v >= r.min;
}

/** Does any requirement hold? */
export function tokensSatisfy(reqs: readonly TokenRequirement[], getToken: (key: string) => TokenValue | undefined): boolean {
  return firstSatisfied(reqs, getToken) !== null;
}

/** The first player start's `tokens` prop as a validated copy (invalid entries dropped), else {}. */
export function startingTokens(levels: readonly Level[]): Record<string, TokenValue> {
  for (const l of levels) {
    const ps = l.objects.find((o) => o.kind === "playerStart");
    if (!ps) continue;
    const raw = ps.props.tokens;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    // fromEntries (not out[key] = v) so keys like "__proto__" stay ordinary own keys.
    return Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k.trim(), v] as const).filter(([k, v]) => k && isTokenValue(v)),
    ) as Record<string, TokenValue>;
  }
  return {};
}

/** Every token key the project's setters, token triggers, token doors, tides and NPC dialogue refer to, sorted (for the editor's "Used in this project" list). */
export function usedTokenKeys(levels: readonly Level[]): string[] {
  const keys = new Set<string>();
  for (const l of levels) {
    for (const o of l.objects) {
      if (o.kind === "npc") {
        const flow = normaliseDialogue(o.props.dialogue);
        for (const k of conditionKeys(flow.nodes)) keys.add(k);
        for (const line of flow.lines) {
          for (const text of [line.pages, ...line.choices.map((c) => c.label)]) for (const k of dialogueTextKeys(text)) keys.add(k);
          for (const c of line.choices) if (c.token) keys.add(c.token.key);
        }
        for (const b of flow.branches ?? []) for (const text of [b.value, b.compare]) for (const k of dialogueTextKeys(text)) keys.add(k);
        continue;
      }
      if (o.kind !== "trap") continue;
      if (o.trapType === "questToken") {
        const k = typeof o.props.key === "string" ? o.props.key.trim() : "";
        if (k) keys.add(k);
      } else if (o.trapType === "tokenTrigger") {
        // As in traps/tokenTrigger (which imports this file): a condition replaces the watched token.
        const c = typeof o.props.condition === "string" ? o.props.condition.trim() : "";
        const k = typeof o.props.key === "string" ? o.props.key.trim() : "";
        if (c) for (const r of parseTokenRequirements(c).requirements) keys.add(r.key);
        else if (k) keys.add(k);
      } else if (o.trapType === "door") {
        for (const r of parseTokenRequirements(o.props.keyTokens).requirements) keys.add(r.key);
      } else {
        const tide = tideTokenOf(o);
        if (tide) keys.add(tide);
      }
    }
  }
  return [...keys].sort();
}

/** The keys something in the project sets: the player start's tokens, Quest token setters, tides and dialogue choices. A game can set more. */
export function setTokenKeys(levels: readonly Level[]): Set<string> {
  const keys = new Set(Object.keys(startingTokens(levels)));
  for (const l of levels) {
    for (const o of l.objects) {
      if (o.kind === "npc") {
        for (const line of normaliseDialogue(o.props.dialogue).lines) for (const c of line.choices) if (c.token) keys.add(c.token.key);
      } else if (o.kind === "trap" && o.trapType === "questToken" && typeof o.props.key === "string" && o.props.key.trim()) keys.add(o.props.key.trim());
      else {
        const tide = tideTokenOf(o);
        if (tide) keys.add(tide);
      }
    }
  }
  return keys;
}
