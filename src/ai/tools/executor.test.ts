import { beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { CLIENT_TOOLS, TOOL_CALL_CAPS, toolResultSchema } from '../../../shared/ai/tools.ts'
import { MAX_TOOL_CALLS_PER_REVIEW } from '../../../shared/ai/limits.ts'
import type { ClientToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { byteLength } from '../../../shared/ai/anonymize.ts'
import { createToolContext, fitToBytes, rate } from './context'
import type { ToolContext } from './context'
import { executeToolCall as run } from './executor'
import { TOOL_HANDLERS } from './registry'
import type { ToolHandler } from './registry'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const ctx = () => createToolContext({ now: NOW, scrub: t => t })

/** Each test works on its own copy: the registry itself is frozen. */
let handlers: Partial<Record<ClientToolName, ToolHandler>> = {}
beforeEach(() => {
  handlers = { ...TOOL_HANDLERS }
})

function stub(name: ClientToolName, handler: ToolHandler): void {
  handlers[name] = handler
}

const executeToolCall = (call: { name: string; arguments: string }, c: ToolContext) => run(call, c, handlers)

const DECK_LIST_ARGS = JSON.stringify({ deckVersionId: 'v1' })

describe('executeToolCall', () => {
  it('unknown tool returns unknown_tool', async () => {
    const result = await executeToolCall({ name: 'drop_tables', arguments: '{}' }, ctx())
    expect(result).toMatchObject({ ok: false, tool: 'drop_tables', error: 'unknown_tool' })
  })

  it('get_card is not a client tool and returns unknown_tool', async () => {
    const result = await executeToolCall({ name: 'get_card', arguments: JSON.stringify({ name: 'x', setCode: null, number: null }) }, ctx())
    expect(result).toMatchObject({ ok: false, tool: 'get_card', error: 'unknown_tool' })
  })

  it('malformed JSON arguments return invalid_input', async () => {
    const result = await executeToolCall({ name: 'get_deck_list', arguments: '{not json' }, ctx())
    expect(result).toMatchObject({ ok: false, tool: 'get_deck_list', error: 'invalid_input' })
  })

  it('an extra argument key returns invalid_input', async () => {
    let ran = false
    stub('get_deck_list', async () => { ran = true; throw new Error('must not run') })
    const result = await executeToolCall({ name: 'get_deck_list', arguments: JSON.stringify({ deckVersionId: 'v1', sql: 'select 1' }) }, ctx())
    expect(result).toMatchObject({ ok: false, error: 'invalid_input' })
    expect(ran).toBe(false)
  })

  it('a handler throwing returns unavailable with the fixed message and no error text', async () => {
    stub('get_deck_list', async () => { throw new Error('SECRET-INTERNAL-TEXT at /Users/x') })
    const result = await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, ctx())
    expect(result).toEqual({ ok: false, tool: 'get_deck_list', error: 'unavailable', message: 'This data could not be read' })
    expect(JSON.stringify(result)).not.toContain('SECRET-INTERNAL-TEXT')
  })

  it('never throws, even when the handler rejects with a non-Error', async () => {
    stub('get_deck_list', () => Promise.reject('plain string'))
    await expect(executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, ctx())).resolves.toMatchObject({ error: 'unavailable' })
    stub('get_deck_list', () => { throw undefined })
    await expect(executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, ctx())).resolves.toMatchObject({ error: 'unavailable' })
    await expect(executeToolCall({ name: 'get_deck_list', arguments: undefined as unknown as string }, ctx())).resolves.toMatchObject({ ok: false })
  })

  it('a tool without a registered handler returns unavailable', async () => {
    delete handlers.get_deck_list
    const result = await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, ctx())
    expect(result).toMatchObject({ ok: false, error: 'unavailable' })
  })

  it('every ok result validates against toolResultSchema; a bad one is invalid_result', async () => {
    const good: ToolResult = {
      ok: true,
      tool: 'get_deck_list',
      data: { deckVersionId: 'v1', label: 'v1', cardCount: 0, cards: [] },
      provenance: { source: 'personal_db', asOf: NOW.toISOString(), description: 'd', methodology: 'lgs-stats-6.3' },
      coverage: { numerator: 0, denominator: 0, unit: 'cards', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    stub('get_deck_list', async () => good)
    const ok = await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, ctx())
    expect(toolResultSchema('get_deck_list').safeParse(ok).success).toBe(true)
    expect(ok.ok).toBe(true)

    stub('get_deck_list', async () => ({ ...good, data: { deckVersionId: 'v1' } }))
    const bad = await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, ctx())
    expect(bad).toMatchObject({ ok: false, tool: 'get_deck_list', error: 'invalid_result' })

    stub('get_deck_list', async () => ({ ...good, tool: 'get_my_matches' }))
    expect(await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, ctx())).toMatchObject({ error: 'invalid_result' })
  })

  it('a result still over the byte limit is replaced by cap_reached', async () => {
    const result: ToolResult = {
      ok: true,
      tool: 'get_deck_list',
      data: { deckVersionId: 'v1', label: 'v1', cardCount: 0, cards: [] },
      provenance: { source: 'personal_db', asOf: NOW.toISOString(), description: 'd', methodology: 'lgs-stats-6.3' },
      coverage: { numerator: 0, denominator: 0, unit: 'cards', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    stub('get_deck_list', async () => result)
    const small = createToolContext({ now: NOW, scrub: t => t, maxBytes: 100 })
    expect(await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, small)).toMatchObject({ ok: false, error: 'cap_reached' })
  })

  it('calls over the per-tool cap return cap_reached', async () => {
    stub('get_deck_list', async () => ({ ok: false, tool: 'get_deck_list', error: 'no_data', message: 'none' }))
    const c = ctx()
    for (let i = 0; i < TOOL_CALL_CAPS.get_deck_list; i += 1) {
      expect(await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, c)).toMatchObject({ error: 'no_data' })
    }
    expect(await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, c)).toMatchObject({ error: 'cap_reached' })
  })

  it('the total cap of 12 binds on call 13 while its own tool is still under its cap', async () => {
    const valid: Record<ClientToolName, unknown> = {
      get_my_matches: { deckVersionId: 'v1', planId: null, opponentArchetypeId: null, includeGames: false, limit: 5 },
      get_plan_progress: { planId: 'p1' },
      list_deck_versions: { deckId: 'd1' },
      get_deck_list: { deckVersionId: 'v1' },
      get_meta_shares: { window: '30d', source: 'all', minPlayers: 0, limit: 5 },
      get_meta_matchup: { archetypeId: 'a1', opponentArchetypeId: null, window: '30d', source: 'all', minPlayers: 0, limit: 5 },
      get_archetype_results: { archetypeId: 'a1', window: '30d', source: 'all', minPlayers: 0, includeDecklists: false, limit: 5 },
    }
    for (const name of CLIENT_TOOLS) {
      stub(name, async () => ({ ok: false, tool: name, error: 'no_data', message: 'none' }))
    }
    const sequence: ClientToolName[] = [
      'get_my_matches', 'get_my_matches', 'get_my_matches',
      'get_plan_progress', 'get_plan_progress',
      'list_deck_versions', 'list_deck_versions',
      'get_deck_list', 'get_deck_list', 'get_deck_list',
      'get_meta_shares', 'get_meta_shares',
    ]
    expect(sequence).toHaveLength(MAX_TOOL_CALLS_PER_REVIEW)
    const c = ctx()
    for (const name of sequence) {
      expect(await executeToolCall({ name, arguments: JSON.stringify(valid[name]) }, c)).toMatchObject({ error: 'no_data' })
    }
    // get_meta_matchup has never been called and its own cap is 4, so only the total cap can refuse it.
    expect(TOOL_CALL_CAPS.get_meta_matchup).toBeGreaterThan(0)
    expect(await executeToolCall({ name: 'get_meta_matchup', arguments: JSON.stringify(valid.get_meta_matchup) }, c)).toMatchObject({ ok: false, error: 'cap_reached' })
  })

  it('a context always carries its call tally and the registry cannot be modified', () => {
    expect(ctx().usage).toEqual({ total: 0, perTool: {} })
    expect(Object.isFrozen(TOOL_HANDLERS)).toBe(true)
  })

  it('an unknown tool name is cut to 40 characters', async () => {
    const result = await executeToolCall({ name: 'x'.repeat(500), arguments: '{}' }, ctx())
    expect(result).toMatchObject({ ok: false, error: 'unknown_tool' })
    expect(result.tool.length).toBeLessThanOrEqual(40)
  })
})

