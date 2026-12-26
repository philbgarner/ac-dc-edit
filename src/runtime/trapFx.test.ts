import { describe, expect, it } from "vitest";
import type { EmitterHandle, ParticleEmitterSpec } from "atomic-core";
import { nearestIn, PALETTE } from "../palette";
import type { TrapFx } from "../traps/simulate";
import { createTrapFx, FX_RAMPS, fxSpecs, impactSpecs, rampsFor, tuneSpec } from "./trapFx";

const cells = [{ x: 2, z: 3 }, { x: 3, z: 3 }];
const ALL: TrapFx[] = [
  ...["poison", "sleep", "mist", "acid"].map((g) => ({ preset: `gasPuff:${g}`, cells: [cells[0]] })),
  ...["poison", "sleep", "mist", "acid"].map((g) => ({ preset: `gasCloud:${g}`, cells, density: [0.2, 0.9], turns: 0 })),
  { preset: "spray", cells },
  { preset: "flameWall", cells, turns: 0 },
  { preset: "flash", cells },
  { preset: "dust", cells },
  ...["hit", "poison", "charm"].map((preset) => ({ preset, cells: [cells[0]] })),
  ...["fireball", "lightning", "sleep", "paralysis", "fear", "teleport"].map((g) => ({ preset: `glyph:${g}`, cells })),
  { preset: "darts", cells: [cells[0]], facing: 1 as const },
  ...["fireball", "frost", "lightning", "acid", "arrow"].map((p) => ({ preset: `projectile:${p}`, cells: [cells[0]], facing: 0 as const, from: cells[0], to: { x: 2, z: 6 } })),
  ...["piercing", "bludgeoning", "fire", "poison", "psychic"].map((t) => ({ preset: `shot:${t}`, cells: [cells[1]], from: cells[0], to: cells[1] })),
];

function fakeRenderer() {
  const added: (ParticleEmitterSpec & { handle: { stopped: boolean } })[] = [];
  return {
    added,
    addEmitter(spec: ParticleEmitterSpec): EmitterHandle {
      const handle = { stopped: false };
      added.push({ ...spec, handle });
      return { stop: () => { handle.stopped = true; }, kill: () => { handle.stopped = true; }, get alive() { return !handle.stopped; } };
    },
  };
}

