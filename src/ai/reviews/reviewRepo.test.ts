import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../../db/database'
import type { Deck, DeckVersion, MatchLog, SeriesRow, Session, TestingPlan } from '../../types'
import { FINDING_ID_RE as SHARED_FINDING_ID_RE, type ReviewOutput } from '../../../shared/ai/reviewOutput.ts'
import type { AiReview } from '../types'
import {
  deleteReview,
  FINDING_ID_RE,
  feedbackFor,
  findByInputHash,
  isStale,
  mergeReview,
  restoreReview,
  reviewsForGame,
  saveReview,
  setFindingFeedback,
  type NewReview,
} from './reviewRepo'

const T0 = '2026-11-29T10:00:00.000Z'
const T1 = '2026-11-29T11:00:00.000Z'
const T2 = '2026-11-29T12:00:00.000Z'
const T3 = '2026-11-29T13:00:00.000Z'

function finding(id: string): ReviewOutput['findings'][number] {
  return {
    id,
    turn: 3,
    kind: 'mistake',
    category: 'sequencing',
    severity: 'moderate',
    claim: 'Claim',
    reasoning: 'Reasoning',
    suggestion: null,
    basis: 'observed',
    confidence: 'medium',
    evidence: [{ kind: 'log_event', ref: 'e1', quote: null }],
  }
}

function newReview(overrides: Partial<NewReview> = {}): NewReview {
  return {
    kind: 'game',
    gameId: 'g1',
    seriesId: 's1',
    inputHash: 'input-1',
    contentHash: 'content-1',
    parserVersion: 2,
    promptVersion: 'p1',
    model: 'model-a',
    tier: 'quick',
    cardDataVersion: 'cards-1',
    output: {
      summary: 'Summary',
      outcomeAssessment: 'mixed',
      findings: [finding('f1'), finding('f2'), finding('constructor')],
      limitations: [],
    },
    toolCalls: [],
    usage: { inputTokens: 100, outputTokens: 50, rounds: 1 },
    droppedFindings: 0,
    clampedFindings: 0,
    ...overrides,
  }
}

const DECK: Deck = { id: 'd1', name: 'Testmon', archetype: 'Testmon', createdAt: T0 }
const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: T0 }
const SESSION: Session = {
  id: 'ses1',
  type: 'league',
  location: 'store',
  sessionDate: '2026-11-29',
  myDeckId: 'd1',
  myDeckVersionId: 'v1',
  isActive: false,
  createdAt: T0,
}
const GAME: MatchLog = {
  id: 'g1',
  seriesId: 's1',
  sessionId: 'ses1',
  sessionDate: '2026-11-29',
  sessionType: 'league',
  location: 'store',
  myDeck: 'Testmon',
  myDeckVersion: 'v1.0.0',
  myDeckId: 'd1',
  myDeckVersionId: 'v1',
  opponentDeck: 'Other ex',
  opponentDeckConfidence: 'certain',
  result: 'win',
  firstOrSecond: 'first',
  setupQuality: 3,
  brickLevel: 'none',
  primaryCause: '',
  createdAt: T0,
}
const SERIES: SeriesRow = {
  id: 's1',
  sessionId: 'ses1',
  verification: 'verified',
  end: 'decided',
  context: {
    sessionId: 'ses1',
    sessionDate: '2026-11-29',
    sessionType: 'league',
    location: 'store',
    myDeck: 'Testmon',
    myDeckVersion: 'v1.0.0',
    opponentDeck: 'Other ex',
    opponentDeckConfidence: 'certain',
    primaryCause: '',
  },
  createdAt: T0,
  updatedAt: T0,
}
const PLAN: TestingPlan = {
  id: 'p1',
  name: 'Plan',
  deckId: 'd1',
  deckVersionId: 'v1',
  deckName: 'Testmon',
  versionLabel: 'v1.0.0',
  hypothesis: 'h',
  format: 'mixed',
  targets: [],
  status: 'active',
  skillObjectives: [],
  origin: { kind: 'manual' },
  revisions: [],
  createdAt: T0,
  updatedAt: T0,
}

