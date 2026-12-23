import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { routeFlowWires } from "./flowRoutes";

const node = (id: string, x: number, measured = true): Node => ({ id, position: { x, y: 0 }, data: {}, ...(measured ? { measured: { width: 280, height: 60 } } : {}) });
const edge = (id: string, source: string, target: string, sourceHandle = "next", targetHandle = "in"): Edge => ({ id, source, target, sourceHandle, targetHandle });
const handleOf = (_node: string, handle: string, side: "source" | "target") => {
  if (handle === "next" && side === "source") return { x: 272, y: 22, width: 16, height: 16 };
  if (handle === "in" && side === "target") return { x: -8, y: 22, width: 16, height: 16 };
  return undefined;
};

describe("routeFlowWires", () => {
  it("runs from the source's right pin to the target's left pin", () => {
    const route = routeFlowWires([node("a", 0), node("b", 340)], [edge("e", "a", "b")], handleOf).get("e")!;
    expect(route[0]).toEqual({ x: 288, y: 30 });
    expect(route[route.length - 1]).toEqual({ x: 332, y: 30 });
  });
  it("skips a wire with an unknown handle or a missing node", () => {
    const edges = [edge("h", "a", "b", "nope"), edge("t", "a", "b", "next", "nope"), edge("m", "a", "gone"), edge("s", "gone", "b")];
    expect(routeFlowWires([node("a", 0), node("b", 340)], edges, handleOf).size).toBe(0);
  });
  it("does not treat an unmeasured node as an obstacle", () => {
    const nodes = [node("a", 0), node("b", 680), node("mid", 340, false)];
    const route = routeFlowWires(nodes, [edge("e", "a", "b")], handleOf).get("e")!;
    expect(route.every((p) => p.y === 30)).toBe(true);
    const around = routeFlowWires([...nodes.slice(0, 2), node("mid", 340)], [edge("e", "a", "b")], handleOf).get("e")!;
    expect(around.some((p) => p.y !== 30)).toBe(true);
  });
});
