import { useEffect, useRef, useCallback, useState } from "react";
import * as THREE from "three";
import {
  createGame,
  createDungeonRenderer,
  attachKeybindings,
  fluidFieldFromDungeon,
  createFluidSurface,
  setCeilingHeightOffset,
} from "atomic-core";
import type {
  DungeonRenderer,
  DungeonRendererOptions,
  LayerHandle,
  CellInfo,
  BspDungeonOutputs,
  FluidSurfaceHandle,
  FluidDef,
} from "atomic-core";
import { useData, DEFAULT_RENDERER_SETTINGS } from "../DataContext";
import type { PaintTool, RendererSettings } from "../DataContext";
import { hexToRgb01, rgb01ToHex } from "../colorUtils";
import { applySerializedFluidField } from "../fluidHelpers";
import type { SerializedFluidField } from "../fluidHelpers";

/** Fluid palette max id, matching atomic-core's MAX_PALETTE_SIZE (fluid ids 1-15, 0 reserved for empty). */
const MAX_FLUID_PALETTE_SIZE = 16;

/** Minimum downward step count between cells that triggers a playtest fall-damage toast. */
const FALL_DAMAGE_HEIGHT = 3;

// ── Geometry helpers ────────────────────────────────────────────────────────

function cell(cx: number, cz: number): CellInfo {
  return { cx, cz, regionId: undefined as unknown as number };
}

function getRectBorderCells(a: CellInfo, b: CellInfo): CellInfo[] {
  const minX = Math.min(a.cx, b.cx),
    maxX = Math.max(a.cx, b.cx);
  const minZ = Math.min(a.cz, b.cz),
    maxZ = Math.max(a.cz, b.cz);
  const cells: CellInfo[] = [];
  for (let cx = minX; cx <= maxX; cx++)
    for (let cz = minZ; cz <= maxZ; cz++)
      if (cx === minX || cx === maxX || cz === minZ || cz === maxZ)
        cells.push(cell(cx, cz));
  return cells;
}

function getFilledRectCells(a: CellInfo, b: CellInfo): CellInfo[] {
  const minX = Math.min(a.cx, b.cx),
    maxX = Math.max(a.cx, b.cx);
  const minZ = Math.min(a.cz, b.cz),
    maxZ = Math.max(a.cz, b.cz);
  const cells: CellInfo[] = [];
  for (let cx = minX; cx <= maxX; cx++)
    for (let cz = minZ; cz <= maxZ; cz++) cells.push(cell(cx, cz));
  return cells;
}

function getCircleEdgeCells(center: CellInfo, edge: CellInfo): CellInfo[] {
  const r = Math.sqrt((edge.cx - center.cx) ** 2 + (edge.cz - center.cz) ** 2);
  const seen = new Set<string>();
  const cells: CellInfo[] = [];
  const steps = Math.max(32, Math.ceil(2 * Math.PI * r * 3));
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const cx = Math.round(center.cx + r * Math.cos(angle));
    const cz = Math.round(center.cz + r * Math.sin(angle));
    const key = `${cx},${cz}`;
    if (!seen.has(key)) {
      seen.add(key);
      cells.push(cell(cx, cz));
    }
  }
  return cells;
}

function getFilledCircleCells(center: CellInfo, edge: CellInfo): CellInfo[] {
  const r = Math.sqrt((edge.cx - center.cx) ** 2 + (edge.cz - center.cz) ** 2);
  const rCeil = Math.ceil(r);
  const cells: CellInfo[] = [];
  for (let dz = -rCeil; dz <= rCeil; dz++)
    for (let dx = -rCeil; dx <= rCeil; dx++)
      if (dx * dx + dz * dz <= r * r)
        cells.push(cell(center.cx + dx, center.cz + dz));
  return cells;
}

function getFloodFillCells(
  info: CellInfo,
  game: ReturnType<typeof createGame> | null,
): CellInfo[] {
  if (!info.regionId || !game) return [info];
  const outputs = game.dungeon.outputs as BspDungeonOutputs | null;
  if (!outputs) return [info];
  const room = outputs.rooms?.get(info.regionId);
  if (!room) return [info];
  const { x, y, w, h } = room.rect;
  const cells: CellInfo[] = [];
  for (let cz = y; cz < y + h; cz++)
    for (let cx = x; cx < x + w; cx++)
      cells.push({ cx, cz, regionId: info.regionId });
  return cells;
}

