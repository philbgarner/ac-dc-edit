// The Dungeon window's Music overlaps section: which music areas the party can be in at once, to hear them together.
import { useEffect, useMemo, useRef, useState } from "react";
import { mixHints } from "../../audio/mixHints";
import { levelCue, levelPiece, levelStems, stemSounds, type MusicCue } from "../../model/music";
import { musicOverlaps, type MusicOverlap } from "../../model/musicOverlaps";
import { playerStartOf } from "../../model/dungeonLinks";
import { reachOf } from "../../model/projectCheck";
import type { EditorStore } from "../../model/store";
import type { CellRef, Level } from "../../model/types";
import { createSketcher } from "../audio/soundSketches";
import { useMusicPreview } from "../audio/useMusicPreview";
import { Select } from "../controls/Select";
import base from "../../styles/base.module.css";
import styles from "../../styles/level.module.css";

export interface MarkedCells { levelId: string; cells: readonly CellRef[] }

/** `piece`: what the level plays of the `whole` one. */
interface Found { level: Level; whole: MusicCue; stems: string[] | null; piece: MusicCue; overlaps: MusicOverlap[] }

const keyOf = (levelId: string, o: MusicOverlap) => JSON.stringify([levelId, o.areas]);
const labelOf = (o: MusicOverlap) => (o.areas.length > 1 ? `Areas ${o.areas.join(" + ")}` : `Area ${o.areas[0]} + battle`);

/** The names of the rooms these cells are in, the first few. */
function whereOf(level: Level, cells: readonly CellRef[]): string {
  const names = [...new Set(cells.map((c) => level.rooms[level.cells.roomId[c.z * level.width + c.x]]?.name ?? "outside the rooms"))];
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
}

export default function DungeonMusic({ store, onMark, onGo }: {
  store: EditorStore;
  /** Show these cells on the level's plan; null = no longer. */
  onMark: (marked: MarkedCells | null) => void;
  onGo: (levelId: string, cell: CellRef) => void;
}) {
  const { project } = store;
  const found = useMemo((): Found[] => {
    // Without a player start there is no telling where the party can get to.
    const reach = playerStartOf(project.levels) ? reachOf(project.levels) : null;
    return project.levels.flatMap((level) => {
      const piece = levelCue(project.music, level), whole = levelPiece(project.music, level);
      if (!piece || !whole) return [];
      const overlaps = musicOverlaps(level, piece, ({ x, z }) => (reach?.level(level.id) ? reach.cell(level.id, x, z) : !level.cells.solid[z * level.width + x]));
      return overlaps.length ? [{ level, whole, stems: levelStems(project.music, level), piece, overlaps }] : [];
    });
  }, [project]);
  const [chosen, setChosen] = useState(store.level.id);
  const shown = found.find((f) => f.level.id === chosen) ?? found[0];
  const [playing, listen] = useMusicPreview(store);
  const [heard, setHeard] = useState<string | null>(null);
  const [hints, setHints] = useState<ReadonlyMap<string, string[]>>(new Map());
  const sketcher = useRef<ReturnType<typeof createSketcher> | null>(null);

  // The hints come in one by one, when they are ready.
  useEffect(() => {
    if (!shown) return;
    let over = false;
    const { level, piece, overlaps } = shown;
    void (async () => {
      sketcher.current ??= createSketcher(store);
      const sketches = await sketcher.current(stemSounds(piece), () => over);
      for (const o of overlaps) {
        await new Promise((done) => setTimeout(done, 0)); // let the window go on
        if (over) return;
        const found = mixHints(piece, o.areas, o.battle, sketches);
        if (found.length) setHints((old) => new Map(old).set(keyOf(level.id, o), found));
      }
    })();
    return () => { over = true; };
  }, [store, shown]);

  if (!shown) return null;
  const { level, whole, stems, piece, overlaps } = shown;
  return (
    <div className={styles.dungeonLoot}>
      <div className={styles.dungeonGroup}>Music overlaps</div>
      <div className={base.muted}>Where the party hears several layers at once. Point at one to see it on the plan.</div>
      {found.length > 1 && (
        <Select
          className={base.grow} value={level.id} onChange={(id) => { setChosen(id); setHeard(null); listen(null); }}
          options={found.map((f) => ({ value: f.level.id, label: f.level.name }))}
        />
      )}
      {overlaps.map((o) => {
        const key = keyOf(level.id, o);
        const on = heard === key && playing !== null;
        const warnings = hints.get(key);
        const play = (battle: boolean) => { setHeard(key); listen({ piece: whole, stems, areas: o.areas, battle }); };
        return (
          <div key={key} className={styles.dungeonOverlap} onMouseEnter={() => onMark({ levelId: level.id, cells: o.cells })} onMouseLeave={() => onMark(null)}>
            <button className={styles.dungeonProblem} title="Go to it" onClick={() => onGo(level.id, o.cells[Math.floor(o.cells.length / 2)])}>
              <span>{labelOf(o)}</span>
              <span className={base.muted}>{o.cells.length} cell{o.cells.length === 1 ? "" : "s"}: {whereOf(level, o.cells)}</span>
            </button>
            {warnings && <span className={`${base.warn} ${styles.dungeonHint}`} role="img" aria-label={warnings.join(" ")} title={warnings.join("\n\n")}>⚠</span>}
            {o.battle && o.areas.length > 1 && (
              <button disabled={!on} aria-pressed={on && playing.battle} className={on && playing.battle ? base.active : ""} title="Hear it in a fight" onClick={() => on && play(!playing.battle)}>Battle</button>
            )}
            <button className={on ? base.active : ""} title={`Hear "${piece.cue.name}" as it sounds there`} onClick={() => (on ? listen(null) : play(o.areas.length === 1))}>{on ? "Stop" : "Listen"}</button>
          </div>
        );
      })}
    </div>
  );
}
