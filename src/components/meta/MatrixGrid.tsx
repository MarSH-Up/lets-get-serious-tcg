import { useMemo, type JSX } from 'react'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { findCell, cellStat } from '@/meta/matrix'
import type { MatchupCell } from '@/types'
import { rateText } from './format'

export interface MatrixLabel {
  id: string
  name: string
  icons: string[]
}

function cellKey(a: string, b: string): string {
  return `${a}\u0000${b}`
}

function labelOf(labels: Map<string, MatrixLabel>, id: string): MatrixLabel {
  return labels.get(id) ?? { id, name: id, icons: [] }
}

/**
 * The matchup grid: row archetype against column archetype, each cell the row's match win rate with its
 * sample size, n = 0 reading "No data". A horizontally scrollable region with a sticky first column; every
 * cell is a 40 px button that opens its sheet, so nothing depends on hover.
 */
export function MatrixGrid(props: {
  ids: string[]
  labels: Map<string, MatrixLabel>
  cells: MatchupCell[]
  ctx: { coverage: number | null; provisional: boolean }
  onCell: (a: string, b: string) => void
}): JSX.Element {
  const { ids, labels, cells, ctx, onCell } = props
  const byKey = useMemo(() => new Map(cells.map(c => [cellKey(c.a, c.b), c])), [cells])

  return (
    <div
      role="region"
      aria-label="Matchup grid"
      tabIndex={0}
      className="max-h-[70vh] min-w-0 overflow-auto rounded-xl border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <table className="border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            <th scope="col" className="sticky top-0 left-0 z-30 min-w-32 border-b border-border bg-card p-2 text-left font-medium text-muted-foreground">
              Row vs column
            </th>
            {ids.map(id => {
              const label = labelOf(labels, id)
              return (
                <th key={id} scope="col" className="sticky top-0 z-20 min-w-20 border-b border-border bg-card p-2 align-bottom font-medium">
                  <span className="flex flex-col items-center gap-1">
                    <ArchetypeSprite icons={label.icons} name={label.name} size={20} />
                    <span className="line-clamp-2 max-w-20 text-center break-words">{label.name}</span>
                  </span>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {ids.map(a => {
            const row = labelOf(labels, a)
            return (
              <tr key={a}>
                <th scope="row" className="sticky left-0 z-10 min-w-32 border-b border-border bg-card p-2 text-left font-medium">
                  <span className="flex items-center gap-2">
                    <ArchetypeSprite icons={row.icons} name={row.name} size={20} />
                    <span className="line-clamp-2 break-words">{row.name}</span>
                  </span>
                </th>
                {ids.map(b => {
                  const cell = byKey.get(cellKey(a, b)) ?? findCell([], a, b)
                  const stat = cellStat(cell, ctx)
                  const rate = rateText(stat.rate)
                  const column = labelOf(labels, b)
                  const who = a === b ? `${row.name} mirror` : `${row.name} vs ${column.name}`
                  const name = cell.n === 0 ? `${who}: ${rate}` : `${who}: ${rate}, n = ${cell.n}`
                  return (
                    <td key={b} className="border-b border-border p-0">
                      <button
                        type="button"
                        aria-label={name}
                        onClick={() => onCell(a, b)}
                        className="flex min-h-10 w-full min-w-20 flex-col items-center justify-center px-2 py-1 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted"
                      >
                        <span className={cell.n === 0 ? 'text-muted-foreground' : 'font-mono text-sm font-semibold tabular-nums'}>{rate}</span>
                        {cell.n > 0 && <span className="text-[11px] text-muted-foreground tabular-nums">{`n = ${cell.n}`}</span>}
                      </button>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
