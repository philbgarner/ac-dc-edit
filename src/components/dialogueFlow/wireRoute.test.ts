import { describe, expect, it } from "vitest";
import {
  bends, candidates, CLEAR, crossings, dedupe, handlePin, hitsBox, inflate, laneXs, laneYs, length, pointsToPath, previewPath,
  routeAll, routeWire, spreadShared, STUB, type Box, type Pt, type Wire,
} from "./wireRoute";

const pt = (x: number, y: number): Pt => ({ x, y });
const pts = (...xy: [number, number][]): Pt[] => xy.map(([x, y]) => pt(x, y));
const box = (x: number, y: number, w = 280, h = 60): Box => ({ x, y, w, h });

const L = box(0, 0), C = box(340, 0, 280, 52);
const forward = pts([280, 30], [296, 30], [310, 30], [310, 14], [324, 14], [340, 14]);
const backBoxes = [box(0, 0), box(340, 0, 280, 76), box(680, 0), box(1020, 0, 280, 52)];
const backEdge = pts([1300, 14], [1316, 14], [1316, -8], [-16, -8], [-16, 30], [0, 30]);

/** A small seeded generator (mulberry32). */
function random(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

/** Blocks placed anywhere (multiples of 4, so overlapping columns and tight gaps are common) and wires between them. */
function handLaid(seed: number, nBoxes: number, nWires: number, width: number, height: number): { boxes: Box[]; wires: Wire[] } {
  const rand = random(seed);
  const boxes: Box[] = [];
  for (let tries = 0; boxes.length < nBoxes && tries < 10_000; tries++) {
    const b = box(rand(width / 4) * 4, rand(height / 4) * 4, 120 + rand(5) * 40, 32 + rand(4) * 16);
    if (boxes.every((o) => b.x >= o.x + o.w + 16 || o.x >= b.x + b.w + 16 || b.y >= o.y + o.h + 16 || o.y >= b.y + b.h + 16)) boxes.push(b);
  }
  const wires: Wire[] = [];
  for (let i = 0; i < nWires; i++) {
    const s = boxes[rand(boxes.length)], t = boxes[rand(boxes.length)];
    wires.push({ id: `w${String(i).padStart(3, "0")}`, from: pt(s.x + s.w, s.y + 16), to: pt(t.x, t.y + 16) });
  }
  return { boxes, wires };
}

/** The slow answer to "is there a clear route?": a flood over every 4 px step, which block edges and pins all lie on. */
function clearExists(wire: Wire, boxes: Box[]): boolean {
  const grown = inflate(boxes);
  const STEP = 4, MARGIN = 48;
  const x0 = Math.min(...grown.map((b) => b.x)) - MARGIN, x1 = Math.max(...grown.map((b) => b.x + b.w)) + MARGIN;
  const y0 = Math.min(...grown.map((b) => b.y)) - MARGIN, y1 = Math.max(...grown.map((b) => b.y + b.h)) + MARGIN;
  const nx = (x1 - x0) / STEP + 1, ny = (y1 - y0) / STEP + 1;
  const free = (x: number, y: number) => !grown.some((b) => b.x < x && x < b.x + b.w && b.y < y && y < b.y + b.h);
  const A = pt(wire.from.x + STUB, wire.from.y), B = pt(wire.to.x - STUB, wire.to.y);
  if (!free(A.x, A.y) || !free(B.x, B.y)) return false;
  const seen = new Uint8Array(nx * ny);
  const todo: Pt[] = [A];
  seen[((A.y - y0) / STEP) * nx + (A.x - x0) / STEP] = 1;
  while (todo.length > 0) {
    const p = todo.pop()!;
    if (p.x === B.x && p.y === B.y) return true;
    for (const [dx, dy] of [[STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]]) {
      const q = pt(p.x + dx, p.y + dy);
      if (q.x < x0 || q.x > x1 || q.y < y0 || q.y > y1) continue;
      const k = ((q.y - y0) / STEP) * nx + (q.x - x0) / STEP;
      if (seen[k] || !free(p.x + dx / 2, p.y + dy / 2)) continue;
      seen[k] = 1;
      todo.push(q);
    }
  }
  return false;
}

/** Square segments, leaving the pin rightwards and entering from the left. */
function expectWellFormed(route: Pt[], w: Wire) {
  expect(route[0]).toEqual(w.from);
  expect(route[route.length - 1]).toEqual(w.to);
  for (let i = 1; i < route.length; i++) expect(route[i].x === route[i - 1].x || route[i].y === route[i - 1].y).toBe(true);
  expect(route[1].y).toBe(w.from.y);
  expect(route[1].x).toBeGreaterThan(w.from.x);
  expect(route[route.length - 2].y).toBe(w.to.y);
  expect(route[route.length - 2].x).toBeLessThan(w.to.x);
}

/**
 * Pairs of wires lying on top of each other although one of them had room to move 1 px aside, not counting the
 * stretches along their own pins' heights. Blocks exactly 16 px apart leave a lane with no width, which is shared.
 */
function stacked(routes: Map<string, Pt[]>, boxes: Box[]): number {
  const grown = inflate(boxes);
  const hit = (r: Pt[], first: number, last: number) =>
    grown.filter((b) => r.slice(first, last + 1).some((p, i) => hitsBox(p, r[first + i + 1], b))).length;
  const hits = (r: Pt[]) => [hit(r, 1, r.length - 3), hit(r, 0, 0), hit(r, r.length - 2, r.length - 2)];
  const hasRoom = (r: Pt[], i: number, across: "x" | "y") => {
    const at = r[i][across];
    let first = i, last = i + 1;
    while (first > 0 && r[first - 1][across] === at) first--;
    while (last < r.length - 1 && r[last + 1][across] === at) last++;
    if (first === 0 || last === r.length - 1) return false;
    const before = hits(r);
    return [-1, 1].some((d) => hits(r.map((p, k) => (k < first || k > last ? p : { ...p, [across]: at + d }))).every((n, j) => n <= before[j]));
  };
  const segments = [...routes.values()].flatMap((r, wire) => r.slice(1).map((b, i) => ({
    wire, r, i, a: r[i], b,
    pinned: (r[i].y === r[0].y && b.y === r[0].y) || (r[i].y === r[r.length - 1].y && b.y === r[r.length - 1].y),
  })));
  let n = 0;
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      const s = segments[i], t = segments[j];
      if (s.wire === t.wire || s.pinned || t.pinned) continue;
      for (const [across, along] of [["x", "y"], ["y", "x"]] as const) {
        if (s.a[across] !== s.b[across] || t.a[across] !== t.b[across] || s.a[across] !== t.a[across]) continue;
        const shared = Math.min(Math.max(s.a[along], s.b[along]), Math.max(t.a[along], t.b[along])) - Math.max(Math.min(s.a[along], s.b[along]), Math.min(t.a[along], t.b[along]));
        if (shared > 0 && (hasRoom(s.r, s.i, across) || hasRoom(t.r, t.i, across))) n++;
      }
    }
  }
  return n;
}

