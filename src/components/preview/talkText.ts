/**
 * The preview's NPC talk overlay and NPC hover tooltip, as pure functions (the component wires them
 * to the "talk"/"talkend" events, `hoverAt` and its keys). a game draws its own talk UI.
 */
import type { HoverTarget } from "../../runtime/session";
import type { TalkView } from "../../runtime/talk";

/** The open line (none when `view` is null) and the page shown. */
export interface TalkOverlayState { view: TalkView | null; page: number }
export const TALK_OVERLAY_EMPTY: TalkOverlayState = { view: null, page: 0 };
export type TalkOverlayAction = { type: "open"; view: TalkView } | { type: "next" } | { type: "prev" } | { type: "close" };

export function talkOverlayReducer(s: TalkOverlayState, a: TalkOverlayAction): TalkOverlayState {
  switch (a.type) {
    case "open":
      return { view: a.view, page: 0 };
    case "next": {
      if (!s.view) return s;
      const page = Math.min(s.page + 1, s.view.pages.length - 1);
      return page === s.page ? s : { ...s, page };
    }
    case "prev": {
      if (!s.view) return s;
      const page = Math.max(s.page - 1, 0);
      return page === s.page ? s : { ...s, page };
    }
    case "close":
      return s.view ? TALK_OVERLAY_EMPTY : s;
  }
}

/** On the line's last page: its choices (or Close) show. */
export function onLastPage(s: TalkOverlayState): boolean {
  return !!s.view && s.page >= s.view.pages.length - 1;
}

export interface NpcTooltip { text: string; hint: "Click to talk" | "Out of reach" | null }

/** The tooltip for an NPC under the pointer: its name, and whether a click would talk to it now. */
export function npcTooltip(h: HoverTarget | null): NpcTooltip | null {
  if (h?.kind !== "object" || h.what !== "npc") return null;
  return { text: h.name, hint: !h.canTalk ? null : h.reachable ? "Click to talk" : "Out of reach" };
}
