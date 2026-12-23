// Builds public/cards/card-knowledge.v1.json from the TCGdex API.
// Run: node scripts/cards/build-card-knowledge.ts [--refresh-all] [--refresh me06,me05] [--limit 5] [--out <path>] [--delay-ms 250] [--accept-failures]
// Responses are cached under data/tcgdex-cache/en, so a repeat run only re-requests
// the two series lists (and whatever --refresh asks for).

import { pathToFileURL } from 'node:url'
import { assembleArtifact, serializeArtifact } from '../../src/cards/build/assemble.ts'
import type { SourceFailure } from '../../src/cards/build/assemble.ts'
import { mapTcgdexCard, mapTcgdexSet } from '../../src/cards/build/mapTcgdex.ts'
import { TcgdexCard, TcgdexCardBrief, TcgdexSeries, TcgdexSet } from '../../src/cards/build/tcgdexSchemas.ts'
import { cardKey } from '../../src/cards/keys.ts'
import { parseCardKnowledgeText } from '../../src/cards/schema.ts'
import type { CardKnowledgeArtifact, CardRecord, CardScope, CardSet } from '../../src/cards/types.ts'
import { createFileCache, resolvePath, writeTextAtomic } from './fileCache.ts'
import { createTcgdexClient } from './tcgdexClient.ts'
import type { TcgdexClient } from './tcgdexClient.ts'

export const CARD_SCOPE: CardScope = { source: 'tcgdex', series: ['sv', 'me'], excludedSets: ['mfb'] }
export const ARTIFACT_PATH = 'public/cards/card-knowledge.v1.json'
export const MAX_ARTIFACT_BYTES = 8_000_000
// More cards than this answering 404 in one run looks like a service fault, not real gaps.
export const MAX_NOT_FOUND_CARDS = 10
export const CACHE_ROOT = 'data/tcgdex-cache/en'

export interface BuildArgs {
  refreshAll: boolean
  refreshSets: string[]
  limitPerSet: number | null
  out: string
  delayMs?: number
  acceptFailures?: boolean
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
  setFailures: number
  invalidRecords: number
  missingSets: number
  notFoundCards: number
}

type FailureReason = SourceFailure['reason']

// Ids and schema field paths only; never response bodies.
export interface BuildDiagnostic {
  sourceId: string
  reason: FailureReason | 'no_cards_mapped'
  issue: string | null
}

export interface BuildDiagnostics {
  setFailures: BuildDiagnostic[]
  invalidCards: BuildDiagnostic[]
  missingSets: string[]
  failuresByReason: Partial<Record<FailureReason, number>>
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
    } else if (flag === '--accept-failures') {
      args.acceptFailures = true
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
    if (!parsed.success) {
      throw new Error(`Series ${seriesId} has an unexpected shape (${firstIssue(parsed.error)}); nothing was built.`)
    }
    for (const set of parsed.data.sets) {
      if (!CARD_SCOPE.excludedSets.includes(set.id) && !ids.includes(set.id)) ids.push(set.id)
    }
  }
  return ids
}

interface IssueLike {
  path: PropertyKey[]
  code: string
  expected?: unknown
}

// First schema issue as "field.path: code", never the offending value.
function firstIssue(error: { issues: IssueLike[] }): string {
  const issue = error.issues[0]
  if (!issue) return '(root): invalid'
  const where = issue.path.map(String).join('.') || '(root)'
  const expected = issue.code === 'invalid_type' && typeof issue.expected === 'string' ? ` expected ${issue.expected}` : ''
  return `${where}: ${issue.code}${expected}`
}

interface SetOutcome {
  set: CardSet | null
  cards: CardRecord[]
  failures: SourceFailure[]
  setFailure: BuildDiagnostic | null
  invalidCards: BuildDiagnostic[]
}

function failedSet(setId: string, reason: FailureReason, issue: string | null): SetOutcome {
  return {
    set: null,
    cards: [],
    failures: [{ sourceId: setId, key: null, reason }],
    setFailure: { sourceId: setId, reason, issue },
    invalidCards: [],
  }
}

function listedIdOf(raw: unknown, setId: string, index: number): string {
  const id = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined
  return typeof id === 'string' && id !== '' ? id : `${setId}#${index}`
}

