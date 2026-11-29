import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { BentoTile, type BentoSize, type BentoTone } from './BentoTile'

export interface StatTileProps {
  label: string
  /** The figure itself, e.g. "67%" or "2–1–0". */
  value: ReactNode
  /** The line that gives the figure its denominator, e.g. "2–1–0 · 3 matches". */
  sub?: ReactNode
  size?: BentoSize
  tone?: BentoTone
  /** Colour for the value, e.g. "text-lgs-win". */
  valueClassName?: string
  className?: string
}

/**
 * A big-number tile. The label, value and sub-line are siblings in that order,
 * so the value always reads right after its label.
 */
export function StatTile({ label, value, sub, size = '1x1', tone = 'default', valueClassName, className }: StatTileProps) {
  const hero = size === '2x2'
  return (
    <BentoTile size={size} tone={tone} className={className}>
      <div className={cn('font-medium text-muted-foreground', hero ? 'text-sm' : 'text-xs')}>{label}</div>
      <div
        className={cn(
          'mt-auto pt-2 font-mono font-semibold leading-none tracking-tight tabular-nums',
          hero ? 'text-6xl' : 'text-[26px]',
          valueClassName,
        )}
      >
        {value}
      </div>
      {sub && <div className={cn('mt-1.5 text-muted-foreground', hero ? 'text-sm' : 'text-xs')}>{sub}</div>}
    </BentoTile>
  )
}
