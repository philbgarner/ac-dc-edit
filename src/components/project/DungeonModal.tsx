// The Dungeon window: a diagram of the levels and what connects them, and the problems the project check finds.
import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorStore } from "../../model/store";
import type { Level, PlacedObject } from "../../model/types";
import { connectionsOf, connectionText, levelRows, playerStartOf, travelKind, type Connection } from "../../model/dungeonLinks";
import { levelLoot } from "../../model/levelLoot";
import { checkProject, type Problem } from "../../model/projectCheck";
import { isCheckpoint } from "../../traps/registry";
import { objectLabel } from "../../traps/simulate";
import Modal from "../controls/Modal";
import DungeonLoot, { gp } from "./DungeonLoot";
import DungeonMusic, { type MarkedCells } from "./DungeonMusic";
import base from "../../styles/base.module.css";
import styles from "../../styles/level.module.css";

const NODE = { w: 176, h: 156 };
const GAP = { x: 96, y: 72 };
const PAD = 24;
/** How far beside the boxes a line goes around them, and the room that it and its text need there. */
const AROUND = { by: 56, room: 128 };
const PLAN = { w: 144, h: 72 };
/** Levels that nothing connects to the start stand in rows of this many. */
const APART_PER_ROW = 4;

interface Point { x: number; y: number }
interface Placed extends Point { row: number; column: number }

/** Every level's box, and the size of it all. `apartY`: where the levels apart begin. */
function place(rows: string[][], apart: string[], lines: Connection[]) {
  const apartRows = Array.from({ length: Math.ceil(apart.length / APART_PER_ROW) }, (_, i) => apart.slice(i * APART_PER_ROW, (i + 1) * APART_PER_ROW));
  const all = [...rows, ...apartRows];
  const widthOf = (n: number) => n * NODE.w + (n - 1) * GAP.x;
  const width = Math.max(...all.map((r) => widthOf(r.length)));
  const rowOf = new Map(all.flatMap((ids, row) => ids.map((id) => [id, row] as const)));
  const left = PAD + (lines.some((c) => Math.abs(rowOf.get(c.a)! - rowOf.get(c.b)!) > 1) ? AROUND.room : 0);
  const at = new Map<string, Placed>();
  all.forEach((ids, row) => ids.forEach((id, column) => at.set(id, {
    x: left + (width - widthOf(ids.length)) / 2 + column * (NODE.w + GAP.x), y: PAD + row * (NODE.h + GAP.y), row, column,
  })));
  return { at, width: width + 2 * left, middle: left + width / 2, height: 2 * PAD + all.length * (NODE.h + GAP.y) - GAP.y, apartY: apart.length ? PAD + rows.length * (NODE.h + GAP.y) : null };
}

/** Where the line from the middle of a box towards `to` leaves the box. */
function edgeOf(middle: Point, to: Point): Point {
  const [dx, dy] = [to.x - middle.x, to.y - middle.y];
  const t = Math.min(dx ? (NODE.w / 2 + 4) / Math.abs(dx) : Infinity, dy ? (NODE.h / 2 + 4) / Math.abs(dy) : Infinity);
  return { x: middle.x + dx * t, y: middle.y + dy * t };
}

/** The line between two boxes, bent around any that could stand between them, and the point its text goes. */
function lineOf({ at, middle: centre }: ReturnType<typeof place>, c: Connection): { d: string; text: Point } {
  const [a, b] = [at.get(c.a)!, at.get(c.b)!];
  const [from, to] = [a, b].map((p) => ({ x: p.x + NODE.w / 2, y: p.y + NODE.h / 2 }));
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const bend = { ...middle };
  if (a.row === b.row && Math.abs(a.column - b.column) > 1) bend.y += NODE.h + GAP.y;
  if (Math.abs(a.row - b.row) > 1) {
    const between = [...at.values()].filter((p) => (p.row - a.row) * (p.row - b.row) < 0).map((p) => p.x);
    const clear = middle.x < centre ? Math.min(...between) - AROUND.by : Math.max(...between) + NODE.w + AROUND.by;
    // Halfway, the curve is halfway between `middle` and `bend`.
    bend.x = 2 * clear - middle.x;
  }
  const [start, end] = [edgeOf(from, bend), edgeOf(to, bend)];
  return { d: `M${start.x},${start.y} Q${bend.x},${bend.y} ${end.x},${end.y}`, text: { x: (start.x + 2 * bend.x + end.x) / 4, y: (start.y + 2 * bend.y + end.y) / 4 } };
}

const leads = (c: Connection, way: "there" | "back") => c.ways.some((w) => w[way] > 0);

/** The level seen from above, one pixel a cell. `marked`: cells that stand out. */
function Plan({ level, marked }: { level: Level; marked?: MarkedCells["cells"] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, level.width, level.height);
    ctx.fillStyle = "#847e87";
    for (let z = 0; z < level.height; z++) for (let x = 0; x < level.width; x++) if (!level.cells.solid[z * level.width + x]) ctx.fillRect(x, z, 1, 1);
    const mark = (o: PlacedObject, colour: string) => { ctx.fillStyle = colour; ctx.fillRect(o.x, o.z, 1, 1); };
    for (const o of level.objects) {
      if (travelKind(o)) mark(o, "#fbf236");
      else if (isCheckpoint(o)) mark(o, "#5fcde4");
      else if (o.kind === "playerStart") mark(o, "#99e550");
    }
    ctx.fillStyle = "#d77bba";
    for (const c of marked ?? []) ctx.fillRect(c.x, c.z, 1, 1);
  }, [level, marked]);
  const scale = Math.min(PLAN.w / level.width, PLAN.h / level.height);
  return <canvas ref={ref} className={styles.dungeonPlan} width={level.width} height={level.height} style={{ width: level.width * scale, height: level.height * scale }} />;
}