describe("trap fx presets", () => {
  it("every preset produces emitters, all in FX_RAMPS colours by default", () => {
    const palette = new Set<string>(Object.values(FX_RAMPS).flat());
    for (const c of palette) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    for (const fx of ALL) {
      const specs = [...fxSpecs(fx), ...impactSpecs(fx)];
      expect(specs.length, fx.preset).toBeGreaterThan(0);
      for (const s of specs) for (const c of s.colors) expect(palette.has(String(c)), `${fx.preset} ${c}`).toBe(true);
    }
  });

  it("rampsFor snaps every ramp entry to the given palette, keeping lengths", () => {
    const vga = new Set<string>(PALETTE);
    const snapped = rampsFor(PALETTE);
    for (const [name, r] of Object.entries(FX_RAMPS)) {
      const s = snapped[name as keyof typeof FX_RAMPS];
      expect(s.length, name).toBe(r.length);
      for (const c of s) expect(vga.has(c), `${name} ${c}`).toBe(true);
    }
    expect(rampsFor(PALETTE)).toBe(snapped); // cached by palette identity
  });

  it("rampsFor keeps the hue on VGA 16", () => {
    expect(rampsFor(PALETTE)).toEqual({
      poison: ["#55ff55", "#00aa00", "#00aa00", "#555555"],
      sleep: ["#ff55ff", "#aa00aa"],
      mist: ["#ffffff", "#ffffff", "#aaaaaa"],
      acid: ["#ffff55", "#55ff55", "#00aa00", "#555555"],
      flame: ["#ffff55", "#aa5500", "#aa0000", "#555555"],
      spray: ["#00aa00", "#555555"],
      frost: ["#ffffff", "#ffffff", "#00aaaa", "#5555ff"],
      lightning: ["#ffffff", "#ffff55", "#ffffff", "#5555ff"],
      arrow: ["#aa5500", "#aa5500", "#aa0000"],
      dust: ["#aa5500", "#aa5500", "#aaaaaa", "#555555"],
      rubble: ["#555555", "#555555"],
      flash: ["#ffffff", "#ffff55", "#ffffff", "#aaaaaa"],
      paralysis: ["#00aaaa", "#5555ff", "#aa00aa"],
      fear: ["#ff5555", "#aa0000", "#555555"],
      teleport: ["#ffffff", "#5555ff", "#aa00aa"],
      metal: ["#aaaaaa", "#555555"],
      blood: ["#ff5555", "#aa0000", "#555555"],
      charm: ["#ffffff", "#ff55ff", "#aa00aa"],
    });
  });

  it("rampsFor matches a grey palette by lightness", () => {
    const greys = ["#000000", "#555555", "#aaaaaa", "#ffffff"];
    expect(rampsFor(greys).fear).toEqual(FX_RAMPS.fear.map((c) => nearestIn(greys, c)));
  });

  it("rampsFor doesn't turn a ramp into the palette's only colour when the hue is far off", () => {
    const palette = ["#000000", "#555555", "#aaaaaa", "#ffffff", "#aa0000"];
    const r = rampsFor(palette);
    for (const name of ["poison", "sleep", "frost"] as const) expect(r[name]).toEqual(FX_RAMPS[name].map((c) => nearestIn(palette, c)));
    expect(r.poison).not.toContain("#aa0000");
    expect(r.blood[1]).toBe("#aa0000");
  });

  it("fxSpecs and impactSpecs use the ramps they are given", () => {
    const bw = rampsFor(["#000000", "#ffffff"]);
    for (const fx of ALL)
      for (const s of [...fxSpecs(fx, bw), ...impactSpecs(fx, bw)])
        for (const c of s.colors) expect(["#000000", "#ffffff"], `${fx.preset} ${c}`).toContain(String(c));
  });

  it("the player's setPalette recolours later effects", () => {
    const r = fakeRenderer();
    const fx = createTrapFx(r, ["#ff0000"]);
    fx.play({ preset: "flash", cells }, undefined, 1);
    expect(r.added[0].colors.every((c) => c === "#ff0000")).toBe(true);
    fx.setPalette(["#00ff00"]);
    fx.play({ preset: "flash", cells }, undefined, 2);
    expect(r.added[1].colors.every((c) => c === "#00ff00")).toBe(true);
  });

  it("every ramp is sorted brightest first", () => {
    const lum = (h: string) => 0.299 * parseInt(h.slice(1, 3), 16) + 0.587 * parseInt(h.slice(3, 5), 16) + 0.114 * parseInt(h.slice(5, 7), 16);
    for (const [name, ramp] of Object.entries(FX_RAMPS)) {
      expect(ramp.length, name).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < ramp.length; i++) expect(lum(ramp[i]), name).toBeLessThanOrEqual(lum(ramp[i - 1]));
    }
  });

  it("area effects spawn over every footprint cell", () => {
    expect(fxSpecs({ preset: "flameWall", cells, turns: 0 })[0].cells).toEqual(cells);
    expect(fxSpecs({ preset: "gasCloud:poison", cells, turns: 0 })[0].cells).toEqual(cells);
  });

  it("a gas puff is a one-shot burst on the trap's cell", () => {
    const specs = fxSpecs({ preset: "gasPuff:acid", cells: [cells[0]!] });
    expect(specs).toHaveLength(1);
    expect(specs[0]).toMatchObject({ cells: [cells[0]], burst: 60 });
    expect(specs[0].rate).toBeUndefined();
    expect(specs[0].colors).toEqual([...FX_RAMPS.acid]);
  });

  it("a gas cloud splits its cells into thin, mid and thick bands, denser drawing more", () => {
    const c = (x: number) => ({ x, z: 0 });
    const specs = fxSpecs({ preset: "gasCloud:poison", cells: [c(0), c(1), c(2), c(3), c(4)], density: [0.1, 0.5, 0.34, 0.7, 2] });
    expect(specs.map((s) => [s.cells, s.rate])).toEqual([[[c(0), c(2)], 16], [[c(1)], 16], [[c(3), c(4)], 60]]);
    for (const s of specs) {
      expect(s.burst).toBeUndefined();
      expect(s.colors).toEqual([...FX_RAMPS.poison]);
    }
    // No thin cells: no thin emitter. A missing density counts as thick.
    expect(fxSpecs({ preset: "gasCloud:mist", cells: [c(0), c(1)] }).map((s) => [s.cells, s.rate])).toEqual([[[c(0), c(1)], 60]]);
    expect(fxSpecs({ preset: "gasCloud:mist", cells: [] })).toEqual([]);
  });

  it("caps a band's rate at 240", () => {
    const many = Array.from({ length: 40 }, (_, x) => ({ x, z: 0 }));
    expect(fxSpecs({ preset: "gasCloud:poison", cells: many, density: many.map(() => 1) })[0].rate).toBe(240);
    expect(fxSpecs({ preset: "gasCloud:poison", cells: many, density: many.map(() => 0.2) })[0].rate).toBe(240);
    expect(fxSpecs({ preset: "gasCloud:poison", cells: many.slice(0, 10), density: many.slice(0, 10).map(() => 0.2) })[0].rate).toBe(80);
  });

  it("darts cross the cell from the trap's wall; projectiles fly to their target", () => {
    const [dart] = fxSpecs({ preset: "darts", cells: [{ x: 4, z: 4 }], facing: 3 });
    expect(dart.path!.from).toMatchObject({ x: 4.5, z: 4 }); // east wall
    expect(dart.path!.to).toMatchObject({ x: 3.5, z: 4 }); // west wall
    const [longDart] = fxSpecs({ preset: "darts", cells: [{ x: 4, z: 4 }], facing: 3, to: { x: 1, z: 4 } });
    expect(longDart.path!.to).toMatchObject({ x: 0.5, z: 4 }); // far side of the last cell in range
    const [shot] = fxSpecs({ preset: "projectile:frost", cells: [{ x: 2, z: 3 }], facing: 2, from: { x: 2, z: 3 }, to: { x: 2, z: 6 } });
    expect(shot.path!.from).toMatchObject({ x: 2, z: 2.5 });
    expect(shot.path!.to).toMatchObject({ x: 2, z: 6 });
    expect(impactSpecs({ preset: "projectile:frost", cells, to: { x: 2, z: 6 } })[0].cells).toEqual([{ x: 2, z: 6 }]);
  });

  it("direction re-aims the drift at the same speed; speed scales the motion", () => {
    const [flame] = fxSpecs({ preset: "flameWall", cells, turns: 0 });
    const east = tuneSpec(flame, { direction: "east" });
    expect(east.velocity).toEqual({ x: 1.2, y: 0, z: 0 });
    expect(east.gravity).toBe(flame.gravity); // flames still rise as they blow
    const fast = tuneSpec(flame, { speed: 2 });
    expect(fast.velocity).toEqual({ x: 0, y: 2.4, z: 0 });
    expect(fast.jitter).toEqual({ x: 0.3, y: 0.8, z: 0.3 });
    expect(fast.gravity).toBe(-1);
    // Bursts with no motion of their own drift at a default speed.
    const [flash] = fxSpecs({ preset: "flash", cells });
    expect(tuneSpec(flash, { direction: "down" }).velocity).toEqual({ x: 0, y: -1, z: 0 });
    // Paths keep their aim; speed changes how fast they fly.
    const [dart] = fxSpecs({ preset: "darts", cells: [cells[0]], facing: 1 });
    const slow = tuneSpec(dart, { direction: "up", speed: 0.5 });
    expect(slow.path).toEqual({ ...dart.path, speed: 6 });
    expect(slow.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(tuneSpec(flame, {})).toBe(flame);
  });

  it("unknown presets draw nothing", () => {
    expect(fxSpecs({ preset: "nope", cells })).toEqual([]);
  });

  it("the combat menu's bleed, stagger and knockback presets are gone (they draw nothing)", () => {
    for (const preset of ["bleed", "stagger", "knockback"]) expect(fxSpecs({ preset, cells: [cells[0]!] }), preset).toEqual([]);
  });
});

