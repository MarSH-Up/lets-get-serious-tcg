import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CalendarDays, ClipboardPen, Download, FileInput, FlaskConical, Globe, Layers, Settings, type LucideIcon } from 'lucide-react'
import { BentoGrid, BentoTile } from './bento'
import { useCloudSync, type CloudSyncState } from '../hooks/useCloudSync'

interface Destination {
  label: string
  to: string
  activeFor: string[]
}

const BAR: Destination[] = [
  { label: 'Home', to: '/', activeFor: ['/'] },
  { label: 'Log', to: '/quick-log', activeFor: ['/quick-log', '/full-log'] },
  { label: 'History', to: '/history', activeFor: ['/history'] },
  { label: 'Stats', to: '/stats', activeFor: ['/stats'] },
]

const MORE: Array<Destination & { icon: LucideIcon }> = [
  { label: 'Decks', to: '/decks', activeFor: ['/decks', '/deck-view'], icon: Layers },
  { label: 'Sessions', to: '/sessions', activeFor: ['/sessions', '/create-session'], icon: CalendarDays },
  { label: 'Testing Lab', to: '/testing', activeFor: ['/testing'], icon: FlaskConical },
  { label: 'Meta', to: '/meta', activeFor: ['/meta'], icon: Globe },
  { label: 'Full log', to: '/full-log', activeFor: [], icon: ClipboardPen },
  { label: 'Export & backup', to: '/export', activeFor: ['/export'], icon: Download },
  { label: 'Import game log', to: '/import-log', activeFor: ['/import-log'], icon: FileInput },
  { label: 'Settings', to: '/settings', activeFor: ['/settings', '/merge-opponents'], icon: Settings },
]

const SYNC_COLOR = { off: '#B8B0A2', ok: '#2F7D5C', error: '#C2553B', busy: '#C99A4A' }

function isActive(pathname: string, item: Destination): boolean {
  return item.activeFor.some(route =>
    route === '/' ? pathname === '/' : pathname === route || pathname.startsWith(`${route}/`),
  )
}

const ITEM = 'min-h-12 flex flex-col items-center justify-center text-[11px] font-medium no-underline'

function SyncStatus({ cloud }: { cloud: CloudSyncState }) {
  const navigate = useNavigate()
  if (!cloud.enabled) return null

  const text = cloud.signedIn ? cloud.label : 'This device only'
  const color = !cloud.signedIn ? SYNC_COLOR.off
    : cloud.phase === 'in-sync' ? SYNC_COLOR.ok
    : cloud.phase === 'error' ? SYNC_COLOR.error : SYNC_COLOR.busy

  return (
    <button
      type="button"
      aria-label={`Sync status: ${text}`}
      onClick={() => navigate('/settings')}
      className="min-h-10 w-full flex items-center justify-center gap-2 text-xs text-muted-foreground bg-transparent border-0 border-b border-border"
    >
      <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: color }} />
      {text}
    </button>
  )
}

function BarBody({ pathname, cloud, moreOpen, onToggleMore }: { pathname: string; cloud: CloudSyncState; moreOpen: boolean; onToggleMore: () => void }) {
  const moreActive = MORE.some(item => isActive(pathname, item))
  return (
    <nav aria-label="Main" className="bg-background border-t border-border pb-[env(safe-area-inset-bottom)]">
      <SyncStatus cloud={cloud} />
      <div className="grid grid-cols-5">
        {BAR.map(item => {
          const active = isActive(pathname, item)
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={`${ITEM} ${active ? 'text-foreground font-semibold' : 'text-muted-foreground'}`}
            >
              {item.label}
            </Link>
          )
        })}
        <button
          type="button"
          aria-expanded={moreOpen}
          aria-current={moreActive ? 'page' : undefined}
          onClick={onToggleMore}
          className={`${ITEM} bg-transparent border-0 ${moreActive || moreOpen ? 'text-foreground font-semibold' : 'text-muted-foreground'}`}
        >
          More
        </button>
      </div>
    </nav>
  )
}

export const NAV_HEIGHT_VAR = '--mobile-nav-h'

/**
 * Publishes the bar's real height as a CSS variable on the column that holds
 * it, so pages can subtract it from their min-h-svh and end exactly above the bar.
 */
function usePublishNavHeight(bar: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = bar.current
    const column = el?.parentElement
    if (!el || !column) return
    const publish = (height: number) => {
      if (height > 0) column.style.setProperty(NAV_HEIGHT_VAR, `${height}px`)
    }
    publish(el.getBoundingClientRect().height)
    if (typeof ResizeObserver === 'undefined') return () => column.style.removeProperty(NAV_HEIGHT_VAR)
    const observer = new ResizeObserver(entries => {
      const entry = entries[entries.length - 1]
      publish(entry?.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height)
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      column.style.removeProperty(NAV_HEIGHT_VAR)
    }
  }, [bar])
}

/**
 * The bar is fixed to the bottom of the 430 px column. An invisible in-flow
 * copy of it (same content, so it tracks the sync row and safe-area inset)
 * reserves the same height, so the bar never covers a page's last content.
 */
export function MobileNav() {
  const { pathname } = useLocation()
  const cloud = useCloudSync()
  const bar = useRef<HTMLDivElement>(null)
  usePublishNavHeight(bar)
  const [moreOpen, setMoreOpen] = useState(false)
  const [sheetPath, setSheetPath] = useState(pathname)

  // Any navigation closes the sheet, so it can never reappear on its own.
  if (sheetPath !== pathname) {
    setSheetPath(pathname)
    setMoreOpen(false)
  }

  useEffect(() => {
    if (!moreOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [moreOpen])

  return (
    <>
      <div data-nav-spacer aria-hidden inert className="invisible">
        <BarBody pathname={pathname} cloud={cloud} moreOpen={false} onToggleMore={() => {}} />
      </div>
      <div ref={bar} data-nav-fixed className="fixed bottom-0 inset-x-0 mx-auto w-full max-w-[430px] z-40">
        {moreOpen && (
          <div className="absolute bottom-full inset-x-0">
            <button
              type="button"
              aria-label="Close menu"
              onClick={() => setMoreOpen(false)}
              className="fixed inset-0 bg-black/20 border-0 cursor-default -z-10"
            />
            <div role="dialog" aria-modal="true" aria-label="More" className="bg-background border-t border-border rounded-t-2xl shadow-lg px-4 pt-4 pb-3">
              <BentoGrid>
                {MORE.map(item => {
                  const active = isActive(pathname, item)
                  const Icon = item.icon
                  return (
                    <BentoTile
                      key={item.to + item.label}
                      size="1x1"
                      to={item.to}
                      onClick={() => setMoreOpen(false)}
                      current={active}
                      tone={active ? 'muted' : 'default'}
                      icon={<Icon />}
                      title={item.label}
                      className="min-h-12 p-3"
                    />
                  )
                })}
              </BentoGrid>
            </div>
          </div>
        )}
        <BarBody pathname={pathname} cloud={cloud} moreOpen={moreOpen} onToggleMore={() => setMoreOpen(open => !open)} />
      </div>
    </>
  )
}