const objectText = (o: PlacedObject) =>
  `${o.kind === "stairs" ? "Stairs" : o.kind === "playerStart" ? "Player start" : objectLabel(o)} (${o.x}, ${o.z})`;

export default function DungeonModal({ store, onClose }: { store: EditorStore; onClose: () => void }) {
  const { project } = store;
  // The window covers the editor, so only its own loot tools change the project while this is open.
  const [edits, setEdits] = useState(0);
  const [marked, setMarked] = useState<MarkedCells | null>(null);
  const { problems, lines, map, startId, worth } = useMemo(() => {
    const startId = playerStartOf(project.levels)?.level.id ?? project.startLevelId;
    const { rows, apart } = levelRows(project.levels, startId);
    const lines = connectionsOf(project.levels);
    return { problems: checkProject(project), lines, map: place(rows, apart, lines), startId, worth: new Map(project.levels.map((l) => [l.id, levelLoot(project, l).total])) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the project is changed in place: `edits` says when
  }, [project, edits]);
  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.length - errors;

  function goTo({ levelId, objectId }: Pick<Problem, "levelId" | "objectId">) {
    if (levelId === null) return;
    onClose();
    if (objectId) store.showObject(levelId, objectId);
    else store.setActiveLevel(levelId);
  }

  const groups = [{ id: null as string | null, name: "Project" }, ...project.levels]
    .map(({ id, name }) => ({ id, name, problems: problems.filter((p) => p.levelId === id) }))
    .filter((g) => g.problems.length);

  return (
    <Modal title="Dungeon" onClose={onClose}>
      <div className={styles.dungeon}>
        <div className={styles.dungeonMap}>
          <div className={styles.dungeonCanvas} style={{ width: map.width, height: map.height }}>
            <svg width={map.width} height={map.height}>
              <defs>
                <marker id="dungeon-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                  <path d="M0,0 L8,4 L0,8 z" fill="#9badb7" />
                </marker>
              </defs>
              {map.apartY !== null && <text className={styles.dungeonApart} x={PAD} y={map.apartY - 10}>Not connected to the start</text>}
              {lines.map((c) => {
                const { d } = lineOf(map, c);
                return (
                  <path
                    key={`${c.a} ${c.b}`} d={d} className={styles.dungeonLine}
                    markerStart={leads(c, "back") ? "url(#dungeon-arrow)" : undefined} markerEnd={leads(c, "there") ? "url(#dungeon-arrow)" : undefined}
                  />
                );
              })}
            </svg>
            {project.levels.map((l) => {
              const { x, y } = map.at.get(l.id)!;
              const own = problems.filter((p) => p.levelId === l.id);
              const bad = own.some((p) => p.severity === "error");
              return (
                <button
                  key={l.id} className={`${styles.dungeonLevel} ${l.id === store.level.id ? styles.dungeonLevelActive : ""}`} title={`Open ${l.name}`}
                  style={{ left: x, top: y, width: NODE.w, height: NODE.h }} onClick={() => goTo({ levelId: l.id })}
                >
                  <span className={styles.roomName}>{l.id === startId ? "★ " : ""}{l.name}</span>
                  <Plan level={l} marked={marked?.levelId === l.id ? marked.cells : undefined} />
                  <span className={base.muted}>{gp(worth.get(l.id)!)} of loot</span>
                  <span className={own.length ? (bad ? styles.dungeonError : base.warn) : base.muted}>
                    {own.length ? `${own.length} to look at` : `${l.width}×${l.height}`}
                  </span>
                </button>
              );
            })}
            {lines.map((c) => {
              const { text } = lineOf(map, c);
              return <span key={`${c.a} ${c.b}`} className={styles.dungeonLabel} style={{ left: text.x, top: text.y }}>{connectionText(c)}</span>;
            })}
          </div>
        </div>
        <div className={styles.dungeonProblems}>
          <DungeonLoot store={store} onEdit={() => setEdits((n) => n + 1)} />
          <DungeonMusic store={store} onMark={setMarked} onGo={(levelId, cell) => { onClose(); store.showCell(levelId, cell); }} />
          <div className={problems.length ? "" : base.muted}>
            {problems.length ? `${errors} problem${errors === 1 ? "" : "s"}, ${warnings} to check` : "Nothing wrong found."}
          </div>
          {groups.map((g) => (
            <div key={g.id ?? "project"}>
              <div className={styles.dungeonGroup}>{g.name}</div>
              {g.problems.map((p, i) => {
                const o = p.objectId ? store.levelById(p.levelId!)?.objects.find((k) => k.id === p.objectId) : undefined;
                const text = <><span className={p.severity === "error" ? styles.dungeonError : base.warn}>{o ? objectText(o) : p.severity === "error" ? "Problem" : "Check"}</span><span>{p.message}</span></>;
                return p.levelId === null
                  ? <div key={i} className={styles.dungeonProblem}>{text}</div>
                  : <button key={i} className={styles.dungeonProblem} title={o ? "Go to it" : "Open the level"} onClick={() => goTo(p)}>{text}</button>;
              })}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
