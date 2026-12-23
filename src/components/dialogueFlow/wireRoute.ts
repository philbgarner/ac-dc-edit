/**
 * Square wire routes for the dialogue flow chart: straight segments with corners that go around the blocks. Pure;
 * nothing from React or React Flow. Coordinates are flow coordinates. A route is `[from, A, ...corners, B, to]`,
 * where `from → A` and `B → to` are the stubs that leave the source pin rightwards and enter the target pin from the
 * left. A route is "clear" when nothing between A and B goes inside a block grown by CLEAR.
 *
 * Most wires take one of a few simple shapes through the lanes between the blocks. When none of those is clear (blocks
 * placed by hand), a search over the grid of block edges finds a clear route if there is one.
 */

export const CLEAR = 8; // box inflation
export const STUB = 16; // stub from a pin
export const OUTER = 24; // outer lanes
export const BEND_COST = 40;
export const SPACING = 6;
export const SHIFT_LIMIT = 16;
/** A shifted wire keeps at least this much of its stub. */
const MIN_STUB = 4;

export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }
/** `from` is the source pin, `to` the target pin. */
export interface Wire { id: string; from: Pt; to: Pt }

/** A pin's position: the outer edge of the handle, at mid-height. `handle` is relative to the node at `node`. */
export function handlePin(node: Pt, handle: { x: number; y: number; width: number; height: number }, side: "left" | "right"): Pt {
  return { x: node.x + handle.x + (side === "right" ? handle.width : 0), y: node.y + handle.y + handle.height / 2 };
}

export function inflate(boxes: Box[]): Box[] {
  return boxes.map((b) => ({ x: b.x - CLEAR, y: b.y - CLEAR, w: b.w + 2 * CLEAR, h: b.h + 2 * CLEAR }));
}

/** Does the axis-aligned segment a→b go strictly inside `box` (already inflated)? Running along an edge is clear. */
export function hitsBox(a: Pt, b: Pt, box: Box): boolean {
  if (a.x === b.x) return box.x < a.x && a.x < box.x + box.w && Math.min(a.y, b.y) < box.y + box.h && Math.max(a.y, b.y) > box.y;
  return box.y < a.y && a.y < box.y + box.h && Math.min(a.x, b.x) < box.x + box.w && Math.max(a.x, b.x) > box.x;
}

const ascending = (values: number[]): number[] => [...new Set(values)].sort((p, q) => p - q);

/** Vertical lanes: the middle of each column gutter, and one outside each side of the chart. */
export function laneXs(boxes: Box[]): number[] {
  const spans = inflate(boxes).map((b) => [b.x, b.x + b.w]).sort((p, q) => p[0] - q[0]);
  if (spans.length === 0) return [];
  const merged: number[][] = [spans[0]];
  for (const [left, right] of spans.slice(1)) {
    const cur = merged[merged.length - 1];
    if (left <= cur[1]) cur[1] = Math.max(cur[1], right);
    else merged.push([left, right]);
  }
  const out = [merged[0][0] - OUTER];
  for (let i = 1; i < merged.length; i++) out.push((merged[i - 1][1] + merged[i][0]) / 2);
  out.push(merged[merged.length - 1][1] + OUTER);
  return out;
}

/** Horizontal lanes: both pin heights, and along the top and bottom of every block. */
export function laneYs(boxes: Box[], a: Pt, b: Pt): number[] {
  return ascending([a.y, b.y, ...inflate(boxes).flatMap((box) => [box.y, box.y + box.h])]);
}

export function length(pts: Pt[]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) sum += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
  return sum;
}

/** Without points equal to the one before them; the first and last points are kept. */
export function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const last = out[out.length - 1];
    if (i > 0 && last.x === pts[i].x && last.y === pts[i].y) {
      // The last point stays: drop its twin instead, unless the twin is the first point.
      if (i === pts.length - 1 && out.length > 1) out[out.length - 1] = pts[i];
      else if (i === pts.length - 1) out.push(pts[i]);
      continue;
    }
    out.push(pts[i]);
  }
  return out;
}

