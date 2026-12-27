/**
 * Level.hideOuterWalls: the walls at the edge of the map aren't drawn. atomic-core has no switch for
 * it, so the faces are taken out of its instanced meshes. They still block, and still take clicks.
 */
import * as THREE from "three";

export interface OuterWallMap {
  width: number;
  height: number;
  /** World size of a cell. */
  tileSize: number;
  /** Row-major solid flags (above 0 = solid). */
  solid: ArrayLike<number>;
}

/** Set on a material: its faces stay (things mounted on a wall). */
export const KEEP_FACES = "keepOuterFaces";
/** Set on a mesh of flat quads, one per cell, to have them hidden with the walls (the editor's rock lids). */
export const CELL_QUADS = "outerCellQuads";

/** Is this an outer wall cell: solid in the outermost row or column, or anything past the map's edge? */
export function isOuterWall(m: OuterWallMap, x: number, z: number): boolean {
  if (x < 0 || z < 0 || x >= m.width || z >= m.height) return true;
  const edge = x === 0 || z === 0 || x === m.width - 1 || z === m.height - 1;
  return edge && m.solid[z * m.width + x] > 0;
}

/** Hidden faces by mesh: the untouched matrices, and the ones drawn. */
const hiddenFaces = new WeakMap<THREE.InstancedMesh, { all: THREE.InstancedMesh["instanceMatrix"]["array"]; on: boolean }>();

/** The cell a face belongs to: the one behind a standing face, the one a lying face is on. */
function cellOf(mesh: THREE.InstancedMesh, i: number, tileSize: number): { x: number; z: number } {
  const a = mesh.instanceMatrix.array, k = i * 16;
  let nx = 0, nz = 0;
  if (!mesh.userData[CELL_QUADS]) {
    // atomic-core's faces are unit planes that look along the matrix's third column (of length 1).
    nx = Math.round(a[k + 8]);
    nz = Math.round(a[k + 10]);
  }
  return { x: Math.floor(a[k + 12] / tileSize - nx * 0.25), z: Math.floor(a[k + 14] / tileSize - nz * 0.25) };
}

const isSurface = (o: THREE.Object3D): o is THREE.InstancedMesh => {
  const mesh = o as THREE.InstancedMesh;
  if (!mesh.isInstancedMesh) return false;
  if (mesh.userData[CELL_QUADS]) return true;
  // Only atomic-core's surfaces and layers carry aCellFace.
  return !!mesh.geometry.getAttribute("aCellFace") && !(mesh.material as THREE.Material).userData[KEEP_FACES];
};

/**
 * Hide (or show again) the outer walls among the scene's surfaces. Call it before every frame: the
 * renderer replaces its meshes whenever cells change, and a mesh already as wanted costs nothing.
 */
export function syncOuterWalls(scene: THREE.Object3D, hide: boolean, map: OuterWallMap): void {
  for (const o of scene.children) {
    if (!isSurface(o)) continue;
    const done = hiddenFaces.get(o);
    if ((done?.on ?? false) === hide) continue;
    const attr = o.instanceMatrix;
    if (!hide) {
      attr.array.set(done!.all);
      done!.on = false;
      attr.needsUpdate = true;
      continue;
    }
    // Culling and picking keep using the full set of faces.
    o.computeBoundingSphere();
    const all = attr.array.slice();
    const entry = { all, on: true };
    let changed = false;
    for (let i = 0; i < o.count; i++) {
      const c = cellOf(o, i, map.tileSize);
      if (!isOuterWall(map, c.x, c.z)) continue;
      attr.array.fill(0, i * 16, i * 16 + 15); // shrunk to a point
      changed = true;
    }
    hiddenFaces.set(o, entry);
    if (!changed) continue;
    attr.needsUpdate = true;
    o.raycast = function (raycaster, hits) {
      const drawn = attr.array;
      attr.array = entry.all;
      try { THREE.InstancedMesh.prototype.raycast.call(this, raycaster, hits); } finally { attr.array = drawn; }
    };
  }
}
