import { useState } from "react";
import type { EditorStore } from "../../model/store";
import { ROOM_TYPES, type RoomType } from "../../model/types";
import { levelCue, musicAreaOptions, musicOf } from "../../model/music";
import { roomCells } from "../../model/ops";
import { graphNote } from "../../model/roomGraph";
import { levelPalette, PAL } from "../../palette";
import { Checkbox } from "../controls/Checkbox";
import { TextInput } from "../controls/Inputs";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { Panel, Row } from "../controls/Panel";
import { Select } from "../controls/Select";
import base from "../../styles/base.module.css";
import styles from "../../styles/level.module.css";

const TYPE_OPTIONS = ROOM_TYPES.map((t) => ({ value: t, label: t }));

/** The level's rooms, one line each; ⋯ opens a room's name, type and other actions under it. */
export default function RoomsPanel({ store }: { store: EditorStore }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const level = store.level;
  const rooms = Object.values(level.rooms);
  const palette = levelPalette(level);
  const piece = levelCue(store.project.music, level);
  const counts = new Map<number, number>();
  const { roomId, solid } = level.cells;
  for (let i = 0; i < roomId.length; i++) if (roomId[i] && !solid[i]) counts.set(roomId[i], (counts.get(roomId[i]) ?? 0) + 1);

  // Room ids repeat between levels, so the level is part of the key.
  const keyOf = (id: number) => `${level.id}:${id}`;
  const toggle = (key: string) => setOpen((old) => {
    const next = new Set(old);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  return (
    <Panel title="Rooms" extra={<button title="Add a room" onClick={() => store.newRoom()}>+ Room</button>}>
      {rooms.length === 0 && <div className={base.muted}>No rooms yet. Pick a room on the brush (Map tab) to paint room ids.</div>}
      {rooms.length > 0 && (
        <div className={`${base.list} ${styles.roomList}`}>
          {rooms.map((r) => {
            const key = keyOf(r.id);
            const expanded = open.has(key);
            return (
              <div key={key} className={styles.roomEntry} style={{ borderBottom: `1px solid ${PAL.uiBorder}` }}>
                <div className={base.row}>
                  <PaletteColorPicker
                    compact value={r.color} palette={palette} title="Colour"
                    onChange={(h) => h !== undefined && store.editRooms("room colour", (rs) => { rs[r.id].color = h; })}
                  />
                  <span className={base.muted}>{r.id}</span>
                  <span className={styles.roomName} title={r.name}>{r.name}</span>
                  <button title="Paint with this room" onClick={() => store.updateBrush({ room: { enabled: true, value: r.id } })}>Paint</button>
                  <button title={expanded ? "Hide this room's details" : "Name, type, music, cells and delete"} aria-label={`Details of ${r.name || `room ${r.id}`}`} aria-expanded={expanded} className={expanded ? base.active : ""} onClick={() => toggle(key)}>⋯</button>
                </div>
                {expanded && (
                  <div className={styles.roomDetails}>
                    <div className={base.row} title="The room's name">
                      <TextInput value={r.name} onChange={(v) => store.editRooms("rename room", (rs) => { rs[r.id].name = v; })} />
                    </div>
                    <div className={base.row}>
                      <Select<RoomType>
                        value={r.type} className={base.grow} title="Room type: sets what Furnish puts in the room" options={TYPE_OPTIONS}
                        onChange={(type) => store.editRooms("room type", (rs) => { rs[r.id].type = type; })}
                      />
                      <span className={base.muted}>{counts.get(r.id) ?? 0} cells</span>
                    </div>
                    <Row label="Music" title="The music area this room is, in the level's piece: it plays while the party is in the room">
                      <Select
                        className={base.grow} value={musicOf(r.music)} options={musicAreaOptions(piece, musicOf(r.music))}
                        onChange={(name) => store.editRooms("room music", (rs) => { if (name) rs[r.id].music = name; else delete rs[r.id].music; })}
                      />
                    </Row>
                    <div className={base.row}>
                      <button
                        className={base.grow} disabled={!store.selection.length}
                        title={store.selection.length ? "Give the selected open cells to this room; it keeps the cells it has" : "Select cells on the map first (Marquee or Lasso)"}
                        onClick={() => store.setSelectionToRoom(r.id)}
                      >
                        Set current selection to room
                      </button>
                    </div>
                    <div className={base.row}>
                      <button title="Select this room's cells" onClick={() => { store.setSelection(roomCells(level, r.id)); store.setTool("marquee"); }}>Select</button>
                      <span className={base.grow} />
                      {/* Clears the room's cells and prunes it from the generated room graph, as one undo step. */}
                      <button title="Delete room (cells become null room)" onClick={() => store.removeRoom(r.id)}>Delete room</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <Checkbox title="Tint floors by room colour (G)" checked={store.showRooms} onChange={(on) => { store.showRooms = on; store.changed(); }} label="Tint rooms on the map (G)" />
      {level.graph && (
        <div
          className={base.muted}
          title="This level was generated; its room graph is exported for the game. Painting doesn't change it; deleting a room removes it from the graph."
        >
          {graphNote(level.graph)}
        </div>
      )}
    </Panel>
  );
}
