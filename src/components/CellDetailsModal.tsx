import { useState } from "react";
import Modal from "./Modal";
import { useModalSearch } from "./ModalSearchContext";
import AccordionSection from "./AccordionSection";
import OverlayPaintModal from "./OverlayPaintModal";
import SkirtPaintModal from "./SkirtPaintModal";
import ColliderFlagsEditor from "./ColliderFlagsEditor";
import DecorationEditor from "./DecorationEditor";
import { useData } from "../DataContext";
import type { DecorationPlacement } from "../DataContext";
import {
  createEntity,
  setSkyPanelCount,
  setCeilingPanelCount,
  setFloorHeightOffset,
  setCeilingHeightOffset,
  MAX_MASS,
} from "atomic-core";
import type { SpriteMap, BspDungeonOutputs } from "atomic-core";
import styles from "./CellDetailsModal.module.css";
import { computeRegionRect, SliderRow, OFFSET_NEUTRAL } from "./cellHelpers";
import { findOpenDoorCandidates } from "../doorCandidates";
import { getFluidCell, writeFluidCell } from "../fluidHelpers";

function readR8(
  tex: { image: { data: ArrayLike<number> } },
  width: number,
  cx: number,
  cz: number,
): number {
  return tex.image.data[cz * width + cx] ?? 0;
}