describe("basics", () => {
  it("inflate grows every side", () => {
    expect(inflate([box(0, 0)])).toEqual([{ x: -CLEAR, y: -CLEAR, w: 296, h: 76 }]);
  });
  it("hitsBox is strict", () => {
    const b = { x: -8, y: -8, w: 296, h: 76 };
    expect(hitsBox(pt(310, 0), pt(310, 50), b)).toBe(false);
    expect(hitsBox(pt(100, 0), pt(100, 50), b)).toBe(true);
    expect(hitsBox(pt(0, -8), pt(400, -8), b)).toBe(false);
    expect(hitsBox(pt(0, 30), pt(400, 30), b)).toBe(true);
  });
  it("lanes", () => {
    expect(laneXs([L, C])).toEqual([-32, 310, 652]);
    expect(laneXs([])).toEqual([]);
    expect(laneYs([L], pt(0, 14), pt(0, 30))).toEqual([-8, 14, 30, 68]);
  });
  it("length, dedupe and bends", () => {
    expect(length(pts([0, 0], [10, 0], [10, 5]))).toBe(15);
    expect(dedupe(pts([0, 0], [0, 0], [1, 0], [1, 0], [0, 0], [2, 0], [2, 0]))).toEqual(pts([0, 0], [1, 0], [0, 0], [2, 0]));
    expect(bends(pts([0, 0], [10, 0], [10, 5], [20, 5]))).toBe(2);
  });
  it("handlePin takes the outer edge at mid-height", () => {
    expect(handlePin(pt(100, 200), { x: 264, y: 22, width: 16, height: 16 }, "right")).toEqual(pt(380, 230));
    expect(handlePin(pt(100, 200), { x: -8, y: 22, width: 16, height: 16 }, "left")).toEqual(pt(92, 230));
  });
  it("paths", () => {
    expect(pointsToPath(pts([0, 0], [10, 0], [10, 5]))).toBe("M 0 0 L 10 0 L 10 5");
    expect(pointsToPath(pts([0.04, 1.26], [2.55, 1.26]))).toBe("M 0 1.3 L 2.6 1.3");
    expect(previewPath(pt(280, 30), pt(340, 14))).toEqual(pts([280, 30], [310, 30], [310, 14], [340, 14]));
  });
});

