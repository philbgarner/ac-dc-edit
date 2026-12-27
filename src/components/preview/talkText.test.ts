import { describe, expect, it } from "vitest";
import type { HoverTarget } from "../../runtime/session";
import type { TalkView } from "../../runtime/talk";
import { npcTooltip, onLastPage, TALK_OVERLAY_EMPTY, talkOverlayReducer } from "./talkText";

const view = (pages: string[]): TalkView => ({ npcId: "n", name: "Bob", lineId: "l1", pages, choices: [], continues: false, x: 1, z: 1, via: "click" });

describe("talkOverlayReducer", () => {
  it("open starts on page 0; next and prev clamp; close empties", () => {
    let s = talkOverlayReducer(TALK_OVERLAY_EMPTY, { type: "open", view: view(["a", "b"]) });
    expect(s.page).toBe(0);
    expect(talkOverlayReducer(s, { type: "prev" })).toBe(s);
    s = talkOverlayReducer(s, { type: "next" });
    expect(s.page).toBe(1);
    expect(talkOverlayReducer(s, { type: "next" })).toBe(s);
    s = talkOverlayReducer(s, { type: "prev" });
    expect(s.page).toBe(0);
    s = talkOverlayReducer(s, { type: "close" });
    expect(s).toBe(TALK_OVERLAY_EMPTY);
    expect(talkOverlayReducer(s, { type: "close" })).toBe(s);
    expect(talkOverlayReducer(s, { type: "next" })).toBe(s);
  });
  it("a new open resets the page", () => {
    const s = talkOverlayReducer({ view: view(["a", "b"]), page: 1 }, { type: "open", view: view(["c"]) });
    expect(s).toMatchObject({ page: 0, view: { pages: ["c"] } });
  });
});

describe("onLastPage", () => {
  it("is true only on the last page of an open line", () => {
    expect(onLastPage(TALK_OVERLAY_EMPTY)).toBe(false);
    expect(onLastPage({ view: view(["a", "b"]), page: 0 })).toBe(false);
    expect(onLastPage({ view: view(["a", "b"]), page: 1 })).toBe(true);
    expect(onLastPage({ view: view(["a"]), page: 0 })).toBe(true);
  });
});

describe("npcTooltip", () => {
  const npc = (canTalk: boolean, reachable: boolean) =>
    ({ kind: "object", what: "npc", id: "n", objectKind: "npc", x: 1, z: 1, name: "Bob", reachable, canTalk }) as HoverTarget;
  it("none for nothing or a non-NPC", () => {
    expect(npcTooltip(null)).toBeNull();
    expect(npcTooltip({ kind: "object", what: "stairs", id: "s", objectKind: "stairs", x: 1, z: 1, name: "Stairs", reachable: true } as HoverTarget)).toBeNull();
  });
  it("can't talk: the name only; reachable: Click to talk; else Out of reach", () => {
    expect(npcTooltip(npc(false, true))).toEqual({ text: "Bob", hint: null });
    expect(npcTooltip(npc(true, true))).toEqual({ text: "Bob", hint: "Click to talk" });
    expect(npcTooltip(npc(true, false))).toEqual({ text: "Bob", hint: "Out of reach" });
  });
});
