// The local barrow API (`barrow serve`): a fetch wrapper with abort and timeout handling, status-code error
// mapping, and the health and dungeon-generate calls. No React. Everything barrow returns is untrusted: this
// file only checks the envelope (`ok: true`); the brief itself is checked by parseBrief (./briefFit).
import type { BarrowSettings } from "./barrowSettings";
import type { DecorateCatalog } from "./catalogue";

export type BarrowErrorCode =
  | "unreachable" | "model_unreachable" | "busy" | "timeout" | "bad_output" | "bad_request" | "not_found" | "aborted" | "http";

export class BarrowError extends Error {
  code: BarrowErrorCode;
  status?: number;
  constructor(code: BarrowErrorCode, message: string, status?: number) {
    super(message);
    this.name = "BarrowError";
    this.code = code;
    this.status = status;
  }
}

export interface ClientOpts { fetch?: typeof fetch; signal?: AbortSignal; timeoutMs?: number }
export interface BarrowHealth { ok: true; model: string; routes: string[] }
export interface DungeonBriefRoom { id: string; type: string; name: string; description: string }
export interface DungeonBrief {
  format: string; version: number; seed: number; title: string; theme: string; topology: string;
  size: { width: number; height: number }; rooms: DungeonBriefRoom[]; connections: [string, string][];
  hazards: { room: string; recipe: string; strength: number }[]; loot: string; monsters: string[]; notes: string;
}
export interface DungeonGenerateRequest {
  prompt: string; seed: number; model?: string;
  options: { width: number; height: number; rooms: number; topology: "auto"; loot: "auto" };
  theme: { mood: string; tags: string[]; avoid: string[] };
  limits: { density: "sparse" | "moderate" | "rich"; difficulty: 1 | 2 | 3; allow_new_traps: true };
  catalog: { room_types: string[]; recipes: { id: string; description: string; tags: string[] }[]; monsters: { id: string; tags: string[] }[] };
}
export interface DungeonGenerateResponse { brief: unknown; warnings: string[]; meta: Record<string, unknown> }

export const GENERATE_TIMEOUT_MS = 120_000;
/** A big decoration plan takes a longer reply. */
export const DECORATE_TIMEOUT_MS = 180_000;
export const HEALTH_TIMEOUT_MS = 4_000;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Only the strings of an array; anything else gives []. */
export const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

function codeForStatus(status: number): BarrowErrorCode {
  switch (status) {
    case 429: return "busy";
    case 504: return "timeout";
    case 502: return "bad_output";
    case 503: return "model_unreachable";
    case 400: case 413: return "bad_request";
    case 404: return "not_found";
    default: return "http";
  }
}