describe('context helpers', () => {
  it('alias is stable per player and starts at player-01', () => {
    const c = ctx()
    expect(c.alias('Somebody')).toBe('player-01')
    expect(c.alias('Another')).toBe('player-02')
    expect(c.alias('Somebody')).toBe('player-01')
  })

  it('rate is null at n = 0 and a Wilson estimate otherwise', () => {
    expect(rate(0, 0)).toBeNull()
    const r = rate(3, 5)
    expect(r?.rate).toBe(0.6)
    expect(r && r.low < 0.6 && r.high > 0.6).toBe(true)
  })

  it('fitToBytes drops last rows and fixes coverage and flag', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: `row-${i}`, pad: 'x'.repeat(50) }))
    const result: ToolResult = {
      ok: true,
      tool: 'get_my_matches',
      data: { series: rows },
      provenance: { source: 'personal_db', asOf: NOW.toISOString(), description: 'd', methodology: 'm' },
      coverage: { numerator: 10, denominator: 10, unit: 'matches', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    const fitted = fitToBytes(result, 'series', 500)
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(500)
    if (!fitted.ok) throw new Error('expected ok')
    const left = (fitted.data as { series: unknown[] }).series.length
    expect(left).toBeLessThan(10)
    expect(fitted.truncated).toBe(true)
    expect(fitted.coverage.numerator).toBe(left)
    expect(fitted.coverage.denominator).toBe(10)
    expect((result.ok && (result.data as { series: unknown[] }).series.length)).toBe(10)

    const roomy = fitToBytes(result, 'series', 100_000)
    expect(roomy).toEqual(result)
  })

  it('fitToBytes measures bytes, not characters, for multi-byte rows', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, pad: '\u00e9\u{1f600}'.repeat(20) }))
    const result: ToolResult = {
      ok: true,
      tool: 'get_my_matches',
      data: { series: rows },
      provenance: { source: 'personal_db', asOf: NOW.toISOString(), description: 'd', methodology: 'm' },
      coverage: { numerator: 12, denominator: 12, unit: 'matches', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    expect(byteLength(result)).toBeGreaterThan(JSON.stringify(result).length)
    const limit = 1_000
    const fitted = fitToBytes(result, 'series', limit)
    expect(byteLength(fitted)).toBeLessThanOrEqual(limit)
    expect(fitted.ok && fitted.truncated).toBe(true)
  })

  it('fitToBytes appends how many rows were left out to an existing note', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: `row-${i}`, pad: 'x'.repeat(50) }))
    const result: ToolResult = {
      ok: true,
      tool: 'get_my_matches',
      data: { series: rows },
      provenance: { source: 'personal_db', asOf: NOW.toISOString(), description: 'd', methodology: 'm' },
      coverage: { numerator: 10, denominator: 10, unit: 'matches', provisional: false, exclusions: {}, note: 'Small sample' },
      truncated: false,
    }
    const fitted = fitToBytes(result, 'series', 500)
    if (!fitted.ok) throw new Error('expected ok')
    const left = (fitted.data as { series: unknown[] }).series.length
    expect(fitted.coverage.note).toContain('Small sample')
    expect(fitted.coverage.note).toContain(`${10 - left} rows left out`)
    expect((fitted.coverage.note ?? '').length).toBeLessThanOrEqual(200)
  })
})