/** Corners in a deduped route. */
export function bends(pts: Pt[]): number {
  let n = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    if ((pts[i - 1].x === pts[i].x) !== (pts[i].x === pts[i + 1].x)) n++;
  }
  return n;
}

/** How many of the inflated boxes are hit by segments `first .. last`; stops counting once past `limit`. */
function countHits(pts: Pt[], inflated: Box[], first: number, last: number, limit = Infinity): number {
  // Most blocks are nowhere near the stretch: test against its bounds before its segments.
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (let i = first; i <= last + 1; i++) {
    const { x, y } = pts[i];
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  let n = 0;
  for (let b = 0; b < inflated.length && n <= limit; b++) {
    const box = inflated[b];
    if (box.x > right || box.x + box.w < left || box.y > bottom || box.y + box.h < top) continue;
    for (let i = first; i <= last; i++) {
      if (hitsBox(pts[i], pts[i + 1], box)) {
        n++;
        break;
      }
    }
  }
  return n;
}

/** The blocks a full route `[from, A, ..., B, to]` goes through between A and B (the stubs don't count). */
export function crossings(pts: Pt[], boxes: Box[]): number {
  return countHits(pts, inflate(boxes), 1, pts.length - 3);
}

interface Chart {
  boxes: Box[]; inflated: Box[]; xs: number[]; edgeYs: number[]; top: number; bottom: number;
  /** The inflated boxes' sides, one array each. */
  lefts: Float64Array; rights: Float64Array; tops: Float64Array; bottoms: Float64Array;
}

function chartOf(boxes: Box[]): Chart {
  const inflated = inflate(boxes);
  const edgeYs = ascending(inflated.flatMap((b) => [b.y, b.y + b.h]));
  const side = (of: (b: Box) => number) => Float64Array.from(inflated, of);
  return {
    boxes, inflated, xs: laneXs(boxes), edgeYs, top: edgeYs[0], bottom: edgeYs[edgeYs.length - 1],
    lefts: side((b) => b.x), rights: side((b) => b.x + b.w), tops: side((b) => b.y), bottoms: side((b) => b.y + b.h),
  };
}

/** `sorted` with `extra` in place, without duplicates. */
function withValues(sorted: number[], ...extra: number[]): number[] {
  const out = sorted.slice();
  for (const v of extra) {
    let i = 0;
    while (i < out.length && out[i] < v) i++;
    if (out[i] !== v) out.splice(i, 0, v);
  }
  return out;
}

/**
 * The simple route shapes from A to B: each goes down `xa`, along a y and down `xb`. In order of preference for ties:
 * one vertical lane (`ones`), then every pair of `xas` and `xbs` with each of `ys`, then with each of `outer`.
 */
function shapeLanes(A: Pt, B: Pt, chart: Chart) {
  const { xs } = chart;
  return {
    ones: xs.filter((x) => A.x < x && x < B.x),
    xas: [...new Set([A.x, ...xs.filter((x) => x > A.x).slice(0, 2), ...xs.slice(-1)])],
    xbs: [...new Set([B.x, ...xs.filter((x) => x < B.x).slice(-2), ...xs.slice(0, 1)])],
    ys: withValues(chart.edgeYs, A.y, B.y),
    outer: [chart.top - OUTER, chart.bottom + OUTER],
  };
}

/** The points A, ..., B of the shape `(xa, y, xb)`, undeduped. */
const shape = (A: Pt, B: Pt, xa: number, y: number, xb: number): Pt[] =>
  [A, { x: xa, y: A.y }, { x: xa, y }, { x: xb, y }, { x: xb, y: B.y }, B];

export function candidates(A: Pt, B: Pt, boxes: Box[]): Pt[][] {
  if (boxes.length === 0) return [];
  const { ones, xas, xbs, ys, outer } = shapeLanes(A, B, chartOf(boxes));
  const out = ones.map((x) => shape(A, B, x, B.y, x));
  for (const lanes of [ys, outer]) for (const xa of xas) for (const xb of xbs) for (const y of lanes) out.push(shape(A, B, xa, y, xb));
  return out;
}

/*
 * Testing thousands of shapes against every block on each mouse move is too slow, so each stretch of a shape is a set
 * of the blocks it hits, one bit per block, and a shape's crossings are the union of its five stretches.
 */

/** The set of blocks whose side range `starts[i] .. ends[i]` overlaps the stretch p..q (with p === q: holds p). */
function blockSet(starts: Float64Array, ends: Float64Array, p: number, q: number): Uint32Array {
  const lo = p < q ? p : q;
  const hi = p < q ? q : p;
  const out = new Uint32Array(Math.ceil(starts.length / 32));
  for (let i = 0; i < starts.length; i++) if (lo < ends[i] && hi > starts[i]) out[i >>> 5] |= 1 << (i & 31);
  return out;
}

/**
 * Three block sets for each of the ascending `lanes`, `words` numbers each, in one array: a level line at the lane,
 * the upright stretch from `fromY` to it, and the one from it to `toY`.
 */
function laneSets(lanes: number[], fromY: number, toY: number, tops: Float64Array, bottoms: Float64Array): Uint32Array {
  const words = Math.ceil(tops.length / 32);
  const n = lanes.length;
  const out = new Uint32Array(3 * n * words);
  const set = (kind: number, first: number, end: number, i: number) => {
    for (let j = first; j < end; j++) out[(3 * j + kind) * words + (i >>> 5)] |= 1 << (i & 31);
  };
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i], bottom = bottoms[i];
    // The lanes strictly inside the block are first .. end - 1.
    let first = 0;
    while (first < n && lanes[first] <= top) first++;
    let end = first;
    while (end < n && lanes[end] < bottom) end++;
    set(0, first, end, i);
    set(1, fromY <= top ? first : 0, fromY >= bottom ? end : n, i);
    set(2, toY <= top ? first : 0, toY >= bottom ? end : n, i);
  }
  return out;
}

