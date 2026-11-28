import { useState } from 'react'
import { Input } from '@/components/ui/input'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { useArchetypes } from '@/hooks/useArchetypes'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { PokemonIconsInput } from '@/components/PokemonIconsInput'
import type { Archetype } from '@/types'

type OpponentDeckFieldProps = {
  value: string
  archetypeId?: string
  onChange: (value: string, archetypeId?: string) => void
  historyOpponents: string[]
}

// Opponent deck input backed by the archetypes table. Picking a suggestion
// links the log to a canonical archetype id; free text is kept as-is so
// off-meta decks and variants still work.
export function OpponentDeckField({ value, archetypeId, onChange, historyOpponents }: OpponentDeckFieldProps) {
  const { archetypes, getArchetype, addCustomArchetype } = useArchetypes()
  const [open, setOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createIcons, setCreateIcons] = useState<string[]>([])

  const selected = getArchetype(archetypeId)
  const lower = value.trim().toLowerCase()

  const archetypeMatches: Archetype[] = lower
    ? archetypes.filter(a => a.name.toLowerCase().includes(lower)).slice(0, 6)
    : []
  const historyMatches = lower
    ? historyOpponents
        .filter(o => o.toLowerCase().includes(lower) && !archetypeMatches.some(a => a.name === o))
        .slice(0, 3)
    : []
  const exactMatch = archetypes.some(a => a.name.toLowerCase() === lower)
  const showCreate = lower.length > 1 && !exactMatch

  function selectArchetype(a: Archetype) {
    onChange(a.name, a.id)
    setOpen(false)
  }

  function selectText(text: string) {
    const byName = archetypes.find(a => a.name.toLowerCase() === text.trim().toLowerCase())
    onChange(text, byName?.id)
    setOpen(false)
  }

  function openCreateDialog() {
    setCreateName(value.trim())
    setCreateIcons([])
    setOpen(false)
    setCreateOpen(true)
  }

  async function createCustom() {
    if (!createName.trim()) return
    const archetype = await addCustomArchetype(createName, createIcons)
    setCreateOpen(false)
    selectArchetype(archetype)
  }

  const rowStyle: React.CSSProperties = {
    width: '100%',
    textAlign: 'left',
    padding: '9px 12px',
    fontSize: 13,
    color: '#1A1814',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  }

  return (
    <div>
      <div style={{ position: 'relative' }}>
        <Input
          placeholder="Opponent deck name"
          value={value}
          onChange={(e) => { onChange(e.target.value, undefined); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          className="py-3"
          style={selected ? { paddingRight: 44 } : undefined}
        />
        {selected && (
          <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>
            <ArchetypeSprite icons={selected.icons} name={selected.name} size={22} />
          </span>
        )}
        {open && (archetypeMatches.length > 0 || historyMatches.length > 0 || showCreate) && (
          <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, marginTop: 4, background: '#FFFFFF', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 8, boxShadow: '0 4px 12px rgba(20,18,14,0.08)', overflow: 'hidden' }}>
            {archetypeMatches.map(a => (
              <button key={a.id} type="button" style={rowStyle} onMouseDown={(e) => e.preventDefault()} onClick={() => selectArchetype(a)}>
                <ArchetypeSprite icons={a.icons} name={a.name} size={22} />
                <span>{a.name}</span>
              </button>
            ))}
            {historyMatches.map(o => (
              <button key={o} type="button" style={rowStyle} onMouseDown={(e) => e.preventDefault()} onClick={() => selectText(o)}>
                <span style={{ width: 22, textAlign: 'center', color: '#8C857A', fontSize: 11 }}>↺</span>
                <span>{o}</span>
              </button>
            ))}
            {showCreate && (
              <button type="button" style={{ ...rowStyle, color: '#5A554C', borderTop: '1px dashed rgba(20,18,14,0.08)' }} onMouseDown={(e) => e.preventDefault()} onClick={openCreateDialog}>
                <span style={{ width: 22, textAlign: 'center', fontWeight: 700 }}>+</span>
                <span>Create "{value.trim()}" as archetype</span>
              </button>
            )}
          </div>
        )}
      </div>
      {historyOpponents.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          {historyOpponents.slice(0, 5).map(opp => (
            <button
              key={opp}
              type="button"
              onClick={() => selectText(opp)}
              style={{ background: '#EFEBE3', border: '1px solid rgba(20,18,14,0.08)', fontSize: 12, color: '#5A554C', padding: '5px 10px', borderRadius: 999, cursor: 'pointer' }}
            >
              {opp}
            </button>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold tracking-tight">New archetype</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4 pt-1">
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Name</p>
              <Input value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="e.g. Dragapult Dusknoir" />
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Pokémon (for the sprite)</p>
              <PokemonIconsInput key={String(createOpen)} value={createIcons} onChange={setCreateIcons} />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                style={{ flex: 1, padding: '12px 16px', background: '#FFFFFF', color: '#1A1814', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 12, fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createCustom}
                style={{ flex: 1, padding: '12px 16px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 12, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
              >
                Create
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
