/**
 * Tripwire rendering rules. Pure (no three.js, no DOM): liveLevel draws what this decides.
 * A tripwire is drawn as its sprite (one in every cell it covers) or, with a blank or no sprite,
 * as a thin line edge to edge at ankle height; once snapped it is not drawn at all.
 */
import type { CellRef, PlacedObject } from "../model/types";
import { lineCells } from "../model/ops";

export const DEFAULT_LINE_COLOR = "#70541c";
export const DEFAULT_LINE_WIDTH = 2;
export const MIN_LINE_WIDTH = 1;
export const MAX_LINE_WIDTH = 8;
/** Line widths are in pixels at this many pixels per cell. */
export const LINE_PX_PER_CELL = 64;
/** How high above the floor the line hangs, in cells (ankle height). */
export const WIRE_HEIGHT = 0.12;

export const isTripwire = (o: Pick<PlacedObject, "kind" | "trapType">): boolean => o.kind === "trap" && o.trapType === "tripwire";

/** "sprite" when a sprite is named, else "line" (blank, whitespace-only, none/null or missing). */
export function tripwireDrawMode(o: Pick<PlacedObject, "props">): "sprite" | "line" {
  const s = o.props.sprite;
  return typeof s === "string" && s.trim() !== "" ? "sprite" : "line";
}

/** The slice of a trap's runtime state the snapped rule reads. */
export interface SnapState {
  spent: boolean;
  activations: number;
}

/**
 * Whether a tripwire has snapped: used up (`spent`) or fired as many times as its Max activations
 * allows (when set). A snapped tripwire is not drawn and can't be spotted. Cleared by a restart.
 */
export function isSnapped(o: Pick<PlacedObject, "props">, st: SnapState | undefined): boolean {
  if (!st) return false;
  if (st.spent) return true;
  const m = o.props.maxActivations;
  const max = typeof m === "number" && Number.isFinite(m) ? Math.floor(m) : 0;
  return max > 0 && st.activations >= max;
}

/** A tripwire's line look: `#rrggbb` colour (default dark brown, a palette colour) and width in pixels, 1 to 8 (default 2). */
export function tripwireStyle(o: Pick<PlacedObject, "props">): { color: string; width: number } {
  const c = o.props.lineColor;
  const color = typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : DEFAULT_LINE_COLOR;
  const w = o.props.lineWidth;
  const width = typeof w === "number" && Number.isFinite(w) ? Math.max(MIN_LINE_WIDTH, Math.min(MAX_LINE_WIDTH, Math.round(w))) : DEFAULT_LINE_WIDTH;
  return { color, width };
}

/**
 * Whether the party is near a tripwire: standing in, or orthogonally next to (4 neighbours), any
 * cell it covers. Distance only, no line of sight. `cells` defaults to the cells along the wire.
 */
export function tripwireNear(o: Pick<PlacedObject, "x" | "z" | "to">, party: CellRef, cells?: readonly CellRef[]): boolean {
  const list = cells ?? (o.to ? lineCells(o, o.to) : [{ x: o.x, z: o.z }]);
  return list.some((c) => Math.abs(c.x - party.x) + Math.abs(c.z - party.z) <= 1);
}

/**
 * Whether a tripwire is drawn. The editor always draws it (hidden ones at full strength, near or
 * not); in play a snapped one never is, one the party isn't `near` isn't, else it is when not
 * hidden (or shown with showHidden). `o` is the object with `hidden` already cleared if the party
 * has seen it (liveLevel's revealHidden).
 */
export function tripwireDrawn(o: Pick<PlacedObject, "props">, ctx: { mode: "edit" | "preview"; showHidden: boolean; snapped: boolean; near: boolean }): boolean {
  if (ctx.mode === "edit") return true;
  if (ctx.snapped || !ctx.near) return false;
  return ctx.showHidden || o.props.hidden !== true;
}

/** A wire in world units: from (ax, az) to (bx, bz) at height y. */
export interface WireSegment { ax: number; az: number; bx: number; bz: number; y: number }

/**
 * The line's ends, edge to edge: from the outer edge of the first cell to the outer edge of the
 * last (half a cell past each end-cell centre along the span). Null with no `to` or a zero-length span.
 * `baseY` is the floor height; offsets (cells) shift the wire, offsetY raises it.
 */
export function wireSegment(o: Pick<PlacedObject, "x" | "z" | "to" | "offsetX" | "offsetZ" | "offsetY">, tileSize: number, baseY: number): WireSegment | null {
  if (!o.to) return null;
  const dx = o.to.x - o.x;
  const dz = o.to.z - o.z;
  const len = Math.hypot(dx, dz);
  if (len === 0) return null;
  const ux = dx / len;
  const uz = dz / len;
  const ox = o.offsetX ?? 0;
  const oz = o.offsetZ ?? 0;
  return {
    ax: (o.x + 0.5 + ox - ux * 0.5) * tileSize,
    az: (o.z + 0.5 + oz - uz * 0.5) * tileSize,
    bx: (o.to.x + 0.5 + ox + ux * 0.5) * tileSize,
    bz: (o.to.z + 0.5 + oz + uz * 0.5) * tileSize,
    y: baseY + (WIRE_HEIGHT + (o.offsetY ?? 0)) * tileSize,
  };
}