function bitCount(v: number): number {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

interface Best { xa: number; y: number; xb: number; hits: number }

/** The best simple shape from A to B: fewest blocks crossed, then least length plus corners. */
function bestShape(A: Pt, B: Pt, chart: Chart): Best | null {
  const { lefts, rights, tops, bottoms } = chart;
  const words = Math.ceil(chart.inflated.length / 32);
  const none = new Uint32Array(words);
  const { ones, xas, xbs, ys, outer } = shapeLanes(A, B, chart);
  // Blocks a vertical line at x passes through, and blocks whose x range overlaps a stretch.
  const column = (x: number) => blockSet(lefts, rights, x, x);
  const across = (p: number, q: number) => (p === q ? none : blockSet(lefts, rights, p, q));
  // For each lane height: the blocks a level line passes through, and those beside the drop from A and the drop to B.
  const setsFor = (lanes: number[]) => ({ lanes, sets: laneSets(lanes, A.y, B.y, tops, bottoms) });
  const rowA = blockSet(tops, bottoms, A.y, A.y), rowB = blockSet(tops, bottoms, B.y, B.y);

  let best: Best | null = null;
  let bestHits = Infinity;
  let bestCost = Infinity;

  /** Tries the shapes with these two verticals at each of `lanes`. */
  const tryLanes = (xa: number, xb: number, { lanes, sets }: ReturnType<typeof setsFor>) => {
    const s1 = across(A.x, xa), s3 = across(xa, xb), s5 = across(xb, B.x);
    const ca = column(xa), cb = column(xb);
    // The level and upright steps are the same at every lane height.
    const d1 = xa - A.x, d3 = xb - xa, d5 = B.x - xb;
    const fixed = 2 * STUB + Math.abs(d1) + Math.abs(d3) + Math.abs(d5);
    for (let j = 0; j < lanes.length; j++) {
      const y = lanes[j];
      const at = 3 * j * words;
      const down1 = y !== A.y, down2 = y !== B.y;
      // Corners: each change between level and upright along stub, d1, drop, d3, drop, d5, stub.
      let corners = 0;
      let level = true;
      let heading = 1;
      let back = false;
      if (d1 !== 0) {
        back = d1 < 0;
        heading = d1 < 0 ? -1 : 1;
      }
      if (down1) {
        corners++;
        level = false;
      }
      if (d3 !== 0) {
        if (!level) corners++;
        else if (d3 * heading < 0) back = true;
        level = true;
        heading = d3 < 0 ? -1 : 1;
      }
      if (down2) {
        if (level) corners++;
        level = false;
      }
      if (d5 !== 0) {
        if (!level) corners++;
        else if (d5 * heading < 0) back = true;
        level = true;
        heading = d5 < 0 ? -1 : 1;
      }
      if (!level) corners++;
      else if (heading < 0) back = true; // into the pin
      const cost = fixed + Math.abs(y - A.y) + Math.abs(B.y - y) + BEND_COST * corners;
      if (back || (bestHits === 0 && cost >= bestCost)) continue;
      let n = 0;
      for (let w = 0; w < words; w++) {
        n += bitCount((s1[w] & rowA[w]) | (ca[w] & sets[at + words + w]) | (s3[w] & sets[at + w]) | (cb[w] & sets[at + 2 * words + w]) | (s5[w] & rowB[w]));
      }
      if (n < bestHits || (n === bestHits && cost < bestCost)) {
        best = { xa, y, xb, hits: n };
        bestHits = n;
        bestCost = cost;
      }
    }
  };

  const atB = setsFor([B.y]);
  for (const x of ones) tryLanes(x, x, atB);
  for (const lanes of [setsFor(ys), setsFor(outer)]) for (const xa of xas) for (const xb of xbs) tryLanes(xa, xb, lanes);
  return best;
}

/** How much the grid search favours nearness to the end over the cheapest route: faster, a little less tidy. */
const GREED = 1.5;

/* The grid search. Directions: 0 right, 1 left, 2 down, 3 up (d ^ 1 is the way back). */
const DX = [1, -1, 0, 0];
const DY = [0, 0, 1, -1];

/** A small binary min-heap of (priority, value). */
class Heap {
  private keys: number[] = [];
  private values: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, value: number): void {
    let i = this.keys.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.keys[up] <= key) break;
      this.keys[i] = this.keys[up];
      this.values[i] = this.values[up];
      i = up;
    }
    this.keys[i] = key;
    this.values[i] = value;
  }
  pop(): number {
    const top = this.values[0];
    const key = this.keys.pop()!;
    const value = this.values.pop()!;
    const n = this.keys.length;
    if (n === 0) return top;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      if (child + 1 < n && this.keys[child + 1] < this.keys[child]) child++;
      if (this.keys[child] >= key) break;
      this.keys[i] = this.keys[child];
      this.values[i] = this.values[child];
      i = child;
    }
    this.keys[i] = key;
    this.values[i] = value;
    return top;
  }
}

