import Modal from "./Modal";
import DoorEditor from "./DoorEditor";
import { useData } from "../DataContext";

interface Props {
  onClose: () => void;
}

const panelStyle: React.CSSProperties = {
  position: "fixed",
  right: 12,
  top: 12,
  bottom: 12,
  width: "22rem",
  maxHeight: "calc(100vh - 24px)",
  zIndex: 50,
  background: "#0e1428",
  border: "1px solid #304080",
  borderRadius: 6,
  color: "#c8d0f8",
  fontFamily: "monospace",
  fontSize: 13,
  display: "flex",
  flexDirection: "column",
};

export default function DoorEditorModal({ onClose }: Props) {
  const { renderer } = useData();

  return (
    <Modal onClose={onClose} title="Doors" bare style={panelStyle}>
      {!renderer && (
        <div style={{ color: "#7080b0", fontStyle: "italic", fontSize: 12, marginBottom: 8 }}>
          Renderer not active — doors will apply once a dungeon is generated.
        </div>
      )}
      <DoorEditor />
    </Modal>
  );
}