async function seedGame(): Promise<void> {
  await db.matchLogs.put(GAME)
}

async function snapshotHistory() {
  return {
    matchLogs: await db.matchLogs.toArray(),
    series: await db.series.toArray(),
    sessions: await db.sessions.toArray(),
    decks: await db.decks.toArray(),
    deckVersions: await db.deckVersions.toArray(),
    testingPlans: await db.testingPlans.toArray(),
  }
}

beforeEach(async () => {
  await db.open()
  await Promise.all(db.tables.map(table => table.clear()))
})

describe('saveReview', () => {
  it('saveReview stores a row with a uuid and timestamps', async () => {
    const saved = await saveReview(newReview(), T1)
    expect(saved.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(saved.createdAt).toBe(T1)
    expect(saved.updatedAt).toBe(T1)
    expect(saved.feedback).toEqual({})
    expect(await db.aiReviews.get(saved.id)).toEqual(saved)
  })

  it('same inputHash is not stored twice', async () => {
    const first = await saveReview(newReview(), T1)
    const again = await saveReview(newReview({ output: { ...newReview().output, summary: 'Other text' } }), T2)
    expect(again).toEqual(first)
    expect(await db.aiReviews.count()).toBe(1)
    expect(await findByInputHash('input-1')).toEqual(first)
  })

  it('stores two simultaneous saves of the same hash once', async () => {
    const [a, b] = await Promise.all([saveReview(newReview(), T1), saveReview(newReview(), T1)])
    expect(a.id).toBe(b.id)
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('different hashes are stored as separate rows', async () => {
    await saveReview(newReview(), T1)
    await saveReview(newReview({ inputHash: 'input-2' }), T2)
    expect(await db.aiReviews.count()).toBe(2)
  })

  it('findByInputHash is undefined for an unknown hash', async () => {
    expect(await findByInputHash('nope')).toBeUndefined()
  })
})

describe('reviewsForGame', () => {
  it('returns the reviews of the game newest first', async () => {
    await seedGame()
    await saveReview(newReview({ inputHash: 'a' }), T1)
    await saveReview(newReview({ inputHash: 'c' }), T3)
    await saveReview(newReview({ inputHash: 'b' }), T2)
    await saveReview(newReview({ inputHash: 'x', gameId: 'g2' }), T3)
    expect((await reviewsForGame('g1')).map(r => r.inputHash)).toEqual(['c', 'b', 'a'])
  })

  it('hides the reviews of a game that no longer exists without deleting them', async () => {
    await saveReview(newReview(), T1)
    expect(await reviewsForGame('g1')).toEqual([])
    expect(await db.aiReviews.count()).toBe(1)
    await seedGame()
    expect(await reviewsForGame('g1')).toHaveLength(1)
  })
})

describe('feedback', () => {
  it('feedback is stored per finding and updates updatedAt', async () => {
    const saved = await saveReview(newReview(), T1)
    await setFindingFeedback(saved.id, 'f1', { verdict: 'agree', note: 'yes' }, T2)
    await setFindingFeedback(saved.id, 'f2', { verdict: 'disagree' }, T3)
    const row = await db.aiReviews.get(saved.id)
    expect(row?.feedback).toEqual({
      f1: { verdict: 'agree', note: 'yes', at: T2 },
      f2: { verdict: 'disagree', at: T3 },
    })
    expect(row?.updatedAt).toBe(T3)
    expect({ ...row, feedback: {}, updatedAt: T1 }).toEqual(saved)
  })

  it('editing feedback never changes the content or the hash', async () => {
    const saved = await saveReview(newReview(), T1)
    await setFindingFeedback(saved.id, 'f1', { verdict: 'unsure' }, T2)
    await setFindingFeedback(saved.id, 'f1', { verdict: 'agree' }, T3)
    const row = await db.aiReviews.get(saved.id)
    expect(row?.output).toEqual(saved.output)
    expect(row?.inputHash).toBe(saved.inputHash)
    expect(row?.contentHash).toBe(saved.contentHash)
    expect(row?.feedback.f1).toEqual({ verdict: 'agree', at: T3 })
  })

  it('feedback on an unknown finding throws', async () => {
    const saved = await saveReview(newReview(), T1)
    await expect(setFindingFeedback(saved.id, 'nope', { verdict: 'agree' }, T2)).rejects.toThrow(/finding/i)
    expect((await db.aiReviews.get(saved.id))?.feedback).toEqual({})
    expect((await db.aiReviews.get(saved.id))?.updatedAt).toBe(T1)
  })

  it('feedback on an unknown review throws', async () => {
    await expect(setFindingFeedback('missing', 'f1', { verdict: 'agree' }, T2)).rejects.toThrow(/review/i)
  })

  it('removing feedback deletes only that key', async () => {
    const saved = await saveReview(newReview(), T1)
    await setFindingFeedback(saved.id, 'f1', { verdict: 'agree' }, T2)
    await setFindingFeedback(saved.id, 'f2', { verdict: 'disagree' }, T2)
    await setFindingFeedback(saved.id, 'f1', null, T3)
    const row = await db.aiReviews.get(saved.id)
    expect(row?.feedback).toEqual({ f2: { verdict: 'disagree', at: T2 } })
    expect(row?.updatedAt).toBe(T3)
  })

  it('removing feedback that was never given changes nothing', async () => {
    const saved = await saveReview(newReview(), T1)
    await setFindingFeedback(saved.id, 'f1', null, T3)
    expect(await db.aiReviews.get(saved.id)).toEqual(saved)
  })

  it('uses the shared finding id pattern', () => {
    expect(FINDING_ID_RE).toBe(SHARED_FINDING_ID_RE)
  })

  it.each(['', '__proto__', 'a.b', 'a b', 'x'.repeat(41), 'é', '_f1', '-f1'])('feedback with the unsafe finding id %j throws and writes nothing', async id => {
    const saved = await saveReview(newReview(), T1)
    await setFindingFeedback(saved.id, 'f1', { verdict: 'agree' }, T2)
    const before = await db.aiReviews.get(saved.id)
    await expect(setFindingFeedback(saved.id, id, { verdict: 'agree' }, T3)).rejects.toThrow(/finding id/i)
    await expect(setFindingFeedback(saved.id, id, null, T3)).rejects.toThrow(/finding id/i)
    expect(await db.aiReviews.get(saved.id)).toEqual(before)
  })

  it('an id such as "constructor" is an ordinary own key', async () => {
    const saved = await saveReview(newReview(), T1)
    await setFindingFeedback(saved.id, 'f1', { verdict: 'agree' }, T2)
    await setFindingFeedback(saved.id, 'constructor', { verdict: 'unsure' }, T3)
    const row = await db.aiReviews.get(saved.id)
    expect(Object.keys(row?.feedback ?? {}).sort()).toEqual(['constructor', 'f1'])
    expect(row && feedbackFor(row, 'constructor')).toEqual({ verdict: 'unsure', at: T3 })
    await setFindingFeedback(saved.id, 'constructor', null, T3)
    const after = await db.aiReviews.get(saved.id)
    expect(Object.keys(after?.feedback ?? {})).toEqual(['f1'])
  })

  it('always writes the property-level key path, so two findings edited apart both survive', async () => {
    const saved = await saveReview(newReview(), T1)
    await Promise.all([
      setFindingFeedback(saved.id, 'f1', { verdict: 'agree' }, T2),
      setFindingFeedback(saved.id, 'f2', { verdict: 'disagree' }, T2),
    ])
    expect((await db.aiReviews.get(saved.id))?.feedback).toEqual({
      f1: { verdict: 'agree', at: T2 },
      f2: { verdict: 'disagree', at: T2 },
    })
  })
})

describe('feedbackFor', () => {
  it('reads only own entries, never Object.prototype members', async () => {
    const saved = await saveReview(newReview(), T1)
    expect(feedbackFor(saved, 'constructor')).toBeUndefined()
    expect(feedbackFor(saved, 'toString')).toBeUndefined()
    expect(feedbackFor(saved, '__proto__')).toBeUndefined()
    expect(feedbackFor(saved, 'f1')).toBeUndefined()
    const given = { ...saved, feedback: { f1: { verdict: 'agree' as const, at: T1 } } }
    expect(feedbackFor(given, 'f1')).toEqual({ verdict: 'agree', at: T1 })
  })

  it('treats a missing feedback map as empty', () => {
    const row = { ...newReview(), id: 'r', createdAt: T0, updatedAt: T0 } as unknown as AiReview
    expect(feedbackFor(row, 'f1')).toBeUndefined()
  })
})

describe('saveReview validation', () => {
  const output = (ids: string[]): ReviewOutput => ({
    summary: 'S',
    outcomeAssessment: 'mixed',
    findings: ids.map(finding),
    limitations: [],
  })

  it.each([['an empty id', ['']], ['__proto__', ['__proto__']], ['a dotted id', ['a.b']], ['a duplicate id', ['f1', 'f1']]])(
    'rejects %s and stores nothing',
    async (_name, ids) => {
      await expect(saveReview(newReview({ output: output(ids) }), T1)).rejects.toThrow(/finding/i)
      expect(await db.aiReviews.count()).toBe(0)
    },
  )

  it('accepts a review with no findings', async () => {
    await saveReview(newReview({ output: output([]) }), T1)
    expect(await db.aiReviews.count()).toBe(1)
  })
})

describe('review ids without randomUUID', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('builds a v4 uuid from getRandomValues', async () => {
    let call = 0
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array) => {
        bytes.forEach((_, i) => {
          bytes[i] = (i * 17 + call * 5 + 255) % 256
        })
        call++
        return bytes
      },
    })
    const a = await saveReview(newReview({ inputHash: 'a' }), T1)
    const b = await saveReview(newReview({ inputHash: 'b' }), T1)
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(b.id).not.toBe(a.id)
  })

  it('throws a clear error when no secure random source exists', async () => {
    vi.stubGlobal('crypto', {})
    await expect(saveReview(newReview(), T1)).rejects.toThrow('secure context')
    expect(await db.aiReviews.count()).toBe(0)
  })
})

