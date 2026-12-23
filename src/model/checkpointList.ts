/**
 * The Preview split button's menu rows: every checkpoint in every level. Pure.
 */
import type { Facing, Level } from "./types";
import { isCheckpoint } from "../traps/registry";

export interface CheckpointRow {
  levelId: string;
  levelName: string;
  id: string;
  /** Its Name, or "Checkpoint (x, z)" when blank. */
  name: string;
  /** The menu row: "Name (x, z)", or "Checkpoint (x, z)" when the name is blank. */
  label: string;
  x: number;
  z: number;
  facing: Facing;
}

/** Every checkpoint, in level order, then placement order. */
export function listCheckpoints(levels: readonly Level[]): CheckpointRow[] {
  const rows: CheckpointRow[] = [];
  for (const l of levels) {
    for (const o of l.objects) {
      if (!isCheckpoint(o)) continue;
      const n = typeof o.props.name === "string" ? o.props.name.trim() : "";
      const at = `(${o.x}, ${o.z})`;
      rows.push({ levelId: l.id, levelName: l.name, id: o.id, name: n || `Checkpoint ${at}`, label: `${n || "Checkpoint"} ${at}`, x: o.x, z: o.z, facing: o.facing ?? 0 });
    }
  }
  return rows;
}
