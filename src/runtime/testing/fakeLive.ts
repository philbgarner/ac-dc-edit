/**
 * Dev-only test harness (not exported from the runtime): a fake LiveLevel so `createSession` runs in
 * vitest without WebGL, a canvas or atomic-core's renderer. Each test file needs its own hoisted
 * `vi.mock` line, because vitest hoists mocks per file:
 *
 *   vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));
 *
 * Then `const { s, fake } = await makeSession({ ... })`. The fake player is a grid walker (move and
 * turn, stopped by solid cells and closed doors, no animation); doors are real records from
 * `doorRecordsFor`; collider and solid textures come from `level.cells.solid`, with each illusory
 * wall's look on top (the real `setIllusion`, also run by the fake's `setIllusion`).
 */
import { buildColliderFlags } from "atomic-core";
import type { LiveLevelOptions } from "../../engine/liveLevel";
import type { Level } from "../../model/types";
import { illusionLook, type IllusionLook } from "../../traps/illusion";
import type { SessionOptions, Session } from "../session";

type Real = typeof import("../../engine/liveLevel");

/** A forgiving no-op stand-in (any property, callable, chainable) for whatever the fake doesn't model. */
function noop(): unknown {
  const fn = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  return proxy;
}

/** `obj` with noop() for anything it doesn't have, nested plain objects too (arrays, typed arrays stay real). */
function withFallback<T extends object>(obj: T): T {
  const rest = noop() as Record<string | symbol, unknown>;
  return new Proxy(obj, {
    get: (t, k) => {
      if (!(k in t)) return rest[k];
      const v = t[k as keyof T];
      return v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype ? withFallback(v) : v;
    },
  });
}

/** LiveLevel methods recorded in `fake.calls` (name to argument lists). */
const SPIED = [
  "setObjectSprite", "addItems", "removeItems", "revealObject", "setSnapped",
  "setPaletteCheck", "setIllusion", "moveObject", "rollObject", "removeObject", "addObject", "setFrozen", "destroy", "lungeAttack", "setObjectBlocking",
  "setPartyLook", "flashParty", "setObjectEffects", "setObjectTint", "setObjectStateTint", "playDeath", "cancelDeath", "showFloatingText",
  "playPartyDeath", "cancelPartyDeath", "hidePartySprite", "setFluid", "setTopsDrawn", "setRainDrawn", "setBumpAmount", "setCornerShading", "setMipmaps", "setUnderwaterView", "setLights", "setOverlay", "setCameraPitch", "dispatchRightClick",
] as const;

export interface Pick { cx: number; cz: number; entityId?: string }

export interface FakeLive {
  /** The options each level build received, in order. */
  built: LiveLevelOptions[];
  /** Cells ("x,z") the fake player can't enter, standing in for the live level's object blocking. */
  blocked: Set<string>;
  /** While set, a committed move waits for it before the player moves (a slow move, as in the real game). */
  moveGate?: Promise<void>;
  /** What showFloatingText reports back per target id (the live level's "was there a placement"); default true. */
  floatingShown?: (id: string) => boolean;
  /** What lungeAttack reports it played (the attack sprite), per attacker id; default null (small lunge). */
  attackPlayed?: (id: string) => string | null;
  /** Whether the fake draws a party sprite for a build (what playPartyDeath's boolean reports); default: it has `partySprite` set. */
  partyDrawn?: (opts: LiveLevelOptions) => boolean;
  /** Arguments of each call to a spied LiveLevel method, across all builds. */
  calls: Record<(typeof SPIED)[number], unknown[][]>;
  /** What `dispatchClick` finds under a point: null = nothing (a miss). */
  pick: (clientX: number, clientY: number) => Pick | null;
  /** Click the newest build's `onClick` as the renderer would. */
  click(cx: number, cz: number, entityId?: string, event?: { button: number; type: string }): void;
  /** The newest build's party (x, z, yaw), for assertions. */
  player(): { x: number; z: number; facing: number } | null;
  /** Ids playing a death effect (playDeath) on a live level that is still up, oldest first. */
  dying(): string[];
  /**
   * Finish every running death (or just `ids`) as the real driver does at the end of its animation:
   * a removeObject call (none for a `keep` death), then its onDone. Cancelled deaths and ones on destroyed levels are skipped.
   */
  finishDeaths(ids?: string[]): void;
  /** Whether a party death effect is playing (playPartyDeath, not yet finished, cancelled or destroyed). */
  partyDying(): boolean;
  /** Finish the playing party death effect as the real driver does at the end of its animation: the sprite is hidden, then its onDone. */
  finishPartyDeath(): void;
}

