import type { JSX } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { decklistText } from '@/meta/decklistText'
import type { MetaDecklist } from '@/meta/types'

const SECTION_LABEL = { pokemon: 'Pokémon', trainer: 'Trainer', energy: 'Energy' } as const

function copyList(d: MetaDecklist) {
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(decklistText(d.cards)))
    .then(() => toast.success('Decklist copied'))
    .catch(() => toast.error('Could not copy the decklist'))
}

/** The cards of one decklist by section, with the "Copy list" action. */
export function DecklistCards({ d }: { d: MetaDecklist }): JSX.Element {
  return (
    <div className="grid gap-2 border-t border-border px-3 py-2">
      {(['pokemon', 'trainer', 'energy'] as const).map(section => {
        const cards = d.cards.filter(c => c.section === section)
        if (cards.length === 0) return null
        return (
          <div key={section} className="grid gap-0.5">
            <h4 className="text-xs font-semibold text-muted-foreground">{SECTION_LABEL[section]}</h4>
            <ul className="grid gap-0.5 text-sm">
              {cards.map(c => (
                <li key={`${c.set}-${c.number}-${c.name}`} className="flex justify-between gap-2">
                  <span>{`${c.count} ${c.name}`}</span>
                  <span className="text-xs text-muted-foreground">{`${c.set} ${c.number}`}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      <Button variant="outline" className="min-h-10 justify-self-start" onClick={() => copyList(d)}>
        Copy list
      </Button>
    </div>
  )
}
