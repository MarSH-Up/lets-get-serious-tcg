// Source verification probe for the TCGdex public API (M5a Task 2).
// Run: node scripts/cards/probe-tcgdex.ts
// Sequential requests only, 250 ms apart, hard cap of MAX_REQUESTS, generic headers.
// Stops immediately on HTTP 429.

const API_BASE = 'https://api.tcgdex.net/v2/en'
const SERIES_IDS = ['sv', 'me'] as const
const DELAY_MS = 250
const MAX_REQUESTS = 120
const USER_AGENT = 'lgs-card-builder'
const RATE_LIMIT_HEADER = /^(ratelimit|retry-after|x-ratelimit)/i

type Json = unknown

interface SetInfo {
  seriesId: string
  id: string
  name: string
  official: string | null
  releaseDate: string | null
  total: number | null
  localIds: string[]
}

interface CardSample {
  id: string
  hasRegulationMark: boolean
  regulationMark: string | null
  legalStandard: boolean | null
  hasEffect: boolean
  hasAttacks: boolean
  category: string | null
}

const statusCounts = new Map<number, number>()
const rateHeaders = new Map<string, Set<string>>()
const latencies: number[] = []
let requestCount = 0
let throttled = false

function isRecord(value: Json): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: Json): string | null {
  return typeof value === 'string' ? value : null
}

function asNumber(value: Json): number | null {
  return typeof value === 'number' ? value : null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function getJson(path: string): Promise<Json | null> {
  if (throttled) return null
  if (requestCount >= MAX_REQUESTS) return null
  if (requestCount > 0) await sleep(DELAY_MS)
  requestCount += 1
  const started = performance.now()
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
  })
  latencies.push(performance.now() - started)
  statusCounts.set(response.status, (statusCounts.get(response.status) ?? 0) + 1)
  response.headers.forEach((value, name) => {
    if (!RATE_LIMIT_HEADER.test(name)) return
    const values = rateHeaders.get(name) ?? new Set<string>()
    values.add(value)
    rateHeaders.set(name, values)
  })
  if (response.status === 429) {
    throttled = true
    console.log(`STOP: HTTP 429 on ${path}`)
    return null
  }
  if (!response.ok) {
    console.log(`HTTP ${response.status} on ${path}`)
    return null
  }
  return (await response.json()) as Json
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const low = sorted[mid - 1] ?? 0
  const high = sorted[mid] ?? 0
  return sorted.length % 2 === 0 ? (low + high) / 2 : high
}

function setIdsOfSeries(series: Json): string[] {
  if (!isRecord(series) || !Array.isArray(series.sets)) return []
  const ids: string[] = []
  for (const brief of series.sets) {
    const id = isRecord(brief) ? asString(brief.id) : null
    if (id !== null) ids.push(id)
  }
  return ids
}

function toSetInfo(seriesId: string, raw: Json): SetInfo | null {
  if (!isRecord(raw)) return null
  const id = asString(raw.id)
  if (id === null) return null
  const abbreviation = isRecord(raw.abbreviation) ? raw.abbreviation : null
  const cardCount = isRecord(raw.cardCount) ? raw.cardCount : null
  const localIds: string[] = []
  if (Array.isArray(raw.cards)) {
    for (const card of raw.cards) {
      const localId = isRecord(card) ? asString(card.localId) : null
      if (localId !== null) localIds.push(localId)
    }
  }
  return {
    seriesId,
    id,
    name: asString(raw.name) ?? '',
    official: abbreviation === null ? null : asString(abbreviation.official),
    releaseDate: asString(raw.releaseDate),
    total: cardCount === null ? null : asNumber(cardCount.total),
    localIds,
  }
}

function toCardSample(raw: Json): CardSample | null {
  if (!isRecord(raw)) return null
  const id = asString(raw.id)
  if (id === null) return null
  const legal = isRecord(raw.legal) ? raw.legal : null
  const standard = legal !== null && typeof legal.standard === 'boolean' ? legal.standard : null
  const mark = asString(raw.regulationMark)
  return {
    id,
    hasRegulationMark: mark !== null && mark !== '',
    regulationMark: mark,
    legalStandard: standard,
    hasEffect: typeof raw.effect === 'string' && raw.effect !== '',
    hasAttacks: Array.isArray(raw.attacks) && raw.attacks.length > 0,
    category: asString(raw.category),
  }
}

