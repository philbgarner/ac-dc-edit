import { useEffect, useRef, useState } from "react";
import Modal from "./Modal";
import PixelCanvas from "./PixelCanvas";
import { useData } from "../DataContext";
import type { AtlasEntry } from "../DataContext";
import { bakeAtlasConfig, type TileRoleAssignments } from "../atlasApply";
import { compositeAtlasDraft } from "../pixelEditor/compositeAtlas";
import { loadImage, scanPaletteImage } from "../pixelEditor/palette";
import type {
  AtlasDraft,
  AttributeType,
  PixelTool,
  TileAttribute,
  TileDraft,
} from "../pixelEditor/types";
import {
  loadAtlasDrafts,
  saveAtlasDraft,
  type StoredAtlasDraft,
  type StoredTileDraft,
} from "../persistence";

interface Props {
  onClose: () => void;
}

const TOOLS: { id: PixelTool; label: string; title: string }[] = [
  { id: "brush", label: "✏", title: "Paint" },
  { id: "eraser", label: "▱", title: "Eraser" },
  { id: "marquee", label: "▭", title: "Rectangle fill" },
  { id: "floodFill", label: "◍", title: "Flood fill" },
];

const ATTRIBUTE_TYPES: AttributeType[] = ["string", "number", "boolean"];

const ROLE_SLOTS: { key: keyof TileRoleAssignments; label: string }[] = [
  { key: "floorTile", label: "Floor" },
  { key: "wallTile", label: "Wall" },
  { key: "ceilTile", label: "Ceiling" },
  { key: "floorSkirtTile", label: "Floor Skirt" },
  { key: "ceilSkirtTile", label: "Ceil Skirt" },
];

const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8 };
const label: React.CSSProperties = { color: "#8090c0", fontSize: 11, minWidth: 46, flexShrink: 0 };
const sectionLabel: React.CSSProperties = {
  color: "#8090c0",
  fontSize: 11,
  textTransform: "uppercase",
  letterSpacing: 1,
};
const inputStyle: React.CSSProperties = {
  background: "#0d1428",
  border: "1px solid #1e2a50",
  borderRadius: 3,
  color: "#c8d0f8",
  padding: "3px 6px",
  fontSize: 12,
  fontFamily: "monospace",
};
const btn: React.CSSProperties = {
  background: "#1a2040",
  border: "1px solid #304080",
  borderRadius: 3,
  color: "#c8d0f8",
  padding: "3px 10px",
  cursor: "pointer",
  fontSize: 12,
};
const iconBtn: React.CSSProperties = {
  background: "none",
  border: "none",
  color: "#8090c0",
  cursor: "pointer",
  fontSize: 14,
  padding: "0 4px",
  lineHeight: 1,
};
const divider: React.CSSProperties = { border: "none", borderTop: "1px solid #1e2a50", margin: 0 };

function createBlankCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))));
  });
}

async function rehydrateTile(stored: StoredTileDraft): Promise<TileDraft> {
  const canvas = createBlankCanvas(stored.width, stored.height);
  const ctx = canvas.getContext("2d")!;
  const bitmap = await createImageBitmap(stored.pngBlob);
  ctx.drawImage(bitmap, 0, 0);
  return {
    id: stored.id,
    name: stored.name,
    width: stored.width,
    height: stored.height,
    canvas,
    attributes: stored.attributes,
  };
}

function TileThumbnail({ tile }: { tile: TileDraft }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(tile.canvas, 0, 0, tile.width, tile.height, 0, 0, c.width, c.height);
  }, [tile]);
  return (
    <canvas
      ref={ref}
      width={32}
      height={32}
      style={{ imageRendering: "pixelated", background: "#1a1a1a", borderRadius: 2, flexShrink: 0 }}
    />
  );
}

