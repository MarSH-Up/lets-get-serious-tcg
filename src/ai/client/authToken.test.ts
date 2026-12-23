import { afterEach, describe, expect, it, vi } from 'vitest'
import { cloudTokenSource, getAccessToken, type TokenSource } from './authToken'

const NOW = Date.parse('2026-11-29T10:00:00.000Z')
const IN_1H = new Date(NOW + 3_600_000)
const IN_30S = new Date(NOW + 30_000)
const AGO_1M = new Date(NOW - 60_000)

type Current = ReturnType<TokenSource['current']>

function source(initial: Current, onSync?: (set: (next: Current) => void) => void | Promise<void>): { source: TokenSource; sync: ReturnType<typeof vi.fn> } {
  let current = initial
  const sync = vi.fn(async () => {
    await onSync?.(next => {
      current = next
    })
  })
  return { source: { current: () => current, sync }, sync }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('getAccessToken', () => {
  it('cloud disabled gives a null source and no token', async () => {
    expect(cloudTokenSource).toBeNull()
    expect(await getAccessToken({ source: null, now: () => NOW })).toBeNull()
  })

  it('fresh token is returned without syncing', async () => {
    const { source: s, sync } = source({ accessToken: 'tok-fresh', accessTokenExpiration: IN_1H, isLoggedIn: true })
    expect(await getAccessToken({ source: s, now: () => NOW })).toBe('tok-fresh')
    expect(sync).not.toHaveBeenCalled()
  })

  it('not logged in or without a token gives null', async () => {
    const out = source({ accessToken: 'tok', accessTokenExpiration: IN_1H, isLoggedIn: false })
    const empty = source({ accessTokenExpiration: IN_1H, isLoggedIn: true })
    const none = source(undefined)
    expect(await getAccessToken({ source: out.source, now: () => NOW })).toBeNull()
    expect(await getAccessToken({ source: empty.source, now: () => NOW })).toBeNull()
    expect(await getAccessToken({ source: none.source, now: () => NOW })).toBeNull()
  })

  it('expired token is refreshed once before the request', async () => {
    const { source: s, sync } = source({ accessToken: 'tok-old', accessTokenExpiration: AGO_1M, isLoggedIn: true }, set =>
      set({ accessToken: 'tok-new', accessTokenExpiration: IN_1H, isLoggedIn: true }),
    )
    expect(await getAccessToken({ source: s, now: () => NOW })).toBe('tok-new')
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('a token expiring within 60 seconds counts as expired', async () => {
    const { source: s, sync } = source({ accessToken: 'tok-old', accessTokenExpiration: IN_30S, isLoggedIn: true }, set =>
      set({ accessToken: 'tok-new', accessTokenExpiration: IN_1H, isLoggedIn: true }),
    )
    expect(await getAccessToken({ source: s, now: () => NOW })).toBe('tok-new')
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('forceRefresh syncs even when the token looks fresh', async () => {
    const { source: s, sync } = source({ accessToken: 'tok-a', accessTokenExpiration: IN_1H, isLoggedIn: true }, set =>
      set({ accessToken: 'tok-b', accessTokenExpiration: IN_1H, isLoggedIn: true }),
    )
    expect(await getAccessToken({ source: s, now: () => NOW, forceRefresh: true })).toBe('tok-b')
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('still expired after sync gives null', async () => {
    const { source: s, sync } = source({ accessToken: 'tok-old', accessTokenExpiration: AGO_1M, isLoggedIn: true })
    expect(await getAccessToken({ source: s, now: () => NOW })).toBeNull()
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('sync throwing gives null without rethrowing', async () => {
    const s: TokenSource = {
      current: () => ({ accessToken: 'tok-old', accessTokenExpiration: AGO_1M, isLoggedIn: true }),
      sync: async () => {
        throw new Error('offline tok-old')
      },
    }
    await expect(getAccessToken({ source: s, now: () => NOW })).resolves.toBeNull()
  })

  it('dev mock token only when devMock is set and the build is a DEV build', async () => {
    expect(await getAccessToken({ source: null, now: () => NOW, devMock: true })).toBe('dev-mock-token')
    expect(await getAccessToken({ source: null, now: () => NOW, devMock: false })).toBeNull()
    vi.stubEnv('DEV', false)
    expect(await getAccessToken({ source: null, now: () => NOW, devMock: true })).toBeNull()
  })
})
