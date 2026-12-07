import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import spinarak from '../../src/cards/__fixtures__/tcgdex/card-me03-001.json'
import heracross from '../../src/cards/__fixtures__/tcgdex/card-sv08-057.json'
import setMe03 from '../../src/cards/__fixtures__/tcgdex/set-me03.json'
import { parseCardKnowledgeText } from '../../src/cards/schema.ts'
import {
  ARTIFACT_PATH,
  buildCardKnowledge,
  CARD_SCOPE,
  MAX_ARTIFACT_BYTES,
  MAX_NOT_FOUND_CARDS,
  parseArgs,
  refreshPredicate,
  runCli,
} from './build-card-knowledge.ts'
import type { BuildArgs } from './build-card-knowledge.ts'
import { createFileCache, writeTextAtomic } from './fileCache.ts'
import { createTcgdexClient } from './tcgdexClient.ts'
import type { CachedResponse, ResponseCache } from './tcgdexClient.ts'

const NOW = new Date('2026-11-29T10:00:00.000Z')

const sv08Set = {
  id: 'sv08',
  name: 'Surging Sparks',
  abbreviation: { official: 'SSP' },
  cardCount: { total: 252, official: 191 },
  releaseDate: '2024-11-08',
  serie: { id: 'sv', name: 'Scarlet & Violet' },
  cards: [{ id: 'sv08-057', localId: '057', name: 'Heracross' }],
}

function seriesBody(id: string, setIds: string[]): unknown {
  return {
    id,
    name: id,
    sets: setIds.map((setId) => ({ id: setId, name: setId, cardCount: { total: 1, official: 1 } })),
  }
}

type World = Record<string, unknown>

function baseWorld(): World {
  return {
    '/series/sv': seriesBody('sv', ['sv08']),
    '/series/me': seriesBody('me', ['me03', 'mfb']),
    '/sets/sv08': sv08Set,
    '/sets/me03': setMe03,
    '/cards/sv08-057': heracross,
    '/cards/me03-001': spinarak,
    '/cards/me03-002': { ...spinarak, id: 'me03-002', localId: '002', name: 'Ariados' },
    '/cards/me03-003': { ...spinarak, id: 'me03-003', localId: '003', name: 'Pineco' },
  }
}

function memoryCache(): ResponseCache {
  const store = new Map<string, CachedResponse>()
  return {
    get: async (p) => store.get(p) ?? null,
    set: async (p, value) => {
      store.set(p, value)
    },
  }
}

function fakeFetch(world: World) {
  return vi.fn(async (url: string | URL | Request) => {
    const p = String(url).replace('https://api.tcgdex.net/v2/en', '')
    return p in world
      ? new Response(JSON.stringify(world[p]), { status: 200 })
      : new Response('', { status: 404 })
  })
}

function paths(fetchMock: ReturnType<typeof fakeFetch>): string[] {
  return fetchMock.mock.calls.map(([url]) => String(url).replace('https://api.tcgdex.net/v2/en', ''))
}

function args(overrides: Partial<BuildArgs> = {}): BuildArgs {
  return { refreshAll: false, refreshSets: [], limitPerSet: null, out: ARTIFACT_PATH, ...overrides }
}

function clientFor(world: World, build: BuildArgs = args(), cache: ResponseCache = memoryCache()) {
  const fetchMock = fakeFetch(world)
  const client = createTcgdexClient({
    fetch: fetchMock as unknown as typeof fetch,
    cache,
    now: () => NOW,
    sleep: vi.fn(async () => {}),
    refresh: refreshPredicate(build),
  })
  return { client, fetchMock }
}

