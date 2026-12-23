/** React Flow's nodes and edges as wire ends and blocks for wireRoute.ts. Pure; only React Flow's types are imported. */
import type { Edge, Node } from "@xyflow/react";
import { handlePin, routeAll, type Box, type Pt, type Wire } from "./wireRoute";

type HandleBox = { x: number; y: number; width: number; height: number };

/**
 * The route of every wire whose pins are known, keyed by edge id. Positions come from `nodes`, so a drag shows at once.
 * A node that hasn't been measured is no obstacle.
 */
export function routeFlowWires(
  nodes: Node[],
  edges: Edge[],
  handleOf: (nodeId: string, handleId: string, side: "source" | "target") => HandleBox | undefined,
): Map<string, Pt[]> {
  const boxes: Box[] = [];
  for (const n of nodes) {
    const { width, height } = n.measured ?? {};
    if (typeof width === "number" && typeof height === "number") boxes.push({ x: n.position.x, y: n.position.y, w: width, h: height });
  }
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const wires: Wire[] = [];
  for (const e of edges) {
    const source = byId.get(e.source);
    const target = byId.get(e.target);
    if (!source || !target || !e.sourceHandle || !e.targetHandle) continue;
    const out = handleOf(e.source, e.sourceHandle, "source");
    const into = handleOf(e.target, e.targetHandle, "target");
    if (!out || !into) continue;
    wires.push({ id: e.id, from: handlePin(source.position, out, "right"), to: handlePin(target.position, into, "left") });
  }
  return routeAll(wires, boxes);
}
