// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup } from '@testing-library/react'
import App from './App'

// The M4 pages are stubbed: these tests check that each route reaches its page, not the pages themselves.
vi.mock('@/pages/meta/MatchupMatrix', () => ({ MatchupMatrix: () => <p>page: MatchupMatrix</p> }))
vi.mock('@/pages/meta/MetaTrends', () => ({ MetaTrends: () => <p>page: MetaTrends</p> }))
vi.mock('@/pages/meta/Benchmark', () => ({ Benchmark: () => <p>page: Benchmark</p> }))
vi.mock('@/pages/meta/ArchetypeDetail', () => ({ ArchetypeDetail: () => <p>page: ArchetypeDetail</p> }))
vi.mock('@/pages/meta/SnapshotList', () => ({ SnapshotList: () => <p>page: SnapshotList</p> }))
vi.mock('@/pages/meta/SnapshotDetail', () => ({ SnapshotDetail: () => <p>page: SnapshotDetail</p> }))
vi.mock('@/pages/testing/MetaPlanBuilder', () => ({ MetaPlanBuilder: () => <p>page: MetaPlanBuilder</p> }))
vi.mock('@/pages/testing/TestingPlanDetail', () => ({ default: () => <p>page: TestingPlanDetail</p> }))
vi.mock('@/pages/ai/GameReview', () => ({
  GameReview: () => <p>page: GameReview</p>,
  gameReviewHref: (gameId: string) => `/history/${gameId}/review`,
}))

function setViewport(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

afterEach(() => {
  cleanup()
  window.history.pushState({}, '', '/')
})

describe('App shell navigation', () => {
  it('renders the bottom navigation on a phone, from any route', () => {
    setViewport(false)
    window.history.pushState({}, '', '/stats')
    render(<App />)
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy()
  })

  it('fixes the bar to the 430 px column and reserves its height in the flow', () => {
    setViewport(false)
    const { container } = render(<App />)
    const shell = container.firstElementChild as HTMLElement
    const fixed = shell.querySelector('[data-nav-fixed]') as HTMLElement
    const spacer = shell.querySelector('[data-nav-spacer]') as HTMLElement
    expect(fixed.className).toContain('fixed')
    expect(fixed.className).toContain('bottom-0')
    expect(fixed.className).toContain('max-w-[430px]')
    expect(fixed.className).not.toContain('sticky')
    expect(spacer.parentElement).toBe(shell)
    expect(spacer.getAttribute('aria-hidden')).toBe('true')
    expect(spacer.className).toContain('invisible')
    expect(spacer.querySelector('nav')?.className).toContain('pb-[env(safe-area-inset-bottom)]')
  })

  it('makes pages end above the bar: the column shrinks every min-h-svh by the bar height', () => {
    setViewport(false)
    const { container } = render(<App />)
    const shell = container.firstElementChild as HTMLElement
    expect(shell.className).toContain('min-h-svh')
    expect(shell.className).toContain('[&_.min-h-svh]:min-h-[calc(100svh-var(--mobile-nav-h,0px))]')
  })

  it('leaves the desktop layout without the bottom bar', () => {
    setViewport(true)
    render(<App />)
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
  })
})

describe('M4 routes', () => {
  const routes: Array<[string, string]> = [
    ['/meta/matchups', 'MatchupMatrix'],
    ['/meta/trends', 'MetaTrends'],
    ['/meta/benchmark?snapshot=snap-1&format=bo3', 'Benchmark'],
    ['/meta/archetypes/dragapult-ex', 'ArchetypeDetail'],
    ['/meta/snapshots', 'SnapshotList'],
    ['/meta/snapshots/snap-1', 'SnapshotDetail'],
    ['/testing/from-meta?snapshot=snap-1', 'MetaPlanBuilder'],
  ]

  it.each(routes)('each M4 route renders its page: %s', (path, page) => {
    setViewport(false)
    window.history.pushState({}, '', path)
    render(<App />)
    expect(screen.getByText(`page: ${page}`)).toBeTruthy()
    expect(window.location.pathname).toBe(path.split('?')[0])
  })

  it('each M4 route renders its page on desktop too', () => {
    setViewport(true)
    for (const [path, page] of routes) {
      window.history.pushState({}, '', path)
      const { unmount } = render(<App />)
      expect(screen.getByText(`page: ${page}`)).toBeTruthy()
      unmount()
    }
  })

  it('/testing/from-meta is not taken by /testing/:planId', () => {
    setViewport(false)
    window.history.pushState({}, '', '/testing/from-meta')
    render(<App />)
    expect(screen.getByText('page: MetaPlanBuilder')).toBeTruthy()
    expect(screen.queryByText('page: TestingPlanDetail')).toBeNull()
    cleanup()

    window.history.pushState({}, '', '/testing/plan-1')
    render(<App />)
    expect(screen.getByText('page: TestingPlanDetail')).toBeTruthy()
  })
})

describe('M6 routes', () => {
  it('/history/:id/review renders the review screen', () => {
    setViewport(false)
    window.history.pushState({}, '', '/history/game-1/review')
    render(<App />)
    expect(screen.getByText('page: GameReview')).toBeTruthy()
    expect(window.location.pathname).toBe('/history/game-1/review')
    cleanup()

    setViewport(true)
    render(<App />)
    expect(screen.getByText('page: GameReview')).toBeTruthy()
  })
})
