import type { JSX } from 'react'
import { Badge } from '@/components/ui/badge'
import { cellStat, findCell } from '@/meta/matrix'
import type { MatchupCell } from '@/types'
import { formatPct } from '@/utils/wilson'
import { recordText, rateText } from './format'
import { MetaSheet } from './MetaSheet'
import type { MatrixLabel } from './MatrixGrid'

type Ctx = { coverage: number | null; provisional: boolean }

function record(cell: MatchupCell): string {
  return recordText({ wins: cell.W, losses: cell.L, ties: cell.T })
}

function coverageText(ctx: Ctx): string {
  return ctx.coverage === null ? 'No pairing coverage data' : `Pairing data for ${formatPct(ctx.coverage)} of the matching tournaments`
}

function Row({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-2 text-sm last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>{' '}
      <dd className="text-right font-mono font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

function MirrorBody({ cell, ctx }: { cell: MatchupCell; ctx: Ctx }): JSX.Element {
  const stat = cellStat(cell, ctx)
  return (
    <>
      <dl>
        <Row label="Sample" value={`${cell.n} matches`} />
        <Row label="Win rate" value={rateText(stat.rate)} />
        <Row label="Decided · tied" value={`${cell.W} · ${cell.T / 2}`} />
      </dl>
      <p className="text-xs text-muted-foreground">
        Both pilots play this archetype, so every decided match is one win and one loss.
      </p>
    </>
  )
}

function PairBody(props: { a: MatrixLabel; b: MatrixLabel; cell: MatchupCell; reverse: MatchupCell; ctx: Ctx }): JSX.Element {
  const { a, b, cell, reverse, ctx } = props
  const stat = cellStat(cell, ctx)
  const back = cellStat(reverse, ctx)
  return (
    <>
      <dl>
        <Row label="Record (W-L-T)" value={record(cell)} />
        <Row label="Sample" value={`n = ${cell.n}`} />
        <Row label="Win rate" value={rateText(stat.rate)} />
        {stat.interval && <Row label="95% Wilson interval" value={`${formatPct(stat.interval.low)} to ${formatPct(stat.interval.high)}`} />}
        {stat.tieRate !== null && <Row label="Tie rate" value={formatPct(stat.tieRate)} />}
      </dl>
      <p className="text-xs text-muted-foreground">The interval is descriptive, assumes independent matches.</p>
      <div className="grid gap-1 rounded-xl bg-muted p-3 text-sm">
        <span className="font-medium">{`${b.name} vs ${a.name}`}</span>
        <span className="tabular-nums">
          {back.rate === null ? 'No data' : `${rateText(back.rate)} · ${record(reverse)} · n = ${reverse.n}`}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">With ties, both sides can sit below 50%.</p>
    </>
  )
}

/**
 * One matrix cell in detail: record, sample size, rate, the Wilson interval (descriptive, assumes
 * independent matches), the tie rate and the reverse cell. A mirror shows matches and rate only.
 */
export function CellSheet(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  a: MatrixLabel
  b: MatrixLabel
  cells: MatchupCell[]
  ctx: Ctx
}): JSX.Element {
  const { open, onOpenChange, a, b, cells, ctx } = props
  const cell = findCell(cells, a.id, b.id)
  const mirror = a.id === b.id
  const stat = cellStat(cell, ctx)
  return (
    <MetaSheet open={open} onOpenChange={onOpenChange} title={mirror ? `${a.name} mirror` : `${a.name} vs ${b.name}`} description={coverageText(ctx)}>
      <div className="grid min-w-0 gap-3">
        {ctx.provisional && <Badge variant="secondary">Provisional</Badge>}
        {cell.n === 0 ? (
          <p className="text-sm">No data</p>
        ) : mirror ? (
          <MirrorBody cell={cell} ctx={ctx} />
        ) : (
          <PairBody a={a} b={b} cell={cell} reverse={findCell(cells, b.id, a.id)} ctx={ctx} />
        )}
        {cell.n > 0 && stat.small && <p className="text-xs font-medium">Small sample</p>}
      </div>
    </MetaSheet>
  )
}
