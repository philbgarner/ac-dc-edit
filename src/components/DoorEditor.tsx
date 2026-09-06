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
const DEFAULTS_ID = "__defaults__";

export default function DoorEditor() {
  const { game, renderer, doors, setDoors, atlasConfig } = useData();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState<{ id: string; field: VisualTileField } | null>(null);
  const [defaultFrameTile, setDefaultFrameTile] = useState("");
  const [defaultPaneTile, setDefaultPaneTile] = useState("");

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

  // The renderer's own doorMap cache keys a built mesh by door id, and only
  // disposes an entry when that id is absent from the *next* setDoors() call.
  // Removing and re-adding under the SAME id never produces such a gap (the id
  // is "active" throughout this single refresh cycle), so the stale mesh is
  // never disposed and no new one gets built — the texture change is silently
  // dropped. Using a fresh id forces a real dispose-then-rebuild. Does not call
  // refresh() itself so callers can batch multiple swaps into one sync.
  function swapDoorVisual(door: DoorRecord, patch: Partial<DoorRecord["visual"]>): { oldId: string; newId: string } {
    const visual = { ...door.visual, ...patch };
    const { id: oldId, x, z, yaw, roomId, keyId, locked, open } = door;
    const newId = crypto.randomUUID();
    game!.dungeon.doors.remove(oldId);
    game!.dungeon.doors.add({ id: newId, x, z, yaw, roomId, keyId, locked, open, visual });
    return { oldId, newId };
  }

  function remapExpanded(mappings: { oldId: string; newId: string }[]) {
    setExpanded((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const { oldId, newId } of mappings) {
        if (next.delete(oldId)) {
          next.add(newId);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }

  function updateVisual(door: DoorRecord, patch: Partial<DoorRecord["visual"]>) {
    if (!game) return;
    remapExpanded([swapDoorVisual(door, patch)]);
    refresh();
  }

  function applyDefaultsToAll() {
    if (!game) return;
    const patch: Partial<DoorRecord["visual"]> = {
      ...(defaultFrameTile && { frameTile: defaultFrameTile }),
      ...(defaultPaneTile && { paneTile: defaultPaneTile }),
    };
    if (Object.keys(patch).length === 0) return;
    const snapshot = [...game.dungeon.doors.list];
    remapExpanded(snapshot.map((door) => swapDoorVisual(door, patch)));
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

      {doors.length > 0 && (
        <div style={{ border: "1px solid #1e3050", borderRadius: 4, padding: "4px 6px", display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ color: "#8090c0", fontSize: 10, textTransform: "uppercase", letterSpacing: 1 }}>
            Set default for all doors
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ color: "#506080", fontSize: 10, minWidth: 60 }}>frame tile</span>
            <button style={btnStyle} onClick={() => setPicking({ id: DEFAULTS_ID, field: "frameTile" })}>
              {defaultFrameTile || "(none)"}
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ color: "#506080", fontSize: 10, minWidth: 60 }}>pane tile</span>
            <button style={btnStyle} onClick={() => setPicking({ id: DEFAULTS_ID, field: "paneTile" })}>
              {defaultPaneTile || "(none)"}
            </button>
          </div>
          <button
            style={{ ...btnStyle, alignSelf: "flex-start", opacity: defaultFrameTile || defaultPaneTile ? 1 : 0.5 }}
            disabled={!defaultFrameTile && !defaultPaneTile}
            onClick={applyDefaultsToAll}
          >
            Apply to all {doors.length} door{doors.length !== 1 ? "s" : ""}
          </button>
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
          selected={
            picking.id === DEFAULTS_ID
              ? (picking.field === "frameTile" ? defaultFrameTile : defaultPaneTile)
              : (doors.find((d) => d.id === picking.id)?.visual[picking.field] ?? "")
          }
          onSelect={(name) => {
            if (picking.id === DEFAULTS_ID) {
              if (picking.field === "frameTile") setDefaultFrameTile(name);
              else setDefaultPaneTile(name);
            } else {
              const door = doors.find((d) => d.id === picking.id);
              if (door) updateVisual(door, { [picking.field]: name });
            }
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}
