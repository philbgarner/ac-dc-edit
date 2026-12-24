import { describe, expect, it } from "vitest";
import type { TokenValue } from "../runtime/tokens";
import { dialogueTextKeys, dialogueTextProblems, fillDialogueText } from "./dialogueText";

const tokens = new Map<string, TokenValue>(Object.entries({
  "character-name": "Mira", gold: 12, met: true, angry: false, zero: 0, rank: "captain", count: "10", tricky: "{gold}", "two words": "yes",
}));
const fill = (text: string) => fillDialogueText(text, (k) => tokens.get(k));

describe("fillDialogueText", () => {
  it("shows token values", () => {
    expect(fill("Hello {character-name}")).toBe("Hello Mira");
    expect(fill("{ gold } coins, {met}, {angry}, {zero}, {two words}")).toBe("12 coins, true, false, 0, yes");
  });
  it("a token that isn't set shows nothing", () => {
    expect(fill("Hello {nobody}!")).toBe("Hello !");
  });
  it("text without braces is untouched", () => {
    expect(fill("Who? Me: \"yes\" \\ no")).toBe("Who? Me: \"yes\" \\ no");
  });
  it("doesn't fill in braces that come from a token", () => {
    expect(fill("{tricky}")).toBe("{gold}");
  });
  it.each([
    ["{met ? Hello again : Who are you?}", "Hello again"],
    ["{nobody ? Hello again : Who are you?}", "Who are you?"],
    ["{!met ? new : old}", "old"],
    ["{!angry ? calm : angry}", "calm"],
    ["{zero ? some : none}", "none"],
    ["{gold >= 12 ? rich : poor}", "rich"],
    ["{gold > 12 ? rich : poor}", "poor"],
    ["{gold < 12 ? a : b}{gold <= 12 ? a : b}", "ba"],
    ["{gold == 12 ? a : b}{gold = 12 ? a : b}{gold != 12 ? a : b}", "aab"],
    ["{gold ≥ 12 ? a : b}{gold ≤ 1 ? a : b}{gold ≠ 1 ? a : b}", "aba"],
    ["{rank = captain ? Sir : You}", "Sir"],
    ["{rank = \"captain\" ? Sir : You}", "Sir"],
    ["{count = 10 ? number : text}{count = \"10\" ? text : number}", "texttext"],
    ["{nobody != x ? a : b}", "a"],
    ["{rank > 3 ? a : b}", "b"],
  ])("%s", (text, shown) => expect(fill(text)).toBe(shown));
  it("without : nothing shows when the test fails", () => {
    expect(fill("Well{met ? , friend}.")).toBe("Well, friend.");
    expect(fill("Well{angry ? , friend}.")).toBe("Well.");
  });
  it("quotes keep spaces, colons and question marks, and are left out", () => {
    expect(fill("Hi{met ? \" there: you?\" : \" \"}!")).toBe("Hi there: you?!");
    expect(fill("{rank = \"who?\" ? a : b}")).toBe("b");
    expect(fill("{met ? \"Hi {character-name}: go\" : no}")).toBe("Hi Mira: go");
  });
  it("quotes inside a text stay", () => {
    expect(fill("{met ? \"Aye\" she said : no}")).toBe("\"Aye\" she said");
    expect(fill("{met ? they call it \"home\" : no}")).toBe("they call it \"home\"");
  });
  it("texts hold more braces", () => {
    expect(fill("Hello {character-name ? {character-name} : stranger}")).toBe("Hello Mira");
    expect(fill("{angry ? Go! : {gold >= 10 ? {gold} coins? : Beggar}}")).toBe("12 coins?");
    expect(fill("{met ? {gold > 10 ? both : one} : none}")).toBe("both");
  });
  it("keeps line breaks inside a text", () => {
    expect(fill("{met ? One\n\nTwo : x}")).toBe("One\n\nTwo");
  });
  it("a line whose braces show nothing goes, so it doesn't split the page", () => {
    expect(fill("Welcome.\n{nobody ? Again!}\nWhat now?")).toBe("Welcome.\nWhat now?");
    expect(fill("Welcome.\r\n {nobody} {angry ? {nobody}}\r\nWhat now?")).toBe("Welcome.\r\nWhat now?");
    expect(fill("One\n\n{nobody}\n\nTwo")).toBe("One\n\n\nTwo");
    expect(fill("One\n{nobody} two\n\nThree")).toBe("One\n two\n\nThree");
  });
  it("quoted values may hold escaped braces", () => {
    expect(fillDialogueText('{code = "a\\}b" ? yes : no}', () => "a}b")).toBe("yes");
  });
  it("\\{ and \\} are plain braces", () => {
    expect(fill("\\{met\\} {met ? a\\}b : c}")).toBe("{met} a}b");
  });
  it.each(["{}", "{ }", "{met : Hello}", "{met: Hello}", "{met", "met}", "{gold > 10}", "{gold > many ? a : b}", "{gold = ? a : b}", "{met && gold ? a : b}", "{? a : b}", "{{met}}", "{gold ! 3 ? a : b}", "{gold => 3 ? a : b}", "{!gold > 3 ? a : b}"])(
    "%s is shown as written", (text) => expect(fill(text)).toBe(text));
  it("copes with long and deep text", () => {
    expect(fill("{".repeat(4000))).toBe("{".repeat(4000));
    expect(fill(`${"{met?".repeat(1000)}x${"}".repeat(1000)}`)).toBe("x");
  });
});

describe("dialogueTextKeys", () => {
  it("lists shown and tested keys once, nested ones too", () => {
    expect(dialogueTextKeys("{a} {b > 1 ? {c} : {!d ? {a} : x}} {bad > ? y} \\{no\\}")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("dialogueTextProblems", () => {
  it("none for good text", () => {
    expect(dialogueTextProblems("Hello {character-name}{met ? , again}. \\{ok\\} Why? So: yes")).toEqual([]);
  });
  it.each([
    ["{met", "a { is never closed"],
    ["{}", "{}: needs a token name"],
    ["{met : Hello}", "{met : Hello}: a ? is missing before the :"],
    ["{gold > 10}", "{gold > 10}: a test needs ? and a text after it"],
    ["{gold > many ? a : b}", "{gold > many ? a : b}: > needs a number"],
    ["{gold = ? a}", "{gold = ? a}: = needs a value"],
    ["{a && b ? c}", "{a && b ? c}: a test is one comparison: put a second one inside braces"],
    ["{a = 1 || b ? c}", "{a = 1 || b ? c}: a test is one comparison: put a second one inside braces"],
    ["{ ? c}", "{ ? c}: the test needs a token name"],
    ["{met ? {gold >} : b}", "{gold >}: a test needs ? and a text after it"],
  ])("%s", (text, problem) => expect(dialogueTextProblems(text)).toEqual([problem]));
});
