import { expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { PlacedObject } from "../model/types";
import { areaNames, enterOrder, musicAreasAt } from "./musicAreas";

const area = (id: string, music: unknown, over: Partial<PlacedObject> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType: "areaTrigger", x: 1, z: 1, props: { music, startsEnabled: false }, ...over });

it("a cell's room comes first, then its Area triggers, by position only", () => {
  const l = createLevel("A", 4, 4);
  l.rooms = { 3: { id: 3, name: "Hall", type: "normal", color: "#000000", music: " 1 " } as never, 4: { id: 4, name: "Cell", type: "normal", color: "#000000" } as never };
  l.cells.roomId[5] = 3;
  l.cells.roomId[6] = 4;
  l.objects = [area("t", "2"), area("blank", " "), area("bad", 3), { ...area("plate", "3"), trapType: "pressurePlate" }, area("wide", "3", { area: [{ x: 2, z: 1 }] })];
  expect(musicAreasAt(l, { x: 1, z: 1 })).toEqual([{ source: "room:3", name: "1" }, { source: "t", name: "2" }, { source: "wide", name: "3" }]);
  expect(musicAreasAt(l, { x: 2, z: 1 })).toEqual([{ source: "wide", name: "3" }]); // room 4 has none
  expect(musicAreasAt(l, { x: 0, z: 3 })).toEqual([]);
  for (const cell of [{ x: -1, z: 1 }, { x: 4, z: 0 }, { x: 0, z: 4 }]) expect(musicAreasAt(l, cell)).toEqual([]);
});

const a = { source: "a", name: "1" }, b = { source: "b", name: "2" }, c = { source: "c", name: "1" };

it("keeps the order while others come and go, with the names they have now", () => {
  expect(enterOrder([], [a, b])).toEqual([a, b]);
  expect(enterOrder([b, a], [a, b, c])).toEqual([b, a, c]);
  expect(enterOrder([b, a, c], [a, c])).toEqual([a, c]);
  expect(enterOrder([a, b], [{ ...a, name: "4" }, b])).toEqual([{ source: "a", name: "4" }, b]);
});

it("the last one entered is first, each name once", () => {
  expect(areaNames([a, b, c])).toEqual(["1", "2"]);
  expect(areaNames([a, c, b])).toEqual(["2", "1"]);
  expect(areaNames([])).toEqual([]);
});
