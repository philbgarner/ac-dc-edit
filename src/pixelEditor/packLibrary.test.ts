import { describe, expect, it } from "vitest";
import { packAfterDelete, sortPacks, uniquePackName, withOpenPack, type PackInfo } from "./packLibrary";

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

  it("makes pack names safe and unused", () => {
    const packs = [info("1", "Bricks"), info("2", "bricks-2")];
    expect(uniquePackName(packs, "bricks")).toBe("bricks-3");
    expect(uniquePackName(packs, "my pack!")).toBe("my_pack_");
    expect(uniquePackName([], "")).toBe("pack");
  });
});
