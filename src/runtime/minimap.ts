/**
 * The minimap's pure core: a 32x32 RGBA window over the level, one pixel per cell, the party at
 * pixel (16,16). No DOM, no atomic-core. The session gathers the input and owns the canvas.
 */

/** Pixels (and cells) each way. */
export const MINIMAP_SIZE = 32;

/** The colour slots of the minimap, each a CSS hex string (#rgb, #rgba, #rrggbb or #rrggbbaa). */
export interface MinimapColors {
  floor: string;
  floorDim: string;
  wall: string;
  wallDim: string;
  doorOpen: string;
  doorClosed: string;
  doorLocked: string;
  stairs: string;
  chest: string;
  sign: string;
  item: string;
  monster: string;
  monsterFriendly: string;
  monsterRemembered: string;
  party: string;
}

/** The default colours (frozen). Pass it to getMinimap to go back to them. */
export const MINIMAP_COLORS: Readonly<MinimapColors> = Object.freeze({
  floor: "#aab",
  floorDim: "#445",
  wall: "#777",
  wallDim: "#333",
  doorOpen: "#8a5",
  doorClosed: "#c80",
  doorLocked: "#e33",
  stairs: "#4cf",
  chest: "#fd0",
  sign: "#fff",
  item: "#f8f",
  monster: "#f44",
  monsterFriendly: "#4f8",
  monsterRemembered: "#722",
  party: "#0f0",
});

export type Rgba = [number, number, number, number];
export type ResolvedColors = { hex: MinimapColors; rgba: Record<keyof MinimapColors, Rgba> };

const COLOR_KEYS = Object.keys(MINIMAP_COLORS) as (keyof MinimapColors)[];
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Parse #rgb, #rgba, #rrggbb or #rrggbbaa. Null when it isn't one. */
export function parseHexColor(v: unknown): Rgba | null {
  if (typeof v !== "string" || !/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v)) return null;
  const h = v.slice(1);
  const parts = h.length <= 4 ? [...h].map((c) => c + c) : (h.match(/../g) as string[]);
  const n = parts.map((p) => parseInt(p, 16));
  return [n[0]!, n[1]!, n[2]!, n[3] ?? 255];
}

function toRgba(hex: MinimapColors): Record<keyof MinimapColors, Rgba> {
  const out = {} as Record<keyof MinimapColors, Rgba>;
  for (const k of COLOR_KEYS) out[k] = parseHexColor(hex[k]) ?? [0, 0, 0, 0];
  return out;
}

/** The defaults, parsed. */
export const resolveDefaultColors = (): ResolvedColors => resolveMinimapColors(MINIMAP_COLORS, {});

/**
 * Lay a (host-supplied) partial palette over `base`. Throws a readable Error for a non-object,
 * an unknown key or a value that isn't a hex colour.
 */
export function resolveMinimapColors(base: MinimapColors, patch: unknown): ResolvedColors {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch))
    throw new Error("Roguelike: getMinimap colors must be an object of hex strings");
  const hex = { ...base };
  for (const key of Object.keys(patch)) {
    if (!has(MINIMAP_COLORS, key))
      throw new Error(`Roguelike: unknown minimap colour "${key}" (expected one of ${COLOR_KEYS.join(", ")})`);
    const value = (patch as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (!parseHexColor(value))
      throw new Error(`Roguelike: minimap colour "${key}" must be a hex colour like #rgb or #rrggbbaa, got ${JSON.stringify(value) ?? String(value)}`);
    hex[key as keyof MinimapColors] = value as string;
  }
  return { hex, rgba: toRgba(hex) };
}

/** The window's top-left map cell: the party's cell lands on pixel (size/2, size/2). Not clamped. */
export function minimapWindow(px: number, pz: number, size = MINIMAP_SIZE): { x0: number; z0: number } {
  const half = size >> 1;
  return { x0: px - half, z0: pz - half };
}

/** OR `explored` and `visible` into `persisted` (mutated and returned). A length mismatch gives a fresh array. */
export function mergeExplored(persisted: Uint8Array | undefined, explored: ArrayLike<number>, visible: ArrayLike<number>): Uint8Array {
  const n = explored.length;
  const out = persisted && persisted.length === n ? persisted : new Uint8Array(n);
  for (let i = 0; i < n; i++) if (explored[i] || visible[i]) out[i] = 1;
  return out;
}

export interface SeenMonster { x: number; z: number; hostile: boolean }
export type SeenMonsters = Map<string, SeenMonster>;

