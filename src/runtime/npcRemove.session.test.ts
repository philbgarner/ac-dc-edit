/** removeNpc() in a session: the NPC is gone from the view, its cell and the talk, also on revisits and in checkpoints. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

async function setup() {
  const levels = ["A", "B"].map((id) => {
    const level = createLevel(id, 8, 8);
    level.id = id;
    level.cells.solid.fill(0);
    return level;
  });
  const dialogue = { lines: [{ id: "l1", pages: "Hi", opening: true, choices: [{ label: "Go", token: { key: "gone", op: "set", value: true }, goto: "l2" }] }, { id: "l2", pages: "Bye", opening: false }] };
  levels[0].objects.push(
    { id: "n", kind: "npc", x: 2, z: 1, props: { name: "Bob", movement: "stay", speed: 1, dialogue } },
    { id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 4, props: { range: 0 } },
  );
  const { s, fake } = await makeSession({ levels, rng: () => 0.99 });
  await s.ready;
  const ends: string[] = [];
  s.on("talkend", (e) => ends.push(e.reason));
  return { s, fake, ends };
}
/** What stands at (2,1) for a party below it that faces north: does a talk open, and can it walk there? */
async function probe(s: Awaited<ReturnType<typeof setup>>["s"]) {
  await s.teleport("A", 2, 2, 0);
  await s.act("interact");
  const talks = s.getTalk() !== null;
  s.endTalk();
  await s.act("moveForward");
  const { x, z } = s.getState();
  s.endTalk();
  return { talks, walks: x === 2 && z === 1 };
}

describe("removeNpc", () => {
  it("frees the cell at once, on a revisit and after a restore; restart() brings the NPC back", async () => {
    const { s, fake } = await setup();
    expect(await probe(s)).toEqual({ talks: true, walks: false });
    expect(s.removeNpc("n")).toBe(true);
    expect(s.removeNpc("n")).toBe(false);
    expect(fake.calls.removeObject).toContainEqual(["n"]);
    expect(await probe(s)).toEqual({ talks: false, walks: true });
    await s.teleport("B", 1, 1);
    expect(await probe(s)).toEqual({ talks: false, walks: true });
    await s.teleport("A", 2, 5, 0);
    await s.act("moveForward");
    const saved = JSON.parse(JSON.stringify(s.getLastCheckpoint()));
    expect(saved).not.toBeNull();
    await s.restart();
    expect(await probe(s)).toEqual({ talks: true, walks: false });
    await s.restoreCheckpoint(saved);
    expect(await probe(s)).toEqual({ talks: false, walks: true });
  });
  it("a checkpoint from before still has the NPC", async () => {
    const { s } = await setup();
    await s.teleport("A", 2, 5, 0);
    await s.act("moveForward");
    s.removeNpc("n");
    await s.restoreCheckpoint();
    expect(await probe(s)).toEqual({ talks: true, walks: false });
  });
  it("ends the talk with it, also from a choice that would lead on", async () => {
    const { s, ends } = await setup();
    s.on("tokenchange", () => s.removeNpc("n"));
    await s.teleport("A", 2, 2, 0);
    await s.act("interact");
    expect(s.answerTalk(0)).toBe(true);
    expect([s.getTalk(), ends]).toEqual([null, ["host"]]);
  });
  it("throws for what isn't an NPC here", async () => {
    const { s } = await setup();
    expect(() => s.removeNpc("cp")).toThrow(/No NPC "cp"/);
    expect(() => s.removeNpc("nope")).toThrow(/No NPC/);
  });
});
