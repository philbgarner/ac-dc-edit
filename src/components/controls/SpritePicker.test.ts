import { describe, expect, it } from "vitest";
import { defaultGroup } from "./SpritePicker";

describe("defaultGroup", () => {
  const groups = ["All", "Placeholders", "tiles/light0", "tiles/light1", "monsters"];
  it("opens on tiles/light0 with no current choice", () => {
    expect(defaultGroup(groups, null)).toBe("tiles/light0");
  });
  it("finds the texture-pack light0 group too", () => {
    expect(defaultGroup(["All", "Texture pack: tiles/light0"], null)).toBe("Texture pack: tiles/light0");
  });
  it("keeps a current choice from another group in view", () => {
    expect(defaultGroup(groups, "monsters")).toBe("monsters");
    expect(defaultGroup(groups, "tiles/light0")).toBe("tiles/light0");
  });
  it("falls back to All without a light0 group", () => {
    expect(defaultGroup(["All", "Placeholders"], null)).toBe("All");
  });
});

describe("defaultGroup with the ascii group", () => {
  const groups = ["All", "Placeholders", "ascii", "tiles/light0"];
  it("still opens on tiles/light0, and keeps a chosen glyph's group in view", () => {
    expect(defaultGroup(groups, null)).toBe("tiles/light0");
    expect(defaultGroup(groups, "ascii")).toBe("ascii");
  });
});
