import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BarrowError, DECORATE_ROUTE, FURNISH_ROUTE, ITEMS_ROUTE, SUGGEST_ROUTE, barrowDecorate, barrowErrorMessage, barrowFurnish, barrowGenerate, barrowHas, barrowHasDecorate, barrowHealth, barrowItems, barrowRequest, barrowSuggest,
  type DecorateRequest, type DungeonGenerateRequest, type FurnishRequest, type ItemsRequest, type SuggestRequest,
} from "./barrowClient";
import sampleRequest from "./fixtures/decorate-request.sample.json";

const S = { url: "http://127.0.0.1:8765", model: "" };

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse(status, body));
}

/** A fetch that never answers until its signal aborts (then rejects like the real one). */
function hangingFetch() {
  return vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_res, rej) => {
    init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
  }));
}

async function caught(p: Promise<unknown>): Promise<BarrowError> {
  try {
    await p;
  } catch (e) {
    return e as BarrowError;
  }
  throw new Error("expected a rejection");
}

const REQ: DungeonGenerateRequest = {
  prompt: "a crypt", seed: 42,
  options: { width: 48, height: 48, rooms: 6, topology: "auto", loot: "auto" },
  theme: { mood: "damp", tags: [], avoid: ["fire"] },
  limits: { density: "moderate", difficulty: 2, allow_new_traps: true },
  catalog: { room_types: ["hall"], recipes: [{ id: "tile-spike-trap", description: "d", tags: ["spikes"] }], monsters: [{ id: "rat", tags: ["beast"] }] },
};

afterEach(() => { vi.useRealTimers(); });

describe("barrowHealth", () => {
  it("parses model and routes, dropping non-strings", async () => {
    const f = fakeFetch(200, { ok: true, service: "barrow-dungeon-api", host: "x", model: "main", routes: ["GET /health", 5, "POST /v1/level/decorate"] });
    const h = await barrowHealth(S, { fetch: f });
    expect(h).toEqual({ ok: true, model: "main", routes: ["GET /health", "POST /v1/level/decorate"] });
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:8765/health");
    expect(f.mock.calls[0][1]?.method).toBe("GET");
    expect(f.mock.calls[0][1]?.body).toBeUndefined();
  });
});

describe("barrowGenerate", () => {
  it("posts the JSON body to /v1/dungeon/generate", async () => {
    const f = fakeFetch(200, { ok: true, brief: { rooms: [] }, warnings: ["w", 3], meta: { seconds: 4.2 } });
    const r = await barrowGenerate(S, REQ, { fetch: f });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8765/v1/dungeon/generate");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init?.body as string)).toEqual(REQ);
    expect(r).toEqual({ brief: { rooms: [] }, warnings: ["w"], meta: { seconds: 4.2 } });
  });

  it("gives empty warnings and meta when they're missing or malformed", async () => {
    const r = await barrowGenerate(S, REQ, { fetch: fakeFetch(200, { ok: true, brief: null, warnings: "x", meta: [] }) });
    expect(r).toEqual({ brief: null, warnings: [], meta: {} });
  });
});

