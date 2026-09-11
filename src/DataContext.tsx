import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
} from "react";
import * as THREE from "three";
import { createGame, loadMultiAtlas, packedAtlasResolver } from "atomic-core";
import type {
  PackedAtlas,
  CellInfo,
  TextureAtlasJson,
  DungeonRenderer,
  SurfacePaintTarget,
  ImportResult,
  CameraMode,
  DoorRecord,
  FluidDef,
  FluidField,
  FluidSurfaceHandle,
} from "atomic-core";
export type { CameraMode, DoorRecord };

export type GeneratorOptions = ImportResult["generatorOptions"];
import {
  loadSettings,
  saveSettings,
  loadAtlasEntries,
  saveAtlasEntries,
  loadTileAssignments,
  saveTileAssignments,
  loadSkyboxConfig,
  saveSkyboxConfig,
  loadFluidDefs,
  saveFluidDefs,
} from "./persistence";

export type { SurfacePaintTarget };

/** Mirrors atomic-core's ObjectPlacement — a static decoration placed in a cell. */
export interface DecorationPlacement {
  x: number
  z: number
  type: string
  sprite: string
  offsetX?: number
  offsetZ?: number
  offsetY?: number
  yaw?: number
  scale?: number
  blocksMove?: boolean
  /** Game-specific custom attributes stored on the entity. */
  customAttrs?: Record<string, unknown>
  /** Runtime id of the live DecorationEntity in game.dungeon.decorations, if synced. */
  _entityId?: string
}

/** Skybox cube-map configuration. */
export interface SkyboxConfig {
  faces: {
    px: string; nx: string;
    py: string; ny: string;
    pz: string; nz: string;
  };
  rotationY?: number;
}

export interface CellSkirtTarget {
  floor?: string[]
  ceil?: string[]
}

/** Maps bit values (8, 16, 32, 64, 128) to user-defined names. */
export type CustomFlagNames = Record<number, string>

export interface LightPlacement {
  id: string
  color: string
  intensity: number
  distance: number
  decay: number
  x: number
  y: number
  z: number
  attachToCamera: boolean
}

export type PaintTool = 'pencil' | 'rect' | 'filledRect' | 'circle' | 'filledCircle' | 'floodFill'

export interface RendererSettings {
  fov: number;
  tileSize: number;
  ceilingHeight: number;
  fogNear: number;
  fogFar: number;
  fogColor: string;
  lerpFactor: number;
  offsetFactor: number;
  eyeHeightFactor: number;
  ambientOcclusion: number;
  openSkyLighting: number;
  snapCameraToFloor: boolean;
  surfaceLighting: {
    floor: number;
    ceiling: number;
    wallMin: number;
    wallMax: number;
  };
  /** Brightens/tints sky-panel walls and floor tiles under open-sky cells. Color is hex; converted to an RGB tuple for the renderer. */
  outsideLight: {
    brightness: number;
    color: string;
  };
  cameraMode: CameraMode;
  /** World-space offset (world units) relative to the target cell's tile-center, used by 'thirdPerson' mode. */
  cameraOffset: { x: number; y: number; z: number };
  /** Camera height above the target's floor, used by 'topDown' mode. */
  topDownHeight: number;
}

export const DEFAULT_RENDERER_SETTINGS: RendererSettings = {
  fov: 75,
  tileSize: 3,
  ceilingHeight: 3,
  fogNear: 5,
  fogFar: 24,
  fogColor: "#000000",
  lerpFactor: 0.18,
  offsetFactor: 1 / 12,
  eyeHeightFactor: 0.66,
  ambientOcclusion: 0.75,
  openSkyLighting: 0,
  snapCameraToFloor: false,
  surfaceLighting: { floor: 0.85, ceiling: 0.95, wallMin: 0.9, wallMax: 1.1 },
  outsideLight: { brightness: 1.3, color: "#000000" },
  cameraMode: "firstPerson",
  cameraOffset: { x: 0, y: 3, z: 4.5 },
  topDownHeight: 18,
};