function pickSampleLocalIds(localIds: string[]): string[] {
  const first = localIds[0]
  const middle = localIds[Math.floor((localIds.length - 1) / 2)]
  const last = localIds[localIds.length - 1]
  const picked = [first, middle, last].filter((value): value is string => value !== undefined)
  return [...new Set(picked)]
}

async function main(): Promise<void> {
  console.log(`TCGdex probe ${new Date().toISOString()} (max ${MAX_REQUESTS} requests, ${DELAY_MS} ms spacing)`)
  const sets: SetInfo[] = []
  for (const seriesId of SERIES_IDS) {
    const series = await getJson(`/series/${seriesId}`)
    for (const setId of setIdsOfSeries(series)) {
      const info = toSetInfo(seriesId, await getJson(`/sets/${setId}`))
      if (info !== null) sets.push(info)
    }
  }

  console.log('\n== Sets (series, id, abbreviation.official, releaseDate, cardCount.total) ==')
  for (const set of sets) {
    console.log(
      `${set.seriesId}\t${set.id}\t${set.official ?? '(none)'}\t${set.releaseDate ?? '(none)'}\t${set.total ?? '?'}\t${set.name}`,
    )
  }

  const byAbbreviation = new Map<string, string[]>()
  for (const set of sets) {
    if (set.official === null) continue
    byAbbreviation.set(set.official, [...(byAbbreviation.get(set.official) ?? []), set.id])
  }
  console.log('\n== Duplicated abbreviations ==')
  const duplicates = [...byAbbreviation.entries()].filter(([, ids]) => ids.length > 1)
  if (duplicates.length === 0) console.log('(none)')
  for (const [code, ids] of duplicates) console.log(`${code}: ${ids.join(', ')}`)

  console.log('\n== Non-numeric localId values (from set card lists) ==')
  let nonNumeric = 0
  for (const set of sets) {
    const odd = set.localIds.filter((localId) => !/^\d+$/.test(localId))
    if (odd.length === 0) continue
    nonNumeric += odd.length
    console.log(`${set.id}: ${odd.length} (${odd.slice(0, 8).join(', ')}${odd.length > 8 ? ', ...' : ''})`)
  }
  if (nonNumeric === 0) console.log('(none)')

  console.log('\n== Sampled cards (first, middle, last localId per set, newest set first) ==')
  const newestFirst = [...sets].sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''))
  const sampleCount = { total: 0, withMark: 0, withStandardTrue: 0 }
  for (const set of newestFirst) {
    for (const localId of pickSampleLocalIds(set.localIds)) {
      const sample = toCardSample(await getJson(`/cards/${set.id}-${localId}`))
      if (sample === null) continue
      sampleCount.total += 1
      if (sample.hasRegulationMark) sampleCount.withMark += 1
      if (sample.legalStandard === true) sampleCount.withStandardTrue += 1
      console.log(
        `${sample.id}\tcategory=${sample.category ?? '-'}\tregMark=${sample.regulationMark ?? 'MISSING'}\tlegal.standard=${String(sample.legalStandard)}\teffect=${sample.hasEffect}\tattacks=${sample.hasAttacks}`,
      )
    }
  }
  console.log(
    `sampled=${sampleCount.total} withRegulationMark=${sampleCount.withMark} legal.standard=true=${sampleCount.withStandardTrue}`,
  )

  console.log('\n== HTTP status counts ==')
  for (const [status, count] of [...statusCounts.entries()].sort((a, b) => a[0] - b[0])) {
    console.log(`${status}: ${count}`)
  }
  console.log('\n== Rate-limit related response headers ==')
  if (rateHeaders.size === 0) console.log('(none seen)')
  for (const [name, values] of rateHeaders) console.log(`${name}: ${[...values].join(' | ')}`)
  console.log(`\nrequests=${requestCount} medianLatencyMs=${Math.round(median(latencies))} throttled=${throttled}`)
}

try {
  await main()
} catch {
  console.log('Probe stopped: a network request failed. Check your connection and run the probe again.')
  process.exitCode = 1
}

export {}
