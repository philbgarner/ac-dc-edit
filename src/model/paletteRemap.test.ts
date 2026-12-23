import { describe, expect, it } from "vitest";
import { colourMapFor, recolourLevel, registerObjectColourVisitor } from "./paletteRemap";
import { createLevel } from "./ops";
import type { Level, PlacedObject } from "./types";

const OLD = ["#000000", "#aa0000", "#00aa00", "#0000aa"];

function tripwire(id: string, lineColor: unknown): PlacedObject {
  return { id, kind: "trap", trapType: "tripwire", x: 1, z: 1, props: { lineColor } } as PlacedObject;
}

function level(): Level {
  const l = createLevel("L", 4, 4);
  l.palette = [...OLD];
  l.background = "#aa0000";
  l.rooms = {
    1: { id: 1, name: "A", type: "none", color: "#aa0000" },
    2: { id: 2, name: "B", type: "none", color: "#00aa00" },
  };
  l.objects = [tripwire("t1", "#aa0000"), tripwire("t2", "#123456")];
  return l;
}

describe("colourMapFor", () => {
  it("edits, keeps, snaps and leaves custom colours alone", () => {
    const map = colourMapFor(OLD, ["#000000", "#ff0000", "#00aa00"], new Map([["#aa0000", "#ff0000"]]));
    expect(map("#aa0000")).toBe("#ff0000");
    expect(map("#00aa00")).toBe("#00aa00");
    expect(map("#0000aa")).toBe("#000000");
    expect(map("#123456")).toBe("#123456");
    expect(map("junk")).toBe("junk");
  });
});

