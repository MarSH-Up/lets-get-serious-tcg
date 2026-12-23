import { describe, expect, it } from 'vitest'
import setMe03 from '../__fixtures__/tcgdex/set-me03.json'
import { TcgdexCardBrief, TcgdexSeries, TcgdexSet } from './tcgdexSchemas.ts'

describe('TcgdexSeries', () => {
  it('needs only the id of each set, because that is all the builder reads', () => {
    expect(TcgdexSeries.safeParse({ id: 'me', sets: [{ id: 'me03' }, { id: 'mee', name: 5, cardCount: null }] }).success).toBe(true)
    expect(TcgdexSeries.safeParse({ sets: [{ id: 'me03' }] }).success).toBe(true)
    expect(TcgdexSeries.safeParse({ id: 'me' }).success).toBe(false)
    expect(TcgdexSeries.safeParse({ id: 'me', sets: [{ id: '' }] }).success).toBe(false)
  })
})

describe('TcgdexSet', () => {
  it('needs cardCount.total only and ignores the names of listed cards', () => {
    const set = {
      ...setMe03,
      cardCount: { total: 124 },
      cards: [{ id: 'me03-001', localId: '001' }],
    }
    expect(TcgdexSet.safeParse(set).success).toBe(true)
  })

  it('keeps the checks on fields that are read', () => {
    expect(TcgdexSet.safeParse({ ...setMe03, releaseDate: '2026-03-27T00:00:00Z' }).success).toBe(false)
    expect(TcgdexSet.safeParse({ ...setMe03, cardCount: { total: -1 } }).success).toBe(false)
    expect(TcgdexSet.safeParse({ ...setMe03, name: '' }).success).toBe(false)
    expect(TcgdexSet.safeParse({ ...setMe03, serie: {} }).success).toBe(false)
  })

  it('does not reject the whole set for one malformed card listing entry', () => {
    const set = { ...setMe03, cards: [{ id: 'me03-001', localId: '001' }, { id: '', localId: '' }, 7] }
    expect(TcgdexSet.safeParse(set).success).toBe(true)
  })
})

describe('TcgdexCardBrief', () => {
  it('requires a non-empty id and localId only', () => {
    expect(TcgdexCardBrief.safeParse({ id: 'me03-001', localId: '001' }).success).toBe(true)
    expect(TcgdexCardBrief.safeParse({ id: 'me03-001', localId: '' }).success).toBe(false)
    expect(TcgdexCardBrief.safeParse({ localId: '001' }).success).toBe(false)
  })
})
