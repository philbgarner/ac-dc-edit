import Modal from "./Modal";
import { useData } from "../DataContext";
import type { AtlasEntry } from "../DataContext";
import { exportAtlasConfig, exportAtlasEntry } from "../atlasExport";

interface Props {
  onClose: () => void;
}

const row: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  background: "#111830",
  border: "1px solid #1e2a50",
  borderRadius: 3,
  padding: "6px 10px",
  cursor: "pointer",
  fontSize: 12,
  color: "#c8d0f8",
  textAlign: "left",
  width: "100%",
};

export default function ExportAtlasModal({ onClose }: Props) {
  const { atlasConfig, atlasEntries } = useData();

  function handleExportAll() {
    if (!atlasConfig) return;
    void exportAtlasConfig(atlasConfig, "atlas");
    onClose();
  }

  function handleExportEntry(entry: AtlasEntry) {
    exportAtlasEntry(entry);
    onClose();
  }

  return (
    <Modal title="Export Atlas" onClose={onClose} style={{ minWidth: 380 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span style={{ color: "#8090c0", fontSize: 11 }}>
          Export the combined active atlas, or just one loaded set:
        </span>
        <button
          onClick={handleExportAll}
          disabled={!atlasConfig}
          style={{ ...row, opacity: atlasConfig ? 1 : 0.5, cursor: atlasConfig ? "pointer" : "default" }}
        >
          <span>All (combined)</span>
          <span style={{ color: "#6070a0", fontSize: 11 }}>
            {atlasConfig?.spriteNames.length ?? 0} sprites
          </span>
        </button>
        {atlasEntries.map((entry) => (
          <button key={entry.id} onClick={() => handleExportEntry(entry)} style={row}>
            <span>{entry.pngName}</span>
            <span style={{ color: "#6070a0", fontSize: 11 }}>{entry.spriteNames.length} sprites</span>
          </button>
        ))}
        {atlasEntries.length === 0 && !atlasConfig && (
          <span style={{ color: "#506080", fontSize: 12 }}>No atlas loaded yet.</span>
        )}
      </div>
    </Modal>
  );
}
