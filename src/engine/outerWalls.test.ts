import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CELL_QUADS, isOuterWall, KEEP_FACES, syncOuterWalls, type OuterWallMap } from "./outerWalls";

const S = 3;
/** 5x5: a solid ring, except (2,0), which is open right up to the map's edge; and one rock inside at (2,2). */
const map = (): OuterWallMap => {
  const solid = Array.from({ length: 25 }, (_, i) => (i % 5 === 0 || i % 5 === 4 || i < 5 || i >= 20 ? 1 : 0));
  solid[2] = 0;
  solid[12] = 1;
  return { width: 5, height: 5, tileSize: S, solid };
};
/** Faces as atomic-core places them: position and yaw (standing), or lying flat. */
const wall = (x: number, z: number, yaw: number) => new THREE.Matrix4().compose(new THREE.Vector3(x * S, 1.5, z * S), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(S, S, 1));
const flat = (x: number, z: number) => new THREE.Matrix4().compose(new THREE.Vector3((x + 0.5) * S, 0, (z + 0.5) * S), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(S, S, 1));
function surface(faces: THREE.Matrix4[], cellFace = true) {
  const geo = new THREE.PlaneGeometry(1, 1);
  if (cellFace) geo.setAttribute("aCellFace", new THREE.InstancedBufferAttribute(new Float32Array(faces.length * 4), 4));
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), faces.length);
  faces.forEach((m, i) => mesh.setMatrixAt(i, m));
  return mesh;
}
const shown = (mesh: THREE.InstancedMesh) => Array.from({ length: mesh.count }, (_, i) => mesh.instanceMatrix.array.slice(i * 16, i * 16 + 12).some((v) => Math.abs(v) > 0.5));
const sceneOf = (...m: THREE.Object3D[]) => { const s = new THREE.Scene(); s.add(...m); return s; };

describe("isOuterWall", () => {
  it("is the solid ring and everything past the map, not open edge cells or rock inside", () => {
    const m = map();
    expect([[0, 0], [4, 2], [2, -1], [5, 1]].map(([x, z]) => isOuterWall(m, x, z))).toEqual([true, true, true, true]);
    expect([[2, 0], [2, 2], [1, 1]].map(([x, z]) => isOuterWall(m, x, z))).toEqual([false, false, false]);
  });
});

describe("syncOuterWalls", () => {
  // Faces of the open cell (1,1): north and west lie on the ring. (2,0)'s north is the map's edge.
  // Rock (2,2) seen from (2,1): a south face. A step between (1,1) and (1,2): behind it is an open cell.
  const walls = () => surface([wall(1.5, 1, 0), wall(1, 1.5, Math.PI / 2), wall(2.5, 0, 0), wall(4, 1.5, -Math.PI / 2), wall(1.5, 4, Math.PI), wall(2.5, 2, Math.PI), wall(1.5, 2, Math.PI)]);
  const inner = [false, false, false, false, false, true, true];

  it("hides the walls at the map's edge from every side and keeps the inner ones", () => {
    const mesh = walls();
    syncOuterWalls(sceneOf(mesh), true, map());
    expect(shown(mesh)).toEqual(inner);
  });
  it("puts them back, and hides them again", () => {
    const mesh = walls(), before = mesh.instanceMatrix.array.slice(), scene = sceneOf(mesh);
    syncOuterWalls(scene, true, map());
    syncOuterWalls(scene, false, map());
    expect(mesh.instanceMatrix.array).toEqual(before);
    syncOuterWalls(scene, true, map());
    expect(shown(mesh)).toEqual(inner);
  });
  it("uploads nothing when a mesh is already as wanted", () => {
    const mesh = walls(), scene = sceneOf(mesh);
    syncOuterWalls(scene, false, map());
    const v0 = mesh.instanceMatrix.version;
    syncOuterWalls(scene, true, map());
    const v1 = mesh.instanceMatrix.version;
    syncOuterWalls(scene, true, map());
    expect([v1 > v0, mesh.instanceMatrix.version]).toEqual([true, v1]);
  });
  it("hides the ring's tops and rock lids, and keeps floors", () => {
    const tops = surface([flat(0, 0), flat(2, 0), flat(2, 2), flat(1, 1)]);
    const lids = surface([], false);
    lids.count = 0;
    const rock = new THREE.InstancedMesh(new THREE.PlaneGeometry(S, S).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial(), 2);
    rock.setMatrixAt(0, new THREE.Matrix4().makeTranslation(1.5 * S, 3, 0.5 * S));
    rock.setMatrixAt(1, new THREE.Matrix4().makeTranslation(2.5 * S, 3, 2.5 * S));
    rock.userData[CELL_QUADS] = true;
    syncOuterWalls(sceneOf(tops, lids, rock), true, map());
    expect(shown(tops)).toEqual([false, true, true, true]);
    expect(shown(rock)).toEqual([false, true]);
  });
  it("leaves things mounted on a wall and other instanced meshes alone", () => {
    const decal = surface([wall(1.5, 1, 0)]), other = surface([wall(1.5, 1, 0)], false);
    (decal.material as THREE.Material).userData[KEEP_FACES] = true;
    syncOuterWalls(sceneOf(decal, other), true, map());
    expect([shown(decal), shown(other)]).toEqual([[true], [true]]);
  });
  it("a hidden wall still takes clicks", () => {
    const mesh = walls();
    const scene = sceneOf(mesh);
    syncOuterWalls(scene, true, map());
    const hits = new THREE.Raycaster(new THREE.Vector3(1.5 * S, 1.5, 1.5 * S), new THREE.Vector3(0, 0, -1)).intersectObject(mesh);
    expect(hits[0]?.instanceId).toBe(0);
    expect(shown(mesh)).toEqual(inner);
  });
});