describe("barrowRequest errors", () => {
  it.each([
    [429, "busy"], [502, "bad_output"], [503, "model_unreachable"], [504, "timeout"], [400, "bad_request"], [413, "bad_request"], [404, "not_found"], [500, "http"],
  ] as const)("HTTP %i maps to %s with barrow's message", async (status, code) => {
    const e = await caught(barrowRequest(S, "GET", "/x", undefined, { fetch: fakeFetch(status, { ok: false, error: { code: "c", message: "the reason" } }) }));
    expect(e).toBeInstanceOf(BarrowError);
    expect(e.code).toBe(code);
    expect(e.message).toBe("the reason");
    expect(e.status).toBe(status);
  });

  it("uses HTTP n when the error body isn't barrow's", async () => {
    const f = vi.fn(async () => new Response("<html>", { status: 500 }));
    const e = await caught(barrowRequest(S, "GET", "/x", undefined, { fetch: f }));
    expect(e.code).toBe("http");
    expect(e.message).toBe("HTTP 500");
  });

  it("maps a fetch throw to unreachable", async () => {
    const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    expect((await caught(barrowRequest(S, "GET", "/health", undefined, { fetch: f }))).code).toBe("unreachable");
  });

  it("maps a pre-aborted signal to aborted without fetching", async () => {
    const f = fakeFetch(200, { ok: true });
    const c = new AbortController();
    c.abort();
    expect((await caught(barrowRequest(S, "GET", "/health", undefined, { fetch: f, signal: c.signal }))).code).toBe("aborted");
    expect(f).not.toHaveBeenCalled();
  });

  it("maps an abort mid-flight to aborted", async () => {
    const c = new AbortController();
    const p = barrowRequest(S, "POST", "/v1/dungeon/generate", {}, { fetch: hangingFetch(), signal: c.signal });
    c.abort();
    expect((await caught(p)).code).toBe("aborted");
  });

  it("maps the timeout to timeout", async () => {
    vi.useFakeTimers();
    const p = caught(barrowRequest(S, "GET", "/health", undefined, { fetch: hangingFetch(), timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(1001);
    expect((await p).code).toBe("timeout");
  });

  it("gives bad_output for ok: false (or not JSON) with a 200", async () => {
    expect((await caught(barrowRequest(S, "GET", "/x", undefined, { fetch: fakeFetch(200, { ok: false }) }))).code).toBe("bad_output");
    expect((await caught(barrowRequest(S, "GET", "/x", undefined, { fetch: fakeFetch(200, [1]) }))).code).toBe("bad_output");
    const notJson = vi.fn(async () => new Response("hello", { status: 200 }));
    expect((await caught(barrowRequest(S, "GET", "/x", undefined, { fetch: notJson }))).code).toBe("bad_output");
  });
});

describe("barrowErrorMessage", () => {
  it("names the URL and barrow serve when unreachable", () => {
    const m = barrowErrorMessage(new BarrowError("unreachable", "Can't reach barrow"), "http://127.0.0.1:9000");
    expect(m).toContain("http://127.0.0.1:9000");
    expect(m).toContain("barrow serve");
  });
  it("has a message for every code and for foreign errors", () => {
    expect(barrowErrorMessage(new BarrowError("busy", "x"), S.url)).toMatch(/busy/);
    expect(barrowErrorMessage(new BarrowError("aborted", "x"), S.url)).toBe("Cancelled.");
    expect(barrowErrorMessage(new BarrowError("bad_output", "no JSON"), S.url)).toContain("no JSON");
    expect(barrowErrorMessage(new Error("boom"), S.url)).toBe("Unexpected error: boom");
    expect(barrowErrorMessage("weird", S.url)).toBe("Unexpected error: weird");
  });
});

describe("barrowDecorate", () => {
  const req = sampleRequest as unknown as DecorateRequest;
  it("posts the JSON body to /v1/level/decorate", async () => {
    const f = fakeFetch(200, { ok: true, plan: { additions: [] }, warnings: ["dropped x"], meta: { seconds: 2 } });
    const r = await barrowDecorate(S, req, { fetch: f });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8765/v1/level/decorate");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual(req);
    expect(r).toEqual({ plan: { additions: [] }, warnings: ["dropped x"], meta: { seconds: 2 } });
  });
  it("maps a 404 to not_found", async () => {
    const e = await caught(barrowDecorate(S, req, { fetch: fakeFetch(404, { ok: false, error: { code: "not_found", message: "no route POST /v1/level/decorate" } }) }));
    expect(e.code).toBe("not_found");
    expect(barrowErrorMessage(e, S.url)).toContain("update barrow");
  });
  it("checks the health routes for the decorate route", () => {
    expect(barrowHasDecorate({ ok: true, model: "", routes: ["GET /health", DECORATE_ROUTE] })).toBe(true);
    expect(barrowHasDecorate({ ok: true, model: "", routes: ["GET /health", "POST /v1/dungeon/generate"] })).toBe(false);
  });
});

describe("barrowFurnish and barrowSuggest", () => {
  const furnish: FurnishRequest = {
    seed: 1, options: { temperature: 0.7, max_tokens: 600, think: false }, theme: "prehistoric", avoid: [],
    room: { id: 3, name: "Room 3", concept: "bedroom", description: "", width: 9, depth: 7, cells: 63 },
    roles: [{ id: "rest", ask: "what someone sleeps on", forms: ["bed"], max: 4 }], keep: [], present: [], reject: [],
  };
  const suggest: SuggestRequest = { seed: 7, kind: "theme", context: { level: "Keep", rooms: [], theme: "", items: [] }, ingredients: [{ who: "monks", twist: "left in a hurry" }], shown: [] };

  it("posts to their routes and unpacks the reply", async () => {
    const f = fakeFetch(200, { ok: true, plan: { fill: [] }, warnings: ["w", 1], meta: { seconds: 2 } });
    expect(await barrowFurnish(S, furnish, { fetch: f })).toEqual({ plan: { fill: [] }, warnings: ["w"], meta: { seconds: 2 } });
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:8765/v1/level/furnish");
    expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toEqual(furnish);
    const g = fakeFetch(200, { ok: true, suggestions: ["a", 2], warnings: [], meta: {} });
    expect((await barrowSuggest(S, suggest, { fetch: g })).suggestions).toEqual(["a", 2]);
    expect(g.mock.calls[0][0]).toBe("http://127.0.0.1:8765/v1/level/suggest");
    expect(JSON.parse(g.mock.calls[0][1]?.body as string)).toEqual(suggest);
  });
  it("maps 404 to not_found", async () => {
    const f = fakeFetch(404, { ok: false, error: { message: "no such route" } });
    expect((await caught(barrowFurnish(S, furnish, { fetch: f }))).code).toBe("not_found");
    expect((await caught(barrowSuggest(S, suggest, { fetch: f }))).code).toBe("not_found");
  });
  it("gives up on suggestions after 45 seconds", async () => {
    vi.useFakeTimers();
    const p = caught(barrowSuggest(S, suggest, { fetch: hangingFetch() }));
    await vi.advanceTimersByTimeAsync(45_001);
    expect((await p).code).toBe("timeout");
  });
  it("barrowHas looks in the routes", () => {
    const h = { ok: true as const, model: "", routes: [FURNISH_ROUTE] };
    expect(barrowHas(h, FURNISH_ROUTE)).toBe(true);
    expect(barrowHas(h, SUGGEST_ROUTE)).toBe(false);
  });
});

describe("barrowItems", () => {
  it("posts to its route and returns the plan", async () => {
    const req: ItemsRequest = {
      seed: 1, options: { temperature: 0.7, max_tokens: 680, think: false }, title: "Crypt", theme: "wet", avoid: [], rooms: [{ id: "a", name: "A", type: "crypt" }],
      loot: "modest", count: 8, key: true, does: ["heal"], worth: ["trivial"], existing: [],
    };
    const f = fakeFetch(200, { ok: true, plan: { items: [] }, warnings: ["w", 1], meta: { seconds: 2 } });
    expect(await barrowItems(S, req, { fetch: f })).toEqual({ plan: { items: [] }, warnings: ["w"], meta: { seconds: 2 } });
    expect(f.mock.calls[0][0]).toBe("http://127.0.0.1:8765/v1/level/items");
    expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toEqual(req);
    expect(ITEMS_ROUTE).toBe("POST /v1/level/items");
  });
});
