import { describe, expect, it } from "vitest";
import { createLevel } from "./ops";
import type { PlacedObject } from "./types";
import { listCheckpoints } from "./checkpointList";

const cp = (id: string, x: number, z: number, name = "", facing?: 0 | 1 | 2 | 3): PlacedObject =>
  ({ id, kind: "trap", trapType: "checkpoint", x, z, ...(facing !== undefined ? { facing } : {}), props: { name, range: 2 } });

describe("listCheckpoints", () => {
  it("lists levels in order, then placement order, with names and the blank-name fallback", () => {
    const a = createLevel("Upper", 8, 8);
    const b = createLevel("Lower", 8, 8);
    a.objects = [cp("c2", 5, 1, "Shrine", 2), { id: "x", kind: "trap", trapType: "alarm", x: 1, z: 1, props: {} }, cp("c1", 1, 6)];
    b.objects = [cp("c3", 2, 2, "  ")];
    expect(listCheckpoints([a, b])).toEqual([
      { levelId: a.id, levelName: "Upper", id: "c2", name: "Shrine", label: "Shrine (5, 1)", x: 5, z: 1, facing: 2 },
      { levelId: a.id, levelName: "Upper", id: "c1", name: "Checkpoint (1, 6)", label: "Checkpoint (1, 6)", x: 1, z: 6, facing: 0 },
      { levelId: b.id, levelName: "Lower", id: "c3", name: "Checkpoint (2, 2)", label: "Checkpoint (2, 2)", x: 2, z: 2, facing: 0 },
    ]);
  });
  it("is empty when none are placed", () => {
    expect(listCheckpoints([createLevel("A", 4, 4)])).toEqual([]);
  });
});
