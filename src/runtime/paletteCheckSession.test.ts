import { describe, expect, it, vi } from "vitest";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { resolvePaletteCheck } = await import("../engine/paletteCheck");
const { PALETTE } = await import("../palette");

async function session(paletteCheck: ReturnType<typeof resolvePaletteCheck>) {
  const { s, fake, levels } = await makeSession({ paletteCheck });
  const [a, b] = [...levels.values()];
  return { s, fake, a, b };
}

describe("palette check across level builds", () => {
  it("every rebuilt level gets the session's check, and setPaletteCheck(null) sticks", async () => {
    const check = resolvePaletteCheck(true, 3);
    const concrete = { palette: [...PALETTE], tolerance: 3 }; // "level": each level's own palette (VGA 16 here)
    const { s, fake, b } = await session(check);
    const { built } = fake;
    const setCalls = fake.calls.setPaletteCheck;
    await s.ready;
    expect(built[0].paletteCheck).toEqual(concrete);
    await s.teleport(b.id, 1, 1); // level change
    await s.restart();
    await s.rebuild();
    expect(built).toHaveLength(4);
    for (const o of built) expect(o.paletteCheck).toEqual(concrete);

    s.setPaletteCheck(null);
    expect(setCalls[setCalls.length - 1][0]).toBeNull(); // the current level, at once
    await s.rebuild();
    await s.teleport(b.id, 2, 2);
    expect(built[built.length - 1].paletteCheck).toBeNull();
    expect(built[built.length - 2].paletteCheck).toBeNull();
    s.destroy();
  });

  it("defaults to off", async () => {
    const { s, fake } = await session(undefined as never);
    const { built } = fake;
    await s.ready;
    expect(built[0].paletteCheck).toBeNull();
    s.destroy();
  });
});
