import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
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
  parseArgs,
  refreshPredicate,
  runCli,
} from './build-card-knowledge.ts'
import type { BuildArgs } from './build-card-knowledge.ts'
import { createFileCache } from './fileCache.ts'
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

  function cliDeps(world: World, extra: { maxBytes?: number } = {}) {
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
})
