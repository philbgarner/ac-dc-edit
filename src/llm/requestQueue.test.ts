import { describe, expect, it, vi } from "vitest";
import { BarrowError } from "./barrowClient";
import { BUSY_RETRIES, RequestQueue } from "./requestQueue";

/** A run whose promise the test settles. */
function manual<T>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { run: vi.fn((_signal: AbortSignal) => promise), resolve, reject };
}
const code = (p: Promise<unknown>) => p.then(() => "resolved", (e) => (e instanceof BarrowError ? e.code : String(e)));
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("RequestQueue", () => {
  it("runs one at a time in order and reports its state", async () => {
    const q = new RequestQueue();
    const onChange = vi.fn();
    q.onChange = onChange;
    const a = manual<number>(), b = manual<number>();
    const pa = q.add("a", a.run), pb = q.add("b", b.run);
    expect([q.running, q.waiting, q.count("b"), b.run.mock.calls.length]).toEqual(["a", 1, 1, 0]);
    a.resolve(1);
    expect(await pa).toBe(1);
    await tick();
    expect([q.running, q.waiting]).toEqual(["b", 0]);
    b.resolve(2);
    expect(await pb).toBe(2);
    await tick();
    expect(q.running).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });
  it("goes on after a failure", async () => {
    const q = new RequestQueue();
    const bad = code(q.add("a", async () => { throw new BarrowError("timeout", "slow"); }));
    const good = q.add("a", async () => 5);
    expect(await bad).toBe("timeout");
    expect(await good).toBe(5);
  });
  it("cancels by tag: aborts the running one, drops waiting ones, keeps the rest", async () => {
    const q = new RequestQueue();
    const a = manual<number>(), dropped = manual<number>();
    const pa = code(q.add("x", a.run)), px = code(q.add("x", dropped.run)), py = q.add("y", async () => 7);
    q.cancel("x");
    expect(await pa).toBe("aborted");
    expect(await px).toBe("aborted");
    expect(a.run.mock.calls[0][0].aborted).toBe(true);
    expect(dropped.run).not.toHaveBeenCalled();
    expect(await py).toBe(7);
  });
  it("cancels everything without a tag, and can be used again", async () => {
    const q = new RequestQueue();
    const all = [code(q.add("x", manual().run)), code(q.add("y", manual().run))];
    q.cancel();
    expect(await Promise.all(all)).toEqual(["aborted", "aborted"]);
    expect(await q.add("z", async () => 1)).toBe(1);
  });
  it("waits and retries while barrow is busy, then gives up", async () => {
    const wait = vi.fn(async () => {});
    const q = new RequestQueue(wait);
    let n = 0;
    expect(await q.add("a", async () => { if (n++ < 2) throw new BarrowError("busy", "busy"); return "ok"; })).toBe("ok");
    expect(wait).toHaveBeenCalledTimes(2);
    const run = vi.fn(async () => { throw new BarrowError("busy", "busy"); });
    expect(await code(q.add("a", run))).toBe("busy");
    expect(run).toHaveBeenCalledTimes(BUSY_RETRIES + 1);
  });
  it("can be cancelled while it waits for a busy barrow", async () => {
    const q = new RequestQueue(() => new Promise(() => {}));
    const p = code(q.add("a", async () => { throw new BarrowError("busy", "busy"); }));
    await tick();
    q.cancel("a");
    expect(await p).toBe("aborted");
    expect(await q.add("b", async () => 3)).toBe(3);
  });
});
