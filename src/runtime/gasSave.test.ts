/** The gas checkpoint parser: decodes exactly, never throws. */
import { describe, expect, it } from "vitest";
import { parseGasSave, pruneGasSave } from "./gasSave";
import { floatsToBase64 } from "./fluidSave";
import { toBase64 } from "./snapshotCodec";

const W = 3, H = 2;
const masses = new Float32Array([0, 0.123456789, 1.5, 0, 0.25, 0]);
const bytes = new Uint8Array([0, 1, 1, 0, 2, 0]);
const valid = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  clouds: [{ id: "g1", turnsLeft: 4 }, { id: "g2", turnsLeft: 1 }],
  cells: toBase64(bytes),
  mass: floatsToBase64(masses),
  acc: [0.1, 0.02],
  ...over,
});

describe("parseGasSave", () => {
  it("decodes a valid save with exact masses", () => {
    const p = parseGasSave(valid(), W, H)!;
    expect(p.clouds).toEqual([{ id: "g1", turnsLeft: 4 }, { id: "g2", turnsLeft: 1 }]);
    expect([...p.cells]).toEqual([...bytes]);
    expect([...p.mass]).toEqual([...masses]);
    expect(p.acc).toEqual([0.1, 0.02]);
    expect(p.save).toEqual(valid());
    expect(p.save).not.toBe(valid());
  });

  it("returns null for anything it can't use", () => {
    const cases: unknown[] = [
      null, 3, "x", [], new Date(),
      valid({ clouds: "no" }),
      valid({ clouds: Array.from({ length: 16 }, () => null) }),
      valid({ clouds: [{ id: "", turnsLeft: 1 }] }),
      valid({ clouds: [{ id: "x".repeat(201), turnsLeft: 1 }] }),
      valid({ clouds: [{ id: "g", turnsLeft: 0 }] }),
      valid({ clouds: [{ id: "g", turnsLeft: 100 }] }),
      valid({ clouds: [{ id: "g", turnsLeft: 1.5 }] }),
      valid({ clouds: [{ id: 5, turnsLeft: 1 }] }),
      valid({ clouds: [7] }),
      valid({ cells: 5 }),
      valid({ mass: null }),
      valid({ cells: "!!!not base64" }),
      valid({ mass: toBase64(new Uint8Array([1, 2, 3])) }),
    ];
    for (const c of cases) expect(parseGasSave(c, W, H), JSON.stringify(c)).toBeNull();
    // A resized level.
    expect(parseGasSave(valid(), W + 1, H)).toBeNull();
    expect(parseGasSave(valid(), W, H + 1)).toBeNull();
  });

  it("zeroes a bad cell byte and a NaN or negative mass instead of failing", () => {
    const m = new Float32Array([NaN, -1, 1, 0, 0.5, Infinity]);
    const p = parseGasSave(valid({ clouds: [{ id: "g1", turnsLeft: 2 }, null], cells: toBase64(new Uint8Array([1, 1, 9, 0, 2, 1])), mass: floatsToBase64(m) }), W, H)!;
    expect([...p.cells]).toEqual([1, 1, 0, 0, 0, 1]);
    expect([...p.mass]).toEqual([0, 0, 1, 0, 0.5, 0]);
  });

  it("a missing or bad acc gives [0, 0]", () => {
    const { acc: _a, ...noAcc } = valid();
    expect(parseGasSave(noAcc, W, H)!.acc).toEqual([0, 0]);
    expect(parseGasSave(valid({ acc: [1, -1] }), W, H)!.acc).toEqual([0, 0]);
    expect(parseGasSave(valid({ acc: "x" }), W, H)!.acc).toEqual([0, 0]);
  });
});

describe("pruneGasSave", () => {
  it("returns the same object when every cloud stays", () => {
    const p = parseGasSave(valid(), W, H)!;
    expect(pruneGasSave(p, () => true)).toBe(p);
  });

  it("returns null when no cloud stays", () => {
    expect(pruneGasSave(parseGasSave(valid(), W, H)!, () => false)).toBeNull();
  });

  it("frees a removed cloud's slot and clears its cells and mass, in the arrays and in save", () => {
    const p = parseGasSave(valid(), W, H)!;
    const q = pruneGasSave(p, (id) => id === "g1")!;
    expect(q.clouds).toEqual([{ id: "g1", turnsLeft: 4 }, null]);
    expect([...q.cells]).toEqual([0, 1, 1, 0, 0, 0]);
    expect([...q.mass]).toEqual([0, masses[1], 1.5, 0, 0, 0]);
    expect(q.acc).toEqual(p.acc);
    expect(q.save.clouds).toEqual([{ id: "g1", turnsLeft: 4 }, null]);
    // The save copy decodes to the same pruned gas.
    const again = parseGasSave(q.save, W, H)!;
    expect([...again.cells]).toEqual([...q.cells]);
    expect([...again.mass]).toEqual([...q.mass]);
    // The input is unchanged.
    expect([...p.cells]).toEqual([...bytes]);
  });
});
