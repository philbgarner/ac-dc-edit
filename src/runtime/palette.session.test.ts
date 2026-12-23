import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { resolvePaletteCheck } = await import("../engine/paletteCheck");
const { PALETTE } = await import("../palette");

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** Two open 8x8 levels: A (own palette, a checkpoint one step north of the start) and B (no palette: VGA 16). */
function levels(): Level[] {
  const a = createLevel("A", 8, 8);
  a.id = "A";
  a.cells.solid.fill(0);
  a.palette = ["#112233", "#445566"];
  a.objects.push({ id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 1, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } } as PlacedObject);
  const b = createLevel("B", 8, 8);
  b.id = "B";
  b.cells.solid.fill(0);
  delete b.palette;
  return [a, b];
}

describe("level palettes in a session", () => {
  it("levelchange carries the palette, and getPalette returns a copy of the level's", async () => {
    const changes: string[][] = [];
    const { s } = await makeSession({ levels: levels() });
    s.on("levelchange", (e) => changes.push(e.palette));
    await s.ready;
    expect(s.getPalette()).toEqual(["#112233", "#445566"]);
    s.getPalette().push("#ffffff");
    expect(s.getPalette()).toHaveLength(2);
    await s.teleport("B", 1, 1);
    expect(changes[changes.length - 1]).toEqual([...PALETTE]);
    expect(s.getPalette()).toEqual([...PALETTE]);
    s.destroy();
    expect(s.getPalette()).toEqual([]);
  });

  it("setPalette validates its input with readable errors", async () => {
    const { s } = await makeSession({ levels: levels() });
    await s.ready;
    expect(() => s.setPalette("#000000" as never)).toThrow(/needs an array/);
    expect(() => s.setPalette([])).toThrow(/empty/);
    expect(() => s.setPalette(["#000000", "red"])).toThrow(/colours\[1\].*"red"/);
    expect(() => s.setPalette(Array.from({ length: 256 }, () => "#000000"))).toThrow(/256 colours; at most 255/);
    expect(s.getPalette()).toEqual(["#112233", "#445566"]);
    s.destroy();
    expect(() => s.setPalette(["#000000"])).toThrow(/no level loaded/);
  });

  it("setPalette changes getPalette, re-applies the check, and survives leaving and revisiting", async () => {
    const { s, fake } = await makeSession({ levels: levels(), paletteCheck: resolvePaletteCheck(true, 2) });
    await s.ready;
    expect(fake.built[0].paletteCheck).toEqual({ palette: ["#112233", "#445566"], tolerance: 2 });
    s.setPalette(["#000", "#FFFFFF"]);
    expect(s.getPalette()).toEqual(["#000000", "#ffffff"]);
    const calls = fake.calls.setPaletteCheck;
    expect(calls[calls.length - 1][0]).toEqual({ palette: ["#000000", "#ffffff"], tolerance: 2 });
    await s.teleport("B", 1, 1);
    expect(fake.built[fake.built.length - 1].paletteCheck).toEqual({ palette: [...PALETTE], tolerance: 2 });
    const changes: string[][] = [];
    s.on("levelchange", (e) => changes.push(e.palette));
    await s.teleport("A", 2, 2);
    expect(changes[0]).toEqual(["#000000", "#ffffff"]);
    expect(fake.built[fake.built.length - 1].paletteCheck).toEqual({ palette: ["#000000", "#ffffff"], tolerance: 2 });
    s.destroy();
  });

  it("a custom check palette isn't replaced by setPalette", async () => {
    const { s, fake } = await makeSession({ levels: levels(), paletteCheck: resolvePaletteCheck(["#123456"]) });
    await s.ready;
    const before = fake.calls.setPaletteCheck.length;
    s.setPalette(["#000000"]);
    expect(fake.calls.setPaletteCheck.length).toBe(before);
    s.destroy();
  });

  it("a checkpoint saves a host-set palette, a restore brings it back, and restart clears it", async () => {
    const { s } = await makeSession({ levels: levels() });
    await s.ready;
    s.setPalette(["#abcdef"]);
    expect(await s.act("moveForward")).toBe(true); // the checkpoint
    await settle();
    const saved = s.getLastCheckpoint()!;
    expect(saved.levels.A!.palette).toEqual(["#abcdef"]);
    s.setPalette(["#000000"]);
    await s.restoreCheckpoint();
    expect(s.getPalette()).toEqual(["#abcdef"]);
    await s.restart();
    expect(s.getPalette()).toEqual(["#112233", "#445566"]);
    expect(s.getLastCheckpoint()).toBeNull();
    s.destroy();
  });

  it("a level without a host palette saves no palette in a checkpoint", async () => {
    const { s } = await makeSession({ levels: levels() });
    await s.ready;
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    expect(s.getLastCheckpoint()!.levels.A).not.toHaveProperty("palette");
    s.destroy();
  });
});
