/**
 * Logic gates (AND, OR, NOT): map objects whose inputs are the objects linked into them and whose
 * output (on/off) fires their own links. Pure helpers shared by the simulator, the editor and the
 * runtime: model types only, no simulator or React imports.
 *
 * Every link into a gate is an input, keyed by its source: several links from one source are one
 * input, and a link's event and action are ignored (it hears every event).
 */
import type { Level, Link, PlacedObject } from "../model/types";
import { hasTokenCondition } from "./tokenTrigger";

export type GateOp = "and" | "or" | "not";

/** Gate trap types and their operation. */
export const GATE_TYPES: Readonly<Record<"gateAnd" | "gateOr" | "gateNot", GateOp>> = { gateAnd: "and", gateOr: "or", gateNot: "not" };

const GATE_OPS: ReadonlyMap<string, GateOp> = new Map(Object.entries(GATE_TYPES));

type Obj = Pick<PlacedObject, "kind" | "trapType">;

/** Is `o` a logic gate (a trap of a gate type)? */
export function isGate(o: Obj | undefined | null): boolean {
  return !!o && o.kind === "trap" && !!o.trapType && GATE_OPS.has(o.trapType);
}

/** A gate's operation; undefined for anything that isn't a gate. */
export function gateOp(o: Obj | undefined | null): GateOp | undefined {
  return o && o.kind === "trap" && o.trapType ? GATE_OPS.get(o.trapType) : undefined;
}

/**
 * A gate's result for its input values. AND: all on (and at least one input). OR: any on. NOT:
 * none on (several inputs act as NOR; with none it reads true, but a gate with no inputs never
 * fires, see the simulator).
 */
export function gateValue(op: GateOp, values: readonly boolean[]): boolean {
  if (op === "and") return values.length > 0 && values.every(Boolean);
  if (op === "or") return values.some(Boolean);
  return !values.some(Boolean);
}

/**
 * How a source drives a gate input. "level": it stays on until its release (pressure plate, area
 * trigger, lever, quest token trigger with a condition, another gate) or for good (destructible furniture, on destruction). "pulse": on for
 * the gate's Pulse turns each time it fires (everything else).
 */
export function inputKind(source: Pick<PlacedObject, "kind" | "trapType" | "props">): "level" | "pulse" {
  if (source.kind === "trap") {
    const t = source.trapType;
    if (t === "tokenTrigger") return hasTokenCondition(source) ? "level" : "pulse";
    if (t === "pressurePlate" || t === "areaTrigger" || t === "lever" || isGate(source)) return "level";
    return "pulse";
  }
  if (source.kind === "decoration" && source.props.destructible === true) return "level";
  return "pulse";
}

/** The source ids of `gateId`'s inputs: the `from` of every link into it, in link order, de-duplicated, skipping missing objects. */
export function gateInputs(level: Pick<Level, "objects" | "links">, gateId: string): string[] {
  const ids = new Set(level.objects.map((o) => o.id));
  const out: string[] = [];
  for (const l of level.links) {
    if (l.to !== gateId || !ids.has(l.from) || out.includes(l.from)) continue;
    out.push(l.from);
  }
  return out;
}

/**
 * The level's gates in topological order over gate-to-gate links (a gate after every gate feeding
 * it), ties in placement order. Gates left in a cycle are appended in placement order.
 */
export function gateOrder(level: Pick<Level, "objects" | "links">): PlacedObject[] {
  const gates = level.objects.filter(isGate);
  const index = new Map(gates.map((g, i) => [g.id, i]));
  const indeg = new Map<string, number>(gates.map((g) => [g.id, 0]));
  const edges = new Map<string, Set<string>>();
  for (const l of level.links) {
    if (!index.has(l.from) || !index.has(l.to) || l.from === l.to) continue;
    const set = edges.get(l.from) ?? new Set<string>();
    if (set.has(l.to)) continue;
    set.add(l.to);
    edges.set(l.from, set);
    indeg.set(l.to, indeg.get(l.to)! + 1);
  }
  const out: PlacedObject[] = [];
  const done = new Set<string>();
  for (;;) {
    const next = gates.find((g) => !done.has(g.id) && indeg.get(g.id) === 0);
    if (!next) break;
    done.add(next.id);
    out.push(next);
    for (const to of edges.get(next.id) ?? []) indeg.set(to, indeg.get(to)! - 1);
  }
  for (const g of gates) if (!done.has(g.id)) out.push(g);
  return out;
}

/** Does any chain of links (through any objects) lead from `gateId`'s outputs back into it? */
export function feedsBack(level: Pick<Level, "links">, gateId: string): boolean {
  const from = new Map<string, Link[]>();
  for (const l of level.links) {
    const arr = from.get(l.from) ?? [];
    arr.push(l);
    from.set(l.from, arr);
  }
  const seen = new Set<string>();
  const queue = [gateId];
  while (queue.length) {
    const id = queue.shift()!;
    for (const l of from.get(id) ?? []) {
      if (l.to === gateId) return true;
      if (seen.has(l.to)) continue;
      seen.add(l.to);
      queue.push(l.to);
    }
  }
  return false;
}

/** The Inspector's warnings for gate `o` (none for anything else). */
export function gateWarnings(level: Pick<Level, "objects" | "links">, o: PlacedObject): string[] {
  const op = gateOp(o);
  if (!op) return [];
  const out: string[] = [];
  const inputs = gateInputs(level, o.id);
  if (!inputs.length) out.push("⚠ No inputs: link triggers into it with the Link tool (K)");
  if (!level.links.some((l) => l.from === o.id)) out.push("⚠ Nothing linked out: its result changes nothing");
  if (op === "not" && inputs.length >= 2) out.push("⚠ NOT with several inputs acts as NOR: true only while none of them is");
  if (feedsBack(level, o.id)) out.push("Feeds back into itself: it changes at most once per turn (a loop blinks)");
  return out;
}
