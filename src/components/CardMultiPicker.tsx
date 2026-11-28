import { Input } from '@/components/ui/input'
import type { DeckCard } from '@/types'

type Props = {
  deckCards?: DeckCard[]
  value: string
  onChange: (v: string) => void
  placeholder?: string
}

function parseSelected(value: string): string[] {
  return value ? value.split(',').map(s => s.trim()).filter(Boolean) : []
}

export function CardMultiPicker({ deckCards, value, onChange, placeholder = 'Card names' }: Props) {
  if (!deckCards || deckCards.length === 0) {
    return (
      <Input
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="py-2 text-sm"
      />
    )
  }

  const selected = parseSelected(value)

  function toggle(name: string) {
    const next = selected.includes(name)
      ? selected.filter(n => n !== name)
      : [...selected, name]
    onChange(next.join(', '))
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {deckCards.map((card) => {
        const isSelected = selected.includes(card.name)
        return (
          <button
            key={card.pokewalletId || card.name}
            type="button"
            onClick={() => toggle(card.name)}
            className={`px-2.5 py-1 rounded-full border text-xs font-medium transition-colors ${
              isSelected
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background border-border text-foreground hover:bg-muted'
            }`}
          >
            {card.name}
            {card.quantity > 1 && (
              <span className="opacity-50 ml-0.5">×{card.quantity}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
