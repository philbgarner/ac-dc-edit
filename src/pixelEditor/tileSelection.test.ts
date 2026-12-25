import { describe, expect, it } from "vitest";
import { clickTile, selectedIds, selectOne } from "./tileSelection";

const ids = ["a", "b", "c", "d"];
const picked = (s: ReturnType<typeof selectOne>) => [s.main, selectedIds(ids, s).join("")];

describe("texture tile selection", () => {
  it("a click selects one tile, Ctrl adds and removes, and one always stays", () => {
    let s = clickTile(ids, selectOne("a"), "c", { toggle: true });
    expect(picked(s)).toEqual(["c", "ac"]);
    s = clickTile(ids, s, "c", { toggle: true });
    expect(picked(s)).toEqual(["a", "a"]);
    expect(picked(clickTile(ids, s, "a", { toggle: true }))).toEqual(["a", "a"]);
    expect(picked(clickTile(ids, clickTile(ids, s, "b", { toggle: true }), "d"))).toEqual(["d", "d"]);
  });

  it("Shift selects a range either way from the main tile, which stays", () => {
    const s = clickTile(ids, selectOne("c"), "a", { range: true });
    expect(picked(s)).toEqual(["c", "abc"]);
    expect(picked(clickTile(ids, s, "d", { range: true }))).toEqual(["c", "cd"]);
  });

  it("works with nothing selected and ignores tiles that are gone", () => {
    expect(picked(clickTile(ids, selectOne(null), "b", { range: true }))).toEqual(["b", "b"]);
    expect(picked(clickTile(ids, selectOne("gone"), "b", { toggle: true }))).toEqual(["b", "b"]);
    expect(selectedIds(ids, { main: "a", others: new Set(["gone"]) })).toEqual(["a"]);
  });
});
