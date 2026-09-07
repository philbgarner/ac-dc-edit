import type { FluidDef } from 'atomic-core'
import { hexToRgb01, rgb01ToHex } from '../colorUtils'

interface Props {
  fluidDefs: Record<number, FluidDef>
  onChange: (defs: Record<number, FluidDef>) => void
}

const MAX_FLUID_ID = 15

const inputStyle: React.CSSProperties = {
  background: '#0d1b2a', border: '1px solid #1e3050', borderRadius: 3,
  color: '#e0e8ff', fontSize: 11, padding: '1px 4px',
}

const btnStyle: React.CSSProperties = {
  background: 'none', border: '1px solid #304060', borderRadius: 3,
  color: '#8090c0', cursor: 'pointer', fontSize: 11,
  padding: '1px 5px', lineHeight: 1.4,
}

export default function FluidDefEditor({ fluidDefs, onChange }: Props) {
  const ids = Object.keys(fluidDefs).map(Number).sort((a, b) => a - b)
  const full = ids.length >= MAX_FLUID_ID

  function update(id: number, patch: Partial<FluidDef>) {
    onChange({ ...fluidDefs, [id]: { ...fluidDefs[id], ...patch } })
  }

  function remove(id: number) {
    const next = { ...fluidDefs }
    delete next[id]
    onChange(next)
  }

  function addFluid() {
    let id = 1
    while (fluidDefs[id] && id <= MAX_FLUID_ID) id++
    if (id > MAX_FLUID_ID) return
    onChange({ ...fluidDefs, [id]: { name: `Fluid ${id}`, color: [0.2, 0.45, 0.9], density: 1 } })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {ids.map((id) => {
        const def = fluidDefs[id]!
        return (
          <div key={id} style={{ border: '1px solid #1e3050', borderRadius: 4, padding: '4px 6px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ color: '#506080', fontSize: 10, minWidth: 16 }}>#{id}</span>
              <input
                type="color"
                value={rgb01ToHex(def.color)}
                onChange={(e) => update(id, { color: hexToRgb01(e.target.value) })}
                title="Fluid color"
                style={{ width: 28, height: 20, border: '1px solid #304060', borderRadius: 3, cursor: 'pointer', background: 'none', padding: 1 }}
              />
              <input
                type="text"
                value={def.name}
                onChange={(e) => update(id, { name: e.target.value })}
                style={{ ...inputStyle, flex: 1 }}
              />
              <button onClick={() => remove(id)} style={{ ...btnStyle, color: '#905050' }}>×</button>
            </div>
            <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ color: '#506080', fontSize: 10, minWidth: 52 }}>density</span>
              <input
                type="number"
                step="0.1"
                value={def.density}
                onChange={(e) => update(id, { density: Number(e.target.value) })}
                style={{ ...inputStyle, width: 56 }}
              />
            </div>
            <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ color: '#506080', fontSize: 10, minWidth: 52 }}>opacity</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={def.opacity ?? 0.85}
                onChange={(e) => update(id, { opacity: Number(e.target.value) })}
                style={{ flex: 1 }}
              />
              <span style={{ color: '#8090c0', fontSize: 10, minWidth: 28, textAlign: 'right' }}>
                {(def.opacity ?? 0.85).toFixed(2)}
              </span>
            </div>
            <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ color: '#506080', fontSize: 10, minWidth: 52 }}>refraction</span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={def.refractionIndex ?? 0}
                onChange={(e) => update(id, { refractionIndex: Number(e.target.value) })}
                style={{ flex: 1 }}
              />
              <span style={{ color: '#8090c0', fontSize: 10, minWidth: 28, textAlign: 'right' }}>
                {(def.refractionIndex ?? 0).toFixed(2)}
              </span>
            </div>
            <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ color: '#506080', fontSize: 10, minWidth: 52 }}>glow</span>
              <input
                type="color"
                value={rgb01ToHex(def.glowColor ?? [0, 0, 0])}
                onChange={(e) => update(id, { glowColor: hexToRgb01(e.target.value) })}
                title="Glow color"
                style={{ width: 28, height: 20, border: '1px solid #304060', borderRadius: 3, cursor: 'pointer', background: 'none', padding: 1 }}
              />
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={def.glowIntensity ?? 0}
                onChange={(e) => update(id, { glowIntensity: Number(e.target.value) })}
                style={{ flex: 1 }}
              />
              <span style={{ color: '#8090c0', fontSize: 10, minWidth: 28, textAlign: 'right' }}>
                {(def.glowIntensity ?? 0).toFixed(2)}
              </span>
            </div>
          </div>
        )
      })}

      <button onClick={addFluid} disabled={full} style={{ ...btnStyle, marginTop: 2, opacity: full ? 0.4 : 1 }}>
        {full ? 'max 15 fluid types' : '+ add fluid type'}
      </button>

      {ids.length > 0 && (
        <div style={{ color: '#506080', fontSize: 10 }}>
          {ids.length} fluid type{ids.length !== 1 ? 's' : ''}
        </div>
      )}
    </div>
  )
}