/**
 * Update the remembered monsters. `monsters` are the living ones with their current cells. A monster on a
 * visible cell is recorded there; an entry on a now-visible cell whose monster isn't there, or whose
 * monster is gone from the list (dead), is dropped. A monster out of view keeps its last cell.
 */
export function updateSeenMonsters(
  memory: SeenMonsters,
  monsters: { id: string; x: number; z: number; hostile: boolean }[],
  visible: ArrayLike<number>,
  width: number,
): SeenMonsters {
  const alive = new Map(monsters.map((m) => [m.id, m]));
  const seen = (x: number, z: number) => x >= 0 && z >= 0 && x < width && !!visible[z * width + x];
  for (const [id, e] of [...memory]) {
    const m = alive.get(id);
    if (!m) { memory.delete(id); continue; }
    if (seen(e.x, e.z) && !(m.x === e.x && m.z === e.z && seen(m.x, m.z))) memory.delete(id);
  }
  for (const m of monsters) if (seen(m.x, m.z)) memory.set(m.id, { x: m.x, z: m.z, hostile: m.hostile });
  return memory;
}

type Pt = { x: number; z: number };

export interface MinimapInput {
  width: number;
  height: number;
  /** 1 = wall, per cell (width*height). */
  solid: ArrayLike<number>;
  /** Persisted fog and the current view (width*height). */
  explored: ArrayLike<number>;
  visible: ArrayLike<number>;
  party: Pt;
  doors: (Pt & { open: boolean; locked: boolean })[];
  stairs: Pt[];
  chests: Pt[];
  signs: Pt[];
  monsters: (Pt & { hostile: boolean })[];
  remembered: (Pt & { hostile: boolean })[];
  items: Pt[];
}

/** Paint the minimap into `out` (size*size*4 RGBA, cleared first). Throws on mismatched array lengths. */
export function renderMinimap(input: MinimapInput, colors: Record<keyof MinimapColors, Rgba>, out: Uint8ClampedArray, size = MINIMAP_SIZE): void {
  const { width, height, solid, explored, visible } = input;
  const n = width * height;
  if (solid.length !== n || explored.length !== n || visible.length !== n)
    throw new Error(`Roguelike: minimap arrays must have ${width}x${height}=${n} cells (solid ${solid.length}, explored ${explored.length}, visible ${visible.length})`);
  if (out.length !== size * size * 4) throw new Error(`Roguelike: minimap buffer must hold ${size * size * 4} bytes, got ${out.length}`);
  out.fill(0);
  const { x0, z0 } = minimapWindow(input.party.x, input.party.z, size);
  const put = (cx: number, cz: number, c: Rgba) => {
    const px = cx - x0, pz = cz - z0;
    if (px < 0 || pz < 0 || px >= size || pz >= size) return;
    const o = (pz * size + px) * 4;
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = c[3];
  };
  const inMap = (p: Pt) => p.x >= 0 && p.z >= 0 && p.x < width && p.z < height;
  const isExplored = (p: Pt) => inMap(p) && !!(explored[p.z * width + p.x] || visible[p.z * width + p.x]);
  const isVisible = (p: Pt) => inMap(p) && !!visible[p.z * width + p.x];

  // Terrain, only over the window.
  for (let pz = 0; pz < size; pz++) for (let px = 0; px < size; px++) {
    const cx = x0 + px, cz = z0 + pz;
    if (cx < 0 || cz < 0 || cx >= width || cz >= height) continue;
    const i = cz * width + cx;
    const vis = !!visible[i];
    if (!vis && !explored[i]) continue;
    put(cx, cz, solid[i] ? (vis ? colors.wall : colors.wallDim) : (vis ? colors.floor : colors.floorDim));
  }
  for (const s of input.stairs) if (isExplored(s)) put(s.x, s.z, colors.stairs);
  for (const c of input.chests) if (isExplored(c)) put(c.x, c.z, colors.chest);
  for (const s of input.signs) if (isExplored(s)) put(s.x, s.z, colors.sign);
  for (const d of input.doors) if (isExplored(d)) put(d.x, d.z, d.locked ? colors.doorLocked : d.open ? colors.doorOpen : colors.doorClosed);
  for (const it of input.items) if (isVisible(it)) put(it.x, it.z, colors.item);
  for (const m of input.remembered) if (isExplored(m) && !isVisible(m)) put(m.x, m.z, colors.monsterRemembered);
  for (const m of input.monsters) if (isVisible(m)) put(m.x, m.z, m.hostile ? colors.monster : colors.monsterFriendly);
  put(input.party.x, input.party.z, colors.party);
}
