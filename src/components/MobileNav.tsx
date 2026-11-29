import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useCloudSync } from '../hooks/useCloudSync'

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

const MORE: Destination[] = [
  { label: 'Decks', to: '/decks', activeFor: ['/decks', '/deck-view'] },
  { label: 'Sessions', to: '/sessions', activeFor: ['/sessions', '/create-session'] },
  { label: 'Full log', to: '/full-log', activeFor: [] },
  { label: 'Export & backup', to: '/export', activeFor: ['/export'] },
  { label: 'Import game log', to: '/import-log', activeFor: ['/import-log'] },
  { label: 'Settings', to: '/settings', activeFor: ['/settings', '/merge-opponents'] },
]

const SYNC_COLOR = { off: '#B8B0A2', ok: '#2F7D5C', error: '#C2553B', busy: '#C99A4A' }

function isActive(pathname: string, item: Destination): boolean {
  return item.activeFor.some(route =>
    route === '/' ? pathname === '/' : pathname === route || pathname.startsWith(`${route}/`),
  )
}

const ITEM = 'min-h-12 flex flex-col items-center justify-center text-[11px] font-medium no-underline'

function SyncStatus() {
  const cloud = useCloudSync()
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

export function MobileNav() {
  const { pathname } = useLocation()
  // The sheet belongs to the screen it was opened on, so navigating closes it.
  const [openedOn, setOpenedOn] = useState<string | null>(null)
  const moreOpen = openedOn === pathname

  const moreActive = MORE.some(item => isActive(pathname, item))

  return (
    <div className="sticky bottom-0 z-40">
      {moreOpen && (
        <div className="absolute bottom-full inset-x-0">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setOpenedOn(null)}
            className="fixed inset-0 bg-black/20 border-0 cursor-default -z-10"
          />
          <div role="dialog" aria-label="More" className="bg-background border-t border-border rounded-t-2xl shadow-lg px-4 pt-2 pb-2">
            {MORE.map(item => (
              <Link
                key={item.to + item.label}
                to={item.to}
                aria-current={isActive(pathname, item) ? 'page' : undefined}
                className="min-h-12 flex items-center text-[15px] text-foreground no-underline border-b border-border last:border-b-0"
                style={{ fontWeight: isActive(pathname, item) ? 600 : 500 }}
              >
                {item.label}
              </Link>
            ))}
          </div>
        </div>
      )}
      <nav aria-label="Main" className="bg-background border-t border-border pb-[env(safe-area-inset-bottom)]">
        <SyncStatus />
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
            onClick={() => setOpenedOn(moreOpen ? null : pathname)}
            className={`${ITEM} bg-transparent border-0 ${moreActive || moreOpen ? 'text-foreground font-semibold' : 'text-muted-foreground'}`}
          >
            More
          </button>
        </div>
      </nav>
    </div>
  )
}
