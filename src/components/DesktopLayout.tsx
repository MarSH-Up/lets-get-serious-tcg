import React from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { FlaskConical } from 'lucide-react'
import { LGSWordmark } from './LGSWordmark'
import { APP_VERSION } from '../constants/version'
import { useActiveSession } from '../store/useActiveSession'
import { useCloudSync } from '../hooks/useCloudSync'

// ── Design tokens ────────────────────────────────────────────────────────────
const bg = '#F5F2EC'
const bg2 = '#EFEBE3'
const surface = '#FFFFFF'
const hairline = 'rgba(20,18,14,0.08)'
const ink = '#1A1814'
const ink2 = '#5A554C'
const ink3 = '#8C857A'
const ink4 = '#B8B0A2'
const shadow1 = '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)'

// ── Icons ─────────────────────────────────────────────────────────────────────
function IconHome() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 11 9-8 9 8M5 9v12h14V9" />
    </svg>
  )
}

function IconPlus() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function IconList() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  )
}

function IconLayers() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="m12 2 9 4-9 4-9-4 9-4ZM3 14l9 4 9-4M3 10l9 4 9-4" />
    </svg>
  )
}

function IconCal() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  )
}

function IconChart() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3v18h18" />
      <path d="m19 9-5 5-4-4-3 3" />
    </svg>
  )
}

function IconGlobe() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z" />
    </svg>
  )
}

const IconDownload = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
  </svg>
)

// ── Nav item definition ───────────────────────────────────────────────────────
interface NavItem {
  label: string
  to: string
  activeFor: string[]
  icon: React.ReactNode
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Home', to: '/', activeFor: ['/'], icon: <IconHome /> },
  { label: 'Log match', to: '/full-log', activeFor: ['/full-log', '/quick-log'], icon: <IconPlus /> },
  { label: 'History', to: '/history', activeFor: ['/history', '/history/'], icon: <IconList /> },
  { label: 'Decks', to: '/decks', activeFor: ['/decks', '/deck-view'], icon: <IconLayers /> },
  { label: 'Stats', to: '/stats', activeFor: ['/stats'], icon: <IconChart /> },
  { label: 'Testing Lab', to: '/testing', activeFor: ['/testing'], icon: <FlaskConical size={16} strokeWidth={2} /> },
  { label: 'Meta', to: '/meta', activeFor: ['/meta'], icon: <IconGlobe /> },
  { label: 'Sessions', to: '/sessions', activeFor: ['/sessions', '/create-session'], icon: <IconCal /> },
  { label: 'Export', to: '/export', activeFor: ['/export'], icon: <IconDownload /> },
]

// ── DeskSidebar ───────────────────────────────────────────────────────────────
function DeskSidebar() {
  const { pathname } = useLocation()

  function isActive(item: NavItem): boolean {
    return item.activeFor.some((route) =>
      route === '/' ? pathname === '/' : pathname.startsWith(route),
    )
  }

  return (
    <aside
      style={{
        width: 220,
        minWidth: 220,
        height: '100vh',
        background: bg2,
        borderRight: `1px solid ${hairline}`,
        display: 'flex',
        flexDirection: 'column',
        padding: '16px 12px',
        boxSizing: 'border-box',
        overflow: 'hidden',
      }}
    >
      {/* Wordmark */}
      <div style={{ marginBottom: 20, paddingLeft: 2 }}>
        <LGSWordmark />
      </div>

      {/* Nav items */}
      <nav style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
        {NAV_ITEMS.map((item) => {
          const active = isActive(item)
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 10px',
                borderRadius: 10,
                textDecoration: 'none',
                fontSize: 14,
                fontWeight: active ? 600 : 500,
                color: active ? ink : ink2,
                background: active ? surface : 'transparent',
                boxShadow: active ? shadow1 : 'none',
                transition: 'background 0.15s, color 0.15s',
              }}
            >
              {item.icon}
              {item.label}
            </Link>
          )
        })}
      </nav>

      {/* Bottom user / settings card */}
      <Link
        to="/settings"
        style={{
          display: 'flex',
          gap: 10,
          padding: '8px 8px',
          borderRadius: 10,
          background: surface,
          border: `1px solid ${hairline}`,
          textDecoration: 'none',
          alignItems: 'center',
          marginTop: 8,
        }}
      >
        <div
          style={{
            width: 28,
            height: 28,
            borderRadius: '50%',
            background: ink,
            color: '#fff',
            fontSize: 12,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          LG
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: ink }}>{"Let's Get Serious"}</div>
          <div style={{ fontSize: 11, color: ink3 }}>Settings</div>
        </div>
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, fontWeight: 600, color: ink3, letterSpacing: '0.04em' }}>
          {APP_VERSION}
        </span>
      </Link>
    </aside>
  )
}

