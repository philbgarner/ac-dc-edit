import { useState, useRef } from "react";
import { exportDungeonMap, dungeonMapFromJson } from "atomic-core";
import type { BspDungeonOutputs } from "atomic-core";
import { useData } from "../DataContext";
import { hexToRgb01 } from "../colorUtils";
import ExportAtlasModal from "./ExportAtlasModal";
import AtlasImportModal from "./AtlasImportModal";
import AtlasEditorModal from "./AtlasEditorModal";
import DungeonSettingsModal from "./DungeonSettingsModal";
import DungeonLightsModal from "./DungeonLightsModal";
import DoorEditorModal from "./DoorEditorModal";
import NewMapModal from "./NewMapModal";
import FluidDefsModal from "./FluidDefsModal";
import { serializeFluidField } from "../fluidHelpers";

interface Props {
  onOpenMapEditor: () => void;
}

export default function Toolbar({ onOpenMapEditor }: Props) {
  const [showImport, setShowImport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showNewMap, setShowNewMap] = useState(false);
  const [showLights, setShowLights] = useState(false);
  const [showDoors, setShowDoors] = useState(false);
  const [showFluids, setShowFluids] = useState(false);
  const [showAtlasEditor, setShowAtlasEditor] = useState(false);
  const [showExportAtlas, setShowExportAtlas] = useState(false);
  const { game, generatorOptions, setImportRequest, setImportRawFile, cellDecorations, rendererSettings, skyboxConfig, atlasConfig, atlasEntries, fluidField, fluidDefs } = useData();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExport = () => {
    if (!game?.dungeon.outputs || !generatorOptions) return;
    const entities = Object.values(cellDecorations)
      .flat()
      .map((d) => ({
        kind: "decoration" as const,
        x: d.x,
        z: d.z,
        type: d.type || "decoration",
        sprite: d.sprite,
        ...(d.offsetX !== undefined && { offsetX: d.offsetX }),
        ...(d.offsetZ !== undefined && { offsetZ: d.offsetZ }),
        ...(d.offsetY !== undefined && { offsetY: d.offsetY }),
        ...(d.yaw !== undefined && { yaw: d.yaw }),
        ...(d.scale !== undefined && { scale: d.scale }),
        ...(d.blocksMove !== undefined && { blocksMove: d.blocksMove }),
        ...(d.customAttrs ?? {}),
      }));
    const mapFile = exportDungeonMap(game.dungeon.outputs as BspDungeonOutputs, {
      generatorOptions,
      rendererOptions: {
        ...rendererSettings,
        outsideLight: {
          brightness: rendererSettings.outsideLight.brightness,
          color: hexToRgb01(rendererSettings.outsideLight.color),
        },
      },
      paintMap: game.dungeon.paintMap,
      doors: game.dungeon.doors.list,
    });
    const editorFile = {
      ...mapFile,
      ...(entities.length > 0 && { entities }),
      ...(skyboxConfig && { skyboxConfig }),
      ...(fluidField && { fluid: serializeFluidField(fluidField) }),
      ...(Object.keys(fluidDefs).length > 0 && { fluidDefs }),
    };
    const blob = new Blob([JSON.stringify(editorFile)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dungeon.acmap";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const jsonStr = ev.target?.result as string;
        const rawFile = JSON.parse(jsonStr) as Record<string, unknown>;
        const result = dungeonMapFromJson(jsonStr);
        setImportRawFile(rawFile);
        setImportRequest({
          options: result.generatorOptions,
          seq: Date.now(),
          importResult: result,
        });
      } catch {
        alert("Failed to import dungeon map. The file may be invalid.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const btnStyle: React.CSSProperties = {
    background: "#1a2040",
    border: "1px solid #4060c0",
    borderRadius: 3,
    color: "#c8d0f8",
    padding: "3px 10px",
    cursor: "pointer",
    fontSize: 12,
  };

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".acmap,.json"
        onChange={handleImportFile}
        style={{ display: "none" }}
      />
      <div
        style={{
          position: "fixed",
          bottom: "1rem",
          right: "1rem",
          display: "flex",
          alignItems: "center",
          gap: 12,
          background: "rgba(0,0,0,0.75)",
          border: "1px solid #304080",
          borderRadius: 4,
          padding: "8px 16px",
          color: "#c8d0f8",
          fontFamily: "monospace",
          fontSize: 12,
          zIndex: 10,
          pointerEvents: "auto",
        }}
      >
        <span>WASD/Arrows: move</span>
        <span style={{ opacity: 0.4 }}>|</span>
        <span>Q/E: turn</span>
        <span style={{ opacity: 0.4 }}>|</span>
        <button onClick={() => setShowNewMap(true)} style={btnStyle}>
          New Map
        </button>
        <button onClick={handleExport} style={btnStyle}>
          Export Map
        </button>
        <button onClick={() => fileInputRef.current?.click()} style={btnStyle}>
          Import Map
        </button>
        <button
          onClick={() => setShowExportAtlas(true)}
          disabled={!atlasConfig && atlasEntries.length === 0}
          title={atlasConfig || atlasEntries.length > 0 ? "Download an atlas as PNG + JSON" : "Load an atlas first"}
          style={{ ...btnStyle, opacity: atlasConfig || atlasEntries.length > 0 ? 1 : 0.5 }}
        >
          Export Atlas
        </button>
        <button onClick={() => setShowImport(true)} style={btnStyle}>
          Import Atlas
        </button>
        <button onClick={() => setShowAtlasEditor(true)} style={btnStyle}>
          Atlas Editor
        </button>
        <button onClick={() => setShowLights(true)} style={btnStyle}>
          Lights
        </button>
        <button onClick={() => setShowDoors(true)} style={btnStyle}>
          Doors
        </button>
        <button onClick={() => setShowFluids(true)} style={btnStyle}>
          Fluids
        </button>
        <button onClick={() => setShowSettings(true)} style={btnStyle}>
          Settings
        </button>
        <button onClick={onOpenMapEditor} style={btnStyle}>
          Wall Editor
        </button>
      </div>

      {showNewMap && <NewMapModal onClose={() => setShowNewMap(false)} />}
      {showExportAtlas && (
        <ExportAtlasModal onClose={() => setShowExportAtlas(false)} />
      )}
      {showImport && <AtlasImportModal onClose={() => setShowImport(false)} />}
      {showAtlasEditor && (
        <AtlasEditorModal onClose={() => setShowAtlasEditor(false)} />
      )}
      {showSettings && (
        <DungeonSettingsModal onClose={() => setShowSettings(false)} />
      )}
      {showLights && (
        <DungeonLightsModal onClose={() => setShowLights(false)} />
      )}
      {showDoors && (
        <DoorEditorModal onClose={() => setShowDoors(false)} />
      )}
      {showFluids && (
        <FluidDefsModal onClose={() => setShowFluids(false)} />
      )}
    </>
  );
}