// ── Component ───────────────────────────────────────────────────────────────

export default function DungeonView() {
  const {
    setGame,
    game,
    atlasConfig,
    setSelectedCell,
    setHoveredCell,
    setRenderer,
    renderer,
    rendererSettings,
    setRendererSettings,
    activeTool,
    selectedCells,
    setSelectedCells,
    setGeneratorOptions,
    importRequest,
    importRawFile,
    setCellHeights,
    setCellPaints,
    setCellDecorations,
    skyboxConfig,
    setSkyboxConfig,
    doors,
    setDoors,
    fluidField,
    setFluidField,
    fluidSurface,
    setFluidSurface,
    fluidDefs,
    setFluidDefs,
  } = useData();

  const DEFAULT_GENERATOR_OPTIONS = {
    width: 40,
    height: 40,
    seed: 0xdeadbeef,
    minRoomSize: 5,
    maxRoomSize: 11,
  };

  const viewportRef = useRef<HTMLDivElement>(null);
  const hoverHandleRef = useRef<LayerHandle | null>(null);
  const selectHandleRef = useRef<LayerHandle | null>(null);
  const rendererRef = useRef<DungeonRenderer | null>(null);
  const activeToolRef = useRef<PaintTool | null>(null);
  const selectedCellsRef = useRef<Map<string, CellInfo>>(new Map());
  const pendingCellRef = useRef<CellInfo | null>(null);
  const gameRef = useRef(game);
  const [fallToast, setFallToast] = useState<string | null>(null);
  const fallToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFallToast = useCallback((message: string) => {
    setFallToast(message);
    if (fallToastTimerRef.current) clearTimeout(fallToastTimerRef.current);
    fallToastTimerRef.current = setTimeout(() => setFallToast(null), 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (fallToastTimerRef.current) clearTimeout(fallToastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    gameRef.current = game;
  }, [game]);
  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  const refreshSelectHighlight = useCallback(() => {
    selectHandleRef.current?.remove();
    selectHandleRef.current = null;
    const r = rendererRef.current;
    if (!r) return;
    const cellMap = selectedCellsRef.current;
    const pending = pendingCellRef.current;
    if (cellMap.size === 0 && !pending) return;
    selectHandleRef.current = r.highlightCells((cx, cz) => {
      if (cellMap.has(`${cx},${cz}`)) return "rgba(255, 230, 20, 0.5)";
      if (pending && cx === pending.cx && cz === pending.cz)
        return "rgba(0, 220, 80, 0.6)";
      return null;
    });
  }, []);

  useEffect(() => {
    selectedCellsRef.current = new Map(
      selectedCells.map((c) => [`${c.cx},${c.cz}`, c]),
    );
    refreshSelectHighlight();
  }, [selectedCells, refreshSelectHighlight]);

  // Clear pending first-click when tool changes
  useEffect(() => {
    pendingCellRef.current = null;
    refreshSelectHighlight();
  }, [activeTool, refreshSelectHighlight]);

  // Effect 1: create game, generate dungeon, attach keybindings — reruns on import
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const dungeonOptions = importRequest?.options ?? DEFAULT_GENERATOR_OPTIONS;
    setGeneratorOptions(dungeonOptions);

    const g = createGame(document.body, {
      dungeon: { ...dungeonOptions, fallDamageHeight: FALL_DAMAGE_HEIGHT },
      player: { hp: 30, maxHp: 30, attack: 5, defense: 2, speed: 5 },
    });

    const onFallDamage = ({ height }: { height: number }) => {
      showFallToast(`Fell ${height} step${height === 1 ? "" : "s"} — playtest floor-height check`);
    };
    g.events.on("fall-damage", onFallDamage);

    g.generate();

    const outputs = g.dungeon.outputs!;
    const imported = importRequest?.importResult;
    if (imported) {
      const { width: W, height: H } = outputs;
      const src = imported.dungeon.textures;

      // restore editable textures that g.generate() overwrites from the seed
      function copyTex(
        dst: THREE.DataTexture | undefined,
        srcData: Uint8Array | undefined,
      ) {
        if (dst && srcData) {
          (dst.image.data as Uint8Array).set(srcData);
          dst.needsUpdate = true;
        }
      }
      copyTex(outputs.textures.regionId, src.regionId.image.data as Uint8Array);
      copyTex(
        outputs.textures.colliderFlags,
        src.colliderFlags.image.data as Uint8Array,
      );
      copyTex(
        outputs.textures.floorSkirtType,
        src.floorSkirtType.image.data as Uint8Array,
      );
      copyTex(
        outputs.textures.ceilSkirtType,
        src.ceilSkirtType.image.data as Uint8Array,
      );

      // keep fullRegionIds in sync with the restored regionId data
      const bspOutputs = outputs as BspDungeonOutputs;
      if (bspOutputs.fullRegionIds) {
        bspOutputs.fullRegionIds.set(src.regionId.image.data as Uint8Array);
      }

      // restore height textures
      const floorDst = outputs.textures.floorHeightOffset;
      const ceilDst = outputs.textures.ceilingHeightOffset;
      const floorSrc = src.floorHeightOffset?.image.data as
        | Uint8Array
        | undefined;
      const ceilSrc = src.ceilingHeightOffset?.image.data as
        | Uint8Array
        | undefined;
      copyTex(floorDst, floorSrc);
      copyTex(ceilDst, ceilSrc);

      // rebuild cellHeights for the editor UI
      const heights: Record<string, { floor: number; ceil: number }> = {};
      for (let cz = 0; cz < H; cz++) {
        for (let cx = 0; cx < W; cx++) {
          const f = floorSrc ? floorSrc[cz * W + cx] : 128;
          const c = ceilSrc ? ceilSrc[cz * W + cx] : 128;
          if (f !== 128 || c !== 128)
            heights[`${cx},${cz}`] = { floor: f, ceil: c };
        }
      }
      setCellHeights(heights);

      // restore room types
      if (imported.dungeon.rooms.size > 0) {
        for (const [id, info] of imported.dungeon.rooms) {
          const room = bspOutputs.rooms?.get(id);
          if (room) room.type = info.type;
        }
      }

      // restore paint map
      const pm = imported.paintMap ?? {};
      const paints: Record<
        string,
        import("../DataContext").SurfacePaintTarget
      > = {};
      for (const [key, target] of Object.entries(pm)) {
        const [x, z] = key.split(",").map(Number);
        g.dungeon.paint(x, z, target);
        paints[key] = target;
      }
      setCellPaints(paints);

      // restore entities/decorations
      // New format: top-level entities[] array on the raw file
      // Old format shim: objectPlacements with meta.sprite / meta.blocksMove
      type SerializedEntity = {
        kind?: string; x: number; z: number; type?: string; sprite?: string;
        offsetX?: number; offsetY?: number; offsetZ?: number;
        yaw?: number; scale?: number; blocksMove?: boolean;
        [key: string]: unknown;
      };
      const importedEntities = importRawFile?.entities as SerializedEntity[] | undefined;
      if (importedEntities && importedEntities.length > 0) {
        const decorations: Record<string, import("../DataContext").DecorationPlacement[]> = {};
        for (const e of importedEntities) {
          const key = `${e.x},${e.z}`;
          if (!decorations[key]) decorations[key] = [];
          const { kind: _kind, x, z, type, sprite, offsetX, offsetY, offsetZ, yaw, scale, blocksMove, ...rest } = e;
          const customAttrs = Object.keys(rest).length > 0 ? rest : undefined;
          decorations[key].push({
            x, z,
            type: typeof type === "string" ? type : "decoration",
            sprite: typeof sprite === "string" ? sprite : "",
            ...(offsetX !== undefined && { offsetX }),
            ...(offsetZ !== undefined && { offsetZ }),
            ...(offsetY !== undefined && { offsetY }),
            ...(yaw !== undefined && { yaw }),
            ...(scale !== undefined && { scale }),
            ...(typeof blocksMove === "boolean" && { blocksMove }),
            ...(customAttrs ? { customAttrs } : {}),
          });
        }
        setCellDecorations(decorations);
      } else if (imported.objectPlacements && imported.objectPlacements.length > 0) {
        // Old format shim
        const decorations: Record<string, import("../DataContext").DecorationPlacement[]> = {};
        for (const op of imported.objectPlacements) {
          const key = `${op.x},${op.z}`;
          if (!decorations[key]) decorations[key] = [];
          decorations[key].push({
            x: op.x,
            z: op.z,
            type: op.type,
            sprite: typeof op.meta?.sprite === "string" ? op.meta.sprite : "",
            ...(op.offsetX !== undefined && { offsetX: op.offsetX }),
            ...(op.offsetZ !== undefined && { offsetZ: op.offsetZ }),
            ...(op.offsetY !== undefined && { offsetY: op.offsetY }),
            ...(op.yaw !== undefined && { yaw: op.yaw }),
            ...(op.scale !== undefined && { scale: op.scale }),
            ...(typeof op.meta?.blocksMove === "boolean" && { blocksMove: op.meta.blocksMove }),
          });
        }
        setCellDecorations(decorations);
      } else {
        setCellDecorations({});
      }

      // restore skybox config (shim: normalise missing/partial faces from older files)
      type RawSkybox = import("../DataContext").SkyboxConfig;
      const rawSkybox = importRawFile?.skyboxConfig as RawSkybox | undefined;
      if (rawSkybox && typeof rawSkybox.faces === "object" && rawSkybox.faces !== null) {
        const empty = { px: "", nx: "", py: "", ny: "", pz: "", nz: "" };
        setSkyboxConfig({ faces: { ...empty, ...rawSkybox.faces }, rotationY: rawSkybox.rotationY });
      } else {
        setSkyboxConfig(null);
      }

      // restore renderer options (shim: absent/empty in older files → keep current settings)
      const ro = imported.rendererOptions;
      if (ro && Object.keys(ro).length > 0) {
        const opts = ro as Partial<RendererSettings>;
        setRendererSettings({
          ...DEFAULT_RENDERER_SETTINGS,
          ...opts,
          surfaceLighting: {
            ...DEFAULT_RENDERER_SETTINGS.surfaceLighting,
            ...opts.surfaceLighting,
          },
          outsideLight: {
            brightness: ro.outsideLight?.brightness ?? DEFAULT_RENDERER_SETTINGS.outsideLight.brightness,
            color: ro.outsideLight?.color
              ? rgb01ToHex(ro.outsideLight.color)
              : DEFAULT_RENDERER_SETTINGS.outsideLight.color,
          },
        });
      }

      // restore doors — re-register each via doors.add() per mapFile.ts's contract
      if (imported.doors && imported.doors.length > 0) {
        for (const door of imported.doors) g.dungeon.doors.add(door);
      }
      setDoors([...g.dungeon.doors.list]);
    } else if (importRequest) {
      // new map — clear any stale editor state
      setCellHeights({});
      setCellPaints({});
      setCellDecorations({});
      setSkyboxConfig(null);
      setDoors([]);

      if (importRequest.openSky) {
        const { width: W, height: H } = outputs;
        for (let cz = 0; cz < H; cz++)
          for (let cx = 0; cx < W; cx++)
            setCeilingHeightOffset(outputs, cx, cz, 0);
      }
    }

    // Build the fluid field for the new dungeon (sized to its grid, deriving
    // isSolid/floorElevation from the just-restored textures), overlaying any
    // authored placement from the imported file. The custom fluid-type
    // library is only replaced when the imported file bundles its own, so a
    // shared map is self-contained but a fresh generate keeps your library.
    const field = fluidFieldFromDungeon(outputs);
    const importedFluid = imported ? (importRawFile?.fluid as SerializedFluidField | undefined) : undefined;
    if (importedFluid) applySerializedFluidField(field, importedFluid);
    setFluidField(field);
    const importedFluidDefs = imported ? (importRawFile?.fluidDefs as Record<number, FluidDef> | undefined) : undefined;
    if (importedFluidDefs) setFluidDefs(importedFluidDefs);

    setGame(g);

    attachKeybindings(g, {
      bindings: {
        // v1.0.6 matches KeyboardEvent.code (not .key) for AZERTY support, so
        // these must be physical-key codes rather than character strings.
        moveForward: ["KeyW", "ArrowUp"],
        moveBackward: ["KeyS", "ArrowDown"],
        moveLeft: ["KeyA", "ArrowLeft"],
        moveRight: ["KeyD", "ArrowRight"],
        turnLeft: ["KeyQ"],
        turnRight: ["KeyE"],
        wait: ["Space"],
      },
      onAction(action, event) {
        const tag = (document.activeElement as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        event.preventDefault();
        if (!g.player.alive) return;
        const yaw = g.player.facing;
        const fx = Math.round(-Math.sin(yaw));
        const fz = Math.round(-Math.cos(yaw));
        const sx = Math.round(Math.cos(yaw));
        const sz = Math.round(-Math.sin(yaw));
        function relativeMove(fwd: number, strafe: number) {
          return g.player.move(fwd * fx + strafe * sx, fwd * fz + strafe * sz);
        }
        let a;
        switch (action) {
          case "moveForward":
            a = relativeMove(1, 0);
            break;
          case "moveBackward":
            a = relativeMove(-1, 0);
            break;
          case "moveLeft":
            a = relativeMove(0, -1);
            break;
          case "moveRight":
            a = relativeMove(0, 1);
            break;
          case "turnLeft":
            a = g.player.rotate(Math.PI / 2);
            break;
          case "turnRight":
            a = g.player.rotate(-Math.PI / 2);
            break;
          case "wait":
            a = g.player.wait();
            break;
        }
        if (a) g.turns.commit(a);
      },
    });

    return () => {
      g.events.off("fall-damage", onFallDamage);
      g.destroy();
    };
  }, [importRequest?.seq]);

  // Effect 2: create renderer when game is ready; recreate when atlas or settings change
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !game) return;

    let r: DungeonRenderer;

    const atlasOptions: DungeonRendererOptions = atlasConfig
      ? {
          packedAtlas: atlasConfig.packed,
          tileNameResolver: atlasConfig.resolver,
          floorTile: atlasConfig.floorTile,
          ceilTile: atlasConfig.ceilTile,
          wallTile: atlasConfig.wallTile,
          ...(atlasConfig.floorSkirtTile
            ? {
                floorSkirtTiles: {
                  north: { tile: atlasConfig.floorSkirtTile },
                  south: { tile: atlasConfig.floorSkirtTile },
                  east: { tile: atlasConfig.floorSkirtTile },
                  west: { tile: atlasConfig.floorSkirtTile },
                },
              }
            : {}),
          ...(atlasConfig.ceilSkirtTile
            ? {
                ceilSkirtTiles: {
                  north: { tile: atlasConfig.ceilSkirtTile },
                  south: { tile: atlasConfig.ceilSkirtTile },
                  east: { tile: atlasConfig.ceilSkirtTile },
                  west: { tile: atlasConfig.ceilSkirtTile },
                },
              }
            : {}),
        }
      : {};

    const initTimer = setTimeout(
      () => game.events.emit("turn", { turn: 0 }),
      0,
    );

    r = createDungeonRenderer(el, game, {
      ...atlasOptions,
      ...rendererSettings,
      outsideLight: {
        brightness: rendererSettings.outsideLight.brightness,
        color: hexToRgb01(rendererSettings.outsideLight.color),
      },
      // Always construct in firstPerson and let Effect 6 apply the real mode via
      // renderer.setCameraMode() right after creation. Passing a non-default mode
      // here directly would skip the engine's enterFreeMode() setup (only the
      // setCameraMode() setter calls it), and setCameraMode() itself would then
      // no-op because its internal cameraMode already matches — leaving 'free'
      // mode with no OrbitControls attached and the camera stuck at the origin.
      cameraMode: undefined,
      cameraOffset: undefined,
      topDownHeight: undefined,

      onCellHover(info) {
        hoverHandleRef.current?.remove();
        hoverHandleRef.current = null;
        if (!info) {
          setHoveredCell(null);
          return;
        }
        setHoveredCell(info);
        hoverHandleRef.current = r.highlightCells((cx, cz) =>
          cx === info.cx && cz === info.cz ? "rgba(20, 80, 255, 0.55)" : null,
        );
      },

      onCellClick(_e, info) {
        const tool = activeToolRef.current;

        if (!tool) {
          // Default: single-cell selection, clear multi-selection
          setSelectedCells([]);
          setSelectedCell(info);
          // Single-cell highlight via refreshSelectHighlight after state update
          selectHandleRef.current?.remove();
          selectHandleRef.current = r.highlightCells((cx, cz) =>
            cx === info.cx && cz === info.cz ? "rgba(255, 230, 20, 0.5)" : null,
          );
          return;
        }

        // Clear single-cell selection when using tools
        setSelectedCell(null);

        const pending = pendingCellRef.current;

        if (tool === "pencil") {
          const key = `${info.cx},${info.cz}`;
          const next = new Map(selectedCellsRef.current);
          if (next.has(key)) next.delete(key);
          else next.set(key, info);
          setSelectedCells(Array.from(next.values()));
          return;
        }

        if (tool === "floodFill") {
          setSelectedCells(getFloodFillCells(info, gameRef.current));
          return;
        }

        // Two-click tools
        if (!pending) {
          pendingCellRef.current = info;
          refreshSelectHighlight();
          return;
        }

        pendingCellRef.current = null;
        let cells: CellInfo[];
        if (tool === "rect") cells = getRectBorderCells(pending, info);
        else if (tool === "filledRect")
          cells = getFilledRectCells(pending, info);
        else if (tool === "circle") cells = getCircleEdgeCells(pending, info);
        else cells = getFilledCircleCells(pending, info);
        setSelectedCells(cells);
      },
    });

    rendererRef.current = r;
    setRenderer(r);

    // The fluid surface is a separate mesh added directly to the renderer's
    // scene, so it must be rebuilt every time the renderer itself is
    // (re)created — not just when fluidField changes. Initial palette comes
    // from the current fluidDefs; subsequent color/name edits are pushed live
    // by the palette-sync effect below rather than rebuilding this mesh.
    const fs: FluidSurfaceHandle | null = fluidField
      ? createFluidSurface(r, fluidField, {
          tileSize: rendererSettings.tileSize,
          // Must match the renderer's own floor-height step scale exactly
          // (dungeonRenderer.ts: offsetStep = tileSize * offsetFactor) or a
          // pool on a non-neutral floor height renders at the wrong world Y —
          // createFluidSurface's own default (tileSize * 0.5) only happens to
          // match when offsetFactor is left at the engine's default of 0.5,
          // which this app overrides (DEFAULT_RENDERER_SETTINGS.offsetFactor).
          worldUnitsPerStep: rendererSettings.tileSize * rendererSettings.offsetFactor,
          fluidDefs,
          fogColor: rendererSettings.fogColor,
          fogNear: rendererSettings.fogNear,
          fogFar: rendererSettings.fogFar,
        })
      : null;
    setFluidSurface(fs);

    // Restore selection highlight after renderer recreate
    refreshSelectHighlight();

    return () => {
      clearTimeout(initTimer);
      hoverHandleRef.current?.remove();
      selectHandleRef.current?.remove();
      hoverHandleRef.current = null;
      selectHandleRef.current = null;
      rendererRef.current = null;
      setRenderer(null);
      fs?.remove();
      setFluidSurface(null);
      r.destroy();
    };
    // fluidDefs is deliberately excluded — its initial value seeds the palette here;
    // later edits are synced live by the palette effect below without a full rebuild.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, atlasConfig, rendererSettings, fluidField]);

  // Effect: live-update the fluid palette's colors and per-type rendering
  // properties (opacity/refraction/glow) whenever fluidDefs changes, without
  // tearing down and rebuilding the whole renderer/surface mesh.
  useEffect(() => {
    if (!fluidSurface) return;
    const palette = new Float32Array(MAX_FLUID_PALETTE_SIZE * 3);
    for (const [idStr, def] of Object.entries(fluidDefs)) {
      const id = Number(idStr);
      if (id <= 0 || id >= MAX_FLUID_PALETTE_SIZE) continue;
      palette[id * 3] = def.color[0];
      palette[id * 3 + 1] = def.color[1];
      palette[id * 3 + 2] = def.color[2];
      fluidSurface.setFluidProperty(id, {
        opacity: def.opacity,
        refractionIndex: def.refractionIndex,
        glowColor: def.glowColor,
        glowIntensity: def.glowIntensity,
      });
    }
    fluidSurface.material.uniforms.uPalette.value = palette;
  }, [fluidSurface, fluidDefs]);

  // Effect 3: sync snapCameraToFloor at runtime — no renderer recreation needed
  useEffect(() => {
    if (!renderer) return;
    renderer.setSnapCameraToFloor(rendererSettings.snapCameraToFloor);
  }, [renderer, rendererSettings.snapCameraToFloor]);

  // Effect 4: apply/remove skybox whenever renderer or skyboxConfig changes
  useEffect(() => {
    if (!renderer) return;
    if (!skyboxConfig) {
      renderer.setSkybox(null).catch(() => {});
      return;
    }
    renderer.setSkybox({ faces: skyboxConfig.faces, rotationY: skyboxConfig.rotationY }).catch(() => {});
  }, [renderer, skyboxConfig]);

  // Effect 5: sync outside/sky lighting at runtime — no renderer recreation needed
  useEffect(() => {
    if (!renderer) return;
    renderer.setOutsideLight({
      brightness: rendererSettings.outsideLight.brightness,
      color: hexToRgb01(rendererSettings.outsideLight.color),
    });
  }, [renderer, rendererSettings.outsideLight]);

  // Effect 6: sync camera mode/offset/top-down height at runtime — no renderer recreation needed
  useEffect(() => {
    if (!renderer || !game) return;
    // 'free' mode hands camera.position/rotation entirely to OrbitControls, which
    // only orbits around a target — it never moves the camera to face it. On a
    // freshly (re)created renderer the camera hasn't been positioned by a single
    // firstPerson/thirdPerson tick yet, so it's still sitting at the THREE.js
    // default origin. Give it a sensible starting position (mirroring thirdPerson
    // framing) before handing off, or 'free' mode opens on a black frame.
    if (rendererSettings.cameraMode === "free") {
      const ts = rendererSettings.tileSize;
      renderer.camera.position.set(
        (game.player.x + 0.5) * ts + rendererSettings.cameraOffset.x,
        rendererSettings.ceilingHeight * rendererSettings.eyeHeightFactor +
          rendererSettings.cameraOffset.y,
        (game.player.z + 0.5) * ts + rendererSettings.cameraOffset.z,
      );
    }
    renderer.setCameraMode(rendererSettings.cameraMode, {
      offset: rendererSettings.cameraOffset,
      topDownHeight: rendererSettings.topDownHeight,
    });
  }, [
    renderer,
    game,
    rendererSettings.cameraMode,
    rendererSettings.cameraOffset,
    rendererSettings.topDownHeight,
    rendererSettings.tileSize,
    rendererSettings.ceilingHeight,
    rendererSettings.eyeHeightFactor,
  ]);

  // Effect 7: sync doors to the render layer — runs after every (re)creation and
  // whenever doors are added/removed/edited (DoorEditor bumps `doors` to signal it).
  useEffect(() => {
    if (!renderer || !game) return;
    renderer.setDoors(game.dungeon.doors.list);
  }, [renderer, game, doors]);

  return (
    <>
      <div ref={viewportRef} style={{ position: "absolute", inset: 0 }} />
      {fallToast && (
        <div
          style={{
            position: "absolute",
            bottom: 48,
            left: "50%",
            transform: "translateX(-50%)",
            background: "#1a2040",
            border: "1px solid #4060c0",
            borderRadius: 4,
            color: "#c8d0f8",
            fontSize: 12,
            padding: "6px 14px",
            pointerEvents: "none",
          }}
        >
          {fallToast}
        </div>
      )}
    </>
  );
}
