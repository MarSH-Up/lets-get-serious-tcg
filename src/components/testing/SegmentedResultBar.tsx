import { cn } from '@/lib/utils'

export interface SegmentedResultBarProps {
  wins: number
  losses: number
  ties: number
  /** Slots the bar stands for, e.g. a target's matches; the bar never shows fewer than the matches played. */
  total?: number
  /** Accessible description; the bar itself carries no text. */
  label: string
  className?: string
}

const SEGMENTS = [
  { key: 'win', color: 'bg-lgs-win' },
  { key: 'loss', color: 'bg-lgs-loss' },
  { key: 'tie', color: 'bg-lgs-tie' },
] as const

function percent(part: number, whole: number): string {
  return `${Math.round((part / whole) * 1000) / 10}%`
}

/**
 * A thin bar of win / loss / tie segments over a fixed number of slots, so it
 * doubles as progress: the empty remainder is what is still pending.
 */
export function SegmentedResultBar({ wins, losses, ties, total = 0, label, className }: SegmentedResultBarProps) {
  const counts = { win: wins, loss: losses, tie: ties }
  const whole = Math.max(total, wins + losses + ties)
  return (
    <span
      role="img"
      aria-label={label}
      className={cn('flex h-2 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      {whole > 0 && SEGMENTS.filter(s => counts[s.key] > 0).map(s => (
        <span key={s.key} data-segment={s.key} className={cn('block h-full', s.color)} style={{ width: percent(counts[s.key], whole) }} />
      ))}
    </span>
  )
}
