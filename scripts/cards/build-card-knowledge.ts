// Builds public/cards/card-knowledge.v1.json from the TCGdex API.
// Run: node scripts/cards/build-card-knowledge.ts [--refresh-all] [--refresh me06,me05] [--limit 5] [--out <path>] [--delay-ms 250]
// Responses are cached under data/tcgdex-cache/en, so a repeat run only re-requests
// the two series lists (and whatever --refresh asks for).

import { pathToFileURL } from 'node:url'
import { assembleArtifact, serializeArtifact } from '../../src/cards/build/assemble.ts'
import type { SourceFailure } from '../../src/cards/build/assemble.ts'
import { mapTcgdexCard, mapTcgdexSet } from '../../src/cards/build/mapTcgdex.ts'
import { TcgdexCard, TcgdexSeries, TcgdexSet } from '../../src/cards/build/tcgdexSchemas.ts'
import { cardKey } from '../../src/cards/keys.ts'
import type { CardKnowledgeArtifact, CardRecord, CardScope, CardSet } from '../../src/cards/types.ts'
import { createFileCache, resolvePath, writeTextAtomic } from './fileCache.ts'
import { createTcgdexClient } from './tcgdexClient.ts'
import type { TcgdexClient } from './tcgdexClient.ts'

export const CARD_SCOPE: CardScope = { source: 'tcgdex', series: ['sv', 'me'], excludedSets: ['mfb'] }
export const ARTIFACT_PATH = 'public/cards/card-knowledge.v1.json'
export const MAX_ARTIFACT_BYTES = 8_000_000
export const CACHE_ROOT = 'data/tcgdex-cache/en'

export interface BuildArgs {
  refreshAll: boolean
  refreshSets: string[]
  limitPerSet: number | null
  out: string
  delayMs?: number
}

export interface BuildSummary {
  sets: number
  cards: number
  failures: number
  collisions: number
  recordsWithGaps: number
  bytes: number
  requests: number
  cacheHits: number
  httpErrors: number
  servedFromCacheAfterFailedRefresh: number
}

function valueOf(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
  return value
}

export function parseArgs(argv: string[]): BuildArgs {
  const args: BuildArgs = { refreshAll: false, refreshSets: [], limitPerSet: null, out: ARTIFACT_PATH }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--refresh-all') {
      args.refreshAll = true
    } else if (flag === '--refresh') {
      args.refreshSets.push(...valueOf(argv, i, flag).split(',').map((id) => id.trim()).filter((id) => id !== ''))
      i += 1
    } else if (flag === '--limit') {
      const limit = Number(valueOf(argv, i, flag))
      if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit must be a positive integer')
      args.limitPerSet = limit
      i += 1
    } else if (flag === '--delay-ms') {
      const delay = Number(valueOf(argv, i, flag))
      if (!Number.isInteger(delay) || delay < 0) throw new Error('--delay-ms must be a non-negative integer')
      args.delayMs = delay
      i += 1
    } else if (flag === '--out') {
      args.out = valueOf(argv, i, flag)
      i += 1
    } else {
      throw new Error(`Unknown argument: ${flag}`)
    }
  }
  return args
}

// Series lists are always refreshed so new sets show up; sets and cards come from
// the cache unless --refresh-all or --refresh names their set.
export function refreshPredicate(args: BuildArgs): (path: string) => boolean {
  return (path) => {
    if (args.refreshAll || path.startsWith('/series/')) return true
    return args.refreshSets.some((id) => path === `/sets/${id}` || path.startsWith(`/cards/${id}-`))
  }
}

const SAFE_ID = /^[A-Za-z0-9._-]+$/

function isSafeId(id: string): boolean {
  return SAFE_ID.test(id) && id !== '.' && id !== '..'
}

async function listSetIds(client: TcgdexClient): Promise<string[]> {
  const ids: string[] = []
  for (const seriesId of CARD_SCOPE.series) {
    const outcome = await client.get(`/series/${seriesId}`)
    if (!outcome.ok) throw new Error(`Could not fetch series ${seriesId} (${outcome.reason}); nothing was built.`)
    const parsed = TcgdexSeries.safeParse(outcome.body)
    if (!parsed.success) throw new Error(`Series ${seriesId} has an unexpected shape; nothing was built.`)
    for (const set of parsed.data.sets) {
      if (!CARD_SCOPE.excludedSets.includes(set.id) && !ids.includes(set.id)) ids.push(set.id)
    }
  }
  return ids
}

interface SetOutcome {
  set: CardSet | null
  cards: CardRecord[]
  failures: SourceFailure[]
}

