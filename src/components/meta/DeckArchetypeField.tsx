import { useId, useMemo, useState, type JSX } from 'react'
import { toast } from 'sonner'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { MetaSheet } from '@/components/meta/MetaSheet'
import { Input } from '@/components/ui/input'
import { setDeckArchetype, setVersionArchetype } from '@/db/deckArchetypeRepo'
import { useArchetypes } from '@/hooks/useArchetypes'
import { cn } from '@/lib/utils'
import { findByExactName } from '@/meta/archetypeSync'
import type { Archetype, Deck, DeckVersion } from '@/types'

const ACTION = 'inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg px-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const MAX_ROWS = 100

function ArchetypePicker(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  archetypes: Archetype[]
  selectedId: string | undefined
  onPick: (id: string) => void
  onClear?: { label: string; run: () => void }
}): JSX.Element {
  const { open, onOpenChange, title, archetypes, selectedId, onPick, onClear } = props
  const [query, setQuery] = useState('')
  const searchId = useId()
  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase()
    return archetypes.filter(a => wanted === '' || a.name.toLowerCase().includes(wanted)).slice(0, MAX_ROWS)
  }, [archetypes, query])

  return (
    <MetaSheet open={open} onOpenChange={onOpenChange} title={title}>
      <div className="grid min-w-0 gap-3">
        <label htmlFor={searchId} className="sr-only">
          Search archetypes
        </label>
        <Input id={searchId} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search archetypes" className="min-h-10" />
        {onClear && (
          <button type="button" onClick={onClear.run} className="flex min-h-10 items-center rounded-lg border border-border px-3 text-left text-sm font-medium">
            {onClear.label}
          </button>
        )}
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No archetype matches</p>
        ) : (
          <ul className="grid min-w-0">
            {shown.map(a => (
              <li key={a.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  aria-pressed={a.id === selectedId}
                  onClick={() => onPick(a.id)}
                  className={cn(
                    'flex min-h-10 w-full min-w-0 items-center gap-3 rounded-lg px-1 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    a.id === selectedId && 'font-semibold',
                  )}
                >
                  <ArchetypeSprite icons={a.icons} name={a.name} size={24} />
                  <span className="min-w-0 flex-1 truncate">{a.name}</span>
                  {a.id === selectedId && <span className="text-xs text-muted-foreground">Selected</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </MetaSheet>
  )
}

async function save(write: () => Promise<void>): Promise<boolean> {
  try {
    await write()
    return true
  } catch {
    toast.error('Could not save the archetype')
    return false
  }
}

type Props = { kind: 'deck'; deck: Deck } | { kind: 'version'; version: DeckVersion; deck: Deck }

/**
 * The competitive archetype of a deck, or of one version (which overrides its deck's). Setting it is
 * always an explicit tap: a name match is only suggested, never written.
 */
export function DeckArchetypeField(props: Props): JSX.Element {
  const { archetypes, getArchetype, loading } = useArchetypes()
  const [open, setOpen] = useState(false)
  const nameOf = (id: string | undefined): string => (id === undefined ? '' : (getArchetype(id)?.name ?? (loading ? id : `Unknown archetype (${id})`)))

  if (props.kind === 'deck') {
    const { deck } = props
    const suggestion = deck.archetypeId === undefined && deck.archetype.trim() !== '' ? findByExactName(archetypes, deck.archetype) : null
    const set = async (id: string | null) => {
      if (await save(() => setDeckArchetype(deck.id, id))) setOpen(false)
    }
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 py-1 text-sm">
        <span className="min-w-0 break-words">{`Competitive archetype: ${deck.archetypeId === undefined ? 'Not set' : nameOf(deck.archetypeId)}`}</span>
        <span aria-hidden className="text-muted-foreground">·</span>
        <button
          type="button"
          aria-label={`${deck.archetypeId === undefined ? 'Set' : 'Change'} competitive archetype of ${deck.name}`}
          onClick={() => setOpen(true)}
          className={ACTION}
        >
          {deck.archetypeId === undefined ? 'Set' : 'Change'}
        </button>
        {suggestion && (
          <button type="button" aria-label={`Use ${suggestion.name} for ${deck.name}`} onClick={() => void set(suggestion.id)} className={ACTION}>
            {`Use ${suggestion.name}?`}
          </button>
        )}
        {open && (
          <ArchetypePicker
            open
            onOpenChange={setOpen}
            title={`Competitive archetype of ${deck.name}`}
            archetypes={archetypes}
            selectedId={deck.archetypeId}
            onPick={id => void set(id)}
            onClear={deck.archetypeId === undefined ? undefined : { label: 'Not set', run: () => void set(null) }}
          />
        )}
      </div>
    )
  }

  const { version, deck } = props
  const overridden = version.archetypeId !== undefined
  const set = async (id: string | null) => {
    if (await save(() => setVersionArchetype(version.id, id))) setOpen(false)
  }
  const inherited = deck.archetypeId === undefined ? '' : ` (${nameOf(deck.archetypeId)})`
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 py-1 text-sm">
      <span className="min-w-0 break-words">{overridden ? `Archetype: ${nameOf(version.archetypeId)}` : `Archetype: Same as deck${inherited}`}</span>
      <span aria-hidden className="text-muted-foreground">·</span>
      <button type="button" aria-label={`${overridden ? 'Change' : 'Override'} archetype of ${version.versionLabel}`} onClick={() => setOpen(true)} className={ACTION}>
        {overridden ? 'Change' : 'Override'}
      </button>
      {overridden && (
        <button type="button" aria-label={`Use deck's archetype for ${version.versionLabel}`} onClick={() => void set(null)} className={ACTION}>
          {"Use deck's"}
        </button>
      )}
      {open && (
        <ArchetypePicker
          open
          onOpenChange={setOpen}
          title={`Archetype of ${version.versionLabel}`}
          archetypes={archetypes}
          selectedId={version.archetypeId}
          onPick={id => void set(id)}
        />
      )}
    </div>
  )
}
