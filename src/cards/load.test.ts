import { beforeEach, describe, expect, it, vi } from 'vitest'
import { smallArtifact } from './__fixtures__/artifact.ts'
import { CARD_KNOWLEDGE_URL, loadCardKnowledge, resetCardKnowledgeCache } from './load.ts'
import { CardKnowledgeFormatError } from './schema.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('loadCardKnowledge', () => {
  beforeEach(() => resetCardKnowledgeCache())

  it('fetches CARD_KNOWLEDGE_URL once and memoizes', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(smallArtifact))
    const first = await loadCardKnowledge(fetchImpl)
    const second = await loadCardKnowledge(fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledWith(CARD_KNOWLEDGE_URL)
    expect(first.artifact.dataVersion).toBe(smallArtifact.dataVersion)
    expect(second).toBe(first)
  })

  it('failed load is retried on the next call', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(jsonResponse(smallArtifact))
    await expect(loadCardKnowledge(fetchImpl)).rejects.toThrow('offline')
    const index = await loadCardKnowledge(fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(index.artifact.cards.length).toBe(smallArtifact.cards.length)
  })

  it('404 rejects with card_data_http_404', async () => {
    const fetchImpl = vi.fn(async () => new Response('missing', { status: 404 }))
    await expect(loadCardKnowledge(fetchImpl)).rejects.toThrow('card_data_http_404')
  })

  it('wrong schemaVersion rejects with CardKnowledgeFormatError', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ...smallArtifact, schemaVersion: 2 }))
    await expect(loadCardKnowledge(fetchImpl)).rejects.toBeInstanceOf(CardKnowledgeFormatError)
  })

  it('concurrent calls share one fetch', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(smallArtifact))
    const [a, b] = await Promise.all([loadCardKnowledge(fetchImpl), loadCardKnowledge(fetchImpl)])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
  })

  it('a 200 response with an HTML body rejects with CardKnowledgeFormatError', async () => {
    const fetchImpl = vi.fn(async () => new Response('<!doctype html><html></html>', { status: 200 }))
    await expect(loadCardKnowledge(fetchImpl)).rejects.toBeInstanceOf(CardKnowledgeFormatError)
  })
})