async function buildSet(client: TcgdexClient, setId: string, limitPerSet: number | null): Promise<SetOutcome> {
  if (!isSafeId(setId)) return failedSet(setId, 'invalid', 'id: unsafe characters')
  const outcome = await client.get(`/sets/${setId}`)
  if (!outcome.ok) return failedSet(setId, outcome.reason, null)
  const parsedSet = TcgdexSet.safeParse(outcome.body)
  if (!parsedSet.success) return failedSet(setId, 'invalid', firstIssue(parsedSet.error))
  const set = mapTcgdexSet(parsedSet.data)
  if (!set) return failedSet(setId, 'no_set_code', 'abbreviation.official: missing')

  const failures: SourceFailure[] = []
  const invalidCards: BuildDiagnostic[] = []
  const seen = new Set<string>()
  const listed: { id: string; localId: string }[] = []
  const entries = limitPerSet === null ? parsedSet.data.cards : parsedSet.data.cards.slice(0, limitPerSet)
  entries.forEach((raw, index) => {
    const brief = TcgdexCardBrief.safeParse(raw)
    if (!brief.success) {
      const sourceId = listedIdOf(raw, setId, index)
      failures.push({ sourceId, key: null, reason: 'invalid' })
      invalidCards.push({ sourceId, reason: 'invalid', issue: firstIssue(brief.error) })
      return
    }
    if (seen.has(brief.data.id)) return
    seen.add(brief.data.id)
    listed.push({ id: brief.data.id, localId: brief.data.localId })
  })

  const responses = await client.getMany(listed.filter((card) => isSafeId(card.id)).map((card) => `/cards/${card.id}`))
  const cards: CardRecord[] = []
  for (const entry of listed) {
    const key = cardKey(set.code, entry.localId)
    if (!isSafeId(entry.id)) {
      failures.push({ sourceId: entry.id, key, reason: 'invalid' })
      invalidCards.push({ sourceId: entry.id, reason: 'invalid', issue: 'id: unsafe characters' })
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
      invalidCards.push({ sourceId: entry.id, reason: 'invalid', issue: firstIssue(parsedCard.error) })
      continue
    }
    cards.push(mapTcgdexCard(parsedCard.data, set, response.retrievedAt))
  }
  const setFailure: BuildDiagnostic | null =
    entries.length > 0 && cards.length === 0
      ? { sourceId: setId, reason: 'no_cards_mapped', issue: null }
      : null
  return { set, cards, failures, setFailure, invalidCards }
}

export interface BuildOptions {
  // Source set ids of the artifact being replaced, to detect sets that vanished.
  previousSetIds?: string[]
}

export async function buildCardKnowledge(
  client: TcgdexClient,
  args: BuildArgs,
  options: BuildOptions = {},
): Promise<{ artifact: CardKnowledgeArtifact; text: string; summary: BuildSummary; diagnostics: BuildDiagnostics }> {
  const sets: CardSet[] = []
  const cards: CardRecord[] = []
  const failures: SourceFailure[] = []
  const setFailures: BuildDiagnostic[] = []
  const invalidCards: BuildDiagnostic[] = []
  const listedSetIds = await listSetIds(client)
  for (const setId of listedSetIds) {
    const built = await buildSet(client, setId, args.limitPerSet)
    if (built.set) sets.push(built.set)
    cards.push(...built.cards)
    failures.push(...built.failures)
    invalidCards.push(...built.invalidCards)
    if (built.setFailure) setFailures.push(built.setFailure)
  }
  const missingSets = (options.previousSetIds ?? []).filter(
    (id) => !listedSetIds.includes(id) && !CARD_SCOPE.excludedSets.includes(id),
  )
  const failuresByReason: BuildDiagnostics['failuresByReason'] = {}
  for (const failure of failures) failuresByReason[failure.reason] = (failuresByReason[failure.reason] ?? 0) + 1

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
    setFailures: setFailures.length,
    invalidRecords: invalidCards.length,
    missingSets: missingSets.length,
    notFoundCards: failures.filter((f) => f.reason === 'not_found' && f.key !== null).length,
  }
  return { artifact, text, summary, diagnostics: { setFailures, invalidCards, missingSets, failuresByReason } }
}

export interface CliDeps {
  fetch: typeof fetch
  cacheRoot: string
  now: () => Date
  sleep: (ms: number) => Promise<void>
  writeText: (path: string, text: string) => Promise<void>
  log: (line: string) => void
  readText?: (path: string) => Promise<string | null>
  maxBytes?: number
  progressEvery?: number
}

