/** Adding a level to a project, for the editor store and for a project that isn't open yet. Pure apart from ids. */
import type { Level, Project } from "./types";
import type { NewLevelSettings } from "./levelSettings";
import type { GeneratedLevel } from "./roomGraph";
import { createLevel, newId } from "./ops";
import { defaultProps, paramsFor } from "../traps/registry";

/**
 * Append a level to `project`. With `generated` it takes the generated cells, rooms and graph, gets down-stairs, and
 * gets the player start (and `startLevelId`) only when no other level has one; `status` then says what was made.
 */
export function appendLevel(
  project: Project, name: string, width: number, height: number,
  generated?: GeneratedLevel, settings?: Pick<NewLevelSettings, "palette" | "defaultTextures">,
): { level: Level; status: string | null } {
  const l = createLevel(name, width, height, settings);
  let status: string | null = null;
  if (generated) {
    l.cells = generated.cells;
    l.rooms = generated.rooms;
    l.graph = generated.graph;
    const holder = project.levels.find((lv) => lv.objects.some((o) => o.kind === "playerStart"));
    if (generated.startCell && !holder) {
      const { x, z } = generated.startCell;
      l.objects.push({ id: newId("obj"), kind: "playerStart", x, z, facing: generated.startFacing, props: defaultProps(paramsFor("playerStart")) });
      project.startLevelId = l.id;
    }
    if (generated.stairsCell) {
      const { x, z } = generated.stairsCell;
      l.objects.push({ id: newId("obj"), kind: "stairs", x, z, facing: 0, props: defaultProps(paramsFor("stairs")) });
    }
    const rooms = generated.graph.rooms.filter((n) => n.kind === "room").length;
    status = `Generated "${name}": ${rooms} rooms`;
    if (generated.startCell && holder) status += ` (player start not placed: "${holder.name}" has one)`;
    if (!generated.startCell) status += " (no open cells)";
  }
  project.levels.push(l);
  return { level: l, status };
}