describe('parseArgs', () => {
  it('reads --refresh and --limit', () => {
    expect(parseArgs([])).toEqual({ refreshAll: false, refreshSets: [], limitPerSet: null, out: ARTIFACT_PATH })
    expect(parseArgs(['--refresh-all', '--refresh', 'me06,me05', '--limit', '5', '--out', 'data/x.json'])).toEqual({
      refreshAll: true,
      refreshSets: ['me06', 'me05'],
      limitPerSet: 5,
      out: 'data/x.json',
    })
  })

  it('reads --accept-failures', () => {
    expect(parseArgs(['--accept-failures']).acceptFailures).toBe(true)
    expect(parseArgs([]).acceptFailures).toBeUndefined()
  })

  it('reads --delay-ms and rejects a bad one', () => {
    expect(parseArgs(['--delay-ms', '500']).delayMs).toBe(500)
    expect(parseArgs([]).delayMs).toBeUndefined()
    expect(() => parseArgs(['--delay-ms', '-1'])).toThrow(/--delay-ms/)
    expect(() => parseArgs(['--delay-ms', 'x'])).toThrow(/--delay-ms/)
  })

  it('rejects unknown flags, missing values and a bad limit', () => {
    expect(() => parseArgs(['--nope'])).toThrow(/Unknown argument/)
    expect(() => parseArgs(['--limit'])).toThrow(/needs a value/)
    expect(() => parseArgs(['--limit', '0'])).toThrow(/positive integer/)
    expect(() => parseArgs(['--limit', 'abc'])).toThrow(/positive integer/)
  })
})

describe('refreshPredicate', () => {
  it('always refreshes series lists, and only the named sets and their cards otherwise', () => {
    const refresh = refreshPredicate(args({ refreshSets: ['me02'] }))
    expect(refresh('/series/sv')).toBe(true)
    expect(refresh('/sets/me02')).toBe(true)
    expect(refresh('/cards/me02-010')).toBe(true)
    expect(refresh('/sets/me02.5')).toBe(false)
    expect(refresh('/cards/me02.5-010')).toBe(false)
    expect(refresh('/cards/sv08-057')).toBe(false)
    expect(refreshPredicate(args({ refreshAll: true }))('/cards/sv08-057')).toBe(true)
  })
})

