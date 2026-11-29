// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup } from '@testing-library/react'
import App from './App'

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

  it('keeps the bar in the flow after the content, so it never covers it', () => {
    setViewport(false)
    const { container } = render(<App />)
    const shell = container.firstElementChild as HTMLElement
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(nav.parentElement?.parentElement).toBe(shell)
    expect(nav.parentElement?.className).toContain('sticky')
    expect(nav.parentElement?.className).toContain('bottom-0')
  })

  it('leaves the desktop layout without the bottom bar', () => {
    setViewport(true)
    render(<App />)
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
  })
})
