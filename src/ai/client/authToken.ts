import { cloudEnabled, db } from '../../db/database'

/** Narrow view of the Dexie Cloud client, so the token logic is testable without it. */
export interface TokenSource {
  current(): { accessToken?: string; accessTokenExpiration?: Date; isLoggedIn?: boolean } | undefined
  sync(): Promise<void>
}

/** Null when the cloud addon is not attached (no database URL): there is no token to read. */
export const cloudTokenSource: TokenSource | null = cloudEnabled
  ? {
      current: () => db.cloud.currentUser.value,
      sync: () => db.cloud.sync(),
    }
  : null

/** The token is refreshed this long before it expires. */
const EXPIRY_MARGIN_MS = 60_000
const DEV_MOCK_TOKEN = 'dev-mock-token'

function usable(
  user: ReturnType<TokenSource['current']>,
  now: number,
  forceRefresh: boolean,
): { token: string | null; needsRefresh: boolean } {
  if (user === undefined || user.isLoggedIn !== true || !user.accessToken) return { token: null, needsRefresh: false }
  const expiresAt = user.accessTokenExpiration?.getTime()
  const expiring = expiresAt !== undefined && expiresAt - now <= EXPIRY_MARGIN_MS
  return { token: user.accessToken, needsRefresh: forceRefresh || expiring }
}

/**
 * Reads the Dexie Cloud access token at call time. The token is never stored, logged or put in an error.
 * An expiring token (or `forceRefresh`) triggers one sync, best effort, then one more read; a token that is
 * still expiring after that is treated as absent, and the caller says "sign in again".
 */
export async function getAccessToken(opts: {
  source: TokenSource | null
  now: () => number
  forceRefresh?: boolean
  devMock?: boolean
}): Promise<string | null> {
  if (opts.devMock === true && import.meta.env.DEV) return DEV_MOCK_TOKEN
  const { source } = opts
  if (source === null) return null

  const first = usable(source.current(), opts.now(), opts.forceRefresh === true)
  if (first.token === null) return null
  if (!first.needsRefresh) return first.token

  try {
    await source.sync()
  } catch {
    return null
  }
  const second = usable(source.current(), opts.now(), false)
  return second.needsRefresh ? null : second.token
}