describe("routeWire", () => {
  it("takes the gutter forwards", () => {
    expect(routeWire(pt(280, 30), pt(340, 14), [L, C])).toEqual(forward);
  });
  it("goes over the top backwards", () => {
    expect(routeWire(pt(1300, 14), pt(0, 30), backBoxes)).toEqual(backEdge);
  });
  it("is a straight line with no blocks", () => {
    expect(routeWire(pt(1, 2), pt(3, 4), [])).toEqual(pts([1, 2], [3, 4]));
    expect(candidates(pt(1, 2), pt(3, 4), [])).toEqual([]);
  });
  it("the one-lane shortcut changes nothing", () => {
    const { boxes, wires } = handLaid(7, 14, 40, 1400, 800);
    for (const w of [{ id: "f", from: pt(280, 30), to: pt(340, 14) }, ...wires]) {
      const on = routeWire(w.from, w.to, w.id === "f" ? [L, C] : boxes);
      expect(routeWire(w.from, w.to, w.id === "f" ? [L, C] : boxes, { fastPath: false })).toEqual(on);
    }
  });
  it("loops back to an earlier block without crossing", () => {
    const route = routeWire(pt(620, 14), pt(0, 30), [L, C]);
    expectWellFormed(route, { id: "loop", from: pt(620, 14), to: pt(0, 30) });
    expect(crossings(route, [L, C])).toBe(0);
  });
  it("finds a way through blocks placed by hand, with no column gutter", () => {
    const boxes = [box(0, 0), box(200, 120), box(420, 260)];
    expect(crossings(routeWire(pt(280, 30), pt(420, 290), boxes), boxes)).toBe(0);
  });
  it("searches the block edges when no simple shape is clear", () => {
    let missedByShapes = 0;
    let wiresWithARoute = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const { boxes, wires } = handLaid(seed, 14, 20, 1200, 700);
      for (const w of wires) {
        const route = routeWire(w.from, w.to, boxes);
        expectWellFormed(route, w);
        const exists = clearExists(w, boxes);
        expect(crossings(route, boxes) === 0).toBe(exists);
        if (!exists) continue;
        wiresWithARoute++;
        if (crossings(routeWire(w.from, w.to, boxes, { search: false }), boxes) > 0) missedByShapes++;
      }
    }
    expect(missedByShapes).toBeGreaterThan(0);
    console.info(`hand-laid: the simple shapes alone missed ${missedByShapes} of ${wiresWithARoute} clear routes`);
  }, 30_000);
});

