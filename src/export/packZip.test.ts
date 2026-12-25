import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { buildGameZip, type PackFiles } from "./gameZip";
import type { GameExport } from "./exportGame";
import { buildPackZip, readPackZip } from "./packZip";

const bytes = (...b: number[]) => new Uint8Array(b);
const files = (name: string, image: Uint8Array, height: Uint8Array | null = null): PackFiles => ({
  image, height,
  json: { frames: { wall: {} }, meta: { image: `${name}.png`, ...(height ? { RoguelikeHeight: `${name}.height.png` } : {}) } } as unknown as PackFiles["json"],
});

describe("pack zip", () => {
  it("holds several packs and reads them back the same, each with its own images", () => {
    const packs = [{ name: "cave", files: files("cave", bytes(1), bytes(2)) }, { name: "bricks", files: files("bricks", bytes(3)) }];
    const zip = buildPackZip(packs);
    expect(Object.keys(unzipSync(zip)).sort()).toEqual(["bricks.json", "bricks.png", "cave.height.png", "cave.json", "cave.png"]);
    expect(readPackZip(zip)).toEqual(packs);
  });

  it("reads the pack of a game's zip", () => {
    const f = files("textures", bytes(1));
    expect(readPackZip(buildGameZip("g", { format: "Roguelike-game" } as unknown as GameExport, f))).toEqual([{ name: "textures", files: f }]);
  });

  it("says what is wrong with a zip it can't use", () => {
    expect(() => readPackZip(bytes(1, 2, 3))).toThrow(/can't be read/);
    expect(() => readPackZip(zipSync({ "a.txt": strToU8("hi") }))).toThrow(/no texture pack/);
    expect(() => readPackZip(zipSync({ "p/a.json": strToU8(JSON.stringify(files("a", bytes(1)).json)) }))).toThrow(/needs p\/a\.png/);
  });
});