let active: FakeLive | null = null;
/** Running deaths across builds: id → its onDone and the build it plays on (dropped on that build's destroy). */
let deaths = new Map<string, { onDone: () => void; live: object; keep?: boolean }>();
/** The running party death: its onDone and the build it plays on. */
let partyDeath: { onDone: () => void; live: object } | null = null;
let players: { x: number; z: number; facing: number }[] = [];

/** Build the fake's `createLiveLevel` replacement; `real` is the module's real exports (kept so ITEM_ID_PREFIX etc. stay). */
export function fakeLiveFactory(real: Real) {
  return {
    ...real,
    createLiveLevel: async (opts: LiveLevelOptions) => {
      const fake = active;
      if (!fake) throw new Error("fakeLive: call makeSession() before building a level");
      fake.built.push(opts);
      return withFallback(buildLive(real, fake, opts));
    },
  };
}

function buildLive(real: Real, fake: FakeLive, opts: LiveLevelOptions) {
  const level: Level = opts.level;
  const { width, height } = level;
  const solid = new Uint8Array(level.cells.solid.length);
  level.cells.solid.forEach((v, i) => { solid[i] = v ? 255 : 0; });
  const flags = buildColliderFlags(solid);
  const outputs = { textures: { colliderFlags: { image: { data: flags } }, solid: { image: { data: solid } } } };
  const realOutputs = outputs as unknown as Parameters<Real["setIllusion"]>[0];
  // Illusory walls show their look, as applyPreviewRules builds them (other preview rules aren't modelled).
  for (const o of level.objects) if (o.kind === "trap" && o.trapType === "illusoryWall") real.setIllusion(realOutputs, level, o.x, o.z, illusionLook(o));
  const doorList = real.doorRecordsFor(level, opts.doors).map((d) => ({ ...d }));
  const doors = {
    list: doorList,
    at: (x: number, z: number) => doorList.find((d) => d.x === x && d.z === z) ?? null,
    get: (id: string) => doorList.find((d) => d.id === id) ?? null,
    toggle(id: string) { const d = this.get(id); if (d && !d.locked) d.open = !d.open; },
    open(id: string) { const d = this.get(id); if (d && !d.locked) d.open = true; },
    close(id: string) { const d = this.get(id); if (d) d.open = false; },
    lock(id: string) { const d = this.get(id); if (d) { d.locked = true; d.open = false; } },
    unlock(id: string) { const d = this.get(id); if (d) d.locked = false; },
  };
  const start = opts.player ?? { x: 1, z: 1, facing: 0 };
  const player = { x: start.x, z: start.z, facing: real.facingToYaw(start.facing ?? 0), alive: true } as {
    x: number; z: number; facing: number; alive: boolean;
    move(dx: number, dz: number): unknown; rotate(a: number): unknown; wait(): unknown;
  };
  player.move = (dx, dz) => ({ kind: "move", dx, dz });
  player.rotate = (angle) => ({ kind: "rotate", angle });
  player.wait = () => ({ kind: "wait" });
  players.push(player);
  const turns = {
    async commit(a: { kind: string; dx?: number; dz?: number; angle?: number }) {
      if (a.kind === "rotate") player.facing += a.angle!;
      else if (a.kind === "move") {
        if (fake.moveGate) await fake.moveGate;
        const x = player.x + a.dx!, z = player.z + a.dz!;
        const inside = x >= 0 && z >= 0 && x < width && z < height;
        const door = inside ? doors.at(x, z) : null;
        if (inside && (flags[z * width + x] & 1) && !(door && !door.open) && !fake.blocked.has(`${x},${z}`)) { player.x = x; player.z = z; }
      }
      return { ok: true };
    },
    setMode() {},
  };
  const live: Record<string, unknown> = {
    game: { player, turns, dungeon: { doors, objects: [], outputs } },
    renderer: { canvas: null, addEmitter: () => ({ stop() {} }) },
    dispatchClick(clientX: number, clientY: number) {
      const hit = fake.pick(clientX, clientY);
      if (hit && opts.onClick) opts.onClick(hit, { button: 0, type: "click" } as MouseEvent);
    },
    dispatchHover(clientX: number, clientY: number) {
      return opts.onClick ? fake.pick(clientX, clientY) : null;
    },
  };
  for (const name of SPIED) live[name] = (...args: unknown[]) => { fake.calls[name].push(args); };
  // The falls and sea masks are the fluid world's own arrays (overwritten each step): recorded as copies.
  live.setFluid = (field: unknown, o: { falls?: ArrayLike<number> | null; sea?: { surface: number; mask: Uint8Array } | null }) => {
    fake.calls.setFluid.push([field, {
      ...o, ...(o.falls ? { falls: Uint8Array.from(o.falls) } : {}), ...(o.sea ? { sea: { ...o.sea, mask: o.sea.mask.slice() } } : {}),
    }]);
  };
  // Death effects: recorded, then finished by the test (fake.finishDeaths) or dropped (cancel, destroy).
  live.playDeath = (id: string, effect: unknown, onDone: () => void, opts?: { keep?: boolean }) => {
    fake.calls.playDeath.push(opts ? [id, effect, opts] : [id, effect]);
    if (!deaths.has(id)) deaths.set(id, { onDone, live, ...(opts?.keep ? { keep: true } : {}) });
  };
  live.cancelDeath = (id: string) => {
    fake.calls.cancelDeath.push([id]);
    deaths.delete(id);
  };
  live.playPartyDeath = (effect: unknown, onDone: () => void) => {
    fake.calls.playPartyDeath.push([effect]);
    if (!(fake.partyDrawn ? fake.partyDrawn(opts) : !!opts.partySprite)) return false;
    partyDeath = { onDone, live };
    return true;
  };
  live.cancelPartyDeath = () => {
    fake.calls.cancelPartyDeath.push([]);
    if (partyDeath?.live === live) partyDeath = null;
  };
  live.destroy = () => {
    fake.calls.destroy.push([]);
    if (partyDeath?.live === live) partyDeath = null;
    for (const [id, d] of [...deaths]) if (d.live === live) deaths.delete(id);
  };
  live.setIllusion = (x: number, z: number, look: IllusionLook, lv: Level, occupant?: "monster" | "party") => {
    fake.calls.setIllusion.push([x, z, look, lv, occupant]);
    real.setIllusion(realOutputs, lv, x, z, look, occupant);
  };
  live.showFloatingText = (id: string, text: string, colour: string) => {
    fake.calls.showFloatingText.push([id, text, colour]);
    return fake.floatingShown ? fake.floatingShown(id) : true;
  };
  live.lungeAttack = (id: string, toward?: { x: number; z: number }, opts?: { still?: boolean }) => {
    fake.calls.lungeAttack.push(opts ? [id, toward, opts] : toward ? [id, toward] : [id]);
    return fake.attackPlayed ? fake.attackPlayed(id) : null;
  };
  return live;
}