type GameInstance = ReturnType<typeof createGame>;

export type { CellInfo };

export interface AtlasEntry {
  id: string;
  pngName: string;
  jsonName: string;
  objectUrl: string;
  pngBlob: Blob;
  json: TextureAtlasJson;
  spriteNames: string[];
}

export interface AtlasConfig {
  packed: PackedAtlas;
  resolver: (name: string) => number;
  spriteNames: string[]; // union across all entries, later entries win on duplicates
  floorTile: string;
  wallTile: string;
  ceilTile: string;
  floorSkirtTile: string;
  ceilSkirtTile: string;
}

interface DataContextValue {
  game: GameInstance | null;
  setGame: (game: GameInstance) => void;
  renderer: DungeonRenderer | null;
  setRenderer: (r: DungeonRenderer | null) => void;
  atlasEntries: AtlasEntry[];
  setAtlasEntries: (entries: AtlasEntry[]) => void;
  atlasConfig: AtlasConfig | null;
  setAtlasConfig: (config: AtlasConfig | null) => void;
  packedAtlasUrl: string | null;
  selectedCell: CellInfo | null;
  setSelectedCell: (cell: CellInfo | null) => void;
  hoveredCell: CellInfo | null;
  setHoveredCell: (cell: CellInfo | null) => void;
  /** Per-face surface paint targets, keyed by "cx,cz". */
  cellPaints: Record<string, SurfacePaintTarget>;
  setCellPaints: (paints: Record<string, SurfacePaintTarget>) => void;
  /**
   * Per-cell height offset overrides, keyed by "cx,cz".
   * Stores R8 byte values matching DungeonOutputs texture encoding:
   * floor — 128 = neutral, 129+ = raised, 127– = lowered, 0 = pit
   * ceil  — 128 = neutral, 1–127 = raised, 129+ = lowered (inverted), 0 = open sky
   * Used as a fallback store when textures are absent; textures are the authoritative source.
   */
  cellHeights: Record<string, { floor: number; ceil: number }>;
  setCellHeights: (
    heights: Record<string, { floor: number; ceil: number }>,
  ) => void;
  rendererSettings: RendererSettings;
  setRendererSettings: (settings: RendererSettings) => void;
  activeTool: PaintTool | null;
  setActiveTool: (tool: PaintTool | null) => void;
  selectedCells: CellInfo[];
  setSelectedCells: (cells: CellInfo[]) => void;
  cellSkirts: Record<string, CellSkirtTarget>;
  setCellSkirts: (skirts: Record<string, CellSkirtTarget>) => void;
  /** Per-cell collider flag overrides, keyed by "cx,cz". Stores raw R8 byte. Fallback when texture absent. */
  cellColliderFlags: Record<string, number>;
  setCellColliderFlags: (flags: Record<string, number>) => void;
  /** User-defined names for custom flag bits (8, 16, 32, 64, 128). */
  customFlagNames: Record<number, string>;
  setCustomFlagNames: (names: Record<number, string>) => void;
  /** Per-cell decoration placements, keyed by "cx,cz". */
  cellDecorations: Record<string, DecorationPlacement[]>;
  setCellDecorations: (decorations: Record<string, DecorationPlacement[]>) => void;
  generatorOptions: GeneratorOptions | null;
  setGeneratorOptions: (opts: GeneratorOptions | null) => void;
  importRequest: { options: GeneratorOptions; seq: number; importResult?: ImportResult; openSky?: boolean } | null;
  setImportRequest: (req: { options: GeneratorOptions; seq: number; importResult?: ImportResult; openSky?: boolean } | null) => void;
  dungeonLights: LightPlacement[];
  setDungeonLights: (lights: LightPlacement[]) => void;
  /**
   * Mirrors game.dungeon.doors.list to trigger re-renders — DoorRecords are
   * owned/mutated in place by the live DoorsHandle, this is just a change signal.
   */
  doors: DoorRecord[];
  setDoors: (doors: DoorRecord[]) => void;
  skyboxConfig: SkyboxConfig | null;
  setSkyboxConfig: (config: SkyboxConfig | null) => void;
  /** Raw parsed map file from the last import, for accessing editor-extension fields. */
  importRawFile: Record<string, unknown> | null;
  setImportRawFile: (raw: Record<string, unknown> | null) => void;
  /** Custom fluid type registry (id 1-15 -> name/color/density), persisted locally and embedded per-map. */
  fluidDefs: Record<number, FluidDef>;
  setFluidDefs: (defs: Record<number, FluidDef>) => void;
  /** Live per-cell fluid placement for the current dungeon. Rebuilt on every generate/import, not persisted directly. */
  fluidField: FluidField | null;
  setFluidField: (field: FluidField | null) => void;
  /** Renderer-side mesh mirroring fluidField. Rebuilt alongside the renderer. */
  fluidSurface: FluidSurfaceHandle | null;
  setFluidSurface: (surface: FluidSurfaceHandle | null) => void;
}

