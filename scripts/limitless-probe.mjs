// M3 Task 1 scripted discovery check for the Limitless Play public API.
// Sequential, 1 s spacing, hard request cap. Prints counts only, never player names.
// Usage: node scripts/limitless-probe.mjs [--tournaments 8] [--max-requests 25]

const BASE = 'https://play.limitlesstcg.com/api'
const ORIGIN = 'http://localhost:5173'
const SPACING_MS = 1000
const HOUR_MS = 3_600_000
const AGE_TARGETS_HOURS = [1, 6, 12, 24, 48, 72, 120, 168]

const args = process.argv.slice(2)
const readNumber = (flag, fallback) => {
  const i = args.indexOf(flag)
  if (i === -1) return fallback
  const n = Number(args[i + 1])
  return Number.isInteger(n) && n > 0 ? n : fallback
}
const wantedTournaments = Math.min(readNumber('--tournaments', 8), AGE_TARGETS_HOURS.length)
const maxRequests = Math.min(readNumber('--max-requests', 25), 25)

let used = 0
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function get(path) {
  if (used >= maxRequests) throw new Error(`request cap reached (${maxRequests})`)
  if (used > 0) await sleep(SPACING_MS)
  used += 1
  const res = await fetch(`${BASE}${path}`, {
    headers: { Accept: 'application/json', Origin: ORIGIN },
  })
  if (res.status !== 200) {
    throw new Error(`HTTP ${res.status} on request ${used} (${path.split('?')[0]}); aborting`)
  }
  const headers = Object.fromEntries(res.headers.entries())
  const body = await res.json()
  return { status: res.status, headers, body }
}

function describeHeaders({ status, headers }) {
  const cors = Object.entries(headers).filter(([k]) => k.startsWith('access-control-'))
  console.log(`status ${status}`)
  for (const [k, v] of cors) console.log(`  ${k}: ${v}`)
  console.log(`  access-control-expose-headers present: ${'access-control-expose-headers' in headers}`)
  console.log(`  ratelimit present: ${'ratelimit' in headers}`)
  console.log(`  ratelimit-policy present: ${'ratelimit-policy' in headers}`)
  console.log(`  retry-after present: ${'retry-after' in headers}`)
  if (headers['ratelimit']) console.log(`  ratelimit: ${headers['ratelimit']}`)
}

function pickByAge(list, now) {
  const step = AGE_TARGETS_HOURS.length / wantedTournaments
  const chosenTargets = Array.from(
    { length: wantedTournaments },
    (_, i) => AGE_TARGETS_HOURS[Math.floor(i * step)],
  )
  const withAge = list
    .map((t) => ({ id: t.id, ageHours: (now - Date.parse(t.date)) / HOUR_MS }))
    .filter((t) => Number.isFinite(t.ageHours) && t.ageHours >= 0)
  const picked = new Map()
  for (const target of chosenTargets) {
    const best = withAge
      .filter((t) => !picked.has(t.id))
      .sort((a, b) => Math.abs(a.ageHours - target) - Math.abs(b.ageHours - target))[0]
    if (best) picked.set(best.id, best)
  }
  return [...picked.values()].sort((a, b) => a.ageHours - b.ageHours)
}

async function main() {
  const now = Date.now()
  console.log(`Limitless probe: max ${maxRequests} requests, ${wantedTournaments} tournaments`)

  console.log('\n[1] Headers and pagination (limit=5)')
  const page1 = await get('/tournaments?game=PTCG&format=STANDARD&limit=5&page=1')
  describeHeaders(page1)
  const page2 = await get('/tournaments?game=PTCG&format=STANDARD&limit=5&page=2')
  const ids1 = (page1.body ?? []).map((t) => t.id)
  const ids2 = (page2.body ?? []).map((t) => t.id)
  const overlap = ids1.filter((id) => ids2.includes(id)).length
  console.log(`  page 1 items: ${ids1.length}, page 2 items: ${ids2.length}, shared ids: ${overlap}`)
  console.log(`  limit honored: ${ids1.length === 5 && ids2.length === 5}, pages disjoint: ${overlap === 0}`)

  console.log('\n[2] Completion signal across ages')
  const wide = await get('/tournaments?game=PTCG&format=STANDARD&limit=100&page=1')
  const list = wide.body ?? []
  console.log(`  list items: ${list.length}`)
  const ages = list.map((t) => (now - Date.parse(t.date)) / HOUR_MS).filter(Number.isFinite)
  const oldestAge = ages.length ? Math.max(...ages) : 0
  console.log(`  oldest item age in hours: ${oldestAge.toFixed(1)}`)
  const sample = pickByAge(list, now)
  const rows = []
  for (const { id, ageHours } of sample) {
    if (used + 2 > maxRequests) break
    const details = await get(`/tournaments/${encodeURIComponent(id)}/details`)
    const standings = await get(`/tournaments/${encodeURIComponent(id)}/standings`)
    const players = Array.isArray(standings.body) ? standings.body : []
    const phases = (details.body?.phases ?? []).map((p) => `${p.type}:${p.rounds}`).join(',')
    rows.push({
      ageHours: Number(ageHours.toFixed(1)),
      players: players.length,
      nullPlacing: players.filter((p) => p.placing === null).length,
      droppedNullPlacing: players.filter((p) => p.placing === null && p.drop != null).length,
      phases: phases || 'none',
      isOnline: details.body?.isOnline ?? 'n/a',
    })
  }
  console.table(rows)

  console.log(`\nRequests used: ${used}`)
}

main().catch((error) => {
  console.error(`probe failed after ${used} requests: ${error.message}`)
  process.exitCode = 1
})