export interface MakeSessionOptions extends Partial<Omit<SessionOptions, "levels" | "start">> {
  /** Where the party starts; any part left out defaults (first level, 2,2, facing north). */
  start?: Partial<SessionOptions["start"]>;
  /** Levels by id; default: two open 8x8 levels "A" and "B" (the session starts on A at 2,2 facing north). */
  levels?: Level[];
  /** Gets the session before its first level is up, as load()'s `on` does. */
  onCreate?: (s: Session) => void;
}

/** A session on the fake: fresh `fake` state each call. Always `await s.ready` and `s.destroy()` in tests. */
export async function makeSession(over: MakeSessionOptions = {}): Promise<{ s: Session; fake: FakeLive; levels: Map<string, Level> }> {
  const { createSession } = await import("../session");
  const { createLevel } = await import("../../model/ops");
  const list = over.levels ?? [createLevel("A", 8, 8), createLevel("B", 8, 8)];
  if (!over.levels) for (const lv of list) lv.cells.solid.fill(0);
  const levels = new Map(list.map((l) => [l.id, l]));
  const { levels: _levels, start, onCreate, ...rest } = over;
  players = [];
  const fake: FakeLive = {
    built: [],
    blocked: new Set<string>(),
    calls: Object.fromEntries(SPIED.map((n) => [n, []])) as unknown as FakeLive["calls"],
    pick: () => null,
    click(cx, cz, entityId, event) {
      const o = fake.built[fake.built.length - 1];
      if (!o?.onClick) throw new Error("fakeLive: the newest build has no onClick");
      o.onClick({ cx, cz, ...(entityId === undefined ? {} : { entityId }) }, (event ?? { button: 0, type: "click" }) as MouseEvent);
    },
    player: () => players[players.length - 1] ?? null,
    dying: () => [...deaths.keys()],
    finishDeaths(ids) {
      for (const id of ids ?? [...deaths.keys()]) {
        const d = deaths.get(id);
        if (!d) continue;
        deaths.delete(id);
        if (!d.keep) fake.calls.removeObject.push([id]); // kept (destroyed furniture): onDone draws debris or removes it
        d.onDone();
      }
    },
    partyDying: () => partyDeath !== null,
    finishPartyDeath() {
      const d = partyDeath;
      if (!d) return;
      partyDeath = null;
      d.onDone();
    },
  };
  active = fake;
  deaths = new Map();
  partyDeath = null;
  const s = createSession({
    container: {} as HTMLElement, tiles: [], graphics: {} as never, atlas: {} as never,
    start: { levelId: list[0].id, x: 2, z: 2, facing: 0, ...start }, keys: false, mode: "turnBased",
    ...rest, levels: (id) => levels.get(id),
  });
  onCreate?.(s);
  return { s, fake, levels };
}