const DataContext = createContext<DataContextValue>({
  game: null,
  setGame: () => {},
  renderer: null,
  setRenderer: () => {},
  atlasEntries: [],
  setAtlasEntries: () => {},
  atlasConfig: null,
  setAtlasConfig: () => {},
  packedAtlasUrl: null,
  selectedCell: null,
  setSelectedCell: () => {},
  hoveredCell: null,
  setHoveredCell: () => {},
  cellPaints: {},
  setCellPaints: () => {},
  cellHeights: {},
  setCellHeights: () => {},
  rendererSettings: DEFAULT_RENDERER_SETTINGS,
  setRendererSettings: () => {},
  activeTool: null,
  setActiveTool: () => {},
  selectedCells: [],
  setSelectedCells: () => {},
  cellSkirts: {},
  setCellSkirts: () => {},
  cellColliderFlags: {},
  setCellColliderFlags: () => {},
  customFlagNames: {},
  setCustomFlagNames: () => {},
  cellDecorations: {},
  setCellDecorations: () => {},
  generatorOptions: null,
  setGeneratorOptions: () => {},
  importRequest: null,
  setImportRequest: () => {},
  dungeonLights: [],
  setDungeonLights: () => {},
  doors: [],
  setDoors: () => {},
  skyboxConfig: null,
  setSkyboxConfig: () => {},
  importRawFile: null,
  setImportRawFile: () => {},
  fluidDefs: {},
  setFluidDefs: () => {},
  fluidField: null,
  setFluidField: () => {},
  fluidSurface: null,
  setFluidSurface: () => {},
});

