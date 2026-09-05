import { useState } from "react";
import type { DoorRecord } from "atomic-core";
import type { BspDungeonOutputs } from "atomic-core";
import { useData } from "../DataContext";
import { findOpenDoorCandidates } from "../doorCandidates";
import SpritePickerModal from "./SpritePickerModal";

const inputStyle: React.CSSProperties = {
  background: "#0d1b2a", border: "1px solid #1e3050", borderRadius: 3,
  color: "#e0e8ff", fontSize: 11, padding: "1px 4px",
};

const btnStyle: React.CSSProperties = {
  background: "none", border: "1px solid #304060", borderRadius: 3,
  color: "#8090c0", cursor: "pointer", fontSize: 11,
  padding: "1px 5px", lineHeight: 1.4,
};

type VisualTileField = "frameTile" | "paneTile";

export default function DoorEditor() {
  const { game, renderer, doors, setDoors, atlasConfig } = useData();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState<{ id: string; field: VisualTileField } | null>(null);

  const outputs = game?.dungeon.outputs as BspDungeonOutputs | null | undefined;

  function refresh() {
    if (!game) return;
    const list = [...game.dungeon.doors.list];
    setDoors(list);
    renderer?.setDoors(list);
  }

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addDoorAt(x: number, z: number, yaw: number, roomId: number) {
    if (!game) return;
    const defaultTile = atlasConfig?.wallTile || "";
    game.dungeon.doors.add({
      id: crypto.randomUUID(),
      x, z, yaw, roomId,
      keyId: -1,
      locked: false,
      visual: { frameTile: defaultTile, paneTile: defaultTile },
    });
    refresh();
    setExpanded((prev) => new Set([...prev, x + "," + z]));
  }

  function removeDoor(id: string) {
    game?.dungeon.doors.remove(id);
    refresh();
  }

  function updateVisual(door: DoorRecord, patch: Partial<DoorRecord["visual"]>) {
    door.visual = { ...door.visual, ...patch };
    refresh();
  }

  function updateKeyId(door: DoorRecord, keyId: number) {
    door.keyId = keyId;
    refresh();
  }

  const occupied = new Set(doors.map((d) => `${d.x},${d.z}`));
  const candidates = outputs
    ? findOpenDoorCandidates(outputs).filter((c) => !occupied.has(`${c.x},${c.z}`))
    : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {!outputs && (
        <div style={{ color: "#7080b0", fontStyle: "italic", fontSize: 12 }}>
          Generate a dungeon first to place doors.
        </div>
      )}

      {doors.map((d) => {
        // Doors are keyed by id in the map file but rows here need a stable
        // React key even across the array-copy churn from refresh()'s [...list].
        const rowKey = d.id;
        const isExpanded = expanded.has(rowKey);
        return (
          <div key={rowKey} style={{ border: "1px solid #1e3050", borderRadius: 4, padding: "4px 6px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                onClick={() => toggleExpand(rowKey)}
                style={{ ...btnStyle, fontSize: 10, padding: "1px 4px", minWidth: 16 }}
              >
                {isExpanded ? "▾" : "▸"}
              </button>
              <span style={{ color: "#c8d0f8", fontSize: 11, flex: 1 }}>
                ({d.x}, {d.z}) {d.locked ? "locked" : d.open ? "open" : "closed"}
              </span>
              <button
                onClick={() => { game?.dungeon.doors.toggle(d.id); refresh(); }}
                title={d.locked ? "Locked — unlock first" : d.open ? "Close" : "Open"}
                style={btnStyle}
              >
                {d.open ? "close" : "open"}
              </button>
              <button
                onClick={() => {
                  if (d.locked) game?.dungeon.doors.unlock(d.id);
                  else game?.dungeon.doors.lock(d.id);
                  refresh();
                }}
                style={btnStyle}
              >
                {d.locked ? "unlock" : "lock"}
              </button>
              <button onClick={() => removeDoor(d.id)} style={{ ...btnStyle, color: "#905050" }}>×</button>
            </div>

            {isExpanded && (
              <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "#506080", fontSize: 10, minWidth: 60 }}>frame tile</span>
                  <button style={btnStyle} onClick={() => setPicking({ id: d.id, field: "frameTile" })}>
                    {d.visual.frameTile || "(none)"}
                  </button>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "#506080", fontSize: 10, minWidth: 60 }}>pane tile</span>
                  <button style={btnStyle} onClick={() => setPicking({ id: d.id, field: "paneTile" })}>
                    {d.visual.paneTile || "(none)"}
                  </button>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "#506080", fontSize: 10, minWidth: 60 }}>key id</span>
                  <input
                    type="number"
                    value={d.keyId}
                    onChange={(e) => updateKeyId(d, Number(e.target.value))}
                    style={{ ...inputStyle, width: 56 }}
                  />
                  <span style={{ color: "#506080", fontSize: 10 }}>(-1 = not key-lockable)</span>
                </div>
                <div style={{ color: "#304060", fontSize: 10 }}>room: {d.roomId} · id: {d.id}</div>
              </div>
            )}
          </div>
        );
      })}

      {candidates.length > 0 && (
        <>
          <div style={{ color: "#506080", fontSize: 10, marginTop: 4 }}>
            {candidates.length} open candidate location{candidates.length !== 1 ? "s" : ""} (corridor↔room openings)
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 140, overflowY: "auto" }}>
            {candidates.map((c) => (
              <button
                key={`${c.x},${c.z}`}
                onClick={() => addDoorAt(c.x, c.z, c.yaw, c.roomId)}
                style={{ ...btnStyle, textAlign: "left" }}
              >
                + door at ({c.x}, {c.z}) → room {c.roomId}
              </button>
            ))}
          </div>
        </>
      )}

      {doors.length > 0 && (
        <div style={{ color: "#506080", fontSize: 10 }}>
          {doors.length} door{doors.length !== 1 ? "s" : ""}
        </div>
      )}

      {picking && (
        <SpritePickerModal
          selected={doors.find((d) => d.id === picking.id)?.visual[picking.field] ?? ""}
          onSelect={(name) => {
            const door = doors.find((d) => d.id === picking.id);
            if (door) updateVisual(door, { [picking.field]: name });
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}