/**
 * A cheap clear route from A to B (length plus BEND_COST a corner) over the grid of block edges, or null when
 * there is none. Any clear square path can be slid onto that grid, so null means no clear route exists at all.
 * Returns A, the corners and B.
 */
function search(A: Pt, B: Pt, chart: Chart): Pt[] | null {
  const { inflated } = chart;
  const inside = (p: Pt) => inflated.some((b) => b.x < p.x && p.x < b.x + b.w && b.y < p.y && p.y < b.y + b.h);
  if (inside(A) || inside(B)) return null;
  const xs = ascending([A.x, B.x, ...inflated.flatMap((b) => [b.x, b.x + b.w])]);
  const ys = ascending([A.y, B.y, ...chart.edgeYs]);
  // A way round outside everything.
  xs.unshift(xs[0] - OUTER);
  xs.push(xs[xs.length - 1] + OUTER);
  ys.unshift(ys[0] - OUTER);
  ys.push(ys[ys.length - 1] + OUTER);
  const nx = xs.length, ny = ys.length;
  const xi = new Map(xs.map((x, i) => [x, i] as const));
  const yi = new Map(ys.map((y, j) => [y, j] as const));
  // Bit 1: the step right from a node is inside a block; bit 2: the step down.
  const blocked = new Uint8Array(nx * ny);
  for (const b of inflated) {
    const l = xi.get(b.x)!, r = xi.get(b.x + b.w)!, t = yi.get(b.y)!, u = yi.get(b.y + b.h)!;
    for (let j = t + 1; j < u; j++) for (let i = l; i < r; i++) blocked[j * nx + i] |= 1;
    for (let j = t; j < u; j++) for (let i = l + 1; i < r; i++) blocked[j * nx + i] |= 2;
  }
  const start = yi.get(A.y)! * nx + xi.get(A.x)!;
  const goal = yi.get(B.y)! * nx + xi.get(B.x)!;
  const next = (node: number, d: number): number => {
    const i = node % nx, j = (node - i) / nx;
    const ni = i + DX[d], nj = j + DY[d];
    if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) return -1;
    const to = nj * nx + ni;
    if (blocked[d === 0 || d === 2 ? node : to] & (d < 2 ? 1 : 2)) return -1;
    return to;
  };
  // A plain flood first: most wires without a clear route are cheap to tell this way.
  const seen = new Uint8Array(nx * ny);
  const todo = new Int32Array(nx * ny);
  todo[0] = start;
  seen[start] = 1;
  for (let left = 1; left > 0 && !seen[goal]; ) {
    const node = todo[--left];
    for (let d = 0; d < 4; d++) {
      const to = next(node, d);
      if (to >= 0 && !seen[to]) {
        seen[to] = 1;
        todo[left++] = to;
      }
    }
  }
  if (!seen[goal]) return null;

  // A* over (node, heading). The value DONE stands for "arrived, turned into the stub".
  const DONE = 4 * nx * ny;
  const cost = new Float64Array(4 * nx * ny).fill(Infinity);
  const parent = new Int32Array(4 * nx * ny).fill(-1);
  const expanded = new Float64Array(4 * nx * ny).fill(-1);
  const heap = new Heap();
  let best = Infinity;
  let bestState = -1;
  // The least still to pay: the distance, and the corners that the heading and the side of B make unavoidable.
  const ahead = (node: number, d: number) => {
    const i = node % nx;
    const dx = B.x - xs[i], dy = B.y - ys[(node - i) / nx];
    let turns: number;
    if (d === 0) turns = dx < 0 ? 4 : dy === 0 ? 0 : 2;
    else if (d === 1) turns = 2;
    else if (dx < 0) turns = 3;
    else turns = dy * DY[d] >= 0 ? 1 : 3;
    return Math.abs(dx) + Math.abs(dy) + BEND_COST * turns;
  };
  const reach = (state: number, g: number, from: number) => {
    if (g >= cost[state]) return;
    cost[state] = g;
    parent[state] = from;
    const node = state >> 2, d = state & 3;
    heap.push(g + GREED * ahead(node, d), state);
    // Never arrive heading left: the wire has to enter its pin from the left.
    if (node === goal && d !== 1) {
      const total = g + (d === 0 ? 0 : BEND_COST);
      if (total < best) {
        best = total;
        bestState = state;
        heap.push(total, DONE);
      }
    }
  };
  reach(start * 4, 0, -1);
  while (heap.size > 0) {
    const state = heap.pop();
    if (state === DONE) break;
    const node = state >> 2, heading = state & 3;
    const g = cost[state];
    if (expanded[state] === g) continue;
    expanded[state] = g;
    const i = node % nx, j = (node - i) / nx;
    for (let d = 0; d < 4; d++) {
      if (d === (heading ^ 1)) continue;
      const to = next(node, d);
      if (to < 0) continue;
      const ni = to % nx, nj = (to - ni) / nx;
      reach(to * 4 + d, g + Math.abs(xs[ni] - xs[i]) + Math.abs(ys[nj] - ys[j]) + (d === heading ? 0 : BEND_COST), state);
    }
  }
  if (bestState < 0) return null;
  const path: Pt[] = [];
  for (let s = bestState; s >= 0; s = parent[s]) {
    const node = s >> 2;
    path.push({ x: xs[node % nx], y: ys[(node - (node % nx)) / nx] });
  }
  path.reverse();
  // Keep the ends and the corners only.
  return path.filter((p, i) => i === 0 || i === path.length - 1 || (path[i - 1].x === p.x) !== (p.x === path[i + 1].x));
}

