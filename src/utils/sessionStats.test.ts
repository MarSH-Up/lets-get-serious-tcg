import { describe, it, expect } from 'vitest'
import { summarizeSessions } from './sessionStats'
import type { MatchLog, Session } from '../types'

function session(id: string, sessionDate: string, createdAt = `${sessionDate}T10:00:00.000Z`): Session {
  return {
    id, type: 'league', location: 'store', sessionDate,
    myDeckId: 'd1', myDeckVersionId: 'v1', isActive: false, createdAt,
  }
}

let n = 0
function game(sessionId: string, seriesId: string, result: MatchLog['result']): MatchLog {
  n += 1
  return {
    id: `m${n}`, seriesId, sessionId, sessionDate: '2026-08-20', sessionType: 'league',
    location: 'store', myDeck: 'Gardevoir ex', myDeckVersion: 'v1.0.0', bestOf: 3,
    opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', result,
    firstOrSecond: 'first', setupQuality: 4, brickLevel: 'none', primaryCause: '',
    createdAt: `2026-08-20T10:0${n}:00.000Z`,
  }
}

describe('summarizeSessions', () => {
  it('counts a best-of-three as one match, not as its games', () => {
    n = 0
    const [summary] = summarizeSessions([session('s1', '2026-08-20')], [
      game('s1', 'a', 'win'), game('s1', 'a', 'loss'), game('s1', 'a', 'win'),
    ])
    expect(summary.matches).toBe(1)
    expect(summary.games).toBe(3)
    expect(summary.wins).toBe(1)
    expect(summary.losses).toBe(0)
    expect(summary.winRate).toBe(1)
  })

  it('adds up several matches in one session', () => {
    n = 0
    const [summary] = summarizeSessions([session('s1', '2026-08-20')], [
      game('s1', 'a', 'win'),
      game('s1', 'b', 'loss'),
      game('s1', 'c', 'win'),
      game('s1', 'd', 'tie'),
    ])
    expect(summary.matches).toBe(4)
    expect({ w: summary.wins, l: summary.losses, t: summary.ties }).toEqual({ w: 2, l: 1, t: 1 })
    expect(summary.winRate).toBe(0.5)
  })

  it('keeps a session with nothing logged, so it can be found and removed', () => {
    const [summary] = summarizeSessions([session('empty', '2026-08-20')], [])
    expect(summary.matches).toBe(0)
    expect(summary.games).toBe(0)
    expect(summary.winRate).toBeNull()
  })

  it('never mixes games from another session', () => {
    n = 0
    const summaries = summarizeSessions(
      [session('s1', '2026-08-20'), session('s2', '2026-08-19')],
      [game('s1', 'a', 'win'), game('s2', 'b', 'loss'), game('s2', 'c', 'loss')],
    )
    expect(summaries.find(s => s.session.id === 's1')!.matches).toBe(1)
    expect(summaries.find(s => s.session.id === 's2')!.matches).toBe(2)
  })

  it('lists the newest session first', () => {
    const summaries = summarizeSessions(
      [session('old', '2026-08-01'), session('new', '2026-08-20'), session('mid', '2026-08-10')],
      [],
    )
    expect(summaries.map(s => s.session.id)).toEqual(['new', 'mid', 'old'])
  })

  it('breaks a same-day tie by when the session was started', () => {
    const summaries = summarizeSessions(
      [
        session('morning', '2026-08-20', '2026-08-20T09:00:00.000Z'),
        session('evening', '2026-08-20', '2026-08-20T20:00:00.000Z'),
      ],
      [],
    )
    expect(summaries.map(s => s.session.id)).toEqual(['evening', 'morning'])
  })

  it('orders the result strip oldest to newest', () => {
    n = 0
    const [summary] = summarizeSessions([session('s1', '2026-08-20')], [
      game('s1', 'first-match', 'loss'),
      game('s1', 'second-match', 'win'),
    ])
    expect(summary.results).toEqual(['loss', 'win'])
  })
})
