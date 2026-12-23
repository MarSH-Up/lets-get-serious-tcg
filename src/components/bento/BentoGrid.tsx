import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface BentoGridProps {
  children: ReactNode
  /** Names the group for screen readers (renders role="group"). */
  label?: string
  className?: string
}

/**
 * Two-column grid of bento tiles with a 12 px gap. The page provides the
 * 16 px side gutters, so grids can be stacked inside one padded column.
 */
export function BentoGrid({ children, label, className }: BentoGridProps) {
  return (
    <div
      role={label ? 'group' : undefined}
      aria-label={label}
      className={cn('grid grid-cols-2 grid-flow-row-dense gap-3', className)}
    >
      {children}
    </div>
  )
}