function highlight(text: string, filter: string): React.ReactNode {
  if (!filter) return text;
  const parts: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  const lowerFilter = filter.toLowerCase();
  let last = 0, idx: number;
  while ((idx = lower.indexOf(lowerFilter, last)) !== -1) {
    if (idx > last) parts.push(text.slice(last, idx));
    parts.push(
      <mark key={idx} style={{ background: "#4a62c8", color: "#fff", borderRadius: 2 }}>
        {text.slice(idx, idx + filter.length)}
      </mark>
    );
    last = idx + filter.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length ? <>{parts}</> : text;
}

interface RowProps {
  label: string;
  value: string | number;
}
function Row({ label, value }: RowProps) {
  const { filter } = useModalSearch();
  const valueStr = String(value);
  return (
    <div className={styles.row}>
      <span className={styles.labelWide}>{highlight(label, filter)}</span>
      <span className={styles.value}>{highlight(valueStr, filter)}</span>
    </div>
  );
}

interface Props {
  onClose: () => void;
}

export default function CellDetailsModal({ onClose }: Props) {
  const {
    selectedCell,
    setSelectedCell,
    game,
    atlasConfig,
    cellPaints,
    cellSkirts,
    cellHeights,
    setCellHeights,
    cellColliderFlags,
    setCellColliderFlags,
    customFlagNames,
    setCustomFlagNames,
    cellDecorations,
    setCellDecorations,
    renderer,
    doors,
    setDoors,
    fluidField,
    fluidSurface,
    fluidDefs,
  } = useData();
  const [paintOpen, setPaintOpen] = useState(false);
  const [skirtOpen, setSkirtOpen] = useState(false);
  const [panelTileOpen, setPanelTileOpen] = useState(false);
  const [, forceUpdate] = useState(0);

  if (!selectedCell) return null;

  const { cx, cz, regionId } = selectedCell;
  const outputs = game?.dungeon.outputs;
  const width = outputs?.width ?? 0;

  let isSolid: boolean | null = null;
  let distToWall: number | null = null;
  let hazard: number | null = null;
  let temperature: number | null = null;
  let floorType: number | null = null;
  let wallType: number | null = null;
  let ceilType: number | null = null;

  const cellData = game?.dungeon.getCell(cx, cz) ?? null;
  if (outputs) {
    distToWall = readR8(outputs.textures.distanceToWall as never, width, cx, cz);
  }
  if (cellData) {
    isSolid = cellData.solid;
    hazard = cellData.hazard;
    temperature = cellData.temperature;
    floorType = cellData.floorType;
    wallType = cellData.wallType;
    ceilType = cellData.ceilingType;
  }

  const bspOutputs = outputs as BspDungeonOutputs | null;
  const roomsMap = bspOutputs?.rooms;
  const regionIds = roomsMap
    ? Array.from(roomsMap.keys()).sort((a, b) => a - b)
    : [];
  const texRegionData = (
    outputs?.textures as unknown as {
      regionId?: { image?: { data?: Uint8Array } };
    }
  )?.regionId?.image?.data;
  const currentRegionId: number = texRegionData
    ? (texRegionData[cz * width + cx] ?? 0)
    : (regionId ?? 0);
  const room =
    outputs && currentRegionId ? roomsMap?.get(currentRegionId) : null;

  function writeRegionId(newId: number) {
    if (!outputs) return;
    if (texRegionData) texRegionData[cz * width + cx] = newId;
    if (bspOutputs?.fullRegionIds)
      bspOutputs.fullRegionIds[cz * width + cx] = newId;
    if (roomsMap && texRegionData) {
      const H = outputs.height;
      if (currentRegionId > 0) {
        const rect = computeRegionRect(
          texRegionData,
          width,
          H,
          currentRegionId,
        );
        if (rect) roomsMap.get(currentRegionId)!.rect = rect;
        else roomsMap.delete(currentRegionId);
      }
      if (newId > 0) {
        const rect = computeRegionRect(texRegionData, width, H, newId);
        if (rect) {
          if (roomsMap.has(newId)) roomsMap.get(newId)!.rect = rect;
          else
            roomsMap.set(newId, {
              id: newId,
              type: "room",
              rect,
              connections: [],
            });
        }
      }
    }
    setSelectedCell({ cx, cz, regionId: newId });
    renderer?.rebuild();
  }

  function writeRoomType(newType: "room" | "corridor") {
    if (roomsMap && currentRegionId > 0 && roomsMap.has(currentRegionId)) {
      roomsMap.get(currentRegionId)!.type = newType;
    }
    setSelectedCell({ cx, cz, regionId: currentRegionId });
    renderer?.rebuild();
  }

  const floorTileName = atlasConfig?.floorTile ?? "—";
  const wallTileName = atlasConfig?.wallTile ?? "—";
  const ceilTileName = atlasConfig?.ceilTile ?? "—";

  const floorTileId =
    floorType != null && atlasConfig
      ? atlasConfig.resolver(atlasConfig.floorTile)
      : null;
  const wallTileId =
    wallType != null && atlasConfig
      ? atlasConfig.resolver(atlasConfig.wallTile)
      : null;
  const ceilTileId =
    ceilType != null && atlasConfig
      ? atlasConfig.resolver(atlasConfig.ceilTile)
      : null;

  const paintTarget = cellPaints[`${cx},${cz}`] ?? {};
  const skirtTarget = cellSkirts[`${cx},${cz}`] ?? {};
  const key = `${cx},${cz}`;

  const texFloor = outputs?.textures.floorHeightOffset;
  const texCeil = outputs?.textures.ceilingHeightOffset;
  const fallback = cellHeights[key];

  const floorR8: number = texFloor?.image.data
    ? ((texFloor.image.data as Uint8Array)[cz * width + cx] ?? OFFSET_NEUTRAL)
    : (fallback?.floor ?? OFFSET_NEUTRAL);
  const ceilR8: number = texCeil?.image.data
    ? ((texCeil.image.data as Uint8Array)[cz * width + cx] ?? OFFSET_NEUTRAL)
    : (fallback?.ceil ?? OFFSET_NEUTRAL);

  const floorIsPit = floorR8 === 0;
  const floorSteps = floorIsPit ? 0 : floorR8 - OFFSET_NEUTRAL;
  const ceilIsSky = ceilR8 === 0;
  const ceilSteps = ceilIsSky ? 0 : OFFSET_NEUTRAL - ceilR8;

  function writeFloor(r8: number) {
    if (outputs) setFloorHeightOffset(outputs, cx, cz, r8);
    setCellHeights({ ...cellHeights, [key]: { floor: r8, ceil: ceilR8 } });
    renderer?.rebuild();
  }

  function writeCeil(r8: number) {
    if (outputs) setCeilingHeightOffset(outputs, cx, cz, r8);
    setCellHeights({ ...cellHeights, [key]: { floor: floorR8, ceil: r8 } });
    renderer?.rebuild();
  }

  const floorSkirtLayers = skirtTarget.floor ?? [];
  const ceilSkirtLayers = skirtTarget.ceil ?? [];

  const texSkyPanels = (outputs?.textures as unknown as { skyPanelCount?: { image: { data: Uint8Array } } })?.skyPanelCount;
  const texCeilPanels = (outputs?.textures as unknown as { ceilingPanelCount?: { image: { data: Uint8Array } } })?.ceilingPanelCount;
  const skyPanelCount = texSkyPanels ? (texSkyPanels.image.data[cz * width + cx] ?? 0) : 0;
  const ceilPanelCount = texCeilPanels ? (texCeilPanels.image.data[cz * width + cx] ?? 0) : 0;

  function writeSkyPanelCount(count: number) {
    if (!outputs) return;
    setSkyPanelCount(outputs as Parameters<typeof setSkyPanelCount>[0], cx, cz, count);
    forceUpdate(n => n + 1);
    renderer?.rebuild();
  }

  function writeCeilPanelCount(count: number) {
    if (!outputs) return;
    setCeilingPanelCount(outputs as Parameters<typeof setCeilingPanelCount>[0], cx, cz, count);
    forceUpdate(n => n + 1);
    renderer?.rebuild();
  }

  const texCollider = outputs?.textures.colliderFlags as
    | { image: { data: Uint8Array } }
    | undefined;
  const colliderValue: number = texCollider?.image.data
    ? (texCollider.image.data[cz * width + cx] ?? 0)
    : (cellColliderFlags[key] ?? 0);

  function writeColliderFlags(v: number) {
    if (texCollider?.image.data) {
      texCollider.image.data[cz * width + cx] = v;
    }
    setCellColliderFlags({ ...cellColliderFlags, [key]: v });
    renderer?.rebuild();
  }

  const fluidHere = fluidField && outputs ? getFluidCell(fluidField, outputs, cx, cz) : null;
  const fluidTypeIds = Object.keys(fluidDefs).map(Number).sort((a, b) => a - b);
  // How many steps below neutral floor this cell sits — mass is expressed in
  // the same step units as floorElevation (DEFAULT_STEP_HEIGHT = 1 per step),
  // so a pit needs mass roughly equal to its depth to fill to the rim. MAX_MASS
  // (1.0) is only the simulation's own per-tick transfer cap, not an authoring
  // limit — since we never run stepFluid here, a static cell's mass can be set
  // to whatever depth is wanted.
  const pitDepth = Math.max(0, -floorSteps);
  const fluidSliderMax = pitDepth > 0 ? pitDepth + 1 : MAX_MASS;

  function writeFluid(type: number, mass: number) {
    if (!fluidField || !outputs) return;
    writeFluidCell(fluidField, outputs, cx, cz, type, mass);
    fluidSurface?.sync();
    forceUpdate((n) => n + 1);
  }

  function syncDecorations(decs: DecorationPlacement[]) {
    const prev = cellDecorations[key] ?? [];
    if (game) {
      for (const d of prev) {
        if (d._entityId) game.dungeon.decorations.remove(d._entityId);
      }
    }
    const synced = decs.map((d) => {
      if (!game || !d.sprite) return { ...d, _entityId: undefined };

      let spriteMap: SpriteMap | undefined;
      if (atlasConfig) {
        const packedSprite = atlasConfig.packed.getByName(d.sprite);
        if (packedSprite) {
          const atlasW = atlasConfig.packed.texture.width;
          const atlasH = atlasConfig.packed.texture.height;
          spriteMap = {
            frameSize: {
              w: Math.round(packedSprite.uvW * atlasW),
              h: Math.round(packedSprite.uvH * atlasH),
            },
            layers: [{ tile: d.sprite }],
          };
        }
      }

      const entity = createEntity({
        kind: "decoration",
        faction: "neutral",
        spriteName: d.sprite,
        x: d.x,
        z: d.z,
        blocksMove: d.blocksMove ?? false,
        ...(spriteMap !== undefined ? { spriteMap } : {}),
        type: d.type || "decoration",
        ...(d.yaw !== undefined ? { yaw: d.yaw } : {}),
        ...(d.scale !== undefined ? { scale: d.scale } : {}),
        ...(d.customAttrs ?? {}),
      });
      entity.alive = true;
      game.dungeon.decorations.add(entity);
      return { ...d, _entityId: entity.id };
    });

    if (game && renderer) {
      renderer.setEntities(game.dungeon.decorations.list);
    }
    setCellDecorations({ ...cellDecorations, [key]: synced });
    renderer?.rebuild();
  }

  const doorHere = game?.dungeon.doors.at(cx, cz);
  // Placement is only offered at existing corridor↔room openings — carving a new
  // opening through solid wall isn't supported by this editor (see doorCandidates.ts).
  const doorCandidateHere =
    !doorHere && bspOutputs
      ? findOpenDoorCandidates(bspOutputs).find((c) => c.x === cx && c.z === cz)
      : undefined;

  function refreshDoors() {
    if (!game) return;
    const list = [...game.dungeon.doors.list];
    setDoors(list);
    renderer?.setDoors(list);
  }

  function addDoorHere() {
    if (!game || !doorCandidateHere) return;
    game.dungeon.doors.add({
      id: crypto.randomUUID(),
      x: doorCandidateHere.x,
      z: doorCandidateHere.z,
      yaw: doorCandidateHere.yaw,
      roomId: doorCandidateHere.roomId,
      keyId: -1,
      locked: false,
      visual: { frameTile: atlasConfig?.wallTile || "", paneTile: atlasConfig?.wallTile || "" },
    });
    refreshDoors();
  }

  function removeDoorHere() {
    if (!doorHere) return;
    game?.dungeon.doors.remove(doorHere.id);
    refreshDoors();
  }

  return (
    <>
      <Modal
        onClose={onClose}
        title={`Cell (${cx}, ${cz})`}
        bare
        className={styles.panel}
        searchFilter
      >
        <AccordionSection title="Position">
          <Row label="Column (cx)" value={cx} />
          <Row label="Row (cz)" value={cz} />
          <div className={styles.rowCenter}>
            <span className={styles.labelWide}>Region ID</span>
            {outputs ? (
              <select
                value={currentRegionId}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "__new__") {
                    const maxId =
                      regionIds.length > 0 ? Math.max(...regionIds) : 0;
                    writeRegionId(Math.min(maxId + 1, 255));
                  } else {
                    writeRegionId(Number(v));
                  }
                }}
                className={styles.select}
              >
                <option value={0}>0 (unassigned)</option>
                {regionIds.map((id) => (
                  <option key={id} value={id}>
                    {id} ({roomsMap?.get(id)?.type ?? "room"})
                  </option>
                ))}
                <option value="__new__">+ Add new region</option>
              </select>
            ) : (
              <span className={styles.value}>
                {currentRegionId || "0 (unassigned)"}
              </span>
            )}
          </div>
          {currentRegionId > 0 && roomsMap?.has(currentRegionId) && outputs && (
            <div className={styles.rowCenter}>
              <span className={styles.labelWide}>Room type</span>
              <select
                value={room?.type ?? "room"}
                onChange={(e) =>
                  writeRoomType(e.target.value as "room" | "corridor")
                }
                className={styles.select}
              >
                <option value="room">Room</option>
                <option value="corridor">Corridor</option>
              </select>
            </div>
          )}
          {room && (
            <>
              <Row
                label="Room origin"
                value={`(${room.rect.x}, ${room.rect.y})`}
              />
              <Row
                label="Room size"
                value={`${room.rect.w} × ${room.rect.h}`}
              />
            </>
          )}
        </AccordionSection>

        {outputs && (
          <AccordionSection title="Cell Flags">
            <Row label="Solid (wall)" value={isSolid ? "yes" : "no"} />
            <Row label="Distance to wall" value={distToWall ?? "—"} />
            <Row label="Hazard" value={hazard ?? "—"} />
            <Row
              label="Temperature"
              value={temperature != null ? `${temperature} / 255` : "—"}
            />
          </AccordionSection>
        )}

        {outputs && (
          <AccordionSection title="Collision Flags">
            <ColliderFlagsEditor
              value={colliderValue}
              onChange={writeColliderFlags}
              customFlagNames={customFlagNames}
              onCustomFlagNamesChange={setCustomFlagNames}
            />
          </AccordionSection>
        )}

        {fluidField && (
          <AccordionSection
            title={`Fluid${fluidHere && fluidHere.mass > 0 ? ` (${fluidDefs[fluidHere.type]?.name ?? fluidHere.type}, depth ${fluidHere.mass.toFixed(2)})` : ""}`}
          >
            {fluidHere?.isSolid ? (
              <span className={styles.mutedNoteSm}>
                cell is solid — cannot hold fluid
              </span>
            ) : fluidTypeIds.length === 0 ? (
              <span className={styles.mutedNoteSm}>
                no fluid types defined — add one via the Fluids toolbar button
              </span>
            ) : (
              <>
                <div className={styles.rowCenter}>
                  <span className={styles.labelWide}>Fluid type</span>
                  <select
                    value={fluidHere?.type ?? 0}
                    onChange={(e) => {
                      const type = Number(e.target.value);
                      const mass = type === 0 ? 0 : (fluidHere?.mass || (pitDepth > 0 ? pitDepth : MAX_MASS));
                      writeFluid(type, mass);
                    }}
                    className={styles.select}
                  >
                    <option value={0}>None</option>
                    {fluidTypeIds.map((id) => (
                      <option key={id} value={id}>
                        {fluidDefs[id]!.name}
                      </option>
                    ))}
                  </select>
                </div>
                {fluidHere && fluidHere.type > 0 && (
                  <>
                    <div className={styles.sliderRow}>
                      <span className={styles.sliderLabel}>Depth</span>
                      <input
                        type="range" min={0} max={fluidSliderMax} step={0.05} value={fluidHere.mass}
                        onChange={(e) => writeFluid(fluidHere.type, Number(e.target.value))}
                        className={styles.slider}
                      />
                      <span className={styles.sliderValue}>{fluidHere.mass.toFixed(2)}</span>
                    </div>
                    {pitDepth > 0 && (
                      <div className={styles.rowCenter}>
                        <span className={styles.mutedNoteSm}>
                          pit is {pitDepth} step{pitDepth === 1 ? "" : "s"} deep
                        </span>
                        <button
                          onClick={() => writeFluid(fluidHere.type, pitDepth)}
                          className={styles.ellipsisBtn}
                        >
                          Fill to floor level
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </AccordionSection>
        )}

        {outputs && (
          <AccordionSection title="Floor Layer">
            <Row label="Floor type index" value={floorType ?? "—"} />
            <Row label="Default floor tile" value={floorTileName} />
            {floorTileId != null && (
              <Row label="Atlas tile ID" value={floorTileId} />
            )}
          </AccordionSection>
        )}

        {outputs && (
          <AccordionSection title="Wall Layer">
            <Row label="Wall type index" value={wallType ?? "—"} />
            <Row label="Default wall tile" value={wallTileName} />
            {wallTileId != null && (
              <Row label="Atlas tile ID" value={wallTileId} />
            )}
          </AccordionSection>
        )}

        {outputs && (
          <AccordionSection title="Ceiling Layer">
            <Row label="Ceiling type index" value={ceilType ?? "—"} />
            <Row label="Default ceiling tile" value={ceilTileName} />
            {ceilTileId != null && (
              <Row label="Atlas tile ID" value={ceilTileId} />
            )}
          </AccordionSection>
        )}

        {atlasConfig && (texFloor || texCeil) && (
          <AccordionSection
            title={`Height Offsets (floor: ${floorIsPit ? "pit" : floorSteps > 0 ? `+${floorSteps}` : floorSteps}, ceil: ${ceilIsSky ? "sky" : ceilSteps > 0 ? `+${ceilSteps}` : ceilSteps})`}
          >
            <SliderRow
              label="Floor offset"
              steps={floorSteps}
              isPit={floorIsPit}
              onChange={(s) => writeFloor(Math.max(1, OFFSET_NEUTRAL + s))}
              onPitToggle={() => writeFloor(floorIsPit ? OFFSET_NEUTRAL : 0)}
            />
            <SliderRow
              label="Ceiling offset"
              steps={ceilSteps}
              isSky={ceilIsSky}
              onChange={(s) => writeCeil(OFFSET_NEUTRAL - s)}
              onSkyToggle={() => writeCeil(ceilIsSky ? OFFSET_NEUTRAL : 0)}
            />
            {!texFloor && !texCeil && (
              <span className={styles.mutedNoteSm}>
                stored locally — generate dungeon to apply
              </span>
            )}
          </AccordionSection>
        )}

        {outputs && (texSkyPanels || texCeilPanels) && (
          <AccordionSection title={`Panels (sky: ${skyPanelCount}, ceil: ${ceilPanelCount})`}>
            <div className={styles.sliderRow}>
              <span className={styles.sliderLabel}>Sky panels</span>
              <input
                type="range" min={0} max={4} step={1} value={skyPanelCount}
                onChange={e => writeSkyPanelCount(Number(e.target.value))}
                className={styles.slider}
              />
              <span className={styles.sliderValue}>{skyPanelCount}</span>
            </div>
            <div className={styles.sliderRow}>
              <span className={styles.sliderLabel}>Ceiling panels</span>
              <input
                type="range" min={0} max={4} step={1} value={ceilPanelCount}
                onChange={e => writeCeilPanelCount(Number(e.target.value))}
                className={styles.slider}
              />
              <span className={styles.sliderValue}>{ceilPanelCount}</span>
            </div>
            <div className={styles.rowCenter} style={{ marginTop: 4 }}>
              <span className={styles.labelFlex}>Per-row tile overrides</span>
              <button
                onClick={() => setPanelTileOpen(true)}
                title="Edit per-row tiles for sky and ceiling panels"
                className={styles.ellipsisBtn}
              >
                …
              </button>
            </div>
          </AccordionSection>
        )}

        {outputs && (
          <AccordionSection title="Surface Layers">
            <div className={styles.rowFlexStart}>
              <div className={styles.paintColumn}>
                {(["floor", "wall", "ceil"] as const).map((f) => {
                  const names = paintTarget[f];
                  if (!names?.length) return null;
                  return (
                    <div key={f} className={styles.paintRow}>
                      <span className={styles.paintLabel}>{f}</span>
                      <span className={styles.value}>{names.join(", ")}</span>
                    </div>
                  );
                })}
                {!paintTarget.floor?.length &&
                  !paintTarget.wall?.length &&
                  !paintTarget.ceil?.length && (
                    <span className={styles.mutedNote}>none</span>
                  )}
              </div>
              <button
                onClick={() => setPaintOpen(true)}
                title="Edit surface layers"
                className={styles.ellipsisBtn}
              >
                …
              </button>
            </div>
            <div className={styles.rowCenter} style={{ marginTop: 4 }}>
              <div className={styles.paintColumn}>
                <div className={styles.paintRow}>
                  <span className={styles.paintLabelSm}>floor skirt</span>
                  <span
                    className={
                      floorSkirtLayers.length
                        ? styles.valueSm
                        : styles.mutedValueSm
                    }
                  >
                    {floorSkirtLayers.length
                      ? floorSkirtLayers.join(", ")
                      : "default"}
                  </span>
                </div>
                <div className={styles.paintRow}>
                  <span className={styles.paintLabelSm}>ceil skirt</span>
                  <span
                    className={
                      ceilSkirtLayers.length
                        ? styles.valueSm
                        : styles.mutedValueSm
                    }
                  >
                    {ceilSkirtLayers.length
                      ? ceilSkirtLayers.join(", ")
                      : "default"}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setSkirtOpen(true)}
                title="Edit skirt tiles"
                className={styles.ellipsisBtn}
              >
                …
              </button>
            </div>
          </AccordionSection>
        )}

        {outputs && (doorHere || doorCandidateHere) && (
          <AccordionSection title={`Door${doorHere ? ` (${doorHere.locked ? "locked" : doorHere.open ? "open" : "closed"})` : ""}`}>
            {doorHere ? (
              <div className={styles.rowCenter}>
                <button
                  onClick={() => { game?.dungeon.doors.toggle(doorHere.id); refreshDoors(); }}
                  className={styles.ellipsisBtn}
                >
                  {doorHere.open ? "Close" : "Open"}
                </button>
                <button
                  onClick={() => {
                    if (doorHere.locked) game?.dungeon.doors.unlock(doorHere.id);
                    else game?.dungeon.doors.lock(doorHere.id);
                    refreshDoors();
                  }}
                  className={styles.ellipsisBtn}
                >
                  {doorHere.locked ? "Unlock" : "Lock"}
                </button>
                <button onClick={removeDoorHere} className={styles.ellipsisBtn}>
                  Remove
                </button>
              </div>
            ) : (
              <div className={styles.rowCenter}>
                <span className={styles.mutedNoteSm}>Open candidate — corridor↔room boundary</span>
                <button onClick={addDoorHere} className={styles.ellipsisBtn}>
                  Add door here
                </button>
              </div>
            )}
          </AccordionSection>
        )}

        <AccordionSection
          title={`Decorations${(cellDecorations[key]?.length ?? 0) > 0 ? ` (${cellDecorations[key].length})` : ""}`}
        >
          <DecorationEditor
            cx={cx}
            cz={cz}
            decorations={cellDecorations[key] ?? []}
            onChange={syncDecorations}
          />
        </AccordionSection>

        {!outputs && (
          <div className={styles.emptyNote}>
            Dungeon outputs not yet available — generate a dungeon first.
          </div>
        )}
      </Modal>

      {paintOpen && (
        <OverlayPaintModal
          cx={cx}
          cz={cz}
          onClose={() => setPaintOpen(false)}
        />
      )}
      {panelTileOpen && (
        <OverlayPaintModal
          cx={cx}
          cz={cz}
          initialShowExt
          initialExtFace="skyPanels"
          onClose={() => setPanelTileOpen(false)}
        />
      )}
      {skirtOpen && (
        <SkirtPaintModal cx={cx} cz={cz} onClose={() => setSkirtOpen(false)} />
      )}
    </>
  );
}
