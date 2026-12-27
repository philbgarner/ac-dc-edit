import { describe, expect, it } from "vitest";
import { coinBandLabels, coinSprite, DEFAULT_COIN_LOOK, isDefaultCoinLook, MAX_COIN_BAND, MAX_COIN_BANDS, normaliseCoinLook } from "./coins";
import { createProject } from "./ops";
import { projectFromJson, projectToJson } from "./serialize";
import { EditorStore } from "./store";

const look = { bands: [{ upTo: 10, sprite: "few" }, { upTo: 50, sprite: "some" }], lots: "heap" };

describe("coin sprites", () => {
  it("each band covers amounts up to and including its own; anything above the last is a lot", () => {
    expect([1, 10, 11, 50, 51, 99999].map((gp) => coinSprite(gp, look))).toEqual(["few", "few", "some", "some", "heap", "heap"]);
    expect(coinSprite(1, { bands: [], lots: "heap" })).toBe("heap");
    expect(coinBandLabels([...look.bands, { upTo: 51, sprite: "x" }])).toEqual(["1–10", "11–50", "51"]);
  });

  it("cleaned: sorted, repeats and malformed bands dropped, clamped and cut; missing parts are the default", () => {
    expect(normaliseCoinLook({ bands: [{ upTo: 50, sprite: " b " }, { upTo: 10.4, sprite: "a" }, { upTo: 10, sprite: "z" }, { upTo: "5", sprite: "q" }, { upTo: 7, sprite: " " }, null, { upTo: 1e9, sprite: "c" }], lots: "l" }))
      .toEqual({ bands: [{ upTo: 10, sprite: "a" }, { upTo: 50, sprite: "b" }, { upTo: MAX_COIN_BAND, sprite: "c" }], lots: "l" });
    expect(normaliseCoinLook({ bands: Array.from({ length: 12 }, (_, i) => ({ upTo: i + 1, sprite: "s" })) }).bands).toHaveLength(MAX_COIN_BANDS);
    expect(normaliseCoinLook({ bands: [] })).toEqual({ bands: [], lots: DEFAULT_COIN_LOOK.lots });
    for (const bad of [undefined, null, 3, []]) expect(isDefaultCoinLook(normaliseCoinLook(bad))).toBe(true);
  });

  it("are stored with the project only when they aren't the default, and round-trip", () => {
    const store = new EditorStore(createProject());
    store.setCoins(look);
    expect(store.project.coins).toEqual(look);
    expect(projectFromJson(projectToJson(store.project)).coins).toEqual(look);
    store.setCoins(null);
    expect(store.project).not.toHaveProperty("coins");
    expect(store.coins).toEqual(DEFAULT_COIN_LOOK);
    expect(projectFromJson(projectToJson(store.project))).not.toHaveProperty("coins");
  });
});