export async function barrowRequest(
  settings: BarrowSettings, method: "GET" | "POST", path: string, body: unknown, opts: ClientOpts = {},
): Promise<Record<string, unknown>> {
  const outer = opts.signal;
  if (outer?.aborted) throw new BarrowError("aborted", "Cancelled");
  const inner = new AbortController();
  let timedOut = false;
  const onAbort = () => inner.abort();
  outer?.addEventListener("abort", onAbort);
  const timer = setTimeout(() => { timedOut = true; inner.abort(); }, opts.timeoutMs ?? GENERATE_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await (opts.fetch ?? fetch)(settings.url + path, {
        method,
        signal: inner.signal,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      if (outer?.aborted) throw new BarrowError("aborted", "Cancelled");
      if (timedOut) throw new BarrowError("timeout", "barrow took too long to answer");
      throw new BarrowError("unreachable", "Can't reach barrow");
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // Not JSON: stays null. An abort while reading the body is reported below.
      if (outer?.aborted) throw new BarrowError("aborted", "Cancelled");
      if (timedOut) throw new BarrowError("timeout", "barrow took too long to answer");
    }
    if (!res.ok) {
      const err = isPlainObject(json) && isPlainObject(json.error) ? json.error : null;
      const msg = err && typeof err.message === "string" ? err.message : `HTTP ${res.status}`;
      throw new BarrowError(codeForStatus(res.status), msg, res.status);
    }
    if (!isPlainObject(json) || json.ok !== true) throw new BarrowError("bad_output", "barrow's reply wasn't usable");
    return json;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}

export async function barrowHealth(settings: BarrowSettings, opts?: ClientOpts): Promise<BarrowHealth> {
  const j = await barrowRequest(settings, "GET", "/health", undefined, { ...opts, timeoutMs: opts?.timeoutMs ?? HEALTH_TIMEOUT_MS });
  return { ok: true, model: typeof j.model === "string" ? j.model : "", routes: stringList(j.routes) };
}

export async function barrowGenerate(settings: BarrowSettings, req: DungeonGenerateRequest, opts?: ClientOpts): Promise<DungeonGenerateResponse> {
  const j = await barrowRequest(settings, "POST", "/v1/dungeon/generate", req, opts);
  return { brief: j.brief, warnings: stringList(j.warnings), meta: isPlainObject(j.meta) ? j.meta : {} };
}

export type DecorateAdditionKind = "decoration" | "monster" | "loot" | "item" | "recipe";
export interface DecorateRequest {
  prompt: string; seed: number; model?: string;
  options: { temperature: number; max_tokens: number; think: false };
  theme: { mood: string; tags: string[]; avoid: string[] };
  limits: { density: "sparse" | "moderate" | "rich"; difficulty: 1 | 2 | 3; max_placements: number; preserve_existing: true; allow_new_traps: boolean; allow_texture_changes: false };
  level: {
    name: string; width: number; height: number;
    rooms: { id: number; name: string; type: string; description: string; cells: number; connections: number[]; text_editable: boolean; hints: string[] }[];
    objects: { id: string; kind: string; type: string; name: string; notes: string; room: number; fixed: true }[];
  };
  catalog: DecorateCatalog;
}
export interface DecorateResponse { plan: unknown; warnings: string[]; meta: Record<string, unknown> }
export const DECORATE_ROUTE = "POST /v1/level/decorate";

export async function barrowDecorate(settings: BarrowSettings, req: DecorateRequest, opts?: ClientOpts): Promise<DecorateResponse> {
  const j = await barrowRequest(settings, "POST", "/v1/level/decorate", req, { ...opts, timeoutMs: opts?.timeoutMs ?? DECORATE_TIMEOUT_MS });
  return { plan: j.plan, warnings: stringList(j.warnings), meta: isPlainObject(j.meta) ? j.meta : {} };
}

/** Does this barrow list the route ("POST /v1/…") in /health? */
export function barrowHas(h: BarrowHealth, route: string): boolean {
  return h.routes.includes(route);
}

export function barrowHasDecorate(h: BarrowHealth): boolean {
  return barrowHas(h, DECORATE_ROUTE);
}

// ── Furnish, items and suggest ──────────────────────────────────────────────────────

export interface FurnishRequestRole { id: string; ask: string; forms: string[]; max: number }
export interface FurnishRequestItem { role: string; name: string; count?: number }
/** One room per call. `current` and `change` only go with a refinement. */
export interface FurnishRequest {
  seed: number; model?: string;
  options: { temperature: number; max_tokens: number; think: false };
  theme: string; avoid: string[];
  room: { id: number; name: string; concept: string; description: string; width: number; depth: number; cells: number };
  roles: FurnishRequestRole[];
  keep: FurnishRequestItem[]; present: string[]; reject: string[];
  current?: FurnishRequestItem[]; change?: string;
}
export interface FurnishResponse { plan: unknown; warnings: string[]; meta: Record<string, unknown> }
export const FURNISH_ROUTE = "POST /v1/level/furnish";

export async function barrowFurnish(settings: BarrowSettings, req: FurnishRequest, opts?: ClientOpts): Promise<FurnishResponse> {
  const j = await barrowRequest(settings, "POST", "/v1/level/furnish", req, opts);
  return { plan: j.plan, warnings: stringList(j.warnings), meta: isPlainObject(j.meta) ? j.meta : {} };
}

export type ItemDoes = "heal" | "detect magic" | "poison" | "charm";
export type ItemWorth = "trivial" | "modest" | "valuable" | "rich" | "priceless";
/** New items for one level. `does` and `worth` are the only effects and values the reply may use. */
export interface ItemsRequest {
  seed: number; model?: string;
  options: { temperature: number; max_tokens: number; think: false };
  title: string; theme: string; avoid: string[];
  rooms: { id: string; name: string; type: string }[];
  loot: string; count: number; key: boolean; does: ItemDoes[]; worth: ItemWorth[]; existing: string[];
}
/** `plan` is untrusted: parseItemIdeas (./itemIdeas) cleans it. */
export interface ItemsResponse { plan: unknown; warnings: string[]; meta: Record<string, unknown> }
export const ITEMS_ROUTE = "POST /v1/level/items";

export async function barrowItems(settings: BarrowSettings, req: ItemsRequest, opts?: ClientOpts): Promise<ItemsResponse> {
  const j = await barrowRequest(settings, "POST", "/v1/level/items", req, opts);
  return { plan: j.plan, warnings: stringList(j.warnings), meta: isPlainObject(j.meta) ? j.meta : {} };
}

export type SuggestKind = "theme" | "change" | "level";
export interface SuggestContext { level: string; rooms: { name: string; type: string }[]; theme: string; items: string[] }
export interface SuggestRequest {
  seed: number; model?: string; kind: SuggestKind; context: SuggestContext;
  ingredients: { who: string; twist: string }[]; shown: string[];
}
/** `suggestions` is untrusted: parseSuggestions (./suggestions) cleans it. */
export interface SuggestResponse { suggestions: unknown; warnings: string[]; meta: Record<string, unknown> }
export const SUGGEST_ROUTE = "POST /v1/level/suggest";
export const SUGGEST_TIMEOUT_MS = 45_000;

export async function barrowSuggest(settings: BarrowSettings, req: SuggestRequest, opts?: ClientOpts): Promise<SuggestResponse> {
  const j = await barrowRequest(settings, "POST", "/v1/level/suggest", req, { ...opts, timeoutMs: opts?.timeoutMs ?? SUGGEST_TIMEOUT_MS });
  return { suggestions: j.suggestions, warnings: stringList(j.warnings), meta: isPlainObject(j.meta) ? j.meta : {} };
}

// ── Voices (barrow's batch): the replies are read by ./voices ───────────────────────

export const VOICE_ROUTE = "POST /v1/voice/batch";

export const barrowVoiceCast = (settings: BarrowSettings, opts?: ClientOpts) => barrowRequest(settings, "GET", "/v1/voice/cast", undefined, { timeoutMs: 15_000, ...opts });
/** How far the batch is. */
export const barrowVoiceProgress = (settings: BarrowSettings, opts?: ClientOpts) => barrowRequest(settings, "GET", "/v1/voice/batch", undefined, { timeoutMs: 10_000, ...opts });
/** Answers once the batch is under way, not when it is done. */
export const barrowVoiceStart = (settings: BarrowSettings, character: string, lines: readonly { id: string; text: string; mood: string; again: boolean }[], opts?: ClientOpts) =>
  barrowRequest(settings, "POST", "/v1/voice/batch", { character, lines }, { timeoutMs: 30_000, ...opts });
export const barrowVoiceStop = (settings: BarrowSettings, opts?: ClientOpts) => barrowRequest(settings, "POST", "/v1/voice/stop", {}, { timeoutMs: 10_000, ...opts });

/** A finished line's OGG, in base64. */
export async function barrowVoiceAudio(settings: BarrowSettings, character: string, id: string, opts?: ClientOpts): Promise<string> {
  const j = await barrowRequest(settings, "POST", "/v1/voice/audio", { character, id }, { timeoutMs: 30_000, ...opts });
  if (typeof j.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(j.data)) throw new BarrowError("bad_output", "the recording can't be read");
  return j.data;
}

/** The message the modals show for a failed call. */
export function barrowErrorMessage(e: unknown, url: string): string {
  if (!(e instanceof BarrowError)) return `Unexpected error: ${String((e as Error)?.message ?? e)}`;
  switch (e.code) {
    case "unreachable":
      return `Can't reach barrow at ${url}. Start it with "barrow serve" (it listens on 127.0.0.1:8765 by default), or change the address in the barrow settings.`;
    case "model_unreachable": return `barrow is running but can't reach its model: ${e.message}`;
    case "busy": return "barrow is busy with another request. Try again in a moment.";
    case "timeout": return "barrow took too long to answer (the local model can take a minute). Try again, or ask for fewer rooms.";
    case "bad_output": return `The model's reply wasn't usable: ${e.message}. Try again or change the prompt.`;
    case "bad_request": return `barrow refused the request: ${e.message}`;
    case "not_found": return `This barrow has no such endpoint (${e.message}); update barrow.`;
    case "aborted": return "Cancelled.";
    case "http": return `barrow answered with an error: ${e.message}`;
  }
}
