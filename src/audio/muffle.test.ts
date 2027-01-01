import { expect, it } from "vitest";
import { createMuffle, MUFFLE_DOWN, MUFFLE_HZ, MUFFLE_UP } from "./muffle";
import { asContext, FakeContext, FakeNode } from "./testing/fakeAudio";

it("lets everything through, until it slides down to MUFFLE_HZ and back", () => {
  const ctx = new FakeContext();
  const out = new FakeNode("bus");
  const muffle = createMuffle(asContext(ctx), out as unknown as AudioNode);
  const [a, b] = ctx.nodes;
  expect([muffle.input, a.to, b.to]).toEqual([a, [b], [out]]);
  expect([a, b].map((f) => [f.type, f.frequency.value, f.detune.calls])).toEqual([["lowpass", 24000, []], ["lowpass", 24000, []]]);

  muffle.set(false);
  expect(a.detune.calls).toEqual([]);
  ctx.currentTime = 5;
  muffle.set(true);
  muffle.set(true);
  for (const f of [a, b]) {
    expect(f.detune.calls).toEqual([["setTargetAtTime", expect.any(Number), 5, MUFFLE_DOWN]]);
    expect(f.frequency.value * 2 ** (f.detune.value / 1200)).toBeCloseTo(MUFFLE_HZ);
  }
  ctx.currentTime = 6;
  muffle.set(false);
  expect(a.detune.calls[1]).toEqual(["setTargetAtTime", 0, 6, MUFFLE_UP]);
  muffle.dispose();
  expect(b.to).toEqual([]);
});
