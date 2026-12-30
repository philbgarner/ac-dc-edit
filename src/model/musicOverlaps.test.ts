import { expect, it } from "vitest";
import { layeredCue, loopCue } from "../audio/testing/studioCue";
import { musicOverlaps } from "./musicOverlaps";
import { createLevel } from "./ops";
import type { Level, PlacedObject } from "./types";

const trigger = (id: string, music: string, x: number, area: { x: number; z: number }[] = []): PlacedObject =>
  ({ id, kind: "trap", trapType: "areaTrigger", x, z: 1, area, props: { music } });

/** Row 1: room 1 (area "1") on x 1 to 4, a trigger "2" on 3 to 5, and "3" on 4. */
function hall(): Level {
  const l = createLevel("L", 8, 3);
  l.cells.solid.fill(1);
  for (let x = 1; x < 7; x++) l.cells.solid[8 + x] = 0;
  for (let x = 1; x < 5; x++) l.cells.roomId[8 + x] = 1;
  l.rooms[1] = { ...l.rooms[1], id: 1, name: "Hall", music: "1" } as Level["rooms"][number];
  l.objects = [trigger("b", "2", 3, [{ x: 4, z: 1 }, { x: 5, z: 1 }, { x: 3, z: 0 }, { x: 99, z: 1 }]), trigger("c", "3", 4), trigger("d", "2", 3), trigger("e", "crypt", 1)];
  return l;
}
const open = (l: Level) => ({ x, z }: { x: number; z: number }) => !l.cells.solid[z * l.width + x];
const text = (l: Level, piece: Parameters<typeof musicOverlaps>[1]) =>
  musicOverlaps(l, piece, open(l)).map((o) => `${o.areas.join("+")}${o.battle ? "!" : ""} at ${o.cells.map((c) => c.x).join(",")}`);

it("lists each set of areas that layers add up in, where the party can stand", () => {
  expect(text(hall(), { cue: layeredCue() })).toEqual(["1+2+3 at 4", "1+2 at 3"]);
});
it("with battle music, also single areas that it adds to", () => {
  expect(text(hall(), { cue: layeredCue(), battle: "s4" })).toEqual(["1+2+3! at 4", "1+2! at 3", "1! at 1,2", "2! at 5"]);
  expect(text(hall(), { cue: layeredCue(), battle: "s4", battleAlone: true })).toEqual(["1+2+3 at 4", "1+2 at 3"]);
});
it("whole loops take turns, so they never overlap", () => {
  expect(text(hall(), { cue: loopCue(), battle: "s4" })).toEqual([]);
});
