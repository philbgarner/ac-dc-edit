import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { DEFAULT_RAIN } from "../model/rain";
import { createRain, rainDrops, type RainArea } from "./rain";

/** 4x4 cells of 3 units; the sky is over the cells listed. */
const area = (sky: number[], over: Partial<RainArea> = {}): RainArea => ({ width: 4, height: 4, tileSize: 3, isSky: (i) => sky.includes(i), groundY: () => 0, topY: 12, ...over });
const cellsOf = (d: ReturnType<typeof rainDrops>) => new Set(Array.from({ length: d.count }, (_, k) => Math.floor(d.base[k * 3] / 3) + 4 * Math.floor(d.base[k * 3 + 2] / 3)));

describe("rainDrops", () => {
  it("falls only over sky cells: amount per cell of floor and of height", () => {
    const d = rainDrops(area([5, 10]), 3);
    expect(d.count).toBe(2 * 3 * 4);
    expect(cellsOf(d)).toEqual(new Set([5, 10]));
    expect(rainDrops(area([]), 3).count).toBe(0);
  });
  it("ends at the ground or the water, and always has a cell to fall", () => {
    const d = rainDrops(area([0, 1], { groundY: (i) => (i ? 30 : -6) }), 1);
    const seen = new Set(Array.from({ length: d.count }, (_, k) => `${d.base[k * 3 + 1]}:${d.fall[k * 3]}`));
    expect(seen).toEqual(new Set(["-6:18", "30:3"]));
  });
  it("keeps to the cells around the party", () => {
    const all = Array.from({ length: 16 }, (_, i) => i);
    expect(cellsOf(rainDrops(area(all, { around: { x: 0, z: 0, radius: 1 } }), 3))).toEqual(new Set([0, 1, 4]));
  });
  it("puts every drop back where it was on a rebuild", () => {
    expect(rainDrops(area([5]), 3)).toEqual(rainDrops(area([5]), 3));
    const more = rainDrops(area([4, 5]), 3);
    expect([...more.base.slice(-36)]).toEqual([...rainDrops(area([5]), 3).base]);
  });
  it("thins out evenly past the most it draws", () => {
    const all = Array.from({ length: 16 }, (_, i) => i);
    const d = rainDrops(area(all), 100, 640);
    expect(d.count).toBeGreaterThan(600);
    expect(d.count).toBeLessThanOrEqual(660);
    expect(cellsOf(d).size).toBe(16);
  });
});

describe("createRain", () => {
  it("adds one unpickable mesh, replaces it, dims with the level and cleans up", () => {
    const scene = new THREE.Scene();
    const rain = createRain(scene, 3);
    rain.set(area([5]), { ...DEFAULT_RAIN, colour: "#ff0000" });
    rain.set(area([5, 6]), { ...DEFAULT_RAIN, colour: "#ff0000", speed: 2 });
    expect(scene.children).toHaveLength(1);
    const u = ((scene.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms;
    rain.step(1500, 0.5);
    expect(u.uDropped.value).toBe(9); // 1.5 s at 2 cells of 3 units
    expect(u.uColour.value.toArray()).toEqual([0.5, 0, 0]);
    expect(new THREE.Raycaster(new THREE.Vector3(5, 20, 4), new THREE.Vector3(0, -1, 0)).intersectObjects(scene.children)).toEqual([]);
    rain.set(area([]), DEFAULT_RAIN);
    expect(scene.children).toHaveLength(0);
    rain.dispose();
  });
});
