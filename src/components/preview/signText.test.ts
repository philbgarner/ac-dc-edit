import { describe, expect, it } from "vitest";
import type { HoverTarget } from "../../runtime/session";
import { SIGN_OVERLAY_EMPTY, SIGN_OVERLAY_MS, SIGN_TOOLTIP_MAX, signOverlayReducer, signTooltip } from "./signText";

const sign = (over: Record<string, unknown> = {}): HoverTarget => ({
  kind: "object", id: "sg", objectKind: "decoration", x: 1, z: 1, reachable: true, what: "sign", name: "Plaque",
  text: "Turn back", read: false, canRead: true, destructible: false, ...over,
} as HoverTarget);

describe("signTooltip", () => {
  it("shows the text with 'Click to read' when a click would read it", () => {
    expect(signTooltip(sign())).toEqual({ text: "Turn back", hint: "Click to read" });
  });

  it("says 'Out of reach' when readable but not clickable from here, and no hint when it can't be read by a click", () => {
    expect(signTooltip(sign({ reachable: false }))).toEqual({ text: "Turn back", hint: "Out of reach" });
    expect(signTooltip(sign({ canRead: false }))).toEqual({ text: "Turn back", hint: null });
    expect(signTooltip(sign({ canRead: false, reachable: false }))).toEqual({ text: "Turn back", hint: null });
  });

  it("says 'Click to damage' when click damage would hit a destructible sign", () => {
    expect(signTooltip(sign({ destructible: true, smashable: true, canRead: false }))).toEqual({ text: "Turn back", hint: "Click to damage" });
    expect(signTooltip(sign({ destructible: true, smashable: false }))).toEqual({ text: "Turn back", hint: "Click to read" });
  });

  it("is null for nothing, a blank sign or anything that isn't a sign", () => {
    expect(signTooltip(null)).toBeNull();
    expect(signTooltip(sign({ text: "" }))).toBeNull();
    expect(signTooltip(sign({ what: "decoration" }))).toBeNull();
    expect(signTooltip({ kind: "item", uid: "u", item: {}, x: 1, z: 1, reachable: true } as unknown as HoverTarget)).toBeNull();
  });

  it("flattens whitespace and cuts long text short with an ellipsis", () => {
    expect(signTooltip(sign({ text: "Line one\n  line two" }))!.text).toBe("Line one line two");
    const long = signTooltip(sign({ text: "x".repeat(200) }))!.text;
    expect(long).toHaveLength(SIGN_TOOLTIP_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(signTooltip(sign({ text: "y".repeat(SIGN_TOOLTIP_MAX) }))!.text).toBe("y".repeat(SIGN_TOOLTIP_MAX));
  });
});

describe("signOverlayReducer", () => {
  it("a read shows the text until the duration runs out", () => {
    const s = signOverlayReducer(SIGN_OVERLAY_EMPTY, { type: "read", text: " Beware ", now: 1000 });
    expect(s).toEqual({ seq: 1, shown: { text: "Beware", until: 1000 + SIGN_OVERLAY_MS } });
    expect(signOverlayReducer(s, { type: "expire", seq: 1, now: 1000 + SIGN_OVERLAY_MS - 1 })).toBe(s);
    expect(signOverlayReducer(s, { type: "expire", seq: 1, now: 1000 + SIGN_OVERLAY_MS }).shown).toBeNull();
  });

  it("a newer read replaces the old one, and the old one's timer can't clear it", () => {
    const one = signOverlayReducer(SIGN_OVERLAY_EMPTY, { type: "read", text: "One", now: 0 });
    const two = signOverlayReducer(one, { type: "read", text: "Two", now: 3000 });
    expect(two).toEqual({ seq: 2, shown: { text: "Two", until: 3000 + SIGN_OVERLAY_MS } });
    expect(signOverlayReducer(two, { type: "expire", seq: 1, now: SIGN_OVERLAY_MS })).toBe(two);
  });

  it("clear hides it at once; blank text shows nothing", () => {
    const s = signOverlayReducer(SIGN_OVERLAY_EMPTY, { type: "read", text: "Hi", now: 0 });
    expect(signOverlayReducer(s, { type: "clear" })).toEqual({ seq: 1, shown: null });
    expect(signOverlayReducer(SIGN_OVERLAY_EMPTY, { type: "clear" })).toBe(SIGN_OVERLAY_EMPTY);
    expect(signOverlayReducer(SIGN_OVERLAY_EMPTY, { type: "read", text: "   ", now: 0 })).toBe(SIGN_OVERLAY_EMPTY);
  });
});
