/** The "Include mirrors" switch, shared by the matrix, trends and archetype pages. A preference only. */
export const MATRIX_MIRRORS_KEY = 'lgs.meta.matrix.mirrors'

/** Off unless 'true' is stored; off as well when storage is blocked. */
export function readIncludeMirrors(): boolean {
  try {
    return localStorage.getItem(MATRIX_MIRRORS_KEY) === 'true'
  } catch {
    return false
  }
}

/** Stores 'true' or 'false'; a blocked storage keeps the switch for this visit only. */
export function writeIncludeMirrors(on: boolean): void {
  try {
    localStorage.setItem(MATRIX_MIRRORS_KEY, String(on))
  } catch {
    return
  }
}