function sameFile(a: string, b: string): boolean {
  return resolvePath(a) === resolvePath(b)
}

const MAX_LISTED_INVALID = 10

async function previousSetIdsOf(deps: CliDeps, out: string): Promise<string[]> {
  const text = deps.readText ? await deps.readText(out) : null
  if (text === null) return []
  try {
    return parseCardKnowledgeText(text).sets.map((set) => set.sourceId)
  } catch {
    deps.log(`The file at ${out} exists but does not parse, so the check for vanished sets was skipped.`)
    return []
  }
}

function logDiagnostics(deps: CliDeps, diagnostics: BuildDiagnostics): void {
  for (const [reason, n] of Object.entries(diagnostics.failuresByReason)) deps.log(`failure ${reason}: ${n}`)
  for (const failure of diagnostics.setFailures) {
    deps.log(`set failed: ${failure.sourceId} (${failure.reason})${failure.issue ? ` ${failure.issue}` : ''}`)
  }
  for (const id of diagnostics.missingSets) deps.log(`set failed: ${id} (missing from the series list)`)
  const shown = diagnostics.invalidCards.slice(0, MAX_LISTED_INVALID)
  if (shown.length > 0) {
    deps.log(`invalid records (first ${shown.length} of ${diagnostics.invalidCards.length}):`)
    for (const record of shown) deps.log(`  ${record.sourceId}: ${record.issue ?? 'invalid'}`)
  }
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
      ...(deps.progressEvery === undefined ? {} : { progressEvery: deps.progressEvery }),
      onProgress: (stats) => deps.log(`progress: ${stats.requests} requests, ${stats.cacheHits} cache hits`),
      refresh: refreshPredicate(args),
    })
    const previousSetIds = await previousSetIdsOf(deps, args.out)
    const { text, summary, diagnostics } = await buildCardKnowledge(client, args, { previousSetIds })
    for (const [name, value] of Object.entries(summary)) deps.log(`${name}: ${value}`)
    logDiagnostics(deps, diagnostics)

    if (summary.cards === 0) {
      deps.log('No card was mapped, so the artifact was not written. Nothing was changed. See the failures above; this is never overridable.')
      return 1
    }
    if (summary.httpErrors > 0) {
      deps.log(
        `${summary.httpErrors} request(s) still failed with a transient HTTP error, so the artifact was not written. Nothing was lost: a rerun resumes from the cache. If TCGdex keeps failing, rerun later or with a larger --delay-ms.`,
      )
      return 1
    }
    const tooManyNotFound = summary.notFoundCards > MAX_NOT_FOUND_CARDS
    if (tooManyNotFound) {
      deps.log(
        `${summary.notFoundCards} cards were not found, more than ${MAX_NOT_FOUND_CARDS}. That looks like a service or CDN fault rather than real gaps.`,
      )
    }
    const permanent = summary.setFailures + summary.invalidRecords + summary.missingSets + (tooManyNotFound ? 1 : 0)
    if (permanent > 0 && !args.acceptFailures) {
      deps.log(
        `${permanent} permanent problem(s) (failed or missing sets, invalid records, too many cards not found), so the artifact was not written and the previous file is untouched. Fix the cause (usually src/cards/build/tcgdexSchemas.ts) and rerun; the cache is kept. If the failures are understood and acceptable, rerun with --accept-failures.`,
      )
      return 1
    }
    try {
      parseCardKnowledgeText(text)
    } catch (error) {
      deps.log(`The built artifact does not load (${error instanceof Error ? error.message : 'unknown error'}), so it was not written.`)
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
    if (args.acceptFailures && summary.failures + summary.missingSets > 0) {
      deps.log(`failuresAccepted: ${summary.failures + summary.missingSets}`)
    }
    return 0
  } catch (error) {
    deps.log(error instanceof Error ? error.message : 'Build failed.')
    return 1
  }
}

async function main(): Promise<void> {
  const { readFile } = await import('node:fs/promises')
  const code = await runCli(process.argv.slice(2), {
    fetch: globalThis.fetch,
    cacheRoot: CACHE_ROOT,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    writeText: (target, text) => writeTextAtomic(target, text),
    readText: async (target) => {
      try {
        return await readFile(target, 'utf8')
      } catch {
        return null
      }
    },
    log: (line) => console.log(line),
  })
  process.exitCode = code
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
