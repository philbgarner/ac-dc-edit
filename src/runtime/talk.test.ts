import { describe, expect, it } from "vitest";
import type { DialogueLine } from "../model/dialogue";
import { leadsTo } from "../model/dialogue";
import { answerChoice, nextLine, talkView } from "./talk";

const line = (over: Partial<DialogueLine> = {}): DialogueLine => ({ id: "l1", when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, opening: true, choicesAt: null, ...over });
const none = () => undefined;
const npc = { id: "n", name: "Bob", x: 3, z: 4 };

describe("talkView", () => {
  it("splits pages and numbers the choices", () => {
    const l = line({ pages: "One\n\nTwo", choices: [{ label: "A", token: null, goto: null }, { label: "B", token: null, goto: "l2" }] });
    expect(talkView(npc, l, "click", none)).toEqual({
      npcId: "n", name: "Bob", lineId: "l1", pages: ["One", "Two"], choices: [{ index: 0, label: "A" }, { index: 1, label: "B" }], continues: false, x: 3, z: 4, via: "click",
    });
  });
  it("carries the line's recording, and no voice key without one", () => {
    expect(talkView(npc, line({ voice: "Bob/hi.ogg" }), "click", none).voice).toBe("Bob/hi.ogg");
    expect(talkView(npc, line(), "click", none)).not.toHaveProperty("voice");
  });
  it("empty text shows one page \"…\"", () => {
    expect(talkView(npc, line({ pages: "  " }), "bump", none).pages).toEqual(["…"]);
  });
});

describe("talkView with quest tokens", () => {
  const get = (k: string) => ({ name: "Mira", gold: 3 })[k];
  it("fills in the pages and choices", () => {
    const l = line({ pages: "Hello {name}\n\n{gold > 5 ? Rich! : Poor.}", choices: [{ label: "I'm {name}", token: null, goto: null }, { label: "{nobody}", token: null, goto: null }] });
    const v = talkView(npc, l, "click", get);
    expect(v.pages).toEqual(["Hello Mira", "Poor."]);
    expect(v.choices.map((c) => c.label)).toEqual(["I'm Mira", "…"]);
  });
  it("a text that shows nothing on its own line doesn't split the page", () => {
    expect(talkView(npc, line({ pages: "Welcome.\n{nobody ? Again!}\nWhat now?" }), "click", get).pages).toEqual(["Welcome.\nWhat now?"]);
  });
  it("a text that shows nothing is no page, and one can hold several", () => {
    expect(talkView(npc, line({ pages: "{nobody ? Hi}\n\nWell\n\n{name ? One\n\nTwo}" }), "click", get).pages).toEqual(["Well", "One", "Two"]);
    expect(talkView(npc, line({ pages: "{nobody}" }), "click", get).pages).toEqual(["…"]);
  });
});

describe("answerChoice", () => {
  const target = line({ id: "l2", opening: false, when: "never_holds", once: true, pages: "Secret" });
  const first = line({ choices: [
    { label: "End", token: null, goto: null },
    { label: "Lost", token: null, goto: "gone" },
    { label: "Jump", token: { key: "met", op: "set", value: "yes" }, goto: "l2" },
  ] });
  const lines = [first, target];
  it("a bad index gives null", () => {
    for (const i of [-1, 1.5, 3, NaN]) expect(answerChoice(first, i)).toBeNull();
  });
  it("goto null or naming a missing line leads nowhere", () => {
    expect(answerChoice(first, 0)).toEqual({ choice: { index: 0, label: "End", token: null, goto: null } });
    expect(leadsTo({ lines }, answerChoice(first, 0)!.choice.goto, none)).toBeNull();
    expect(leadsTo({ lines }, answerChoice(first, 1)!.choice.goto, none)).toBeNull();
  });
  it("a valid goto gives the line even when it isn't on Start and its condition would fail; the token is a copy", () => {
    const r = answerChoice(first, 2)!;
    expect(leadsTo({ lines }, r.choice.goto, none)).toBe(target);
    expect(r.choice.token).toEqual({ key: "met", op: "set", value: "yes" });
    expect(r.choice.token).not.toBe(first.choices[2].token);
  });
});

describe("nextLine", () => {
  it("is the line that follows, and none for a line with choices or without a wire", () => {
    const b = line({ id: "l2" });
    expect(nextLine({ lines: [b] }, line({ next: "l2" }), none)).toBe(b);
    expect(nextLine({ lines: [b] }, line(), none)).toBeNull();
    expect(nextLine({ lines: [b] }, line({ next: "l2", choices: [{ label: "A", token: null, goto: null }] }), none)).toBeNull();
  });
});
