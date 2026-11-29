// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { BentoGrid, BentoTile, StatTile } from '.'

afterEach(cleanup)

function renderInRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('BentoGrid', () => {
  it('is a two-column grid with a 12 px gap', () => {
    const { container } = renderInRouter(<BentoGrid><span>a</span></BentoGrid>)
    const grid = container.firstElementChild as HTMLElement
    expect(grid.className).toContain('grid-cols-2')
    expect(grid.className).toContain('gap-3')
    expect(grid.getAttribute('role')).toBeNull()
  })

  it('becomes a named group when labelled', () => {
    renderInRouter(<BentoGrid label="This session"><span>a</span></BentoGrid>)
    expect(screen.getByRole('group', { name: 'This session' })).toBeTruthy()
  })
})

describe('BentoTile', () => {
  it('is a link named by its title and described by its body when it has a destination', () => {
    renderInRouter(
      <BentoTile size="1x1" to="/testing" title="Testing Lab">
        <span>Test deck changes</span>
      </BentoTile>,
    )
    const link = screen.getByRole('link', { name: 'Testing Lab' })
    expect(link.getAttribute('href')).toBe('/testing')
    expect(link.getAttribute('aria-describedby')).toBeTruthy()
    expect(document.getElementById(link.getAttribute('aria-describedby') as string)?.textContent).toBe('Test deck changes')
  })

  it('is a button when it has an action, and runs it on tap', () => {
    const onClick = vi.fn()
    renderInRouter(<BentoTile size="1x1" onClick={onClick} title="End session" />)
    const button = screen.getByRole('button', { name: 'End session' })
    expect(button.getAttribute('type')).toBe('button')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('uses the explicit label as the accessible name when given', () => {
    renderInRouter(
      <BentoTile size="2x1" to="/full-log" label="Log next match">
        <span>league · match 4</span>
        <span>Log next match</span>
      </BentoTile>,
    )
    expect(screen.getByRole('link', { name: 'Log next match' })).toBeTruthy()
  })

  it('runs onClick as well when a link is tapped, and can mark the current page', () => {
    const onClick = vi.fn()
    renderInRouter(<BentoTile size="1x1" to="/decks" onClick={onClick} current title="Decks" />)
    const link = screen.getByRole('link', { name: 'Decks' })
    expect(link.getAttribute('aria-current')).toBe('page')
    fireEvent.click(link)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('is static, with a heading, when it has neither', () => {
    renderInRouter(<BentoTile size="2x1" title="Deck performance"><p>rows</p></BentoTile>)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Deck performance' })).toBeTruthy()
  })

  it('maps each size to its grid span and a touch-friendly minimum height', () => {
    renderInRouter(
      <>
        <BentoTile size="1x1" to="/a" title="One" />
        <BentoTile size="2x1" to="/b" title="Wide" />
        <BentoTile size="2x2" to="/c" title="Hero" />
      </>,
    )
    const one = screen.getByRole('link', { name: 'One' })
    const wide = screen.getByRole('link', { name: 'Wide' })
    const hero = screen.getByRole('link', { name: 'Hero' })
    expect(one.className).toContain('col-span-1')
    expect(one.className).toContain('min-h-[104px]')
    expect(wide.className).toContain('col-span-2')
    expect(wide.className).toContain('row-span-1')
    expect(hero.className).toContain('col-span-2')
    expect(hero.className).toContain('row-span-2')
    expect(hero.getAttribute('data-size')).toBe('2x2')
  })

  it('shows a visible focus ring on keyboard focus', () => {
    renderInRouter(<BentoTile size="1x1" to="/a" title="One" />)
    expect(screen.getByRole('link', { name: 'One' }).className).toContain('focus-visible:ring-2')
  })

  it('hides the decorative icon from screen readers', () => {
    renderInRouter(<BentoTile size="1x1" to="/a" title="One" icon={<svg data-testid="icon" />} />)
    expect(screen.getByTestId('icon').parentElement?.getAttribute('aria-hidden')).toBe('true')
    expect(screen.getByRole('link', { name: 'One' })).toBeTruthy()
  })

  it('lets a caller override the minimum height', () => {
    renderInRouter(<BentoTile size="1x1" to="/a" title="One" className="min-h-12" />)
    const link = screen.getByRole('link', { name: 'One' })
    expect(link.className).toContain('min-h-12')
    expect(link.className).not.toContain('min-h-[104px]')
  })
})

describe('StatTile', () => {
  it('puts the value right after its label, then the sub-line', () => {
    renderInRouter(<StatTile size="2x2" label="Win rate" value="67%" sub="2–1–0 · 3 matches" />)
    const label = screen.getByText('Win rate')
    expect(label.nextElementSibling?.textContent).toBe('67%')
    expect(label.nextElementSibling?.nextElementSibling?.textContent).toBe('2–1–0 · 3 matches')
  })

  it('is a static fact, not a control', () => {
    renderInRouter(<StatTile label="Matches" value={3} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Matches').parentElement?.getAttribute('data-size')).toBe('1x1')
  })

  it('draws the hero figure larger than a regular one', () => {
    renderInRouter(
      <>
        <StatTile size="2x2" label="Hero" value="1" />
        <StatTile label="Small" value="2" />
      </>,
    )
    expect(screen.getByText('Hero').nextElementSibling?.className).toContain('text-6xl')
    expect(screen.getByText('Small').nextElementSibling?.className).toContain('text-[26px]')
  })
})
