import { useId, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

export type BentoSize = '1x1' | '2x1' | '2x2'
export type BentoTone = 'default' | 'ink' | 'win' | 'loss' | 'muted'

interface BentoTileBase {
  /** Columns × rows in the two-column grid. */
  size: BentoSize
  title?: string
  /** Decorative icon shown above the title; hidden from screen readers. */
  icon?: ReactNode
  tone?: BentoTone
  /** Accessible name when the tile has no title, or when the title alone is not enough. */
  label?: string
  /** Marks the tile as the current page (aria-current), e.g. in a navigation sheet. */
  current?: boolean
  className?: string
  children?: ReactNode
}

type BentoTileAction =
  | { to: string; onClick?: () => void }
  | { onClick: () => void; to?: never }
  | { to?: never; onClick?: never }

export type BentoTileProps = BentoTileBase & BentoTileAction

const SIZE: Record<BentoSize, string> = {
  '1x1': 'col-span-1 row-span-1 min-h-[104px]',
  '2x1': 'col-span-2 row-span-1 min-h-[104px]',
  '2x2': 'col-span-2 row-span-2 min-h-[220px]',
}

const TONE: Record<BentoTone, string> = {
  default: 'bg-card text-card-foreground border-border shadow-(--lgs-shadow1)',
  ink: 'bg-primary text-primary-foreground border-transparent shadow-[0_4px_14px_rgba(20,18,14,0.15)]',
  win: 'bg-lgs-win/10 text-card-foreground border-lgs-win/20',
  loss: 'bg-lgs-loss/10 text-card-foreground border-lgs-loss/25',
  muted: 'bg-muted text-foreground border-transparent',
}

const HOVER: Record<BentoTone, string> = {
  default: 'hover:bg-muted/50',
  ink: 'hover:bg-primary/90',
  win: 'hover:bg-lgs-win/15',
  loss: 'hover:bg-lgs-loss/15',
  muted: 'hover:bg-muted/70',
}

const ICON_TONE: Record<BentoTone, string> = {
  default: 'bg-muted text-muted-foreground',
  ink: 'bg-primary-foreground/10 text-primary-foreground',
  win: 'bg-lgs-win/15 text-lgs-win',
  loss: 'bg-lgs-loss/15 text-lgs-loss',
  muted: 'bg-background text-muted-foreground',
}

const BASE = 'relative flex min-w-0 flex-col rounded-2xl border p-4 text-left'
const INTERACTIVE = 'cursor-pointer no-underline transition-[background-color,transform] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'
const TITLE = 'text-sm font-semibold tracking-tight'

/**
 * One card of a bento grid: one clear fact or one clear action. With `to` the
 * whole tile is a router link (`onClick` then runs on tap too), with only
 * `onClick` a button; otherwise it is static.
 * An interactive tile is named by its title (or `label`) and described by its body.
 */
export function BentoTile(props: BentoTileProps) {
  const { size, title, icon, tone = 'default', label, current, className, children } = props
  const titleId = useId()
  const bodyId = useId()
  const interactive = props.to !== undefined || props.onClick !== undefined
  const classes = cn(BASE, SIZE[size], TONE[tone], interactive && INTERACTIVE, interactive && HOVER[tone], className)
  const iconEl = icon ? (
    <span aria-hidden className={cn('mb-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4', ICON_TONE[tone])}>
      {icon}
    </span>
  ) : null

  if (!interactive) {
    return (
      <div data-size={size} className={classes}>
        {iconEl}
        {title && <h2 className={cn(TITLE, 'mb-1')}>{title}</h2>}
        {children}
      </div>
    )
  }

  const a11y = {
    'aria-label': label,
    'aria-labelledby': !label && title ? titleId : undefined,
    'aria-describedby': !label && title && children ? bodyId : undefined,
    'aria-current': current ? 'page' as const : undefined,
  }
  const content = (
    <>
      {iconEl}
      {title && <span id={titleId} className={TITLE}>{title}</span>}
      {children && <span id={bodyId} className="flex min-w-0 flex-1 flex-col">{children}</span>}
    </>
  )

  if (props.to !== undefined) {
    return (
      <Link to={props.to} onClick={props.onClick} data-size={size} className={classes} {...a11y}>
        {content}
      </Link>
    )
  }
  return (
    <button type="button" onClick={props.onClick} data-size={size} className={classes} {...a11y}>
      {content}
    </button>
  )
}