// ── DeskTopbar ────────────────────────────────────────────────────────────────
function DeskTopbar() {
  const navigate = useNavigate()
  const { activeSession, activeDeck } = useActiveSession()
  const cloud = useCloudSync()

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '12px 32px',
        borderBottom: `1px solid ${hairline}`,
        background: bg,
      }}
    >
      {/* Which session you are logging into — the thing every screen depends on */}
      {activeSession ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: ink2 }}>
          <span style={{ width: 7, height: 7, borderRadius: 999, background: '#2F7D5C' }} />
          <span style={{ color: ink, fontWeight: 600 }}>{activeDeck?.name ?? 'Session'}</span>
          <span style={{ color: ink4 }}>·</span>
          <span>{activeSession.location || activeSession.type.replace(/_/g, ' ')}</span>
          <span style={{ color: ink4 }}>·</span>
          <span>Best of {activeSession.bestOf ?? 1}</span>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => navigate('/create-session')}
          style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px',
            background: 'transparent', border: `1px dashed ${hairline}`, borderRadius: 10,
            color: ink3, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer',
          }}
        >
          <span style={{ width: 7, height: 7, borderRadius: 999, background: ink4 }} />
          No active session — start one
        </button>
      )}

      <div style={{ flex: 1 }} />

      {/* Sync status: a dot that says whether this device is caught up */}
      {cloud.enabled && (
        <button
          type="button"
          onClick={() => navigate('/settings')}
          title={cloud.signedIn ? `${cloud.email ?? 'Signed in'} — ${cloud.label}` : 'Not signed in — matches stay on this device'}
          style={{
            display: 'flex', alignItems: 'center', gap: 7, padding: '7px 11px',
            background: 'transparent', border: `1px solid ${hairline}`, borderRadius: 10,
            color: ink3, fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
          }}
        >
          <span style={{
            width: 7, height: 7, borderRadius: 999,
            background: !cloud.signedIn ? ink4
              : cloud.phase === 'in-sync' ? '#2F7D5C'
              : cloud.phase === 'error' ? '#C2553B' : '#C99A4A',
          }} />
          {cloud.signedIn ? cloud.label : 'This device only'}
        </button>
      )}

      <button
        type="button"
        onClick={() => navigate('/import-log')}
        style={{
          padding: '8px 12px',
          background: surface,
          border: `1px solid ${hairline}`,
          borderRadius: 10,
          color: ink2,
          fontSize: 13,
          fontWeight: 500,
          fontFamily: 'inherit',
          cursor: 'pointer',
        }}
      >
        Import game log
      </button>
    </div>
  )
}

// ── DesktopLayout ─────────────────────────────────────────────────────────────
interface DesktopLayoutProps {
  children: React.ReactNode
}

export function DesktopLayout({ children }: DesktopLayoutProps) {
  return (
    <div
      style={{
        display: 'flex',
        height: '100vh',
        background: bg,
        color: ink,
        overflow: 'hidden',
      }}
    >
      <DeskSidebar />
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <DeskTopbar />
        <main style={{ flex: 1, overflowY: 'auto' }}>{children}</main>
      </div>
    </div>
  )
}
