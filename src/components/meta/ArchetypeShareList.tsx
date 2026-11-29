import type { JSX } from 'react'
import { Link } from 'react-router-dom'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { useArchetypes } from '@/hooks/useArchetypes'
import type { MetaShareResult, MetaShareRow } from '@/meta/metaStats'
import { archetypeHref } from '@/meta/paths'
import { formatShare } from './format'

interface Row {
  id: string
  name: string
  icons: string[]
  share: string
  entries: string
}

function useRows(share: MetaShareResult, limit: number | undefined): Row[] {
  const { getArchetype } = useArchetypes()
  const rows: MetaShareRow[] = limit === undefined ? share.rows : share.rows.slice(0, limit)
  return rows.map(r => {
    const archetype = getArchetype(r.archetypeId)
    return {
      id: r.archetypeId,
      name: archetype?.name ?? r.archetypeId,
      icons: archetype?.icons ?? [],
      share: formatShare(r.share.numerator, r.share.denominator),
      entries: `${r.entries} of ${r.share.denominator} entries`,
    }
  })
}

/**
 * Meta share per archetype: share of classified entries with its denominator on
 * every row. A stacked list on a phone, a table on desktop. No classified entry
 * reads "No data", never 0%.
 */
export function ArchetypeShareList(props: { share: MetaShareResult; limit?: number; variant?: 'list' | 'table' }): JSX.Element {
  const { share, limit, variant = 'list' } = props
  const rows = useRows(share, limit)

  if (share.classifiedEntries === 0) return <p className="text-sm text-muted-foreground">No data</p>

  if (variant === 'table') {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-2 pr-3 font-medium">Archetype</th>
              <th className="py-2 pr-3 text-right font-medium">Share</th>
              <th className="py-2 text-right font-medium">Entries</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className="border-t border-border">
                <td className="py-2 pr-3">
                  <Link to={archetypeHref(r.id)} className="flex min-h-10 items-center gap-2 underline-offset-4 hover:underline">
                    <ArchetypeSprite icons={r.icons} name={r.name} size={24} />
                    <span>{r.name}</span>
                  </Link>
                </td>
                <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums">{r.share}</td>
                <td className="py-2 text-right text-muted-foreground tabular-nums">{r.entries}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <ul className="grid min-w-0 gap-1">
      {rows.map(r => (
        <li key={r.id}>
          <Link
            to={archetypeHref(r.id)}
            className="flex min-h-10 min-w-0 items-center gap-3 rounded-lg py-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ArchetypeSprite icons={r.icons} name={r.name} size={28} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{r.name}</span>
              <span className="block text-xs text-muted-foreground">{r.entries}</span>
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">{r.share}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
