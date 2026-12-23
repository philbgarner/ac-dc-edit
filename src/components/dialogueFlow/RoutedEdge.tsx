/** The dialogue chart's wires: the routed edge, and the line shown while a new wire is dragged. Components only, for fast refresh. */
import { BaseEdge, Position, type ConnectionLineComponentProps, type Edge, type EdgeProps } from "@xyflow/react";
import { pointsToPath, previewPath, type Pt } from "./wireRoute";

/** Draws `data.points`; a straight line until the pins have been measured. */
export function RoutedEdge({ id, sourceX, sourceY, targetX, targetY, markerEnd, style, data }: EdgeProps<Edge<{ points?: Pt[] }>>) {
  const path = data?.points ? pointsToPath(data.points) : `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`;
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />;
}

export function RoutedConnectionLine({ fromX, fromY, toX, toY, fromPosition }: ConnectionLineComponentProps) {
  const pin = { x: fromX, y: fromY }, pointer = { x: toX, y: toY };
  // A drag can also start at an entry pin, on the left of its block: the wire then ends there.
  const pts = fromPosition === Position.Left ? previewPath(pointer, pin) : previewPath(pin, pointer);
  return (
    <g>
      <path d={pointsToPath(pts)} fill="none" stroke="var(--xy-edge-stroke)" strokeWidth={1} />
    </g>
  );
}
