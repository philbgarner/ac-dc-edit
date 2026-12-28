/** A talk that goes through dialogue branches in a session: by the tokens at that moment, without showing them. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

async function setup(dialogue: unknown) {
  const level = createLevel("A", 8, 8);
  level.id = "A";
  level.cells.solid.fill(0);
  level.objects.push({ id: "n", kind: "npc", x: 2, z: 1, props: { name: "Bob", movement: "stay", speed: 1, dialogue } });
  const { s } = await makeSession({ levels: [level], rng: () => 0.99 });
  await s.ready;
  const talks: SessionEvents["talk"][] = [];
  const ends: string[] = [];
  s.on("talk", (e) => talks.push(e));
  s.on("talkend", (e) => ends.push(e.reason));
  return { s, talks, ends };
}
const line = (id: string, over: object = {}) => ({ id, pages: id, opening: false, ...over });
const truce = { id: "b1", value: "{truce}", op: "eq", compare: "true", yes: "friend", no: "foe" };

describe("a talk through a branch", () => {
  const two = { lines: [line("ask", { opening: true, choices: [{ label: "A", goto: "l3" }, { label: "B", goto: "l4" }] }), line("l3", { next: "b1" }), line("l4", { next: "b1" }), line("friend"), line("foe")], branches: [truce] };
  it("two lines lead into one branch; the player goes on by the token as it is then", async () => {
    for (const [index, met, last] of [[0, true, "friend"], [1, false, "foe"]] as const) {
      const { s, talks, ends } = await setup(two);
      await s.act("interact");
      s.answerTalk(index);
      expect(talks[1]).toMatchObject({ lineId: index === 0 ? "l3" : "l4", continues: true });
      if (met) s.setToken("truce", true);
      expect(s.continueTalk()).toBe(true);
      expect(talks[2]).toMatchObject({ lineId: last, via: "jump", continues: false });
      s.continueTalk();
      expect(ends).toEqual(["host"]);
    }
  });
  it("a choice that leads to a branch has set its own token first", async () => {
    const { s, talks } = await setup({ lines: [line("ask", { opening: true, choices: [{ label: "Peace", token: { key: "truce", op: "set", value: true }, goto: "b1" }] }), line("friend"), line("foe")], branches: [truce] });
    await s.act("interact");
    s.answerTalk(0);
    expect(talks[1].lineId).toBe("friend");
  });
  it("a side with no wire ends the talk, and the line before it says so", async () => {
    const { s, talks, ends } = await setup({ lines: [line("a", { opening: true, next: "b1" }), line("friend")], branches: [{ ...truce, no: null }] });
    await s.act("interact");
    expect(talks[0].continues).toBe(false);
    s.continueTalk();
    expect(ends).toEqual(["host"]);
  });
  it("a branch on Start picks the opening", async () => {
    const { s, talks } = await setup({ lines: [line("friend"), line("foe")], branches: [truce], startBranch: "b1" });
    await s.act("interact");
    expect(talks[0]).toMatchObject({ lineId: "foe", via: "interact" });
  });
});