describe('buildCardKnowledge', () => {
  it('builds an artifact from series, sets and cards', async () => {
    const { client } = clientFor(baseWorld())
    const { artifact, text, summary } = await buildCardKnowledge(client, args())
    expect(artifact.scope).toEqual(CARD_SCOPE)
    expect(artifact.dataVersion.startsWith('tcgdex-')).toBe(true)
    expect(artifact.sets.map((s) => s.code).sort()).toEqual(['POR', 'SSP'])
    expect(artifact.cards.map((c) => c.key).sort()).toEqual(['POR|1', 'POR|2', 'POR|3', 'SSP|57'])
    expect(artifact.generatedAt).toBe(NOW.toISOString())
    expect(parseCardKnowledgeText(text).dataVersion).toBe(artifact.dataVersion)
    expect(summary).toMatchObject({ sets: 2, cards: 4, failures: 0, collisions: 0 })
    expect(summary.bytes).toBe(new TextEncoder().encode(text).length)
    expect(summary.requests).toBe(2 + 2 + 4)
  })

  it('excluded sets are never requested', async () => {
    const { client, fetchMock } = clientFor(baseWorld())
    await buildCardKnowledge(client, args())
    expect(paths(fetchMock).some((p) => p.includes('mfb'))).toBe(false)
  })

  it('card 404 becomes a source_failure with its key', async () => {
    const world = baseWorld()
    delete world['/cards/me03-002']
    const { client } = clientFor(world)
    const { artifact, summary } = await buildCardKnowledge(client, args())
    expect(artifact.limitations).toContainEqual({
      kind: 'source_failure',
      sourceId: 'me03-002',
      key: 'POR|2',
      reason: 'not_found',
    })
    expect(artifact.cards.some((c) => c.key === 'POR|2')).toBe(false)
    expect(summary.failures).toBe(1)
  })

  it('invalid card becomes source_failure invalid', async () => {
    const world = baseWorld()
    world['/cards/me03-003'] = { id: 'me03-003', localId: '003', name: 'Broken', category: 'Bogus' }
    const { client } = clientFor(world)
    const { artifact } = await buildCardKnowledge(client, args())
    expect(artifact.limitations).toContainEqual({
      kind: 'source_failure',
      sourceId: 'me03-003',
      key: 'POR|3',
      reason: 'invalid',
    })
  })

  it('set without abbreviation becomes no_set_code and its cards are not requested', async () => {
    const world = baseWorld()
    world['/sets/me03'] = { ...setMe03, abbreviation: undefined }
    const { client, fetchMock } = clientFor(world)
    const { artifact } = await buildCardKnowledge(client, args())
    expect(artifact.limitations).toContainEqual({
      kind: 'source_failure',
      sourceId: 'me03',
      key: null,
      reason: 'no_set_code',
    })
    expect(paths(fetchMock).some((p) => p.startsWith('/cards/me03'))).toBe(false)
    expect(artifact.sets.map((s) => s.code)).toEqual(['SSP'])
  })

  it('a set that cannot be fetched is recorded and skipped', async () => {
    const world = baseWorld()
    delete world['/sets/sv08']
    const { client } = clientFor(world)
    const { artifact } = await buildCardKnowledge(client, args())
    expect(artifact.limitations).toContainEqual({
      kind: 'source_failure',
      sourceId: 'sv08',
      key: null,
      reason: 'not_found',
    })
  })

  it('limitPerSet requests only the first cards of each set', async () => {
    const { client, fetchMock } = clientFor(baseWorld(), args({ limitPerSet: 2 }))
    const { artifact } = await buildCardKnowledge(client, args({ limitPerSet: 2 }))
    expect(artifact.cards.map((c) => c.key).sort()).toEqual(['POR|1', 'POR|2', 'SSP|57'])
    expect(paths(fetchMock)).not.toContain('/cards/me03-003')
  })

  it('stops when a series cannot be fetched', async () => {
    const world = baseWorld()
    delete world['/series/me']
    const { client } = clientFor(world)
    await expect(buildCardKnowledge(client, args())).rejects.toThrow(/series me/i)
  })

  it('an unsafe card id becomes an invalid source failure and does not abort the build', async () => {
    const world = baseWorld()
    world['/sets/me03'] = {
      ...setMe03,
      cards: [
        { id: 'me03-001', localId: '001', name: 'Spinarak' },
        { id: 'me03 002', localId: '002', name: 'Ariados' },
        { id: '../x', localId: '003', name: 'Pineco' },
      ],
    }
    const { client, fetchMock } = clientFor(world)
    const { artifact } = await buildCardKnowledge(client, args())
    expect(artifact.cards.map((c) => c.key).sort()).toEqual(['POR|1', 'SSP|57'])
    expect(artifact.limitations).toContainEqual({ kind: 'source_failure', sourceId: 'me03 002', key: 'POR|2', reason: 'invalid' })
    expect(artifact.limitations).toContainEqual({ kind: 'source_failure', sourceId: '../x', key: 'POR|3', reason: 'invalid' })
    expect(paths(fetchMock).some((p) => p.includes(' ') || p.includes('..'))).toBe(false)
  })

  it('a card id listed twice is fetched once and recorded once', async () => {
    const world = baseWorld()
    world['/sets/me03'] = {
      ...setMe03,
      cards: [
        { id: 'me03-001', localId: '001', name: 'Spinarak' },
        { id: 'me03-001', localId: '001', name: 'Spinarak' },
      ],
    }
    const { client, fetchMock } = clientFor(world)
    const { artifact } = await buildCardKnowledge(client, args())
    expect(paths(fetchMock).filter((p) => p === '/cards/me03-001')).toHaveLength(1)
    expect(artifact.cards.filter((c) => c.key === 'POR|1')).toHaveLength(1)
  })

  it('a failed refresh keeps the cached card and is counted in the summary', async () => {
    const cache = memoryCache()
    const first = clientFor(baseWorld(), args(), cache)
    const before = await buildCardKnowledge(first.client, args())
    const world = baseWorld()
    const refreshArgs = args({ refreshSets: ['me03'] })
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const p = String(url).replace('https://api.tcgdex.net/v2/en', '')
      return p.startsWith('/series/') ? new Response(JSON.stringify(world[p])) : new Response('', { status: 503 })
    })
    const client = createTcgdexClient({
      fetch: fetchMock as unknown as typeof fetch,
      cache,
      now: () => NOW,
      sleep: vi.fn(async () => {}),
      refresh: refreshPredicate(refreshArgs),
    })
    const after = await buildCardKnowledge(client, refreshArgs)
    expect(after.artifact.cards.map((c) => c.key)).toEqual(before.artifact.cards.map((c) => c.key))
    expect(after.summary.failures).toBe(0)
    expect(after.summary.httpErrors).toBe(0)
    expect(after.summary.servedFromCacheAfterFailedRefresh).toBe(4)
    expect(after.text).toBe(before.text)
  })

  it('keeps the schema issue path of invalid records and sets for diagnostics, never the body', async () => {
    const world = baseWorld()
    world['/cards/me03-003'] = { id: 'me03-003', localId: '003', name: 'Broken', category: 'Bogus', secret: 'do-not-print' }
    world['/sets/sv08'] = { ...sv08Set, releaseDate: '2024-11-08T00:00:00Z' }
    const { client } = clientFor(world)
    const { diagnostics } = await buildCardKnowledge(client, args())
    expect(diagnostics.invalidCards).toEqual([{ sourceId: 'me03-003', reason: 'invalid', issue: expect.stringContaining('category') }])
    expect(diagnostics.setFailures).toEqual([{ sourceId: 'sv08', reason: 'invalid', issue: expect.stringContaining('releaseDate') }])
    expect(JSON.stringify(diagnostics)).not.toContain('do-not-print')
    expect(diagnostics.failuresByReason).toEqual({ invalid: 2 })
  })

  it('a malformed entry in a set listing fails that card only', async () => {
    const world = baseWorld()
    world['/sets/me03'] = { ...setMe03, cards: [{ id: 'me03-001', localId: '001', name: 'Spinarak' }, 7, { id: '', localId: '9' }] }
    const { client } = clientFor(world)
    const { artifact, diagnostics } = await buildCardKnowledge(client, args())
    expect(artifact.cards.map((c) => c.key).sort()).toEqual(['POR|1', 'SSP|57'])
    expect(diagnostics.invalidCards.map((d) => d.sourceId)).toEqual(['me03#1', 'me03#2'])
    expect(diagnostics.setFailures).toEqual([])
  })

  it('reports a set that was in the previous artifact but is no longer listed by the series', async () => {
    const world = baseWorld()
    world['/series/me'] = seriesBody('me', ['mfb'])
    const { client } = clientFor(world)
    const { diagnostics, summary } = await buildCardKnowledge(client, args(), { previousSetIds: ['sv08', 'me03', 'mfb'] })
    expect(diagnostics.missingSets).toEqual(['me03'])
    expect(summary.missingSets).toBe(1)
  })

  it('names the first issue path when the series shape fails, never a value', async () => {
    const world = baseWorld()
    world['/series/me'] = { sets: 'secret-value' }
    const { client } = clientFor(world)
    const error = await buildCardKnowledge(client, args()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/sets: invalid_type expected array/)
    expect((error as Error).message).not.toContain('secret-value')
  })

  it('second build from the same cache is byte-identical and makes no card requests', async () => {
    const cache = memoryCache()
    const first = clientFor(baseWorld(), args(), cache)
    const a = await buildCardKnowledge(first.client, args())
    const second = clientFor(baseWorld(), args(), cache)
    const b = await buildCardKnowledge(second.client, args())
    expect(b.text).toBe(a.text)
    expect(paths(second.fetchMock).sort()).toEqual(['/series/me', '/series/sv'])
    expect(b.summary.cacheHits).toBe(6)
  })
})

