import Modal from './Modal'
import FluidDefEditor from './FluidDefEditor'
import { useData } from '../DataContext'

interface Props {
  onClose: () => void
}

const panelStyle: React.CSSProperties = {
  position: 'fixed',
  right: 12,
  top: 12,
  bottom: 12,
  width: '22rem',
  maxHeight: 'calc(100vh - 24px)',
  zIndex: 50,
  background: '#0e1428',
  border: '1px solid #304080',
  borderRadius: 6,
  color: '#c8d0f8',
  fontFamily: 'monospace',
  fontSize: 13,
  display: 'flex',
  flexDirection: 'column',
}

export default function FluidDefsModal({ onClose }: Props) {
  const { fluidDefs, setFluidDefs, renderer } = useData()

  return (
    <Modal onClose={onClose} title="Fluid Types" bare style={panelStyle}>
      {!renderer && (
        <div style={{ color: '#7080b0', fontStyle: 'italic', fontSize: 12, marginBottom: 8 }}>
          Renderer not active — fluid types will apply once a dungeon is generated.
        </div>
      )}
      <FluidDefEditor fluidDefs={fluidDefs} onChange={setFluidDefs} />
    </Modal>
  )
}
