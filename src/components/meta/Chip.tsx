import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A toggle chip: at least 40 px tall, state exposed with aria-pressed, never hover-only. */
export function Chip(props: { pressed: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  const { pressed, onClick, children, className } = props
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'min-h-10 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        pressed ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
        className,
      )}
    >
      {children}
    </button>
  )
}

/** A labelled row of chips that wraps on a phone instead of overflowing. */
export function ChipGroup(props: { label: string; children: ReactNode; hideLabel?: boolean }) {
  const { label, children, hideLabel } = props
  return (
    <div className="grid min-w-0 gap-1.5">
      {!hideLabel && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
      <div role="group" aria-label={label} className="flex min-w-0 flex-wrap gap-2">
        {children}
      </div>
    </div>
  )
}