describe("trap fx player", () => {
  it("stops lingering effects when their turns are up, or on demand", () => {
    const r = fakeRenderer();
    const fx = createTrapFx(r);
    fx.play({ preset: "flameWall", cells, turns: 3 }, "f", 1);
    fx.play({ preset: "flameWall", cells, turns: 0 }, "w", 1);
    fx.play({ preset: "gasCloud:poison", cells, density: [0.9, 0.9], turns: 0 }, "gas:g", 1);
    fx.play({ preset: "spray", cells }, "s", 1);
    const [timed, flame, gas] = r.added;
    fx.tick(3);
    expect(timed.handle.stopped).toBe(false);
    fx.tick(4);
    expect(timed.handle.stopped).toBe(true);
    fx.tick(999);
    expect(flame.handle.stopped).toBe(false); // until fxStop
    expect(gas.handle.stopped).toBe(false);
    fx.stop("w");
    expect(flame.handle.stopped).toBe(true);
    fx.stop("gas:g");
    expect(gas.handle.stopped).toBe(true);
  });

  it("re-firing a lingering effect replaces the old one", () => {
    const r = fakeRenderer();
    const fx = createTrapFx(r);
    fx.play({ preset: "flameWall", cells, turns: 0 }, "w", 1);
    fx.play({ preset: "flameWall", cells, turns: 0 }, "w", 5);
    expect(r.added.map((a) => a.handle.stopped)).toEqual([true, false]);
    fx.clear();
    expect(r.added[1].handle.stopped).toBe(true);
  });

  it("projectiles burst on arrival", () => {
    const r = fakeRenderer();
    createTrapFx(r).play({ preset: "projectile:fireball", cells: [cells[0]], facing: 0, from: cells[0], to: { x: 2, z: 6 } }, "st", 1);
    expect(r.added).toHaveLength(1);
    r.added[0].onArrive!();
    expect(r.added).toHaveLength(2);
    expect(r.added[1].cells).toEqual([{ x: 2, z: 6 }]);
  });
});
