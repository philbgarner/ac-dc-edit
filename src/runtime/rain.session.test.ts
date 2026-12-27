import { expect, it, vi } from "vitest";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

it("setRain applies at once and to every later build, and null hands it back to the levels", async () => {
  const { s, fake } = await makeSession();
  await s.ready;
  expect(fake.calls.setRainDrawn).toEqual([]);
  s.setRain(true);
  expect(fake.calls.setRainDrawn).toEqual([[true]]);
  await s.restart();
  expect(fake.calls.setRainDrawn).toEqual([[true], [true]]);
  s.setRain(null);
  await s.restart();
  expect(fake.calls.setRainDrawn).toEqual([[true], [true], [null]]);
  for (const bad of [undefined, 1, "on", {}]) expect(() => s.setRain(bad as never)).toThrow(/setRain\(on\) needs true, false or null/);
  s.destroy();
});
