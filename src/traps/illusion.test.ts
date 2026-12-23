import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { illusionBlocks, illusionLook, illusionTexture } from "./illusion";

const wall = (props: Record<string, unknown> = {}): PlacedObject => ({ id: "w", kind: "trap", trapType: "illusoryWall", x: 1, z: 1, props });
const atlas = (names: string[]) => ({ packed: { getByName: (n: string) => (names.includes(n) ? {} : undefined) } });

describe("illusionLook", () => {
  it("covers Starts revealed × Blocks movement from props", () => {
    expect(illusionLook(wall({ startsRevealed: false, blocksMovement: true }))).toBe("wall");
    expect(illusionLook(wall({ startsRevealed: false, blocksMovement: false }))).toBe("wall");
    expect(illusionLook(wall({ startsRevealed: true, blocksMovement: true }))).toBe("barrier");
    expect(illusionLook(wall({ startsRevealed: true, blocksMovement: false }))).toBe("open");
    expect(illusionLook(wall())).toBe("wall"); // defaults: not revealed, blocks
  });

  it("is open when Starts enabled is off, whatever else is set", () => {
    expect(illusionLook(wall({ startsEnabled: false }))).toBe("open");
    expect(illusionLook(wall({ startsEnabled: false, startsRevealed: true }))).toBe("open");
  });

  it("reads the runtime state over the props", () => {
    const o = wall({ startsRevealed: true, startsEnabled: false });
    expect(illusionLook(o, { enabled: true, illusionRevealed: false })).toBe("wall");
    expect(illusionLook(o, { enabled: true, illusionRevealed: true })).toBe("barrier");
    expect(illusionLook(wall(), { enabled: false, illusionRevealed: false })).toBe("open");
    expect(illusionLook(wall({ blocksMovement: false }), { enabled: true, illusionRevealed: true })).toBe("open");
  });

  it("illusionBlocks defaults to on", () => {
    expect(illusionBlocks(wall())).toBe(true);
    expect(illusionBlocks(wall({ blocksMovement: false }))).toBe(false);
  });
});

describe("illusionTexture", () => {
  const level = { defaultTextures: { wallTile: "tiles/brick" } };
  it("uses the Sprite, then the level default", () => {
    expect(illusionTexture(wall({ sprite: "tiles/moss" }), level)).toBe("tiles/moss");
    expect(illusionTexture(wall({ sprite: "" }), level)).toBe("tiles/brick");
    expect(illusionTexture(wall(), {})).toBeUndefined();
  });

  it("treats none (null) and \"none\" as blank", () => {
    expect(illusionTexture(wall({ sprite: null }), level)).toBe("tiles/brick");
    expect(illusionTexture(wall({ sprite: "none" }), level)).toBe("tiles/brick");
  });

  it("skips names missing from the atlas", () => {
    expect(illusionTexture(wall({ sprite: "tiles/moss" }), level, atlas(["tiles/brick"]))).toBe("tiles/brick");
    expect(illusionTexture(wall(), level, atlas([]))).toBeUndefined();
    expect(illusionTexture(wall({ sprite: "tiles/moss" }), level, atlas(["tiles/moss"]))).toBe("tiles/moss");
  });
});