async function buildSet(client: TcgdexClient, setId: string, limitPerSet: number | null): Promise<SetOutcome> {
  if (!isSafeId(setId)) return { set: null, cards: [], failures: [{ sourceId: setId, key: null, reason: 'invalid' }] }
  const outcome = await client.get(`/sets/${setId}`)
  if (!outcome.ok) return { set: null, cards: [], failures: [{ sourceId: setId, key: null, reason: outcome.reason }] }
  const parsedSet = TcgdexSet.safeParse(outcome.body)
  if (!parsedSet.success) return { set: null, cards: [], failures: [{ sourceId: setId, key: null, reason: 'invalid' }] }
  const set = mapTcgdexSet(parsedSet.data)
  if (!set) return { set: null, cards: [], failures: [{ sourceId: setId, key: null, reason: 'no_set_code' }] }

  const seen = new Set<string>()
  const unique = parsedSet.data.cards.filter((card) => !seen.has(card.id) && seen.add(card.id))
  const listed = limitPerSet === null ? unique : unique.slice(0, limitPerSet)
  const responses = await client.getMany(listed.filter((card) => isSafeId(card.id)).map((card) => `/cards/${card.id}`))
  const cards: CardRecord[] = []
  const failures: SourceFailure[] = []
  for (const entry of listed) {
    const key = cardKey(set.code, entry.localId)
    if (!isSafeId(entry.id)) {
      failures.push({ sourceId: entry.id, key, reason: 'invalid' })
      continue
    }
    const response = responses.get(`/cards/${entry.id}`)
    if (!response || !response.ok) {
      failures.push({ sourceId: entry.id, key, reason: response ? response.reason : 'http_error' })
      continue
    }
    const parsedCard = TcgdexCard.safeParse(response.body)
    if (!parsedCard.success) {
      failures.push({ sourceId: entry.id, key, reason: 'invalid' })
      continue
    }
    cards.push(mapTcgdexCard(parsedCard.data, set, response.retrievedAt))
  }
  return { set, cards, failures }
}

export async function buildCardKnowledge(
  client: TcgdexClient,
  args: BuildArgs,
): Promise<{ artifact: CardKnowledgeArtifact; text: string; summary: BuildSummary }> {
  const sets: CardSet[] = []
  const cards: CardRecord[] = []
  const failures: SourceFailure[] = []
  for (const setId of await listSetIds(client)) {
    const built = await buildSet(client, setId, args.limitPerSet)
    if (built.set) sets.push(built.set)
    cards.push(...built.cards)
    failures.push(...built.failures)
  }
  const artifact = assembleArtifact({ scope: CARD_SCOPE, sets, cards, failures })
  const text = serializeArtifact(artifact)
  const stats = client.stats()
  const summary: BuildSummary = {
    sets: artifact.sets.length,
    cards: artifact.cards.length,
    failures: failures.length,
    collisions: artifact.limitations.filter((l) => l.kind === 'key_collision').length,
    recordsWithGaps: artifact.cards.filter((card) => card.gaps.length > 0).length,
    bytes: new TextEncoder().encode(text).length,
    requests: stats.requests,
    cacheHits: stats.cacheHits,
    httpErrors: failures.filter((failure) => failure.reason === 'http_error').length,
    servedFromCacheAfterFailedRefresh: stats.servedFromCacheAfterFailedRefresh,
  }
  return { artifact, text, summary }
}

export interface CliDeps {
  fetch: typeof fetch
  cacheRoot: string
  now: () => Date
  sleep: (ms: number) => Promise<void>
  writeText: (path: string, text: string) => Promise<void>
  log: (line: string) => void
  maxBytes?: number
}

function sameFile(a: string, b: string): boolean {
  return resolvePath(a) === resolvePath(b)
}

export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  try {
    const args = parseArgs(argv)
    const client = createTcgdexClient({
      fetch: deps.fetch,
      cache: createFileCache(deps.cacheRoot),
      now: deps.now,
      sleep: deps.sleep,
      ...(args.delayMs === undefined ? {} : { delayMs: args.delayMs }),
      refresh: refreshPredicate(args),
    })
    const { text, summary } = await buildCardKnowledge(client, args)
    for (const [name, value] of Object.entries(summary)) deps.log(`${name}: ${value}`)

    if (summary.httpErrors > 0) {
      deps.log(
        `${summary.httpErrors} request(s) still failed with a transient HTTP error, so the artifact was not written. Nothing was lost: a rerun resumes from the cache. If TCGdex keeps failing, rerun later or with a larger --delay-ms.`,
      )
      return 1
    }
    const maxBytes = deps.maxBytes ?? MAX_ARTIFACT_BYTES
    if (summary.bytes > maxBytes) {
      deps.log(`Artifact is ${summary.bytes} bytes, which exceeds ${maxBytes} bytes. Nothing was written.`)
      return 1
    }
    if (args.limitPerSet !== null && sameFile(args.out, ARTIFACT_PATH)) {
      deps.log(`--limit was set, so the committed artifact path was not written. Use --out to write a partial build elsewhere.`)
      return 0
    }
    await deps.writeText(args.out, text)
    deps.log(`wrote ${args.out}`)
    return 0
  } catch (error) {
    deps.log(error instanceof Error ? error.message : 'Build failed.')
    return 1
  }
}

async function main(): Promise<void> {
  const code = await runCli(process.argv.slice(2), {
    fetch: globalThis.fetch,
    cacheRoot: CACHE_ROOT,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    writeText: (target, text) => writeTextAtomic(target, text),
    log: (line) => console.log(line),
  })
  process.exitCode = code
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
