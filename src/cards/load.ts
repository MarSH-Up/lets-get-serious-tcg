import { createCardIndex } from './lookup.ts'
import { parseCardKnowledgeText } from './schema.ts'
import type { CardIndex } from './types.ts'

export const CARD_KNOWLEDGE_URL = '/cards/card-knowledge.v1.json'

let cached: Promise<CardIndex> | null = null

async function fetchIndex(fetchImpl: typeof fetch): Promise<CardIndex> {
  const response = await fetchImpl(CARD_KNOWLEDGE_URL)
  if (!response.ok) throw new Error(`card_data_http_${response.status}`)
  return createCardIndex(parseCardKnowledgeText(await response.text()))
}

/** Memoized per session; a failed load is not memoized, so the next call retries. */
export function loadCardKnowledge(fetchImpl: typeof fetch = (...args) => fetch(...args)): Promise<CardIndex> {
  if (cached) return cached
  const guarded: Promise<CardIndex> = fetchIndex(fetchImpl).catch((error: unknown) => {
    if (cached === guarded) cached = null
    throw error
  })
  cached = guarded
  return guarded
}

/** Tests only. */
export function resetCardKnowledgeCache(): void {
  cached = null
}
