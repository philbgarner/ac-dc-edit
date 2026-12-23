import { describe, expect, it } from "vitest";
import type { Level } from "../model/types";
import { BarrowError, type FurnishRequest, type FurnishResponse } from "./barrowClient";
import { currentVersion, draftOf, markApplied, newSession, setItem, syncRooms, type FurnishSession } from "./furnishSession";
import { requestFurnish, roomTag, sampleIdea, type FurnishJob } from "./furnishRunner";
import { RequestQueue } from "./requestQueue";
import { bedroomLevel, twoRoomLevel } from "./testLevel";
import sample from "./fixtures/furnish-response.sample.json";

/** A host and a barrow whose answers the test gives one by one. */
function setup(level: Level = bedroomLevel()) {
  const levels = new Map([[level.id, level]]);
  const host = {
    furnish: newSession(level, "hunters", 5, []) as FurnishSession | null,
    setFurnish(s: FurnishSession | null) { this.furnish = s; },
    levelById: (id: string) => levels.get(id),
  };
  const calls: { req: FurnishRequest; answer: (tag?: string) => void; send: (fill: unknown[]) => void; fail: (e: unknown) => void }[] = [];
  const call = (req: FurnishRequest) => new Promise<FurnishResponse>((resolve, reject) => {
    const send = (fill: unknown[]) => resolve({ plan: { people: "", materials: "", fill }, warnings: [], meta: {} });
    calls.push({ req, send, fail: reject, answer: (tag = "x") => send(req.roles.map((r) => ({ role: r.id, form: r.forms[0], name: `${tag} ${r.id} thing`, count: 1 }))) });
  });
  const queue = new RequestQueue(async () => {});
  const run = (job: FurnishJob, room = 1) => requestFurnish(host, queue, call, room, job);
  const ask = (job: FurnishJob, room = 1) => run(job, room).then(() => "done", (e) => (e as BarrowError).code);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const draft = (room = 1) => draftOf(host.furnish!, room)!;
  const names = () => currentVersion(draft())!.items.map((i) => i.name);
  const useSample = () => host.setFurnish(sampleIdea(host.furnish!, level, 1, sample.plan));
  return { level, levels, host, calls, queue, run, ask, settle, draft, names, useSample };
}

