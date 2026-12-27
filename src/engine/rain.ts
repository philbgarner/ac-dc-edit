/**
 * Draws rain: opaque streaks in one mesh, moved by the vertex shader, over the cells open to the sky.
 * Opaque and in the exact colour picked, so it stays on the palette like the rest of the pixel art.
 */
import * as THREE from "three";
import type { RainSettings } from "../model/rain";

/** The most streaks drawn at once; past it every cell gets fewer. */
export const MAX_DROPS = 60_000;

export interface RainArea {
  width: number;
  height: number;
  /** World size of a cell. */
  tileSize: number;
  /** Is the cell open floor with no ceiling? */
  isSky(i: number): boolean;
  /** World Y the drops end at: the floor, or the water on it. */
  groundY(i: number): number;
  /** World Y the drops start at; at least a cell above the ground. */
  topY: number;
  /** Only cells this near (in cells), when given. */
  around?: { x: number; z: number; radius: number };
}

/** A fixed pseudo-random number in 0..1 for drop `k` of cell `i`, so a rebuild moves no drop. */
function hash(i: number, k: number, salt: number): number {
  let h = Math.imul(i + 1, 374761393) ^ Math.imul(k + 1, 668265263) ^ Math.imul(salt + 1, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Every drop: `base` = x, ground y, z; `fall` = column height, phase 0..1, fade order 0..1. */
export function rainDrops(area: RainArea, amount: number, max = MAX_DROPS): { base: Float32Array; fall: Float32Array; count: number } {
  const s = area.tileSize, near = area.around;
  const cells: { i: number; x: number; z: number; y: number; h: number; n: number }[] = [];
  let total = 0;
  for (let i = 0; i < area.width * area.height; i++) {
    const x = i % area.width, z = (i - x) / area.width;
    if (near && Math.hypot(x - near.x, z - near.z) > near.radius) continue;
    if (!area.isSky(i)) continue;
    const y = area.groundY(i), h = Math.max(s, area.topY - y), n = amount * (h / s);
    cells.push({ i, x, z, y, h, n });
    total += n;
  }
  const thin = Math.min(1, max / Math.max(1, total));
  const base: number[] = [], fall: number[] = [];
  for (const c of cells) {
    // The fraction left over is a chance of one more, so thin rain is even over the cells.
    const want = c.n * thin, n = Math.floor(want) + (hash(c.i, 0, 9) < want % 1 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      base.push((c.x + hash(c.i, k, 0)) * s, c.y, (c.z + hash(c.i, k, 1)) * s);
      fall.push(c.h, hash(c.i, k, 2), hash(c.i, k, 3));
    }
  }
  return { base: new Float32Array(base), fall: new Float32Array(fall), count: fall.length / 3 };
}

const VERT = `
attribute vec3 aBase;
attribute vec3 aFall;
uniform float uDropped;
uniform vec2 uSize;
uniform vec2 uFade;
uniform vec3 uCentre;
void main() {
  float y = aBase.y + mod(aFall.y * aFall.x - uDropped, aFall.x);
  // Upright streaks that turn to the camera about their own length.
  vec2 to = cameraPosition.xz - aBase.xz;
  float d = length(to);
  vec2 side = d > 0.001 ? vec2(to.y, -to.x) / d : vec2(1.0, 0.0);
  vec3 p = vec3(aBase.x + side.x * position.x * uSize.x, y + (position.y + 0.5) * uSize.y, aBase.z + side.y * position.x * uSize.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  // With distance fewer drops show, instead of each one changing colour.
  if (uFade.y > 0.0 && aFall.z < smoothstep(uFade.x, uFade.y, distance(aBase.xz, uCentre.xz))) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const FRAG = `
uniform vec3 uColour;
void main() { gl_FragColor = vec4(uColour, 1.0); }`;

export interface RainView {
  /** New drops (after the cells, the water or the party's cell changed). */
  set(area: RainArea, rain: RainSettings): void;
  clear(): void;
  /** Each frame: the clock in ms, and how bright the level is (0..1). */
  step(ms: number, light: number): void;
  dispose(): void;
}

/** `fade`: world distances from the party over which the rain thins out to nothing (none = it doesn't). */
export function createRain(scene: THREE.Object3D, tileSize: number, fade?: { near: number; far: number }): RainView {
  const uniforms = {
    uDropped: { value: 0 }, uSize: { value: new THREE.Vector2(tileSize * 0.008, tileSize * 0.16) },
    uFade: { value: new THREE.Vector2(fade?.near ?? 0, fade?.far ?? 0) }, uCentre: { value: new THREE.Vector3() }, uColour: { value: new THREE.Vector3() },
  };
  const material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, side: THREE.DoubleSide });
  const quad = new THREE.PlaneGeometry(1, 1);
  let mesh: THREE.Mesh | null = null;
  let speed = 0;
  const rgb = new THREE.Vector3();
  const clear = () => {
    if (!mesh) return;
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh = null;
  };
  return {
    set(area, rain) {
      clear();
      speed = rain.speed * tileSize;
      // Raw channel values: the renderer writes sprite colours unconverted too.
      const c = parseInt(rain.colour.slice(1), 16);
      rgb.set((c >> 16) & 255, (c >> 8) & 255, c & 255).divideScalar(255);
      if (area.around) uniforms.uCentre.value.set((area.around.x + 0.5) * tileSize, 0, (area.around.z + 0.5) * tileSize);
      const drops = rainDrops(area, rain.amount);
      if (!drops.count) return;
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = quad.index;
      geo.setAttribute("position", quad.getAttribute("position"));
      geo.setAttribute("aBase", new THREE.InstancedBufferAttribute(drops.base, 3));
      geo.setAttribute("aFall", new THREE.InstancedBufferAttribute(drops.fall, 3));
      geo.instanceCount = drops.count;
      mesh = new THREE.Mesh(geo, material);
      mesh.frustumCulled = false; // the drops' places are only known to the shader
      mesh.raycast = () => {}; // clicks go through the rain
      scene.add(mesh);
    },
    clear,
    step(ms, light) {
      uniforms.uDropped.value = (ms / 1000) * speed;
      uniforms.uColour.value.copy(rgb).multiplyScalar(light);
    },
    dispose() { clear(); material.dispose(); quad.dispose(); },
  };
}
