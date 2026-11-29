// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DesktopLayout } from './DesktopLayout'

vi.mock('../hooks/useCloudSync', () => ({
  useCloudSync: () => ({ enabled: false, signedIn: false, phase: 'initial', label: 'Starting up' }),
}))

afterEach(cleanup)

function renderAt(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><DesktopLayout><div /></DesktopLayout></MemoryRouter>)
}

describe('Desktop sidebar', () => {
  it('links to the Testing Lab right after Stats', () => {
    renderAt('/')
    const nav = screen.getByRole('navigation')
    const labels = within(nav).getAllByRole('link').map(l => l.textContent)
    expect(labels.indexOf('Testing Lab')).toBe(labels.indexOf('Stats') + 1)
    expect(within(nav).getByRole('link', { name: 'Testing Lab' }).getAttribute('href')).toBe('/testing')
  })

  it('keeps the Testing Lab highlighted on its sub-screens', () => {
    renderAt('/testing/abc/edit')
    const active = within(screen.getByRole('navigation')).getByRole('link', { name: 'Testing Lab' })
    expect(active.getAttribute('style')).toContain('font-weight: 600')
  })
})