export function DataProvider({ children }: { children: ReactNode }) {
  const [game, setGame] = useState<GameInstance | null>(null);
  const [renderer, setRenderer] = useState<DungeonRenderer | null>(null);
  const [atlasEntries, setAtlasEntries] = useState<AtlasEntry[]>([]);
  const [atlasConfig, setAtlasConfig] = useState<AtlasConfig | null>(null);
  const [packedAtlasUrl, setPackedAtlasUrl] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<CellInfo | null>(null);
  const [hoveredCell, setHoveredCell] = useState<CellInfo | null>(null);
  const [cellPaints, setCellPaints] = useState<
    Record<string, SurfacePaintTarget>
  >({});
  const [cellHeights, setCellHeights] = useState<
    Record<string, { floor: number; ceil: number }>
  >({});
  const [rendererSettings, setRendererSettings] = useState<RendererSettings>(() => {
    const saved = loadSettings();
    if (!saved) return DEFAULT_RENDERER_SETTINGS;
    return {
      ...DEFAULT_RENDERER_SETTINGS,
      ...saved,
      surfaceLighting: { ...DEFAULT_RENDERER_SETTINGS.surfaceLighting, ...saved.surfaceLighting },
      outsideLight: { ...DEFAULT_RENDERER_SETTINGS.outsideLight, ...saved.outsideLight },
    };
  });
  const [activeTool, setActiveTool] = useState<PaintTool | null>(null);
  const [selectedCells, setSelectedCells] = useState<CellInfo[]>([]);
  const [cellSkirts, setCellSkirts] = useState<Record<string, CellSkirtTarget>>({});
  const [cellColliderFlags, setCellColliderFlags] = useState<Record<string, number>>({});
  const [customFlagNames, setCustomFlagNames] = useState<Record<number, string>>({});
  const [cellDecorations, setCellDecorations] = useState<Record<string, DecorationPlacement[]>>({});
  const [generatorOptions, setGeneratorOptions] = useState<GeneratorOptions | null>(null);
  const [importRequest, setImportRequest] = useState<{ options: GeneratorOptions; seq: number; importResult?: ImportResult; openSky?: boolean } | null>(null);
  const [dungeonLights, setDungeonLights] = useState<LightPlacement[]>([]);
  const lightRefsRef = useRef<Map<string, THREE.PointLight>>(new Map());
  const [doors, setDoors] = useState<DoorRecord[]>([]);
  const [skyboxConfig, setSkyboxConfig] = useState<SkyboxConfig | null>(null);
  const skyboxLoadedRef = useRef(false);
  const [importRawFile, setImportRawFile] = useState<Record<string, unknown> | null>(null);
  const [fluidDefs, setFluidDefs] = useState<Record<number, FluidDef>>(() => loadFluidDefs() ?? {});
  const [fluidField, setFluidField] = useState<FluidField | null>(null);
  const [fluidSurface, setFluidSurface] = useState<FluidSurfaceHandle | null>(null);

  useEffect(() => {
    if (!atlasConfig) { setPackedAtlasUrl(null); return; }
    const canvas = atlasConfig.packed.texture;
    let url: string;
    let revoked = false;
    (async () => {
      let blob: Blob;
      if (canvas instanceof HTMLCanvasElement) {
        blob = await new Promise<Blob>(res => canvas.toBlob(b => res(b!)));
      } else {
        blob = await (canvas as OffscreenCanvas).convertToBlob();
      }
      if (revoked) return;
      url = URL.createObjectURL(blob);
      setPackedAtlasUrl(url);
    })();
    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [atlasConfig]);

  // Prevent saving empty state before the initial IndexedDB load completes.
  const storageLoadedRef = useRef(false);

  // Restore atlas entries and config from IndexedDB on mount.
  useEffect(() => {
    (async () => {
      try {
        const stored = await loadAtlasEntries();
        if (stored.length === 0) {
          storageLoadedRef.current = true;
          return;
        }
        const entries: AtlasEntry[] = stored.map((s) => ({
          ...s,
          objectUrl: URL.createObjectURL(s.pngBlob),
        }));
        storageLoadedRef.current = true;
        setAtlasEntries(entries);

        const tiles = loadTileAssignments();
        if (!tiles) return;
        const { floorTile, wallTile, ceilTile, floorSkirtTile = '', ceilSkirtTile = '' } = tiles;
        const sources = entries.map((e) => ({
          imageUrl: e.objectUrl,
          atlasJson: e.json,
        }));
        const packed = await loadMultiAtlas(sources, {
          showLoadingScreen: false,
        });
        const resolver = packedAtlasResolver(packed);
        const spriteNames = [
          ...new Set(entries.flatMap((e) => e.spriteNames)),
        ].sort();
        setAtlasConfig({ packed, resolver, spriteNames, floorTile, wallTile, ceilTile, floorSkirtTile, ceilSkirtTile });
      } catch (e) {
        console.warn("Failed to restore atlas from storage:", e);
        storageLoadedRef.current = true;
      }
    })();
  }, []);

  // Persist renderer settings whenever they change.
  useEffect(() => {
    saveSettings(rendererSettings);
  }, [rendererSettings]);

  // Persist the custom fluid type library whenever it changes.
  useEffect(() => {
    saveFluidDefs(fluidDefs);
  }, [fluidDefs]);

  // Persist atlas entries whenever they change (skip until initial load done).
  useEffect(() => {
    if (!storageLoadedRef.current) return;
    saveAtlasEntries(
      atlasEntries.map(({ id, pngName, jsonName, pngBlob, json, spriteNames }) => ({
        id,
        pngName,
        jsonName,
        pngBlob,
        json,
        spriteNames,
      })),
    );
  }, [atlasEntries]);

  // Sync dungeonLights to renderer via addLight/removeLight.
  useEffect(() => {
    if (!renderer) {
      lightRefsRef.current.clear();
      return;
    }
    lightRefsRef.current.forEach((light) => {
      renderer.removeLight(light);
      renderer.camera.remove(light);
    });
    lightRefsRef.current.clear();
    for (const pl of dungeonLights) {
      const light = new THREE.PointLight(pl.color, pl.intensity, pl.distance, pl.decay);
      renderer.addLight(light);
      if (pl.attachToCamera) {
        renderer.camera.add(light);
      } else {
        light.position.set(pl.x, pl.y, pl.z);
      }
      lightRefsRef.current.set(pl.id, light);
    }
  }, [renderer, dungeonLights]);

  // Load skybox from IndexedDB on mount (migrates legacy localStorage entry if present).
  useEffect(() => {
    (async () => {
      try {
        const stored = await loadSkyboxConfig();
        if (stored) setSkyboxConfig(stored);
      } catch (e) {
        console.warn("Failed to restore skybox from storage:", e);
      } finally {
        skyboxLoadedRef.current = true;
      }
    })();
  }, []);

  // Persist skybox config to IndexedDB whenever it changes (skip until initial load done).
  useEffect(() => {
    if (!skyboxLoadedRef.current) return;
    void saveSkyboxConfig(skyboxConfig);
  }, [skyboxConfig]);

  // Persist tile assignments whenever atlasConfig changes.
  useEffect(() => {
    if (!atlasConfig) return;
    saveTileAssignments({
      floorTile: atlasConfig.floorTile,
      wallTile: atlasConfig.wallTile,
      ceilTile: atlasConfig.ceilTile,
      floorSkirtTile: atlasConfig.floorSkirtTile,
      ceilSkirtTile: atlasConfig.ceilSkirtTile,
    });
  }, [atlasConfig]);

  return (
    <DataContext.Provider
      value={{
        game,
        setGame,
        renderer,
        setRenderer,
        atlasEntries,
        setAtlasEntries,
        atlasConfig,
        setAtlasConfig,
        packedAtlasUrl,
        selectedCell,
        setSelectedCell,
        hoveredCell,
        setHoveredCell,
        cellPaints,
        setCellPaints,
        cellHeights,
        setCellHeights,
        rendererSettings,
        setRendererSettings,
        activeTool,
        setActiveTool,
        selectedCells,
        setSelectedCells,
        cellSkirts,
        setCellSkirts,
        cellColliderFlags,
        setCellColliderFlags,
        customFlagNames,
        setCustomFlagNames,
        cellDecorations,
        setCellDecorations,
        generatorOptions,
        setGeneratorOptions,
        importRequest,
        setImportRequest,
        dungeonLights,
        setDungeonLights,
        doors,
        setDoors,
        skyboxConfig,
        setSkyboxConfig,
        importRawFile,
        setImportRawFile,
        fluidDefs,
        setFluidDefs,
        fluidField,
        setFluidField,
        fluidSurface,
        setFluidSurface,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  return useContext(DataContext);
}
