import type { ResolveResult } from './pokewallet'

// [name, setName, cardType]
type CardEntry = [string, string, string]
type CardLookup = Record<string, CardEntry>

let cache: CardLookup | null = null

async function getLookup(): Promise<CardLookup> {
  if (cache) return cache
  const res = await fetch('/card-lookup.json')
  if (!res.ok) throw new Error(`Failed to load card data: ${res.status}`)
  cache = await res.json() as CardLookup
  return cache
}

export async function resolveDeckListLocal(
  cards: { quantity: number; name: string; setCode: string; cardNumber: string }[],
  onProgress: (done: number, total: number) => void,
): Promise<ResolveResult[]> {
  const lookup = await getLookup()
  const results: ResolveResult[] = []

  for (let i = 0; i < cards.length; i++) {
    const { quantity, name, setCode, cardNumber } = cards[i]
    const key = `${setCode.toUpperCase()}|${cardNumber}`
    const entry = lookup[key]

    const [resolvedName, setName, cardType] = entry ?? [name, '', '']
    results.push({
      quantity,
      name,
      setCode,
      cardNumber,
      card: {
        id: `${setCode.toLowerCase()}-${cardNumber}`,
        card_info: {
          name: resolvedName,
          clean_name: resolvedName,
          set_name: setName,
          set_code: setCode.toUpperCase(),
          set_id: '',
          card_number: cardNumber,
          rarity: '',
          card_type: cardType,
          hp: '',
          stage: null,
          card_text: null,
          attacks: [],
          weakness: '',
          resistance: null,
          retreat_cost: '',
        },
        tcgplayer: null,
        cardmarket: null,
      },
      error: entry ? undefined : 'not_found',
    })

    onProgress(i + 1, cards.length)
  }

  return results
}
