import type { DeckCard, CardRole } from '@/types'

function logBinom(n: number, k: number): number {
  if (k > n || k < 0) return -Infinity
  if (k === 0 || k === n) return 0
  let r = 0
  for (let i = 0; i < k; i++) r += Math.log(n - i) - Math.log(i + 1)
  return r
}

function hypergeoPMF(N: number, K: number, n: number, k: number): number {
  if (k < 0 || k > Math.min(K, n) || n - k > N - K) return 0
  return Math.exp(logBinom(K, k) + logBinom(N - K, n - k) - logBinom(N, n))
}

export function atLeastOne(copies: number, draw: number, N = 60): number {
  if (copies <= 0 || N <= 0) return 0
  return 1 - hypergeoPMF(N, copies, draw, 0)
}

export function prizeProbability(copies: number): number {
  return atLeastOne(copies, 6)
}

export function openingProbability(copies: number): number {
  return atLeastOne(copies, 7)
}

export type RoleStat = {
  role: CardRole
  uniqueCards: number
  totalCopies: number
  prizePct: number
  openingPct: number
}

export type CriticalStat = {
  name: string
  copies: number
  prizePct: number
  openingPct: number
}

export type DeckAnalysis = {
  totalCards: number
  isComplete: boolean
  hasRoles: boolean
  starterCopies: number
  starterOpeningPct: number
  starterPrizePct: number
  roleStats: RoleStat[]
  criticals: CriticalStat[]
  fragilityIndex: number
}

export function computeDeckAnalysis(cards: DeckCard[]): DeckAnalysis {
  const total = cards.reduce((s, c) => s + c.quantity, 0)
  const hasRoles = cards.some(c => c.role !== undefined || c.isCritical)

  const roleMap = new Map<CardRole, { copies: number; count: number }>()
  for (const c of cards) {
    if (!c.role) continue
    const r = roleMap.get(c.role) ?? { copies: 0, count: 0 }
    r.copies += c.quantity
    r.count += 1
    roleMap.set(c.role, r)
  }

  const roleStats: RoleStat[] = Array.from(roleMap.entries()).map(([role, { copies, count }]) => ({
    role,
    uniqueCards: count,
    totalCopies: copies,
    prizePct: prizeProbability(copies),
    openingPct: openingProbability(copies),
  }))

  const starterData = roleMap.get('starter')
  const starterCopies = starterData?.copies ?? 0

  const criticals: CriticalStat[] = cards
    .filter(c => c.isCritical)
    .map(c => ({
      name: c.name,
      copies: c.quantity,
      prizePct: prizeProbability(c.quantity),
      openingPct: openingProbability(c.quantity),
    }))
    .sort((a, b) => b.prizePct - a.prizePct)

  // Fragility: weighted prize risk from critical cards + missing/thin key roles
  let frag = 0
  for (const c of cards) {
    if (!c.isCritical) continue
    frag += c.quantity === 1 ? 14 : c.quantity === 2 ? 7 : 3
  }
  const keyRoles: CardRole[] = ['starter', 'engine', 'gust', 'recovery']
  for (const role of keyRoles) {
    const d = roleMap.get(role)
    if (!d) frag += role === 'starter' ? 18 : 8
    else if (d.copies <= 2) frag += role === 'starter' ? 10 : 4
  }

  return {
    totalCards: total,
    isComplete: total === 60,
    hasRoles,
    starterCopies,
    starterOpeningPct: starterCopies > 0 ? openingProbability(starterCopies) : 0,
    starterPrizePct: starterCopies > 0 ? prizeProbability(starterCopies) : 0,
    roleStats,
    criticals,
    fragilityIndex: Math.min(100, frag),
  }
}