/** For tests: turn off the one-lane shortcut, or the grid search behind the simple shapes. */
export interface RouteOptions { fastPath?: boolean; search?: boolean }

function routeIn(from: Pt, to: Pt, chart: Chart, opts: RouteOptions): Pt[] {
  if (chart.inflated.length === 0) return [from, to];
  const A = { x: from.x + STUB, y: from.y };
  const B = { x: to.x - STUB, y: to.y };
  const full = (cand: Pt[]) => dedupe([from, ...cand, to]);

  // One lane between the pins: no longer than any other route, so a clear one with the fewest corners wins at once.
  if (opts.fastPath !== false) {
    let found: Pt[] | null = null;
    let fewest = Infinity;
    for (const xm of chart.xs) {
      if (xm <= A.x || xm >= B.x) continue;
      const pts = full([A, { x: xm, y: A.y }, { x: xm, y: B.y }, B]);
      const n = bends(pts);
      if (n < fewest && countHits(pts, chart.inflated, 1, pts.length - 3, 0) === 0) {
        found = pts;
        fewest = n;
      }
    }
    if (found) return found;
  }

  const best = bestShape(A, B, chart);
  if ((!best || best.hits > 0) && opts.search !== false) {
    const clear = search(A, B, chart);
    if (clear) return full(clear);
  }
  return full(best ? shape(A, B, best.xa, best.y, best.xb) : [A, B]);
}