describe("requestFurnish", () => {
  it("builds each queued idea from the session at that time, so names add up", async () => {
    const t = setup();
    const first = t.ask({ kind: "idea", nth: 0 }), second = t.ask({ kind: "idea", nth: 1 });
    expect(t.calls).toHaveLength(1);
    t.calls[0].answer("old");
    expect(await first).toBe("done");
    await t.settle();
    expect(t.calls[1].req.reject).toContain("old rest thing");
    t.calls[1].answer("b");
    expect(await second).toBe("done");
    expect(t.draft().ideas).toHaveLength(2);
    expect(t.names()).toContain("old rest thing");
  });
  it("sends a change as a plain request, and keeps edits made while waiting", async () => {
    const t = setup();
    t.useSample();
    const bed = currentVersion(t.draft())!.items.find((i) => i.role === "rest")!;
    const p = t.ask({ kind: "change", change: "poorer" });
    expect(t.calls[0].req.theme).toBe("hunters. This room: poorer");
    expect(t.calls[0].req.reject).toContain("pile of furs");
    expect(t.calls[0].req).not.toHaveProperty("current");
    expect(t.calls[0].req).not.toHaveProperty("change");
    t.host.setFurnish({ ...setItem(t.host.furnish!, 1, bed.id, { locked: true }), theme: "new theme" });
    t.calls[0].answer("poor");
    expect(await p).toBe("done");
    expect(t.host.furnish!.theme).toBe("new theme");
    expect(t.names()).toEqual(expect.arrayContaining(["pile of furs", "poor heat thing"]));
    expect(currentVersion(t.draft())!.changes).toEqual(["poorer"]);
  });
  it("tells when a change replaced nothing (the model repeated the names) and adds no version", async () => {
    const t = setup();
    t.useSample();
    const before = t.host.furnish;
    const p = t.run({ kind: "change", change: "poorer" });
    t.calls[0].send(sample.plan.fill);
    expect(await p).toContain('Nothing changed for "poorer"');
    expect(t.host.furnish).toBe(before);
  });
  it("keeps every item a short reply to a change leaves out", async () => {
    const t = setup();
    t.useSample();
    const p = t.run({ kind: "change", change: "poorer" });
    t.calls[0].send([{ role: "rest", form: "heap", name: "straw", count: 1 }]);
    expect(await p).toBeNull();
    expect([...t.names()].sort()).toEqual(["hide pouch", "log stool", "painted hide", "stone hearth", "straw", "torch"]);
  });
  it.each([
    ["the session closed", (t: ReturnType<typeof setup>) => { t.host.furnish = null; }],
    ["another session opened", (t: ReturnType<typeof setup>) => { t.host.furnish = newSession(t.level, "", 1, []); }],
    ["the level was deleted", (t: ReturnType<typeof setup>) => { t.levels.clear(); }],
    ["the room was deleted (or its creation undone)", (t: ReturnType<typeof setup>) => { delete t.level.rooms[1]; t.host.furnish = syncRooms(t.host.furnish!, t.level); }],
  ])("drops the reply when %s", async (_what, change) => {
    const t = setup();
    const p = t.ask({ kind: "idea", nth: 0 });
    change(t);
    const before = t.host.furnish;
    t.calls[0].answer();
    expect(await p).toBe("done");
    expect(t.host.furnish).toBe(before);
  });
  it("skips waiting requests for a room that is gone", async () => {
    const t = setup(twoRoomLevel());
    const a = t.ask({ kind: "idea", nth: 0 }, 1), b = t.ask({ kind: "idea", nth: 0 }, 2);
    delete t.level.rooms[2];
    t.calls[0].answer();
    expect([await a, await b]).toEqual(["done", "done"]);
    expect(t.calls).toHaveLength(1);
  });
  it("a room applied (so cancelled) while ideas were on their way stays applied, even when the reply still comes", async () => {
    const t = setup();
    const first = t.ask({ kind: "idea", nth: 0 });
    t.calls[0].answer("a");
    await first;
    const second = t.ask({ kind: "idea", nth: 1 }), third = t.ask({ kind: "idea", nth: 2 });
    await t.settle();
    t.queue.cancel(roomTag(1));
    t.host.setFurnish(markApplied(t.host.furnish!, [1]));
    t.calls[1].answer("b");
    expect([await second, await third]).toEqual(["aborted", "aborted"]);
    await t.settle();
    expect(t.draft()).toMatchObject({ applied: true, ideas: [expect.any(String)] });
    expect(t.calls).toHaveLength(2);
  });
  it("leaves the room as it was after an error or an unusable reply, and tries again with another seed", async () => {
    const t = setup();
    t.useSample();
    const before = t.host.furnish;
    const itemId = currentVersion(t.draft())!.items[0].id;
    const a = t.ask({ kind: "swap", itemId });
    t.calls[0].fail(new BarrowError("bad_output", "invalid_model_output"));
    expect(await a).toBe("bad_output");
    const b = t.ask({ kind: "swap", itemId, again: 1 });
    await t.settle();
    expect(t.calls[1].req.seed).not.toBe(t.calls[0].req.seed);
    t.calls[1].send([]);
    expect(await b).toBe("bad_output");
    expect(t.host.furnish).toBe(before);
  });
  it("asks for nothing when the swapped item is gone or everything is locked", async () => {
    const t = setup();
    t.useSample();
    expect(await t.ask({ kind: "swap", itemId: "gone" })).toBe("done");
    for (const i of currentVersion(t.draft())!.items) t.host.setFurnish(setItem(t.host.furnish!, 1, i.id, { locked: true }));
    expect(await t.ask({ kind: "change", change: "x" })).toBe("done");
    expect(t.calls).toHaveLength(0);
  });
});

describe("sampleIdea", () => {
  it("fills any room through the normal checks, more than once", () => {
    const l = bedroomLevel();
    l.rooms[1].type = "library";
    const s = sampleIdea(newSession(l, "", 1, []), l, 1, sample.plan);
    expect(draftOf(s, 1)!.warnings).toEqual(["sample reply, not the model"]);
    expect(currentVersion(draftOf(s, 1))!.items).toHaveLength(6);
    expect(draftOf(sampleIdea(s, l, 1, sample.plan), 1)!.versions.map((v) => v.items.length)).toEqual([6, 6]);
  });
});
