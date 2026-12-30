import { describe, expect, it } from "vitest";
import { findProjectPack, packAfterDelete, sortPacks, packsLike, samePackContent, uniquePackName, withOpenPack, type PackInfo } from "./packLibrary";

const info = (id: string, name = id, tileCount = 0): PackInfo => ({ id, name, tileCount });
const ids = (packs: PackInfo[]) => packs.map((p) => p.id);

describe("texture pack list", () => {
  it("sorts by name ignoring case, then by id, without changing its input", () => {
    const packs = [info("2", "same"), info("c", "Cave"), info("1", "same"), info("a", "bricks-10"), info("b", "bricks-2")];
    const before = [...packs];
    expect(ids(sortPacks(packs))).toEqual(["b", "a", "c", "1", "2"]);
    expect(packs).toEqual(before);
  });

  it("shows the open pack as it is now, saved or not", () => {
    expect(withOpenPack([info("a", "old", 1), info("b")], info("a", "zed", 3))).toEqual([info("b"), info("a", "zed", 3)]);
    expect(withOpenPack([], info("new"))).toEqual([info("new")]);
  });

  it("opens the next pack after a delete, else the previous, else none", () => {
    const packs = [info("a"), info("b"), info("c")];
    expect(packAfterDelete(packs, "b")).toBe("c");
    expect(packAfterDelete(packs, "c")).toBe("b");
    expect(packAfterDelete([info("a")], "a")).toBeNull();
  });

  it("finds a project's pack by id, else by a name only one pack has", () => {
    const packs = [info("a", "Cave"), info("b", "bricks"), info("c", "Bricks")];
    expect(findProjectPack(packs, { id: "b", name: "cave" })?.id).toBe("b");
    expect(findProjectPack(packs, { id: "gone", name: "cave" })?.id).toBe("a");
    expect(findProjectPack(packs, { id: "gone", name: "bricks" })).toBeNull();
    expect(findProjectPack(packs, { id: "gone", name: "other" })).toBeNull();
  });

  it("makes pack names safe and unused", () => {
    const packs = [info("1", "Bricks"), info("2", "bricks-2")];
    expect(uniquePackName(packs, "bricks")).toBe("bricks-3");
    expect(uniquePackName(packs, "my pack!")).toBe("my_pack_");
    expect(uniquePackName([], "")).toBe("pack");
  });
});

describe("a project's pack against the saved ones", () => {
  const info = (id: string, name: string) => ({ id, name, tileCount: 1 });
  it("packsLike: the one with its id first, then its name, also numbered", () => {
    const packs = [info("a", "Bricks"), info("b", "bricks-2"), info("c", "bricks-old"), info("d", "other"), info("p", "renamed")];
    expect(packsLike(packs, { id: "p", name: "bricks" }).map((p) => p.id)).toEqual(["p", "a", "b"]);
  });
  const tile = (name: string, over = {}) => ({ name, width: 1, height: 1, attributes: [], pixels: [1, 2, 3, 4], heights: null, ...over });
  const pack = (tiles: ReturnType<typeof tile>[], roles = {}) => ({ roles, tiles });
  it("samePackContent: order and empty roles don't count; anything else does", () => {
    const a = pack([tile("x"), tile("y")], { wall: "x", floor: "" });
    expect(samePackContent(a, pack([tile("y"), tile("x")], { wall: "x" }))).toBe(true);
    for (const other of [
      pack([tile("x")], { wall: "x" }), pack([tile("x"), tile("z")], { wall: "x" }), pack([tile("x"), tile("y")], { wall: "y" }),
      pack([tile("x"), tile("y", { pixels: [1, 2, 3, 5] })], { wall: "x" }), pack([tile("x"), tile("y", { heights: [0, 0, 0, 0] })], { wall: "x" }),
      pack([tile("x"), tile("y", { bump: 2 })], { wall: "x" }), pack([tile("x"), tile("y", { attributes: [{ key: "a", value: "1" }] })], { wall: "x" }),
    ]) expect(samePackContent(a, other)).toBe(false);
  });
});