describe("spreadShared", () => {
  it("spreads two wires about a gutter", () => {
    const out = spreadShared(new Map([["c:a:0", forward], ["c:b:0", forward]]), [L, C]);
    expect(out.get("c:a:0")).toEqual(pts([280, 30], [296, 30], [307, 30], [307, 14], [324, 14], [340, 14]));
    expect(out.get("c:b:0")!.map((p) => p.x)).toEqual([280, 296, 313, 313, 324, 340]);
  });
  it("spreads away from a block on a lane along its edge", () => {
    const out = spreadShared(new Map([["a", backEdge], ["b", backEdge]]), backBoxes);
    expect([out.get("a")![2].y, out.get("b")![2].y]).toEqual([-8, -14]);
    for (const r of out.values()) expect(crossings(r, backBoxes)).toBe(0);
    expect(backEdge[2]).toEqual(pt(1316, -8));
  });
  it("leaves a single wire alone, and keeps many apart", () => {
    expect(spreadShared(new Map([["a", forward]]), [L, C]).get("a")).toEqual(forward);
    const many = new Map(Array.from({ length: 9 }, (_, i) => [`w${i}`, forward] as const));
    const out = spreadShared(many, [L, C]);
    expect(new Set([...out.values()].map((r) => r[2].x)).size).toBe(9);
  });
  it("keeps every segment square when a route has collinear points", () => {
    const flat = pts([0, 0], [16, 0], [50, 0], [50, 40], [50, 90], [84, 90], [100, 90]);
    for (const r of spreadShared(new Map([["a", flat], ["b", flat]]), [box(500, 500)]).values()) {
      for (let i = 1; i < r.length; i++) expect(r[i].x === r[i - 1].x || r[i].y === r[i - 1].y).toBe(true);
    }
  });
});

describe("routeAll", () => {
  it("routes a full grid chart without crossings", () => {
    const boxes: Box[] = [];
    for (let c = 0; c < 6; c++) for (let r = 0; r < 10; r++) boxes.push(box(340 * c, 90 * r));
    const rand = random(1);
    const wires: Wire[] = Array.from({ length: 60 }, (_, i) => {
      const s = boxes[rand(60)], t = boxes[rand(60)];
      return { id: `w${String(i).padStart(2, "0")}`, from: pt(s.x + s.w, s.y + 14), to: pt(t.x, t.y + 30) };
    });
    const before = performance.now();
    const routes = routeAll(wires, boxes);
    console.info(`routeAll, 60 blocks in a grid, 60 wires: ${(performance.now() - before).toFixed(1)} ms`);
    for (const w of wires) {
      expectWellFormed(routes.get(w.id)!, w);
      expect(crossings(routes.get(w.id)!, boxes)).toBe(0);
    }
    expect(stacked(routes, boxes)).toBe(0);
  });
  it("keeps hand-laid wires clear and apart after spreading", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const { boxes, wires } = handLaid(seed, 14, 20, 1200, 700);
      const routes = routeAll(wires, boxes);
      for (const w of wires) {
        expectWellFormed(routes.get(w.id)!, w);
        expect(crossings(routes.get(w.id)!, boxes) === 0).toBe(crossings(routeWire(w.from, w.to, boxes), boxes) === 0);
      }
      expect(stacked(routes, boxes)).toBe(0);
    }
  }, 30_000);
  it("times a hand-laid chart of 60 blocks and 60 wires", () => {
    for (let seed = 1; seed <= 4; seed++) {
      const { boxes, wires } = handLaid(seed, 60, 60, 2400, 1600);
      const before = performance.now();
      const routes = routeAll(wires, boxes);
      const ms = performance.now() - before;
      const blocked = wires.filter((w) => crossings(routes.get(w.id)!, boxes) > 0).length;
      console.info(`routeAll, 60 hand-laid blocks, 60 wires (seed ${seed}): ${ms.toFixed(1)} ms, ${blocked} with no clear route`);
    }
  }, 30_000);
});