describe('file cache and CLI (temporary directory, stubbed fetch)', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'lgs-cards-test-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('file cache stores one JSON file per path and returns null on a miss', async () => {
    const cache = createFileCache(path.join(dir, 'en'))
    expect(await cache.get('/cards/me03-001')).toBeNull()
    await cache.set('/cards/me03-001', { retrievedAt: NOW.toISOString(), body: { id: 'me03-001' } })
    const file = path.join(dir, 'en', 'cards', 'me03-001.json')
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      retrievedAt: NOW.toISOString(),
      body: { id: 'me03-001' },
    })
    expect(await cache.get('/cards/me03-001')).toEqual({ retrievedAt: NOW.toISOString(), body: { id: 'me03-001' } })
  })

  it('file cache treats a corrupt file as a miss and refuses paths that escape the root', async () => {
    const cache = createFileCache(path.join(dir, 'en'))
    await mkdir(path.join(dir, 'en', 'cards'), { recursive: true })
    await writeFile(path.join(dir, 'en', 'cards', 'bad.json'), '{not json')
    expect(await cache.get('/cards/bad')).toBeNull()
    await expect(cache.get('/../secret')).rejects.toThrow(/Unsafe cache path/)
    await expect(cache.set('/cards/../../x', { retrievedAt: 'x', body: 1 })).rejects.toThrow(/Unsafe cache path/)
  })

  function cliDeps(world: World, extra: { maxBytes?: number; progressEvery?: number } = {}) {
    const lines: string[] = []
    const fetchMock = fakeFetch(world)
    const writeText = vi.fn(async (target: string, text: string) => {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, text)
    })
    return {
      lines,
      fetchMock,
      writeText,
      deps: {
        fetch: fetchMock as unknown as typeof fetch,
        cacheRoot: path.join(dir, 'cache', 'en'),
        now: () => NOW,
        sleep: async () => {},
        writeText,
        readText: async (target: string): Promise<string | null> => {
          try {
            return await readFile(target, 'utf8')
          } catch {
            return null
          }
        },
        log: (line: string) => {
          lines.push(line)
        },
        ...extra,
      },
    }
  }

  it('writes the artifact and prints one count per line', async () => {
    const out = path.join(dir, 'out', 'artifact.json')
    const { deps, lines } = cliDeps(baseWorld())
    expect(await runCli(['--out', out], deps)).toBe(0)
    const written = await readFile(out, 'utf8')
    expect(parseCardKnowledgeText(written).cards).toHaveLength(4)
    expect(lines).toEqual(
      expect.arrayContaining(['sets: 2', 'cards: 4', 'failures: 0', 'collisions: 0', 'requests: 8', 'cacheHits: 0']),
    )
    expect(lines.every((line) => /^[A-Za-z]+: \d+$/.test(line) || line.startsWith('wrote '))).toBe(true)
    expect((await stat(path.join(dir, 'cache', 'en', 'cards', 'me03-001.json'))).isFile()).toBe(true)
  })

  it('a run with --limit never writes to the committed artifact path', async () => {
    const { deps, writeText, lines } = cliDeps(baseWorld())
    expect(await runCli(['--limit', '1'], deps)).toBe(0)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines.join('\n')).toMatch(/not written/)
  })

  it('a run with --limit writes when --out points elsewhere', async () => {
    const out = path.join(dir, 'smoke.json')
    const { deps, writeText } = cliDeps(baseWorld())
    expect(await runCli(['--limit', '1', '--out', out], deps)).toBe(0)
    expect(writeText).toHaveBeenCalledTimes(1)
  })

  it('refuses to write an artifact above the size limit and exits 1', async () => {
    const out = path.join(dir, 'big.json')
    const { deps, writeText, lines } = cliDeps(baseWorld(), { maxBytes: 100 })
    expect(await runCli(['--out', out], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines.join('\n')).toMatch(/exceeds 100 bytes/)
    expect(MAX_ARTIFACT_BYTES).toBe(8_000_000)
  })

  it('exits 1 with a clear message on HTTP 429', async () => {
    const { deps, lines, writeText } = cliDeps({})
    deps.fetch = (async () => new Response('', { status: 429 })) as unknown as typeof fetch
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines.join('\n')).toMatch(/HTTP 429/)
  })

  it('refuses to write and exits 1 when a transient http_error remains, saying a rerun resumes from the cache', async () => {
    const world = baseWorld()
    const { deps, writeText, lines } = cliDeps(world)
    deps.fetch = (async (url: string) => {
      const p = String(url).replace('https://api.tcgdex.net/v2/en', '')
      if (p === '/cards/me03-002') return new Response('', { status: 503 })
      return p in world ? new Response(JSON.stringify(world[p])) : new Response('', { status: 404 })
    }) as unknown as typeof fetch
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines.join('\n')).toMatch(/rerun resumes from the cache/)
    expect(lines).toContain('httpErrors: 1')
  })

  it('legitimate recorded limitations (not_found) still write', async () => {
    const world = baseWorld()
    delete world['/cards/me03-002']
    const { deps, writeText } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(0)
    expect(writeText).toHaveBeenCalledTimes(1)
  })

  it('refuses to write when no card was mapped, even with --accept-failures', async () => {
    const world = baseWorld()
    for (const key of Object.keys(world)) if (key.startsWith('/cards/')) delete world[key]
    const { deps, writeText, lines } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json'), '--accept-failures'], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines.join('\n')).toMatch(/No card was mapped/)
  })

  it('refuses to write when a set failed, names it, and writes with --accept-failures', async () => {
    const world = baseWorld()
    delete world['/sets/sv08']
    const out = path.join(dir, 'x.json')
    const refused = cliDeps(world)
    expect(await runCli(['--out', out], refused.deps)).toBe(1)
    expect(refused.writeText).not.toHaveBeenCalled()
    expect(refused.lines).toContain('setFailures: 1')
    expect(refused.lines.join('\n')).toMatch(/sv08 \(not_found\)/)
    expect(refused.lines.join('\n')).toMatch(/--accept-failures/)

    const accepted = cliDeps(world)
    expect(await runCli(['--out', out, '--accept-failures'], accepted.deps)).toBe(0)
    expect(accepted.writeText).toHaveBeenCalledTimes(1)
    expect(accepted.lines).toContain('failuresAccepted: 1')
  })

  it('refuses a set with the wrong shape and prints the first issue path, not the body', async () => {
    const world = baseWorld()
    world['/sets/me03'] = { ...setMe03, releaseDate: 'soon', private: 'do-not-print' }
    const { deps, writeText, lines } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    const text = lines.join('\n')
    expect(text).toMatch(/me03 \(invalid\) releaseDate/)
    expect(text).not.toContain('do-not-print')
  })

  it('refuses a set without a set code', async () => {
    const world = baseWorld()
    world['/sets/me03'] = { ...setMe03, abbreviation: undefined }
    const { deps, writeText, lines } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines.join('\n')).toMatch(/me03 \(no_set_code\)/)
  })

  it('refuses invalid cards, lists at most 10 with their first issue path, and prints failures by reason', async () => {
    const world = baseWorld()
    const ids = Array.from({ length: 12 }, (_, i) => `me03-${String(i + 1).padStart(3, '0')}`)
    world['/sets/me03'] = { ...setMe03, cards: ids.map((id, i) => ({ id, localId: String(i + 1), name: 'x' })) }
    for (const id of ids) world[`/cards/${id}`] = { id, localId: id.slice(-3), name: 'Broken', category: 'Bogus', note: 'do-not-print' }
    const { deps, writeText, lines } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines).toContain('invalidRecords: 12')
    expect(lines).toContain('failure invalid: 12')
    const listed = lines.filter((line) => /^ {2}me03-\d{3}: category/.test(line))
    expect(listed).toHaveLength(10)
    expect(lines.join('\n')).toMatch(/first 10 of 12/)
    expect(lines.join('\n')).not.toContain('do-not-print')
  })

  it('a card that is not found in a loaded set still writes and is counted by reason', async () => {
    const world = baseWorld()
    delete world['/cards/me03-002']
    const { deps, writeText, lines } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(0)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(lines).toContain('failure not_found: 1')
    expect(lines).not.toContain('failuresAccepted: 1')
  })

  it('refuses an artifact that does not load, whatever the flags', async () => {
    const world = baseWorld()
    world['/sets/me03'] = { ...setMe03, cards: [{ id: 'me03-001', localId: ' ', name: 'x' }] }
    world['/cards/me03-001'] = { ...spinarak, localId: ' ' }
    const { deps, writeText, lines } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json'), '--accept-failures'], deps)).toBe(1)
    expect(writeText).not.toHaveBeenCalled()
    expect(lines.join('\n')).toMatch(/does not load/)
  })

  it('refuses when a set disappeared from the series since the previous artifact, leaving it untouched', async () => {
    const out = path.join(dir, 'artifact.json')
    const first = cliDeps(baseWorld())
    expect(await runCli(['--out', out], first.deps)).toBe(0)
    const before = await readFile(out, 'utf8')

    const shrunk = baseWorld()
    shrunk['/series/me'] = seriesBody('me', ['mfb'])
    const second = cliDeps(shrunk)
    expect(await runCli(['--out', out], second.deps)).toBe(1)
    expect(await readFile(out, 'utf8')).toBe(before)
    expect(second.lines).toContain('missingSets: 1')
    expect(second.lines.join('\n')).toMatch(/me03 \(missing from the series list\)/)

    const third = cliDeps(shrunk)
    expect(await runCli(['--out', out, '--accept-failures'], third.deps)).toBe(0)
    expect(await readFile(out, 'utf8')).not.toBe(before)
  })

  it('prints a progress line every progressEvery network requests', async () => {
    const { deps, lines } = cliDeps(baseWorld(), { progressEvery: 3 })
    await runCli(['--out', path.join(dir, 'x.json')], deps)
    expect(lines).toContain('progress: 3 requests, 0 cache hits')
    expect(lines).toContain('progress: 6 requests, 0 cache hits')
  })

  function bigSet(listed: number, valid: number): World {
    const world = baseWorld()
    const ids = Array.from({ length: listed }, (_, i) => `me03-${String(i + 1).padStart(3, '0')}`)
    world['/sets/me03'] = { ...setMe03, cards: ids.map((id, i) => ({ id, localId: String(i + 1), name: 'x' })) }
    for (const key of Object.keys(world)) if (key.startsWith('/cards/me03')) delete world[key]
    ids.slice(0, valid).forEach((id, i) => {
      world[`/cards/${id}`] = { ...spinarak, id, localId: String(i + 1), name: `Mon ${i + 1}` }
    })
    return world
  }

  it('a loaded set whose listing has cards but maps none is a set failure, overridable', async () => {
    const world = bigSet(3, 0)
    const out = path.join(dir, 'x.json')
    const refused = cliDeps(world)
    expect(await runCli(['--out', out], refused.deps)).toBe(1)
    expect(refused.writeText).not.toHaveBeenCalled()
    expect(refused.lines).toContain('set failed: me03 (no_cards_mapped)')
    expect(refused.lines.join('\n')).toMatch(/--accept-failures/)

    const accepted = cliDeps(world)
    expect(await runCli(['--out', out, '--accept-failures'], accepted.deps)).toBe(0)
    expect(accepted.writeText).toHaveBeenCalledTimes(1)
  })

  it('an empty listing is not a failure', async () => {
    const world = baseWorld()
    world['/sets/me03'] = { ...setMe03, cards: [] }
    const { deps, writeText } = cliDeps(world)
    expect(await runCli(['--out', path.join(dir, 'x.json')], deps)).toBe(0)
    expect(writeText).toHaveBeenCalledTimes(1)
  })

  it('more than MAX_NOT_FOUND_CARDS not_found cards refuse the write, overridable; exactly that many still write', async () => {
    expect(MAX_NOT_FOUND_CARDS).toBe(10)
    const out = path.join(dir, 'x.json')
    const atLimit = cliDeps(bigSet(12, 2))
    expect(await runCli(['--out', out], atLimit.deps)).toBe(0)
    expect(atLimit.lines).toContain('notFoundCards: 10')

    const over = cliDeps(bigSet(12, 1))
    over.deps.cacheRoot = path.join(dir, 'cache-over')
    expect(await runCli(['--out', out], over.deps)).toBe(1)
    expect(over.writeText).toHaveBeenCalledTimes(0)
    expect(over.lines).toContain('notFoundCards: 11')
    expect(over.lines.join('\n')).toMatch(/11 cards were not found, more than 10/)

    const accepted = cliDeps(bigSet(12, 1))
    accepted.deps.cacheRoot = path.join(dir, 'cache-over')
    expect(await runCli(['--out', out, '--accept-failures'], accepted.deps)).toBe(0)
    expect(accepted.writeText).toHaveBeenCalledTimes(1)
  })

  it('says so when the file at --out exists but does not parse, and still builds', async () => {
    const out = path.join(dir, 'x.json')
    await writeFile(out, '{not json')
    const { deps, lines } = cliDeps(baseWorld())
    expect(await runCli(['--out', out], deps)).toBe(0)
    expect(lines.join('\n')).toMatch(/does not parse, so the check for vanished sets was skipped/)
  })

  it('--delay-ms sets the spacing between request starts, default 250 ms', async () => {
    const slow = cliDeps(baseWorld())
    const slowSleep = vi.fn(async () => {})
    slow.deps.sleep = slowSleep
    await runCli(['--limit', '1', '--delay-ms', '777'], slow.deps)
    expect(slowSleep).toHaveBeenCalledWith(777)
    const normal = cliDeps(baseWorld())
    const normalSleep = vi.fn(async () => {})
    normal.deps.sleep = normalSleep
    normal.deps.cacheRoot = path.join(dir, 'cache2')
    await runCli(['--limit', '1'], normal.deps)
    expect(normalSleep).toHaveBeenCalledWith(250)
  })

  it.each([
    'public//cards/card-knowledge.v1.json',
    './public/cards/card-knowledge.v1.json',
    'public/cards/../cards/card-knowledge.v1.json',
    path.resolve(ARTIFACT_PATH),
  ])('a run with --limit cannot overwrite the committed artifact through the spelling %s', async (spelling) => {
    const { deps, writeText } = cliDeps(baseWorld())
    expect(await runCli(['--limit', '1', '--out', spelling], deps)).toBe(0)
    expect(writeText).not.toHaveBeenCalled()
  })
})

