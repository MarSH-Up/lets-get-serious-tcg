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
