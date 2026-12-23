/**
 * The preview's sign hover tooltip and read overlay, as pure functions (the component only wires
 * them to `hoverAt`, the "broadcast" event and a timer). a game draws its own (`hud.message`).
 */
import type { HoverTarget } from "../../runtime/session";

/** Longest tooltip text before it is cut short with an ellipsis. */
export const SIGN_TOOLTIP_MAX = 48;
/** How long a read sign's text stays on screen (ms); it fades out over the end of it (CSS). */
export const SIGN_OVERLAY_MS = 4000;

export interface SignTooltip {
  /** The sign's text, shortened to SIGN_TOOLTIP_MAX characters. */
  text: string;
  /** "Click to read" when a click would read it now, "Out of reach" (muted) when it would read but can't be clicked from here, "Click to damage" when click damage is on and a click would hit it instead, else none. */
  hint: "Click to read" | "Out of reach" | "Click to damage" | null;
}

/** The tooltip for what's under the pointer: only a sign with text gets one. */
export function signTooltip(h: HoverTarget | null): SignTooltip | null {
  if (!h || h.kind !== "object" || h.what !== "sign" || !h.text) return null;
  const flat = h.text.replace(/\s+/g, " ");
  const text = flat.length > SIGN_TOOLTIP_MAX ? `${flat.slice(0, SIGN_TOOLTIP_MAX - 1).trimEnd()}…` : flat;
  // Click damage on: a click hits a destructible sign instead of reading it.
  if ("smashable" in h && h.smashable) return { text, hint: "Click to damage" };
  return { text, hint: !h.canRead ? null : h.reachable ? "Click to read" : "Out of reach" };
}

/** The read overlay: the text shown now (none when `shown` is null), and a counter so a stale timer can't clear a newer read. */
export interface SignOverlayState {
  seq: number;
  shown: { text: string; until: number } | null;
}

export type SignOverlayAction =
  /** A sign was read (its "sign" channel broadcast): show its text, replacing any earlier one. */
  | { type: "read"; text: string; now: number }
  /** A timer for read `seq` ran out. */
  | { type: "expire"; seq: number; now: number }
  /** Level change, restart, respawn, pause: hide it at once. */
  | { type: "clear" };

export const SIGN_OVERLAY_EMPTY: SignOverlayState = { seq: 0, shown: null };

export function signOverlayReducer(state: SignOverlayState, action: SignOverlayAction): SignOverlayState {
  switch (action.type) {
    case "read": {
      const text = action.text.trim();
      if (!text) return state;
      return { seq: state.seq + 1, shown: { text, until: action.now + SIGN_OVERLAY_MS } };
    }
    case "expire":
      return action.seq === state.seq && state.shown && action.now >= state.shown.until ? { ...state, shown: null } : state;
    case "clear":
      return state.shown ? { ...state, shown: null } : state;
  }
}