describe("recolourLevel", () => {
  it("an edit map rewrites the background, a room colour and a tripwire lineColor that equal the old swatch", () => {
    const l = level();
    const next = ["#000000", "#ff0000", "#00aa00", "#0000aa"];
    const r = recolourLevel(l, OLD, next, new Map([["#aa0000", "#ff0000"]]));
    expect(r.changed).toBe(true);
    expect(r.background).toBe("#ff0000");
    expect(r.rooms[1]!.color).toBe("#ff0000");
    expect(r.rooms[2]).toBe(l.rooms[2]);
    expect(r.objects[0]!.props.lineColor).toBe("#ff0000");
    expect(r.objects[1]).toBe(l.objects[1]);
  });

  it("a removed colour snaps to the nearest colour left; a custom colour stays even when far off", () => {
    const l = level();
    const r = recolourLevel(l, OLD, ["#000000", "#ff0000", "#00aa00"]);
    expect(r.background).toBe("#ff0000");
    expect(r.rooms[1]!.color).toBe("#ff0000");
    expect(r.objects[1]!.props.lineColor).toBe("#123456");
  });

  it("a colour in both palettes is unchanged, and an absent background stays absent", () => {
    const l = level();
    delete l.background;
    const r = recolourLevel(l, OLD, ["#00aa00", "#aa0000"]);
    expect(r.background).toBeUndefined();
    expect(r.rooms[1]!.color).toBe("#aa0000");
    expect(r.rooms[2]!.color).toBe("#00aa00");
  });

  it("doesn't mutate its input", () => {
    const l = level();
    const before = JSON.stringify(l);
    recolourLevel(l, OLD, ["#ffffff"]);
    expect(JSON.stringify(l)).toBe(before);
  });

  it("changed is false when nothing matched", () => {
    const l = level();
    l.background = "#123456";
    l.rooms = { 1: { id: 1, name: "A", type: "none", color: "#654321" } };
    l.objects = [tripwire("t", "#111111")];
    const r = recolourLevel(l, OLD, ["#ffffff"]);
    expect(r.changed).toBe(false);
    expect(r.rooms).toBe(l.rooms);
    expect(r.objects).toBe(l.objects);
  });

  it("calls a registered visitor and keeps its result; unregistering removes it", () => {
    const l = level();
    l.objects = [{ id: "d", kind: "decoration", x: 0, z: 0, props: { extra: "#0000aa" } } as PlacedObject];
    const off = registerObjectColourVisitor((o, map) => {
      const v = o.props.extra;
      if (typeof v !== "string" || map(v) === v) return o;
      return { ...o, props: { ...o.props, extra: map(v) } };
    });
    const r = recolourLevel(l, OLD, ["#000000"]);
    expect(r.objects[0]!.props.extra).toBe("#000000");
    off();
    expect(recolourLevel(l, OLD, ["#000000"]).objects).toBe(l.objects);
  });

  it("rewrites an outline colour inside props.effects for an edited swatch; a custom colour is untouched", () => {
    const l = level();
    const effects = [
      { id: "fx1", type: "outline", enabled: true, params: { width: 1, colour: "#aa0000" } },
      { id: "fx2", type: "glow", enabled: true, params: { radius: 4, strength: 1, colour: "#123456", pulse: false, pulseSpeed: 1, hard: false } },
    ];
    l.objects = [{ id: "m", kind: "monster", x: 0, z: 0, props: { effects } } as PlacedObject];
    const r = recolourLevel(l, OLD, ["#000000", "#ff0000", "#00aa00", "#0000aa"], new Map([["#aa0000", "#ff0000"]]));
    const out = r.objects[0]!.props.effects as typeof effects;
    expect(out[0]!.params.colour).toBe("#ff0000");
    expect(out[1]).toBe(effects[1]);
    expect(effects[0]!.params.colour).toBe("#aa0000");
    l.objects = [{ id: "m", kind: "monster", x: 0, z: 0, props: { effects: [effects[1]] } } as PlacedObject];
    expect(recolourLevel(l, OLD, ["#000000"]).objects).toBe(l.objects);
  });

  it("rewrites a death effect colour on a player start", () => {
    const l = level();
    const deathEffect = { type: "flash", durationMs: 800, params: { colour: "#aa0000", flashPortion: 0.3 } };
    l.objects = [{ id: "ps", kind: "playerStart", x: 0, z: 0, props: { sprite: "a", deathEffect } } as PlacedObject];
    const r = recolourLevel(l, OLD, ["#000000", "#ff0000", "#00aa00", "#0000aa"], new Map([["#aa0000", "#ff0000"]]));
    expect(r.objects[0]!.props.deathEffect).toEqual({ ...deathEffect, params: { colour: "#ff0000", flashPortion: 0.3 } });
  });

  it("rewrites a flash colour in props.deathEffect; leaves it alone when nothing maps", () => {
    const l = level();
    const deathEffect = { type: "flash", durationMs: 800, params: { colour: "#aa0000", flashPortion: 0.3 } };
    l.objects = [{ id: "m", kind: "monster", x: 0, z: 0, props: { deathEffect } } as PlacedObject];
    const r = recolourLevel(l, OLD, ["#000000", "#ff0000", "#00aa00", "#0000aa"], new Map([["#aa0000", "#ff0000"]]));
    expect(r.objects[0]!.props.deathEffect).toEqual({ ...deathEffect, params: { colour: "#ff0000", flashPortion: 0.3 } });
    expect(deathEffect.params.colour).toBe("#aa0000");
    l.objects = [{ id: "m", kind: "monster", x: 0, z: 0, props: { deathEffect: { type: "sink", durationMs: 800, params: { shake: 1 } } } } as PlacedObject];
    expect(recolourLevel(l, OLD, ["#000000"]).objects).toBe(l.objects);
    l.objects = [{ id: "m", kind: "monster", x: 0, z: 0, props: { deathEffect: { type: "nope", params: { colour: "#aa0000" } } } } as PlacedObject];
    expect(recolourLevel(l, OLD, ["#000000"]).objects).toBe(l.objects);
  });

  it("ignores a non-string colour prop", () => {
    const l = level();
    l.objects = [tripwire("t", 42)];
    expect(recolourLevel(l, OLD, ["#ffffff"]).objects).toBe(l.objects);
  });
});
