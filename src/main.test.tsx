// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

const retry = vi.hoisted(() =>
  vi.fn(async (now: string) => {
    throw new Error(`archetype mapping still failing at ${now}`)
  }),
)

vi.mock('./App.tsx', () => ({ default: () => null }))
vi.mock('./db/reconcile', () => ({ startReconciliation: vi.fn() }))
vi.mock('./data/archetypeSeed', () => ({ ensureArchetypeSeed: vi.fn(async () => undefined) }))
vi.mock('./meta/periods', () => ({ ensurePeriodSeed: vi.fn(async () => undefined) }))
vi.mock('./meta/officialImport/importer', () => ({ retryOfficialImportArchetypes: retry }))

describe('app start', () => {
  it('retries pending official import archetypes once, and a failure is not fatal', async () => {
    document.body.innerHTML = '<div id="root"></div>'
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    await import('./main.tsx')
    await new Promise(resolve => setTimeout(resolve, 0))
    process.off('unhandledRejection', unhandled)
    expect(retry).toHaveBeenCalledTimes(1)
    expect(retry).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/))
    expect(unhandled).not.toHaveBeenCalled()
  })
})
