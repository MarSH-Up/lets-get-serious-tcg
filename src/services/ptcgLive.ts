const STORAGE_KEY = 'ptcg_live_username'

/** Identifies which side of an imported game log is you. */
export function getPtcgLiveUsername(): string {
  return localStorage.getItem(STORAGE_KEY) || ''
}

export function setPtcgLiveUsername(name: string): void {
  localStorage.setItem(STORAGE_KEY, name.trim())
}

export function clearPtcgLiveUsername(): void {
  localStorage.removeItem(STORAGE_KEY)
}
