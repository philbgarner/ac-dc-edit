import { useMemo, useState } from 'react'
import Modal from './Modal'
import { useData } from '../DataContext'
import type { PackedAtlas } from 'atomic-core'

const TILE_SIZE = 44
const ALL_ATLASES = '__all__'

function spriteStyle(packed: PackedAtlas, atlasUrl: string, name: string, displaySize: number) {
  const sprite = packed.getByName(name)
  if (!sprite) return null
  const atlasW = packed.texture.width
  const atlasH = packed.texture.height
  const spriteW = sprite.uvW * atlasW
  const spriteH = sprite.uvH * atlasH
  const scale = displaySize / Math.max(spriteW, spriteH)
  return {
    width: Math.round(spriteW * scale),
    height: Math.round(spriteH * scale),
    backgroundImage: `url(${atlasUrl})`,
    backgroundPosition: `-${Math.round(sprite.uvX * atlasW * scale)}px -${Math.round(sprite.uvY * atlasH * scale)}px`,
    backgroundSize: `${Math.round(atlasW * scale)}px ${Math.round(atlasH * scale)}px`,
    backgroundRepeat: 'no-repeat' as const,
    imageRendering: 'pixelated' as const,
  }
}

interface Props {
  selected: string
  onSelect: (name: string) => void
  onClose: () => void
}

export default function SpritePickerModal({ selected, onSelect, onClose }: Props) {
  const { atlasConfig, packedAtlasUrl, atlasEntries } = useData()

  const packed = atlasConfig?.packed
  const spriteNames = atlasConfig?.spriteNames ?? []

  // Default to whichever atlas currently owns the selected sprite, so reopening
  // the picker for an existing assignment starts scoped to its own set.
  const [filterId, setFilterId] = useState<string>(() => {
    const owner = atlasEntries.find((e) => e.spriteNames.includes(selected))
    return owner?.id ?? ALL_ATLASES
  })

  const visibleNames = useMemo(() => {
    if (filterId === ALL_ATLASES) return spriteNames
    const entry = atlasEntries.find((e) => e.id === filterId)
    if (!entry) return spriteNames
    const names = new Set(entry.spriteNames)
    return spriteNames.filter((name) => names.has(name))
  }, [filterId, spriteNames, atlasEntries])

  function pick(name: string) {
    onSelect(name)
    onClose()
  }

  return (
    <Modal title="Pick Sprite" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {atlasEntries.length > 1 && (
          <select
            value={filterId}
            onChange={(e) => setFilterId(e.target.value)}
            style={{
              background: '#0d1428', border: '1px solid #1e2a50', borderRadius: 3,
              color: '#c8d0f8', padding: '4px 6px', fontSize: 12, fontFamily: 'monospace',
              alignSelf: 'flex-start',
            }}
          >
            <option value={ALL_ATLASES}>All atlases</option>
            {atlasEntries.map((e) => (
              <option key={e.id} value={e.id}>{e.pngName}</option>
            ))}
          </select>
        )}
        {packed && packedAtlasUrl ? (
          <div style={{
            display: 'flex', flexWrap: 'wrap', gap: 3,
            maxHeight: 320, overflowY: 'auto',
            background: '#0d1020', borderRadius: 4, padding: 6,
            border: '1px solid #1e2a50',
          }}>
            {visibleNames.map(name => {
              const style = spriteStyle(packed, packedAtlasUrl, name, TILE_SIZE)
              if (!style) return null
              const isSelected = name === selected
              return (
                <div
                  key={name}
                  title={name}
                  onClick={() => pick(name)}
                  style={{
                    width: TILE_SIZE, height: TILE_SIZE,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    borderRadius: 3, cursor: 'pointer', flexShrink: 0,
                    outline: isSelected ? '2px solid #4080ff' : '1px solid transparent',
                    background: isSelected ? '#1a2a50' : '#111828',
                  }}
                >
                  <div style={style} />
                </div>
              )
            })}
          </div>
        ) : (
          <span style={{ color: '#506080', fontSize: 12, fontStyle: 'italic' }}>
            Load an atlas first to pick sprites.
          </span>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            style={{
              background: 'none', border: '1px solid #304060', borderRadius: 3,
              color: '#8090c0', padding: '4px 14px', cursor: 'pointer', fontSize: 12,
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  )
}