/** The route of one wire. With no blocks, a straight line. */
export function routeWire(from: Pt, to: Pt, boxes: Box[], opts: RouteOptions = {}): Pt[] {
  return boxes.length === 0 ? [from, to] : routeIn(from, to, chartOf(boxes), opts);
}

/** A straight stretch of a route: points `first .. last` share x (vertical) or y. */
interface Run { vertical: boolean; first: number; last: number }

/** The stretches that can be moved sideways: every straight run that doesn't include a stub. */
function movableRuns(pts: Pt[]): Run[] {
  const out: Run[] = [];
  for (let i = 0; i < pts.length - 1; ) {
    const vertical = pts[i].x === pts[i + 1].x;
    let end = i + 1;
    while (end < pts.length - 1 && (vertical ? pts[end + 1].x === pts[end].x : pts[end + 1].y === pts[end].y)) end++;
    if (i > 0 && end < pts.length - 1) out.push({ vertical, first: i, last: end });
    i = end;
  }
  return out;
}

function moved(pts: Pt[], run: Run, offset: number): Pt[] {
  if (run.vertical) {
    // Never shorten a stub to less than MIN_STUB.
    const fromStub = pts.slice(0, run.first + 1).every((p) => p.y === pts[0].y);
    const toStub = pts.slice(run.last).every((p) => p.y === pts[pts.length - 1].y);
    const x = pts[run.first].x;
    if (fromStub) offset = Math.max(offset, Math.min(0, pts[0].x + MIN_STUB - x));
    if (toStub) offset = Math.min(offset, Math.max(0, pts[pts.length - 1].x - MIN_STUB - x));
  }
  return pts.map((p, i) => (i < run.first || i > run.last ? p : run.vertical ? { x: p.x + offset, y: p.y } : { x: p.x, y: p.y + offset }));
}

/** Does `run` of `pts` lie on top of part of `other`? */
function overlaps(pts: Pt[], run: Run, other: Pt[]): boolean {
  const across = run.vertical ? "x" : "y";
  const along = run.vertical ? "y" : "x";
  const at = pts[run.first][across];
  const a = pts[run.first][along], b = pts[run.last][along];
  for (let i = 0; i < other.length - 1; i++) {
    const p = other[i], q = other[i + 1];
    if (p[across] !== at || q[across] !== at) continue;
    if (Math.min(Math.max(a, b), Math.max(p[along], q[along])) > Math.max(Math.min(a, b), Math.min(p[along], q[along]))) return true;
  }
  return false;
}

