import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { db } from '@/db/database'
import { useMatches } from '@/hooks/useMatches'
import { useArchetypes } from '@/hooks/useArchetypes'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { OpponentDeckField } from '@/components/OpponentDeckField'
import { groupUnmappedOpponents } from '@/utils/opponentMerge'
import { useLang } from '@/hooks/useLang'

export default function MergeOpponents() {
  const navigate = useNavigate()
  const { t } = useLang()
  const { matches, refresh } = useMatches()
  const { archetypes, getArchetype, refresh: refreshArchetypes } = useArchetypes()
  const [assigning, setAssigning] = useState<string | null>(null)
  const [newArchetypeText, setNewArchetypeText] = useState('')

  const groups = groupUnmappedOpponents(matches)
  const mappedCount = matches.filter(m => m.opponentArchetypeId).length

  async function assign(text: string, archetypeId: string) {
    const archetype = getArchetype(archetypeId)
    if (!archetype) return
    setAssigning(text)
    try {
      const updated = await db.matchLogs
        .filter(m => !m.opponentArchetypeId && m.opponentDeck.trim() === text)
        .modify({ opponentArchetypeId: archetypeId })
      await refresh()
      toast.success(t(
        `${updated} matches linked to ${archetype.name}`,
        `${updated} partidas vinculadas a ${archetype.name}`,
      ))
    } finally {
      setAssigning(null)
    }
  }

  return (
    <div className="min-h-svh flex flex-col bg-background">
      <header className="sticky top-0 z-10 bg-background px-4 pt-2.5 pb-3 flex items-center gap-3 border-b border-border">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-8 h-8 rounded-full flex items-center justify-center bg-card border border-border text-muted-foreground cursor-pointer"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <div className="flex-1">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            {t('Merge opponents', 'Unificar rivales')}
          </h1>
          <p className="text-xs text-muted-foreground">
            {t(
              `${groups.length} unmapped · ${mappedCount} already linked`,
              `${groups.length} sin asignar · ${mappedCount} ya vinculadas`,
            )}
          </p>
        </div>
      </header>

      <main className="flex-1 px-4 py-6 flex flex-col gap-3 max-w-xl w-full mx-auto">
        {groups.length === 0 && (
          <div className="bg-card rounded-2xl px-4 py-8 text-center" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <p className="text-sm font-medium text-foreground">
              {t('All opponents are linked to an archetype', 'Todos los rivales están vinculados a un arquetipo')}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {t('New matches logged with the picker are linked automatically.', 'Las partidas nuevas registradas con el selector se vinculan solas.')}
            </p>
          </div>
        )}

        {groups.map(g => (
          <div
            key={g.text}
            className="bg-card rounded-2xl px-4 py-3.5 flex items-center gap-3"
            style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)', opacity: assigning === g.text ? 0.6 : 1 }}
          >
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-foreground truncate">{g.text}</p>
              <p className="text-xs text-muted-foreground">
                {g.count} {t(g.count === 1 ? 'match' : 'matches', g.count === 1 ? 'partida' : 'partidas')}
              </p>
            </div>
            <div style={{ width: 200, flexShrink: 0 }}>
              <Select value="" onValueChange={(v) => assign(g.text, v)} disabled={assigning !== null}>
                <SelectTrigger className="py-2 text-xs">
                  <SelectValue placeholder={t('Assign archetype…', 'Asignar arquetipo…')} />
                </SelectTrigger>
                <SelectContent>
                  {archetypes.map(a => (
                    <SelectItem key={a.id} value={a.id}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <ArchetypeSprite icons={a.icons} name={a.name} size={18} />
                        {a.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        ))}

        {groups.length > 0 && (
          <div className="mt-2">
            <p className="text-xs text-muted-foreground mb-2">
              {t(
                "Missing an archetype? Create it by typing below and it will appear in the list.",
                '¿Falta un arquetipo? Créalo escribiendo abajo y aparecerá en la lista.',
              )}
            </p>
            <OpponentDeckField
              value={newArchetypeText}
              onChange={(value, archetypeId) => {
                setNewArchetypeText(archetypeId ? '' : value)
                if (archetypeId) refreshArchetypes()
              }}
              historyOpponents={[]}
            />
          </div>
        )}
      </main>
    </div>
  )
}