export default function AtlasEditorModal({ onClose }: Props) {
  const { atlasEntries, setAtlasEntries, atlasConfig, setAtlasConfig } = useData();

  const [draft, setDraft] = useState<AtlasDraft | null>(null);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<PixelTool>("brush");
  const [activeColor, setActiveColor] = useState("#ffffff");
  const [secondaryColor, setSecondaryColor] = useState("#000000");
  const [newTileName, setNewTileName] = useState("");
  const [newTileWidth, setNewTileWidth] = useState(16);
  const [newTileHeight, setNewTileHeight] = useState(16);
  const [tileError, setTileError] = useState<string | null>(null);
  const [applyState, setApplyState] = useState<"idle" | "loading" | "error">("idle");
  const [roles, setRoles] = useState<TileRoleAssignments>(() => ({
    floorTile: atlasConfig?.floorTile ?? "",
    wallTile: atlasConfig?.wallTile ?? "",
    ceilTile: atlasConfig?.ceilTile ?? "",
    floorSkirtTile: atlasConfig?.floorSkirtTile ?? "",
    ceilSkirtTile: atlasConfig?.ceilSkirtTile ?? "",
  }));

  const loadedRef = useRef(false);
  const draftRef = useRef<AtlasDraft | null>(null);
  const atlasEntriesRef = useRef(atlasEntries);
  const paletteInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    atlasEntriesRef.current = atlasEntries;
  }, [atlasEntries]);

  // Load a previously saved draft, or start a fresh blank one.
  useEffect(() => {
    (async () => {
      try {
        const stored = await loadAtlasDrafts();
        if (stored.length > 0) {
          const s = stored[0];
          const tiles = await Promise.all(s.tiles.map(rehydrateTile));
          setDraft({ id: s.id, name: s.name, tiles, palette: s.palette });
          setSelectedTileId(tiles[0]?.id ?? null);
        } else {
          setDraft({ id: crypto.randomUUID(), name: "custom-atlas", tiles: [], palette: [] });
        }
      } catch (e) {
        console.error("Failed to load atlas drafts, starting a fresh one:", e);
        setDraft({ id: crypto.randomUUID(), name: "custom-atlas", tiles: [], palette: [] });
      } finally {
        loadedRef.current = true;
      }
    })();
  }, []);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  function buildEntry(d: AtlasDraft): Promise<AtlasEntry> {
    const { canvas, json } = compositeAtlasDraft(d);
    return canvasToBlob(canvas).then((pngBlob) => ({
      id: d.id,
      pngName: `${d.name}.png`,
      jsonName: `${d.name}.json`,
      objectUrl: URL.createObjectURL(pngBlob),
      pngBlob,
      json,
      spriteNames: Object.keys(json.frames),
    }));
  }

  function mergeEntry(list: AtlasEntry[], entry: AtlasEntry): AtlasEntry[] {
    const existing = list.find((e) => e.id === entry.id);
    if (existing) URL.revokeObjectURL(existing.objectUrl);
    return existing ? list.map((e) => (e.id === entry.id ? entry : e)) : [...list, entry];
  }

  async function runSyncOnce(d: AtlasDraft): Promise<AtlasEntry[]> {
    const entry = await buildEntry(d);
    const merged = mergeEntry(atlasEntriesRef.current, entry);
    atlasEntriesRef.current = merged;
    setAtlasEntries(merged);

    const storedTiles: StoredTileDraft[] = await Promise.all(
      d.tiles.map(async (t) => ({
        id: t.id,
        name: t.name,
        width: t.width,
        height: t.height,
        pngBlob: await canvasToBlob(t.canvas),
        attributes: t.attributes,
      })),
    );
    const stored: StoredAtlasDraft = { id: d.id, name: d.name, tiles: storedTiles, palette: d.palette };
    await saveAtlasDraft(stored);
    return merged;
  }

  // Serializes sync calls so overlapping debounced/manual triggers can't race and let a
  // stale write clobber a newer one — a later request coalesces onto the in-flight run
  // instead of starting a concurrent one.
  const syncInFlightRef = useRef<Promise<AtlasEntry[]> | null>(null);
  const syncQueuedRef = useRef<AtlasDraft | null>(null);

  function syncDraft(d: AtlasDraft): Promise<AtlasEntry[]> {
    if (syncInFlightRef.current) {
      syncQueuedRef.current = d;
      return syncInFlightRef.current;
    }
    const promise = (async () => {
      let current = d;
      let result: AtlasEntry[] = atlasEntriesRef.current;
      try {
        for (;;) {
          result = await runSyncOnce(current);
          if (syncQueuedRef.current) {
            current = syncQueuedRef.current;
            syncQueuedRef.current = null;
            continue;
          }
          break;
        }
      } catch (e) {
        console.error("Failed to sync atlas draft:", e);
      }
      syncInFlightRef.current = null;
      return result;
    })();
    syncInFlightRef.current = promise;
    return promise;
  }

  // Debounced auto-sync: keeps atlasEntries + IndexedDB up to date as the draft changes.
  useEffect(() => {
    if (!draft || !loadedRef.current || draft.tiles.length === 0) return;
    const timeout = setTimeout(() => {
      void syncDraft(draft);
    }, 250);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  // Flush the latest state on unmount so a debounce window can't drop the last edit.
  useEffect(() => {
    return () => {
      if (draftRef.current && draftRef.current.tiles.length > 0) void syncDraft(draftRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedTile = draft?.tiles.find((t) => t.id === selectedTileId) ?? null;

  function updateSelectedTile(patch: Partial<Pick<TileDraft, "name" | "attributes">>) {
    if (!draft || !selectedTileId) return;
    setDraft({
      ...draft,
      tiles: draft.tiles.map((t) => (t.id === selectedTileId ? { ...t, ...patch } : t)),
    });
  }

  function handleAddTile() {
    if (!draft) return;
    const name = newTileName.trim();
    if (!name) {
      setTileError("Tile name is required");
      return;
    }
    if (draft.tiles.some((t) => t.name === name)) {
      setTileError("A tile with this name already exists in this atlas");
      return;
    }
    const width = Math.max(1, Math.min(512, Math.round(newTileWidth) || 16));
    const height = Math.max(1, Math.min(512, Math.round(newTileHeight) || 16));
    const tile: TileDraft = {
      id: crypto.randomUUID(),
      name,
      width,
      height,
      canvas: createBlankCanvas(width, height),
      attributes: [],
    };
    setDraft({ ...draft, tiles: [...draft.tiles, tile] });
    setSelectedTileId(tile.id);
    setNewTileName("");
    setTileError(null);
  }

  function handleDeleteTile(id: string) {
    if (!draft) return;
    const tiles = draft.tiles.filter((t) => t.id !== id);
    setDraft({ ...draft, tiles });
    if (selectedTileId === id) setSelectedTileId(tiles[0]?.id ?? null);
  }

  function toggleRole(slot: keyof TileRoleAssignments) {
    if (!selectedTile) return;
    setRoles((r) => ({
      ...r,
      [slot]: r[slot] === selectedTile.name ? "" : selectedTile.name,
    }));
  }

  function handleResizeTile(width: number, height: number) {
    if (!draft || !selectedTile) return;
    const w = Math.max(1, Math.min(512, Math.round(width) || selectedTile.width));
    const h = Math.max(1, Math.min(512, Math.round(height) || selectedTile.height));
    if (w === selectedTile.width && h === selectedTile.height) return;
    const canvas = createBlankCanvas(w, h);
    canvas.getContext("2d")!.drawImage(selectedTile.canvas, 0, 0);
    setDraft({
      ...draft,
      tiles: draft.tiles.map((t) =>
        t.id === selectedTile.id ? { ...t, width: w, height: h, canvas } : t,
      ),
    });
  }

  function handleCanvasChange() {
    if (!draft || !selectedTileId) return;
    setDraft({
      ...draft,
      tiles: draft.tiles.map((t) => (t.id === selectedTileId ? { ...t } : t)),
    });
  }

  function addAttribute() {
    if (!selectedTile) return;
    updateSelectedTile({
      attributes: [...selectedTile.attributes, { key: "", type: "string", value: "" }],
    });
  }

  function updateAttribute(index: number, patch: Partial<TileAttribute>) {
    if (!selectedTile) return;
    updateSelectedTile({
      attributes: selectedTile.attributes.map((a, i) => (i === index ? { ...a, ...patch } : a)),
    });
  }

  function removeAttribute(index: number) {
    if (!selectedTile) return;
    updateSelectedTile({ attributes: selectedTile.attributes.filter((_, i) => i !== index) });
  }

  async function handlePaletteFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !draft) return;
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      const colors = scanPaletteImage(img);
      setDraft({ ...draft, palette: colors });
    } finally {
      URL.revokeObjectURL(url);
      if (paletteInputRef.current) paletteInputRef.current.value = "";
    }
  }

  async function handleApplyActivate() {
    if (!draft || draft.tiles.length === 0) return;
    setApplyState("loading");
    try {
      const merged = await syncDraft(draft);
      const config = await bakeAtlasConfig(merged, roles);
      setAtlasConfig(config);
      setApplyState("idle");
    } catch (e) {
      console.error("Failed to apply atlas:", e);
      setApplyState("error");
    }
  }

  const externalSpriteNames = new Set(
    atlasEntries.filter((e) => e.id !== draft?.id).flatMap((e) => e.spriteNames),
  );
  const nameCollision = newTileName.trim() && externalSpriteNames.has(newTileName.trim());

  return (
    <Modal
      title="Atlas Editor"
      onClose={onClose}
      style={{ minWidth: 960, maxWidth: "95vw", maxHeight: "88vh", overflow: "hidden", gap: 0 }}
    >
      {!draft ? (
        <span style={{ color: "#8090c0" }}>Loading…</span>
      ) : (
        <div style={{ display: "flex", flex: 1, overflow: "hidden", minHeight: "60vh", gap: 0 }}>
          {/* Left: atlas name + tile list */}
          <div
            style={{
              flex: "0 0 220px",
              overflowY: "auto",
              padding: "0 16px 0 0",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              borderRight: "1px solid #1e2a50",
            }}
          >
            <div style={row}>
              <span style={label}>Atlas</span>
              <input
                style={{ ...inputStyle, flex: 1 }}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <hr style={divider} />
            <span style={sectionLabel}>Tiles</span>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {draft.tiles.map((t) => (
                <div
                  key={t.id}
                  onClick={() => setSelectedTileId(t.id)}
                  style={{
                    ...row,
                    cursor: "pointer",
                    padding: "4px 6px",
                    borderRadius: 3,
                    background: t.id === selectedTileId ? "#1a2a50" : "#111828",
                  }}
                >
                  <TileThumbnail tile={t} />
                  <span
                    style={{
                      flex: 1,
                      fontSize: 12,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {t.name}
                  </span>
                  <span style={{ color: "#506080", fontSize: 10 }}>
                    {t.width}×{t.height}
                  </span>
                  <button
                    style={iconBtn}
                    title="Delete tile"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteTile(t.id);
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
              {draft.tiles.length === 0 && (
                <span style={{ color: "#506080", fontSize: 12 }}>No tiles yet.</span>
              )}
            </div>
            <hr style={divider} />
            <span style={sectionLabel}>New tile</span>
            <input
              style={inputStyle}
              placeholder="name"
              value={newTileName}
              onChange={(e) => setNewTileName(e.target.value)}
            />
            <div style={row}>
              <input
                style={{ ...inputStyle, width: 60 }}
                type="number"
                min={1}
                max={512}
                value={newTileWidth}
                onChange={(e) => setNewTileWidth(Number(e.target.value))}
              />
              <span style={{ color: "#6070a0" }}>×</span>
              <input
                style={{ ...inputStyle, width: 60 }}
                type="number"
                min={1}
                max={512}
                value={newTileHeight}
                onChange={(e) => setNewTileHeight(Number(e.target.value))}
              />
            </div>
            {nameCollision && (
              <span style={{ color: "#e0a050", fontSize: 11 }}>
                Another atlas already has a tile named this — it will take precedence.
              </span>
            )}
            {tileError && <span style={{ color: "#e05050", fontSize: 11 }}>{tileError}</span>}
            <button style={{ ...btn, alignSelf: "flex-start" }} onClick={handleAddTile}>
              + New Tile
            </button>
          </div>

          {/* Center: pixel canvas + tools */}
          <div
            style={{
              flex: 1,
              overflow: "auto",
              padding: "0 16px",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              alignItems: "center",
            }}
          >
            {selectedTile ? (
              <>
                <div style={{ ...row, alignSelf: "stretch" }}>
                  <input
                    style={{ ...inputStyle, flex: 1 }}
                    value={selectedTile.name}
                    onChange={(e) => updateSelectedTile({ name: e.target.value })}
                  />
                  <input
                    style={{ ...inputStyle, width: 56 }}
                    type="number"
                    min={1}
                    max={512}
                    value={selectedTile.width}
                    onChange={(e) => handleResizeTile(Number(e.target.value), selectedTile.height)}
                  />
                  <span style={{ color: "#6070a0" }}>×</span>
                  <input
                    style={{ ...inputStyle, width: 56 }}
                    type="number"
                    min={1}
                    max={512}
                    value={selectedTile.height}
                    onChange={(e) => handleResizeTile(selectedTile.width, Number(e.target.value))}
                  />
                </div>

                <div style={{ ...row, alignSelf: "stretch", flexWrap: "wrap" }}>
                  <span style={{ ...label, minWidth: 46 }}>Use as</span>
                  {ROLE_SLOTS.map((slot) => {
                    const active = roles[slot.key] === selectedTile.name;
                    return (
                      <button
                        key={slot.key}
                        onClick={() => toggleRole(slot.key)}
                        style={{
                          ...btn,
                          fontSize: 11,
                          padding: "2px 8px",
                          borderColor: active ? "#4080ff" : "#304080",
                          background: active ? "#1a3080" : "#1a2040",
                        }}
                      >
                        {slot.label}
                      </button>
                    );
                  })}
                </div>

                <div style={{ ...row, alignSelf: "stretch" }}>
                  {TOOLS.map((tool) => (
                    <button
                      key={tool.id}
                      title={tool.title}
                      onClick={() => setActiveTool(tool.id)}
                      style={{
                        ...btn,
                        fontSize: 16,
                        borderColor: activeTool === tool.id ? "#4080ff" : "#304080",
                        background: activeTool === tool.id ? "#1a3080" : "#1a2040",
                      }}
                    >
                      {tool.label}
                    </button>
                  ))}
                  <input
                    type="color"
                    value={activeColor}
                    onChange={(e) => setActiveColor(e.target.value)}
                    title="Left-click color"
                    style={{ width: 32, height: 28, border: "none", background: "none", cursor: "pointer" }}
                  />
                  <input
                    type="color"
                    value={secondaryColor}
                    onChange={(e) => setSecondaryColor(e.target.value)}
                    title="Right-click color (pencil tool)"
                    style={{ width: 32, height: 28, border: "none", background: "none", cursor: "pointer" }}
                  />
                </div>

                <div
                  style={{
                    border: "1px solid #1e2a50",
                    borderRadius: 4,
                    padding: 8,
                    background: "#0a0e1a",
                  }}
                >
                  <PixelCanvas
                    tile={selectedTile}
                    tool={activeTool}
                    color={activeColor}
                    secondaryColor={secondaryColor}
                    onChange={handleCanvasChange}
                  />
                </div>
              </>
            ) : (
              <span style={{ color: "#506080" }}>Select or create a tile to start painting.</span>
            )}
          </div>

          {/* Right: attributes + palette */}
          <div
            style={{
              flex: "0 0 260px",
              overflowY: "auto",
              padding: "0 0 0 16px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              borderLeft: "1px solid #1e2a50",
            }}
          >
            <span style={sectionLabel}>Palette</span>
            <div style={row}>
              <button style={btn} onClick={() => paletteInputRef.current?.click()}>
                Import PNG…
              </button>
              <input
                ref={paletteInputRef}
                type="file"
                accept="image/png"
                style={{ display: "none" }}
                onChange={handlePaletteFile}
              />
            </div>
            {draft.palette.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {draft.palette.map((hex) => (
                  <div
                    key={hex}
                    title={`${hex} (left: primary, right: secondary)`}
                    onClick={() => setActiveColor(hex)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setSecondaryColor(hex);
                    }}
                    style={{
                      width: 20,
                      height: 20,
                      background: hex,
                      borderRadius: 2,
                      cursor: "pointer",
                      outline:
                        hex === activeColor
                          ? "2px solid #4080ff"
                          : hex === secondaryColor
                            ? "2px solid #e0a050"
                            : "1px solid #1e2a50",
                    }}
                  />
                ))}
              </div>
            )}

            <hr style={divider} />
            <span style={sectionLabel}>Attributes</span>
            {selectedTile ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {selectedTile.attributes.map((attr, i) => (
                  <div key={i} style={row}>
                    <input
                      style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                      placeholder="key"
                      value={attr.key}
                      onChange={(e) => updateAttribute(i, { key: e.target.value })}
                    />
                    <select
                      style={{ ...inputStyle, width: 68 }}
                      value={attr.type}
                      onChange={(e) => {
                        const type = e.target.value as AttributeType;
                        const value =
                          type === "boolean" ? false : type === "number" ? 0 : "";
                        updateAttribute(i, { type, value });
                      }}
                    >
                      {ATTRIBUTE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    {attr.type === "boolean" ? (
                      <input
                        type="checkbox"
                        checked={Boolean(attr.value)}
                        onChange={(e) => updateAttribute(i, { value: e.target.checked })}
                      />
                    ) : (
                      <input
                        style={{ ...inputStyle, width: 70 }}
                        type={attr.type === "number" ? "number" : "text"}
                        value={String(attr.value)}
                        onChange={(e) =>
                          updateAttribute(i, {
                            value: attr.type === "number" ? Number(e.target.value) : e.target.value,
                          })
                        }
                      />
                    )}
                    <button style={iconBtn} title="Remove" onClick={() => removeAttribute(i)}>
                      ×
                    </button>
                  </div>
                ))}
                <button style={{ ...btn, alignSelf: "flex-start" }} onClick={addAttribute}>
                  + Add attribute
                </button>
              </div>
            ) : (
              <span style={{ color: "#506080", fontSize: 12 }}>Select a tile to edit its attributes.</span>
            )}
          </div>
        </div>
      )}

      {/* Footer */}
      <div
        style={{
          borderTop: "1px solid #1e2a50",
          padding: "10px 0 0",
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 12,
        }}
      >
        {applyState === "error" && (
          <span style={{ color: "#e05050", fontSize: 11, flex: 1 }}>Failed to apply atlas.</span>
        )}
        <button
          style={{
            ...btn,
            borderColor: "#4060c0",
            background: "#1a3080",
            opacity: draft && draft.tiles.length > 0 && applyState !== "loading" ? 1 : 0.5,
          }}
          disabled={!draft || draft.tiles.length === 0 || applyState === "loading"}
          onClick={handleApplyActivate}
        >
          {applyState === "loading" ? "Applying…" : "Apply & Activate"}
        </button>
      </div>
    </Modal>
  );
}
