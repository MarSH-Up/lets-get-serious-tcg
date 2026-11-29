// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { MobileNav } from './MobileNav'
import { DesktopLayout } from './DesktopLayout'
import type { CloudSyncState } from '../hooks/useCloudSync'

let cloud: CloudSyncState = { enabled: false, signedIn: false, phase: 'initial', label: 'Starting up' }
vi.mock('../hooks/useCloudSync', () => ({ useCloudSync: () => cloud }))

afterEach(cleanup)
beforeEach(() => {
  cloud = { enabled: false, signedIn: false, phase: 'initial', label: 'Starting up' }
})

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}

function renderNav(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="*" element={<Where />} /></Routes>
      <MobileNav />
    </MemoryRouter>,
  )
}

const MORE_DESTINATIONS: Array<[string, string]> = [
  ['Decks', '/decks'],
  ['Sessions', '/sessions'],
  ['Testing Lab', '/testing'],
  ['Meta', '/meta'],
  ['Export & backup', '/export'],
  ['Import game log', '/import-log'],
  ['Settings', '/settings'],
]

describe('Mobile navigation (N1, N2, N3)', () => {
  it('shows the most used destinations as a persistent bar', () => {
    renderNav()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    for (const [name, href] of [['Home', '/'], ['Log', '/quick-log'], ['History', '/history'], ['Stats', '/stats']]) {
      expect(within(nav).getByRole('link', { name }).getAttribute('href')).toBe(href)
    }
    expect(within(nav).getByRole('button', { name: 'More' })).toBeTruthy()
  })

  it('makes every bar target at least 40 px tall and respects the iOS safe area', () => {
    renderNav()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(nav.className).toContain('pb-[env(safe-area-inset-bottom)]')
    for (const el of [...within(nav).getAllByRole('link'), within(nav).getByRole('button', { name: 'More' })]) {
      expect(el.className).toContain('min-h-12')
    }
  })

  it('marks the current screen', () => {
    renderNav('/stats')
    expect(screen.getByRole('link', { name: 'Stats' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBeNull()
  })

  it('keeps the rest of the screens one tap behind More', () => {
    renderNav()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    const sheet = screen.getByRole('dialog', { name: 'More' })
    for (const [name, href] of MORE_DESTINATIONS) {
      const link = within(sheet).getByRole('link', { name })
      expect(link.getAttribute('href')).toBe(href)
      expect(link.className).toContain('min-h-12')
    }
  })

  it('navigates and closes the sheet when a destination is chosen', () => {
    renderNav()
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('link', { name: 'Sessions' }))
    expect(screen.getByTestId('where').textContent).toBe('/sessions')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not reopen the sheet when returning to a screen it was opened on', () => {
    renderNav('/')
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('link', { name: 'Sessions' }))
    fireEvent.click(screen.getByRole('link', { name: 'Home' }))
    expect(screen.getByTestId('where').textContent).toBe('/')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the sheet when the item for the current screen is tapped', () => {
    renderNav('/sessions')
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('link', { name: 'Sessions' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the sheet with Escape and declares itself modal', () => {
    renderNav()
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(screen.getByRole('dialog', { name: 'More' }).getAttribute('aria-modal')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the sheet from its close control', () => {
    renderNav()
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('highlights More when the current screen lives in it', () => {
    renderNav('/sessions')
    expect(screen.getByRole('button', { name: 'More' }).getAttribute('aria-current')).toBe('page')
  })
})

describe('More sheet as a bento grid', () => {
  it('shows every destination as a tappable tile with an icon and a label', () => {
    renderNav()
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    const sheet = screen.getByRole('dialog', { name: 'More' })
    const grid = sheet.firstElementChild as HTMLElement
    expect(grid.className).toContain('grid-cols-2')
    for (const [name, href] of [...MORE_DESTINATIONS, ['Full log', '/full-log']]) {
      const tile = within(sheet).getByRole('link', { name })
      expect(tile.getAttribute('href')).toBe(href)
      expect(tile.getAttribute('data-size')).toBe('1x1')
      expect(tile.querySelector('[aria-hidden] svg')).toBeTruthy()
    }
    expect(within(sheet).getAllByRole('link')).toHaveLength(8)
  })

  it('More sheet lists Meta right after the Testing Lab', () => {
    renderNav('/meta/tournaments')
    expect(screen.getByRole('button', { name: 'More' }).getAttribute('aria-current')).toBe('page')
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    const sheet = screen.getByRole('dialog', { name: 'More' })
    const names = within(sheet).getAllByRole('link').map(link => link.textContent)
    expect(names.indexOf('Meta')).toBe(names.indexOf('Testing Lab') + 1)
    const meta = within(sheet).getByRole('link', { name: 'Meta' })
    expect(meta.getAttribute('href')).toBe('/meta')
    expect(meta.getAttribute('aria-current')).toBe('page')
  })

  it('marks the tile for the current screen', () => {
    renderNav('/deck-view/v1')
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    const sheet = screen.getByRole('dialog', { name: 'More' })
    expect(within(sheet).getByRole('link', { name: 'Decks' }).getAttribute('aria-current')).toBe('page')
    expect(within(sheet).getByRole('link', { name: 'Sessions' }).getAttribute('aria-current')).toBeNull()
  })
})

describe('Mobile nav height variable', () => {
  type Callback = (entries: Array<{ borderBoxSize: Array<{ blockSize: number }> }>) => void
  let callback: Callback | null = null
  const original = globalThis.ResizeObserver

  beforeEach(() => {
    callback = null
    globalThis.ResizeObserver = class {
      constructor(cb: Callback) { callback = cb }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  })
  afterEach(() => { globalThis.ResizeObserver = original })

  function emit(height: number) {
    act(() => callback?.([{ borderBoxSize: [{ blockSize: height }] }]))
  }

  it('publishes the measured bar height on its column', () => {
    const { container } = renderNav()
    emit(88)
    expect(container.style.getPropertyValue('--mobile-nav-h')).toBe('88px')
  })

  it('updates when the sync row appears and clears on unmount', () => {
    const { container, unmount } = renderNav()
    emit(56)
    expect(container.style.getPropertyValue('--mobile-nav-h')).toBe('56px')
    emit(96)
    expect(container.style.getPropertyValue('--mobile-nav-h')).toBe('96px')
    unmount()
    expect(container.style.getPropertyValue('--mobile-nav-h')).toBe('')
  })

  it('works without ResizeObserver', () => {
    globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver
    expect(() => renderNav()).not.toThrow()
  })
})

describe('Mobile nav reserved space', () => {
  it('is fixed, with an in-flow copy that tracks the sync row', () => {
    cloud = { enabled: true, signedIn: true, phase: 'in-sync', label: 'Up to date' }
    const { container } = renderNav()
    const fixed = container.querySelector('[data-nav-fixed]') as HTMLElement
    const spacer = container.querySelector('[data-nav-spacer]') as HTMLElement
    expect(fixed.className).toContain('fixed')
    expect(spacer.textContent).toBe(fixed.textContent)
    expect(spacer.textContent).toContain('Up to date')
  })

  it('reserves less when there is no sync row', () => {
    const { container } = renderNav()
    const spacer = container.querySelector('[data-nav-spacer]') as HTMLElement
    expect(spacer.textContent).not.toContain('This device only')
    expect(spacer.querySelectorAll('button').length).toBe(1)
  })
})

describe('Mobile sync status (N4)', () => {
  it('is hidden when cloud is not enabled', () => {
    renderNav()
    expect(screen.queryByRole('button', { name: /sync status/i })).toBeNull()
  })

  it('shows the same label as desktop when signed in, and opens Settings', () => {
    cloud = { enabled: true, signedIn: true, email: 'a@b.c', phase: 'in-sync', label: 'Up to date' }
    renderNav()
    const status = screen.getByRole('button', { name: /sync status/i })
    expect(status.textContent).toContain('Up to date')
    expect(status.className).toContain('min-h-10')
    fireEvent.click(status)
    expect(screen.getByTestId('where').textContent).toBe('/settings')
  })

  it('says This device only when not signed in', () => {
    cloud = { enabled: true, signedIn: false, phase: 'initial', label: 'Starting up' }
    renderNav()
    expect(screen.getByRole('button', { name: /sync status/i }).textContent).toContain('This device only')
  })

  it('shows a sync problem as text, not only a colour', () => {
    cloud = { enabled: true, signedIn: true, phase: 'error', label: 'Sync problem' }
    renderNav()
    expect(screen.getByRole('button', { name: /sync status/i }).textContent).toContain('Sync problem')
  })
})

describe('Desktop sidebar', () => {
  it('desktop sidebar marks Meta active on /meta/tournaments/x', () => {
    render(
      <MemoryRouter initialEntries={['/meta/tournaments/x']}>
        <DesktopLayout><p>page</p></DesktopLayout>
      </MemoryRouter>,
    )
    const links = screen.getAllByRole('link').map(link => link.textContent)
    expect(links.indexOf('Meta')).toBe(links.indexOf('Testing Lab') + 1)
    expect(screen.getByRole('link', { name: 'Meta' }).getAttribute('href')).toBe('/meta')
    expect(screen.getByRole('link', { name: 'Meta' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Stats' }).getAttribute('aria-current')).toBeNull()
  })
})