describe('writeTextAtomic', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'lgs-atomic-test-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('writes the file and leaves no temporary file behind', async () => {
    const target = path.join(dir, 'a', 'artifact.json')
    await writeTextAtomic(target, 'new')
    expect(await readFile(target, 'utf8')).toBe('new')
    expect(await readdir(path.join(dir, 'a'))).toEqual(['artifact.json'])
  })

  it('keeps the previous content intact when the write fails midway', async () => {
    const target = path.join(dir, 'artifact.json')
    await writeFile(target, 'previous good artifact')
    await expect(
      writeTextAtomic(target, 'new content that never lands', {
        writeFile: async (file, text) => {
          await writeFile(file, text.slice(0, 5))
          throw new Error('disk full')
        },
      }),
    ).rejects.toThrow('disk full')
    expect(await readFile(target, 'utf8')).toBe('previous good artifact')
    expect(await readdir(dir)).toEqual(['artifact.json'])
  })

  it('concurrent cache writes to the same path do not race', async () => {
    const cache = createFileCache(path.join(dir, 'en'))
    const value = { retrievedAt: NOW.toISOString(), body: { id: 'x' } }
    await Promise.all([cache.set('/cards/x', value), cache.set('/cards/x', value), cache.set('/cards/x', value)])
    expect(await cache.get('/cards/x')).toEqual(value)
    expect(await readdir(path.join(dir, 'en', 'cards'))).toEqual(['x.json'])
  })
})