describe('delete and restore', () => {
  it('delete then restore brings back the identical row', async () => {
    const saved = await saveReview(newReview(), T1)
    await setFindingFeedback(saved.id, 'f1', { verdict: 'agree', note: 'n' }, T2)
    const before = await db.aiReviews.get(saved.id)
    const removed = await deleteReview(saved.id)
    expect(removed).toEqual(before)
    expect(await db.aiReviews.count()).toBe(0)
    expect(removed).not.toBeNull()
    if (removed) await restoreReview(removed)
    expect(await db.aiReviews.get(saved.id)).toEqual(before)
  })

  it('deleting a missing review returns null', async () => {
    expect(await deleteReview('missing')).toBeNull()
  })
})

describe('isStale', () => {
  it('isStale is true only when the content hash differs', () => {
    expect(isStale({ contentHash: 'a' }, 'a')).toBe(false)
    expect(isStale({ contentHash: 'a' }, 'b')).toBe(true)
  })
})

describe('mergeReview', () => {
  function row(overrides: Partial<AiReview> = {}): AiReview {
    return {
      ...newReview(),
      id: 'r1',
      feedback: {},
      createdAt: T0,
      updatedAt: T0,
      ...overrides,
    }
  }

  it('mergeReview keeps the newer feedback of each finding from either side', () => {
    const local = row({
      feedback: {
        f1: { verdict: 'agree', at: T3 },
        f2: { verdict: 'agree', at: T1 },
        only: { verdict: 'unsure', at: T1 },
      },
    })
    const backup = row({
      feedback: {
        f1: { verdict: 'disagree', at: T2 },
        f2: { verdict: 'disagree', note: 'later', at: T2 },
        extra: { verdict: 'agree', at: T1 },
      },
    })
    expect(mergeReview(local, backup).feedback).toEqual({
      f1: { verdict: 'agree', at: T3 },
      f2: { verdict: 'disagree', note: 'later', at: T2 },
      only: { verdict: 'unsure', at: T1 },
      extra: { verdict: 'agree', at: T1 },
    })
  })

  it('backup fields win except feedback and updatedAt, and neither input is mutated', () => {
    const local = row({ model: 'local-model', updatedAt: T3, feedback: { f1: { verdict: 'agree', at: T1 } } })
    const backup = row({ model: 'backup-model', updatedAt: T2, feedback: {} })
    const localCopy = structuredClone(local)
    const backupCopy = structuredClone(backup)
    const merged = mergeReview(local, backup)
    expect(merged.model).toBe('backup-model')
    expect(merged.feedback).toEqual({ f1: { verdict: 'agree', at: T1 } })
    expect(local).toEqual(localCopy)
    expect(backup).toEqual(backupCopy)
  })

  it('updatedAt is the later of both sides', () => {
    expect(mergeReview(row({ updatedAt: T3 }), row({ updatedAt: T2 })).updatedAt).toBe(T3)
    expect(mergeReview(row({ updatedAt: T1 }), row({ updatedAt: T2 })).updatedAt).toBe(T2)
  })

  it('on equal timestamps the backup entry wins', () => {
    const local = row({ feedback: { f1: { verdict: 'agree', at: T1 } } })
    const backup = row({ feedback: { f1: { verdict: 'disagree', at: T1 } } })
    expect(feedbackFor(mergeReview(local, backup), 'f1')?.verdict).toBe('disagree')
  })

  it('throws when the ids differ', () => {
    expect(() => mergeReview(row({ id: 'a' }), row({ id: 'b' }))).toThrow(/same review/i)
  })

  it('treats a missing feedback as empty on either side', () => {
    const missing = { ...row(), feedback: undefined } as unknown as AiReview
    const given = row({ feedback: { f1: { verdict: 'agree', at: T1 } } })
    expect(mergeReview(missing, given).feedback).toEqual(given.feedback)
    expect(mergeReview(given, missing).feedback).toEqual(given.feedback)
    expect(mergeReview(missing, missing).feedback).toEqual({})
  })

  it('keeps an own __proto__ key of a backup as data without touching the prototype', () => {
    const feedback = JSON.parse('{"__proto__":{"verdict":"agree","at":"2026-11-29T10:00:00.000Z"}}') as AiReview['feedback']
    const merged = mergeReview(row(), row({ feedback }))
    expect(Object.getPrototypeOf(merged.feedback)).toBe(Object.prototype)
    expect(Object.keys(merged.feedback)).toEqual(['__proto__'])
    expect(feedbackFor(merged, 'f1')).toBeUndefined()
  })
})

describe('historical integrity', () => {
  it('saving a review, giving feedback and deleting it leave matchLogs, series, sessions, decks, deckVersions and testingPlans deep-equal', async () => {
    await db.decks.put(DECK)
    await db.deckVersions.put(VERSION)
    await db.sessions.put(SESSION)
    await db.matchLogs.put(GAME)
    await db.series.put(SERIES)
    await db.testingPlans.put(PLAN)
    const before = await snapshotHistory()
    expect(before.matchLogs).toHaveLength(1)
    expect(before.series).toHaveLength(1)
    expect(before.sessions).toHaveLength(1)
    expect(before.decks).toHaveLength(1)
    expect(before.deckVersions).toHaveLength(1)
    expect(before.testingPlans).toHaveLength(1)

    const saved = await saveReview(newReview(), T1)
    await reviewsForGame('g1')
    await setFindingFeedback(saved.id, 'f1', { verdict: 'agree' }, T2)
    await setFindingFeedback(saved.id, 'f1', null, T3)
    const removed = await deleteReview(saved.id)
    if (removed) await restoreReview(removed)
    await deleteReview(saved.id)

    expect(await snapshotHistory()).toEqual(before)
  })
})
