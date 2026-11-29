import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { BentoTile } from '@/components/bento'
import { SegmentedResultBar } from '@/components/testing/SegmentedResultBar'
import { cn } from '@/lib/utils'
import { formatWinRate, type WinRateEstimate } from '@/utils/wilson'
import type { MatchRecord } from '@/stats/matchStats'
import type { MatchResult } from '@/types'

export interface MatchupProgressRowProps {
  name: string
  icons: string[]
  record: MatchRecord
  /** From planStats/matchStats; null at n = 0, shown as "No data". */
  winRate: WinRateEstimate | null
  /** Target matches; omitted for the off-plan row, which shows a plain count. */
  target?: number
  /** Win / Loss / Tie buttons (BO1). */
  bo1?: boolean
  /** "Log BO3" button. */
  bo3?: boolean
  disabled?: boolean
  onLog?: (result: MatchResult | null, bestOf: 1 | 3) => void
}

const RESULTS: { value: MatchResult; label: string; className: string }[] = [
  { value: 'win', label: 'Win', className: 'border-lgs-win/30 bg-lgs-win/10 text-lgs-win' },
  { value: 'loss', label: 'Loss', className: 'border-lgs-loss/30 bg-lgs-loss/10 text-lgs-loss' },
  { value: 'tie', label: 'Tie', className: 'border-lgs-tie/40 bg-lgs-tie/10 text-lgs-tie' },
]

const ACTION = 'rounded-xl border text-sm font-semibold transition-transform active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40'
const TOUCH = { minHeight: 44 }

function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`
}

function barLabel(record: MatchRecord, target?: number): string {
  return `${plural(record.wins, 'win')}, ${plural(record.losses, 'loss', 'losses')}, ${plural(record.ties, 'tie')}`
    + (target !== undefined ? ` of ${target}` : '')
}

/**
 * One matchup of a testing plan as a 2×1 bento tile: sprite, name,
 * completed/target, W-L-T, win rate and the log actions. The tile is a named
 * group so its buttons read "Win" within "Gardevoir ex".
 */
export function MatchupProgressRow({ name, icons, record, winRate, target, bo1, bo3, disabled, onLog }: MatchupProgressRowProps) {
  const hasActions = onLog !== undefined && (bo1 || bo3)
  return (
    <BentoTile size="2x1" className="gap-0">
      <div role="group" aria-label={name} className="flex min-w-0 flex-col gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <ArchetypeSprite icons={icons} name={name} size={32} />
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{name}</h3>
          <span className="shrink-0 font-mono text-sm font-semibold tabular-nums">
            {target !== undefined ? `${record.n}/${target}` : plural(record.n, 'match', 'matches')}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          <span className="font-mono tabular-nums text-foreground">{`${record.wins}-${record.losses}-${record.ties}`}</span>
          <span>{winRate ? formatWinRate(winRate) : 'No data'}</span>
        </div>
        <SegmentedResultBar wins={record.wins} losses={record.losses} ties={record.ties} total={target} label={barLabel(record, target)} />
        {hasActions && (
          <div className="grid grid-cols-3 gap-2">
            {bo1 && RESULTS.map(r => (
              <button
                key={r.value}
                type="button"
                disabled={disabled}
                onClick={() => onLog(r.value, 1)}
                className={cn(ACTION, r.className)}
                style={TOUCH}
              >
                {r.label}
              </button>
            ))}
            {bo3 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onLog(null, 3)}
                className={cn(ACTION, 'col-span-3 border-border bg-muted text-foreground')}
                style={TOUCH}
              >
                Log BO3
              </button>
            )}
          </div>
        )}
      </div>
    </BentoTile>
  )
}