/** Spread wires that share a lane, so each stays visible, without pushing any into a block. */
export function spreadShared(routes: Map<string, Pt[]>, boxes: Box[]): Map<string, Pt[]> {
  const inflated = inflate(boxes);
  const out = new Map(routes);
  const groups = new Map<string, { id: string; run: Run }[]>();
  for (const id of [...routes.keys()].sort()) {
    const pts = routes.get(id)!;
    for (const run of movableRuns(pts)) {
      const key = run.vertical ? `v${pts[run.first].x}` : `h${pts[run.first].y}`;
      const group = groups.get(key);
      if (group) group.push({ id, run });
      else groups.set(key, [{ id, run }]);
    }
  }
  // Blocks hit between the stubs, and by each stub: none of the three may go up, so a stub can't be pushed into one.
  const hits = (pts: Pt[]) => [
    countHits(pts, inflated, 1, pts.length - 3),
    countHits(pts, inflated, 0, 0),
    countHits(pts, inflated, pts.length - 2, pts.length - 2),
  ];
  for (const members of groups.values()) {
    const k = members.length;
    if (k < 2) continue;
    const step = Math.min(SPACING, (2 * SHIFT_LIMIT) / (k - 1));
    const ids = new Set(members.map((m) => m.id));
    const others = [...out].filter(([id]) => !ids.has(id)).map(([, pts]) => pts);
    const limits = members.map((m) => hits(out.get(m.id)!));
    /** The member moved by `offset`, or null when that hits another block or lands on a wire in `taken`. */
    const tryMove = (r: number, offset: number, taken: Pt[][]): Pt[] | null => {
      const { id, run } = members[r];
      const pts = moved(out.get(id)!, run, offset);
      if (hits(pts).some((n, i) => n > limits[r][i])) return null;
      return taken.some((other) => overlaps(pts, run, other)) ? null : pts;
    };
    const sets = [(r: number) => (r - (k - 1) / 2) * step, (r: number) => -r * step, (r: number) => r * step];
    let chosen: Pt[][] | null = null;
    for (const offsetOf of sets) {
      const trial: Pt[][] = [];
      for (let r = 0; r < k; r++) {
        const pts = tryMove(r, offsetOf(r), [...others, ...trial]);
        if (!pts) break;
        trial.push(pts);
      }
      if (trial.length === k) {
        chosen = trial;
        break;
      }
    }
    if (!chosen) {
      // A tight spot: give each wire the free offset nearest its centred one, in ever finer steps. Keep clear of the
      // wires still to be placed if possible, so that one with room makes way for one with none.
      const placed: Pt[][] = [];
      members.forEach(({ id }, r) => {
        const want = (r - (k - 1) / 2) * step;
        const near = (taken: Pt[][]): Pt[] | null => {
          let pts = tryMove(r, want, taken);
          for (let fine = step / 2; !pts && fine >= 0.5; fine /= 2) {
            for (let d = fine; !pts && d <= SHIFT_LIMIT; d += fine) pts = tryMove(r, d, taken) ?? tryMove(r, -d, taken);
          }
          return pts ?? tryMove(r, 0, taken);
        };
        const waiting = members.slice(r + 1).map((m) => out.get(m.id)!);
        placed.push(near([...others, ...placed, ...waiting]) ?? near([...others, ...placed]) ?? out.get(id)!);
      });
      chosen = placed;
    }
    members.forEach(({ id }, r) => out.set(id, chosen[r]));
  }
  return out;
}

/** Every wire's route, keyed by wire id, with shared lanes spread. */
export function routeAll(wires: Wire[], boxes: Box[]): Map<string, Pt[]> {
  const chart = boxes.length === 0 ? null : chartOf(boxes);
  const routes = new Map<string, Pt[]>();
  for (const w of [...wires].sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0))) {
    routes.set(w.id, chart ? routeIn(w.from, w.to, chart, {}) : [w.from, w.to]);
  }
  return spreadShared(routes, boxes);
}

const round = (v: number): number => Math.round(v * 10) / 10;

export function pointsToPath(pts: Pt[]): string {
  return pts.map((p, i) => `${i === 0 ? "M" : "L"} ${round(p.x)} ${round(p.y)}`).join(" ");
}

/** The two-corner line shown while a new wire is dragged; it may cross blocks. */
export function previewPath(from: Pt, to: Pt): Pt[] {
  const midX = Math.max(from.x + STUB, (from.x + to.x) / 2);
  return [from, { x: midX, y: from.y }, { x: midX, y: to.y }, to];
}
