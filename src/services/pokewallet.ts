const BASE_URL = import.meta.env.DEV ? '/api/pokewallet' : 'https://api.pokewallet.io'
const STORAGE_KEY = 'pokewallet_api_key'

export function getApiKey(): string {
  return import.meta.env.VITE_POKEWALLET_API_KEY || localStorage.getItem(STORAGE_KEY) || ''
}

export function setApiKey(key: string): void {
  localStorage.setItem(STORAGE_KEY, key)
}

export function clearApiKey(): void {
  localStorage.removeItem(STORAGE_KEY)
}

// ─── Response types from https://www.pokewallet.io/api-docs ───────────────────

interface PokeWalletPrice {
  sub_type_name: string
  low_price: number
  mid_price: number
  high_price: number
  market_price: number
  direct_low_price: number | null
  updated_at: string
}

interface PokeWalletCardInfo {
  name: string
  clean_name: string
  set_name: string
  set_code: string
  set_id: string
  card_number: string
  rarity: string
  card_type: string
  hp: string
  stage: string | null
  card_text: string | null
  attacks: string[]
  weakness: string
  resistance: string | null
  retreat_cost: string
}

export interface PokeWalletCard {
  id: string
  card_info: PokeWalletCardInfo
  tcgplayer: {
    prices: PokeWalletPrice[]
    url: string
  } | null
  cardmarket: {
    product_name: string
    product_url: string
    prices: {
      variant_type: string
      avg: number
      low: number
      trend: number
      avg1: number
      avg7: number
      avg30: number
      updated_at: string
    }[]
  } | null
}

interface SearchResponse {
  query: string
  results: PokeWalletCard[]
  pagination: {
    page: number
    limit: number
    total: number
    total_pages: number
  }
  metadata: {
    total_count: number
    tcg: number
    cardmarket: number
    tcg_only: number
    cardmarket_only: number
    both_sources: number
  }
}

// ─── Client ──────────────────────────────────────────────────────────────────

async function request<T>(path: string, params?: Record<string, string | number>): Promise<T> {
  const key = getApiKey()
  if (!key) throw new Error('NO_API_KEY')

  const url = new URL(`${BASE_URL}${path}`, window.location.origin)
  if (params) {
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)))
  }

  const res = await fetch(url.toString(), {
    headers: { 'X-API-Key': key },
  })

  if (res.status === 401) throw new Error('INVALID_API_KEY')
  if (res.status === 429) throw new Error('RATE_LIMIT')
  if (!res.ok) throw new Error(`HTTP_${res.status}`)

  return res.json() as Promise<T>
}

export async function searchCards(query: string, page = 1, limit = 20): Promise<SearchResponse> {
  return request<SearchResponse>('/search', { q: query, page, limit })
}

export async function getCard(id: string): Promise<PokeWalletCard> {
  return request<PokeWalletCard>(`/cards/${id}`)
}

export function marketPrice(card: PokeWalletCard): number | null {
  const prices = card.tcgplayer?.prices
  if (!prices?.length) return null
  const normal = prices.find((p) => p.sub_type_name.toLowerCase() === 'normal')
  return (normal ?? prices[0]).market_price ?? null
}

export function deckCardLine(card: PokeWalletCard, quantity: number): string {
  const { name, set_code, card_number } = card.card_info
  return `${quantity} ${name} ${set_code.toUpperCase()} ${card_number}`
}

// ─── Deck import resolver ─────────────────────────────────────────────────────

export interface ResolveResult {
  quantity: number
  name: string
  setCode: string
  cardNumber: string
  card: PokeWalletCard | null
  error?: string
}

export async function resolveCard(
  quantity: number,
  name: string,
  setCode: string,
  cardNumber: string,
): Promise<ResolveResult> {
  const base = { quantity, name, setCode, cardNumber }
  try {
    // Primary: search by set code + card number (most precise)
    const bySetNum = await searchCards(`${setCode} ${cardNumber}`, 1, 10)
    const exactMatch = bySetNum.results.find(
      (r) =>
        r.card_info.set_code.toUpperCase() === setCode &&
        r.card_info.card_number === cardNumber,
    )
    if (exactMatch) return { ...base, card: exactMatch }

    // Fallback: search by name, filter by set + number
    const byName = await searchCards(name, 1, 20)
    const nameMatch = byName.results.find(
      (r) =>
        r.card_info.set_code.toUpperCase() === setCode &&
        r.card_info.card_number === cardNumber,
    )
    if (nameMatch) return { ...base, card: nameMatch }

    // Last resort: best name match (same set code at least)
    const sameSet = byName.results.find(
      (r) => r.card_info.set_code.toUpperCase() === setCode,
    )
    return { ...base, card: sameSet ?? null, error: sameSet ? 'approximate' : 'not_found' }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'unknown'
    return { ...base, card: null, error: msg }
  }
}

export async function resolveDeckList(
  cards: { quantity: number; name: string; setCode: string; cardNumber: string }[],
  onProgress: (done: number, total: number) => void,
): Promise<ResolveResult[]> {
  const results: ResolveResult[] = []
  for (let i = 0; i < cards.length; i++) {
    const { quantity, name, setCode, cardNumber } = cards[i]
    results.push(await resolveCard(quantity, name, setCode, cardNumber))
    onProgress(i + 1, cards.length)
    // Small delay to stay well within rate limits
    if (i < cards.length - 1) await new Promise((r) => setTimeout(r, 150))
  }
  return results
}
