/** Routes of the M4 pages, shared so no lane imports another lane's module. */
export const META_PATHS = {
  meta: '/meta',
  tournaments: '/meta/tournaments',
  matchups: '/meta/matchups',
  trends: '/meta/trends',
  benchmark: '/meta/benchmark',
  snapshots: '/meta/snapshots',
  metaPlan: '/testing/from-meta',
} as const

function withSnapshot(path: string, snapshotId: string | undefined): string {
  return snapshotId === undefined ? path : `${path}?snapshot=${encodeURIComponent(snapshotId)}`
}

/** Route of one archetype's page; the id may contain reserved characters. */
export function archetypeHref(id: string): string {
  return `/meta/archetypes/${encodeURIComponent(id)}`
}

export function snapshotHref(id: string): string {
  return `${META_PATHS.snapshots}/${encodeURIComponent(id)}`
}

export function matchupsHref(snapshotId?: string): string {
  return withSnapshot(META_PATHS.matchups, snapshotId)
}

export function benchmarkHref(snapshotId?: string): string {
  return withSnapshot(META_PATHS.benchmark, snapshotId)
}

export function metaPlanHref(snapshotId?: string): string {
  return withSnapshot(META_PATHS.metaPlan, snapshotId)
}
