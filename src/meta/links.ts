import { useLiveQuery } from 'dexie-react-hooks'
import { metaDb } from './db'
import type { MetaTournament, TournamentLink } from './types'

/**
 * Tournament identity across sources (spec 6.5): each source keeps its own record
 * and a link marks two records as the same event. Links are suggested from date,
 * name and organizer/city, and only count once the user confirms them.
 */

export interface LinkSuggestion {
  a: string
  b: string
  score: number
  reasons: ('date' | 'name' | 'organizer' | 'city')[]
}

const MAX_DAY_DIFF = 1
const MIN_NAME_JACCARD = 0.5
const DAY_MS = 86_400_000

/** Sorted `${a}|${b}`, so both orders address the same link. */
export function linkId(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

function sortedPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a]
}

/** Calendar day of `YYYY-MM-DD` or an ISO timestamp, in epoch days. */
function epochDay(date: string): number {
  return Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY_MS
}

function nameTokens(name: string): Set<string> {
  return new Set(name.toLowerCase().match(/[a-z0-9]+/g) ?? [])
}

function jaccard(x: Set<string>, y: Set<string>): number {
  const union = new Set([...x, ...y])
  if (union.size === 0) return 0
  let shared = 0
  for (const token of x) if (y.has(token)) shared += 1
  return shared / union.size
}

function sameText(x: string | null, y: string | null): boolean {
  if (x === null || y === null) return false
  return x.trim().toLowerCase() === y.trim().toLowerCase()
}

/**
 * Records of other providers within one day whose names share at least half their
 * tokens. score = 0.5 + 0.4 × jaccard + 0.1 when organizer or city match.
 */
export function suggestLinks(candidate: MetaTournament, others: MetaTournament[]): LinkSuggestion[] {
  const day = epochDay(candidate.date)
  const tokens = nameTokens(candidate.name)
  const suggestions: LinkSuggestion[] = []
  for (const other of others) {
    if (other.id === candidate.id || other.provider === candidate.provider) continue
    if (!(Math.abs(epochDay(other.date) - day) <= MAX_DAY_DIFF)) continue
    const similarity = jaccard(tokens, nameTokens(other.name))
    if (similarity < MIN_NAME_JACCARD) continue
    const reasons: LinkSuggestion['reasons'] = ['date', 'name']
    if (sameText(candidate.organizerName, other.organizerName)) reasons.push('organizer')
    if (sameText(candidate.city, other.city)) reasons.push('city')
    const bonus = reasons.length > 2 ? 0.1 : 0
    const [a, b] = sortedPair(candidate.id, other.id)
    suggestions.push({ a, b, score: 0.5 + 0.4 * similarity + bonus, reasons })
  }
  return suggestions.sort((x, y) => y.score - x.score)
}

function shiftDay(date: string, days: number): string {
  return new Date((epochDay(date) + days) * DAY_MS).toISOString().slice(0, 10)
}

/**
 * Suggestions for a candidate against the stored records, leaving out pairs the
 * user already rejected. Reads only; safe inside a metaDb transaction that holds
 * `tournaments` and `tournamentLinks`.
 */
export async function suggestStoredLinks(candidate: MetaTournament): Promise<LinkSuggestion[]> {
  const others = await metaDb.tournaments
    .where('date')
    .between(shiftDay(candidate.date, -MAX_DAY_DIFF), `${shiftDay(candidate.date, MAX_DAY_DIFF)}￿`, true, true)
    .toArray()
  const suggestions = suggestLinks(candidate, others)
  if (suggestions.length === 0) return []
  const existing = await metaDb.tournamentLinks.bulkGet(suggestions.map((s) => linkId(s.a, s.b)))
  return suggestions.filter((_, index) => existing[index]?.status !== 'rejected')
}

/**
 * Stores new suggestions as `suggested`. A pair that already has a link keeps it
 * untouched: a confirmed link is never downgraded, a rejected one never re-suggested.
 */
export async function storeSuggestedLinks(suggestions: LinkSuggestion[], now: string): Promise<void> {
  if (suggestions.length === 0) return
  const ids = suggestions.map((s) => linkId(s.a, s.b))
  const existing = await metaDb.tournamentLinks.bulkGet(ids)
  const fresh = new Map<string, TournamentLink>()
  suggestions.forEach((s, index) => {
    if (existing[index] || fresh.has(ids[index])) return
    const [a, b] = sortedPair(s.a, s.b)
    fresh.set(ids[index], { id: ids[index], a, b, status: 'suggested', score: s.score, createdAt: now, updatedAt: now })
  })
  if (fresh.size > 0) await metaDb.tournamentLinks.bulkAdd([...fresh.values()])
}

/** The user's decision on a pair. Score is the suggestion's score, 0 for a pair never suggested. */
export async function setLinkStatus(
  a: string,
  b: string,
  status: TournamentLink['status'],
  now: string,
): Promise<TournamentLink> {
  if (a === b) throw new Error('A tournament cannot be linked to itself')
  const id = linkId(a, b)
  const [first, second] = sortedPair(a, b)
  return metaDb.transaction('rw', metaDb.tournamentLinks, async () => {
    const current = await metaDb.tournamentLinks.get(id)
    const link: TournamentLink = {
      id,
      a: first,
      b: second,
      status,
      score: current?.score ?? 0,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
    }
    await metaDb.tournamentLinks.put(link)
    return link
  })
}

/** Live links of one tournament, in any status. undefined while loading. */
export function useTournamentLinks(tournamentId: string): TournamentLink[] | undefined {
  return useLiveQuery(
    () => metaDb.tournamentLinks.where('a').equals(tournamentId).or('b').equals(tournamentId).toArray(),
    [tournamentId],
  )
}
