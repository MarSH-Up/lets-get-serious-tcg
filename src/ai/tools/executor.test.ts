import { afterEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { TOOL_CALL_CAPS, TOOL_NAMES, toolResultSchema } from '../../../shared/ai/tools.ts'
import type { ClientToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { createToolContext, fitToBytes, rate } from './context'
import { executeToolCall } from './executor'
import { TOOL_HANDLERS } from './registry'
import type { ToolHandler } from './registry'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const ctx = () => createToolContext({ now: NOW, scrub: t => t })
const original = { ...TOOL_HANDLERS }

afterEach(() => {
  for (const key of Object.keys(TOOL_HANDLERS) as ClientToolName[]) delete TOOL_HANDLERS[key]
  Object.assign(TOOL_HANDLERS, original)
})

function stub(name: ClientToolName, handler: ToolHandler): void {
  TOOL_HANDLERS[name] = handler
}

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
    delete TOOL_HANDLERS.get_deck_list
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

  it('calls over the per-tool cap or the total cap return cap_reached', async () => {
    stub('get_deck_list', async () => ({ ok: false, tool: 'get_deck_list', error: 'no_data', message: 'none' }))
    stub('get_plan_progress', async () => ({ ok: false, tool: 'get_plan_progress', error: 'no_data', message: 'none' }))
    const c = ctx()
    for (let i = 0; i < TOOL_CALL_CAPS.get_deck_list; i += 1) {
      expect(await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, c)).toMatchObject({ error: 'no_data' })
    }
    expect(await executeToolCall({ name: 'get_deck_list', arguments: DECK_LIST_ARGS }, c)).toMatchObject({ error: 'cap_reached' })

    const total = ctx()
    const names = TOOL_NAMES.filter((n): n is ClientToolName => n !== 'get_card')
    let reached = 0
    for (let i = 0; i < 40; i += 1) {
      const name = names[i % names.length]
      const r = await executeToolCall({ name, arguments: '{}' }, total)
      if (!r.ok && r.error === 'cap_reached') reached += 1
    }
    expect(reached).toBeGreaterThan(0)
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
})
