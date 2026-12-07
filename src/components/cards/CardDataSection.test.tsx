// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { smallArtifact } from '@/cards/__fixtures__/artifact'
import { createCardIndex } from '@/cards/lookup'
import { CardKnowledgeFormatError } from '@/cards/schema'
import type { CardIndex } from '@/cards/types'
import { CardDataSection } from './CardDataSection'

afterEach(cleanup)

function okLoad() {
  return vi.fn<() => Promise<CardIndex>>(async () => createCardIndex(smallArtifact))
}

async function tapCheck() {
  fireEvent.click(screen.getByRole('button', { name: 'Check card data' }))
  await screen.findByText(/cards from/)
}

describe('CardDataSection', () => {
  it('does not load until tapped', () => {
    const load = okLoad()
    render(<CardDataSection load={load} />)
    expect(load).not.toHaveBeenCalled()
    expect(screen.getByText('Card data')).toBeTruthy()
    expect(screen.getByText('Card text for decklists and AI review. Not loaded yet.')).toBeTruthy()
  })

  it('shows counts, source, licence and data version after tapping', async () => {
    const load = okLoad()
    render(<CardDataSection load={load} />)
    fireEvent.click(screen.getByRole('button', { name: 'Check card data' }))
    expect(screen.getByText('Loading card data…')).toBeTruthy()
    const busy = screen.getByRole('button', { name: 'Check card data' }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    expect(busy.getAttribute('aria-busy')).toBe('true')
    await screen.findByText(/cards from/)
    expect(load).toHaveBeenCalledTimes(1)
    expect(screen.getByText('8 cards from 4 sets · newest: Test Set Two (2026-05-01)')).toBeTruthy()
    expect(screen.getByText('Source: TCGdex (MIT licence) · data tcgdex-0123456789abcdef')).toBeTruthy()
    expect(screen.getByText('Retrieved up to Nov 29, 2026')).toBeTruthy()
    expect(screen.getByText('1 card has incomplete data')).toBeTruthy()
  })

  it('shows gaps per set behind Show gaps', async () => {
    render(<CardDataSection load={okLoad()} />)
    await tapCheck()
    expect(screen.queryByText('Test Set Two: 1 card · regulation mark, legality')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show gaps' }))
    expect(screen.getByText('Test Set Two: 1 card · regulation mark, legality')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hide gaps' }))
    expect(screen.queryByText('Test Set Two: 1 card · regulation mark, legality')).toBeNull()
  })

  it('lists the rule box limitation', async () => {
    render(<CardDataSection load={okLoad()} />)
    await tapCheck()
    expect(screen.getByText(/does not provide rule-box text/)).toBeTruthy()
    expect(screen.getByText(/Key TCC\|1 matches 2 different cards/)).toBeTruthy()
    expect(screen.queryByText(/tsu-010/)).toBeNull()
  })

  it('shows one line with the number of source failures when there are any', async () => {
    render(<CardDataSection load={okLoad()} />)
    await tapCheck()
    expect(screen.getByText('1 card or set could not be read from the source')).toBeTruthy()
    expect(screen.queryByText(/tsu-010/)).toBeNull()
  })

  it('pluralizes the source failure line and hides it when there are none', async () => {
    const failure = { kind: 'source_failure', sourceId: 'x', key: null, reason: 'invalid' } as const
    const many = { ...smallArtifact, limitations: [failure, { ...failure, sourceId: 'y' }, { ...failure, sourceId: 'z' }] }
    const { unmount } = render(<CardDataSection load={vi.fn(async () => createCardIndex(many))} />)
    await tapCheck()
    expect(screen.getByText('3 cards or sets could not be read from the source')).toBeTruthy()
    unmount()
    cleanup()
    const none = { ...smallArtifact, limitations: [] }
    render(<CardDataSection load={vi.fn(async () => createCardIndex(none))} />)
    await tapCheck()
    expect(screen.queryByText(/could not be read from the source/)).toBeNull()
  })

  it('error state offers Try again and recovers', async () => {
    const load = vi
      .fn<() => Promise<CardIndex>>()
      .mockRejectedValueOnce(new Error('card_data_http_404'))
      .mockResolvedValueOnce(createCardIndex(smallArtifact))
    render(<CardDataSection load={load} />)
    fireEvent.click(screen.getByRole('button', { name: 'Check card data' }))
    await screen.findByText('Card data is missing or unreadable on this build, or the connection failed. Card lookups will report every card as unknown.')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText(/cards from/)
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/missing or unreadable on this build/)).toBeNull()
  })

  it('renders at mobile width with full-width buttons', async () => {
    render(<CardDataSection load={okLoad()} />)
    const check = screen.getByRole('button', { name: 'Check card data' })
    expect(check.className).toContain('w-full')
    expect(check.className).toContain('min-h-11')
    await tapCheck()
    const show = screen.getByRole('button', { name: 'Show gaps' })
    expect(show.className).toContain('w-full')
    expect(show.className).toContain('min-h-11')
  })

  it('keeps the trigger mounted and disabled while loading', async () => {
    let resolve: (index: CardIndex) => void = () => undefined
    const load = vi.fn(() => new Promise<CardIndex>((r) => { resolve = r }))
    render(<CardDataSection load={load} />)
    const button = screen.getByRole('button', { name: 'Check card data' })
    fireEvent.click(button)
    expect(document.body.contains(button)).toBe(true)
    expect((button as HTMLButtonElement).disabled).toBe(true)
    resolve(createCardIndex(smallArtifact))
    await screen.findByText(/cards from/)
  })

  it('says the card data is missing or unreadable when the artifact is invalid', async () => {
    render(<CardDataSection load={vi.fn(async () => { throw new CardKnowledgeFormatError('bad') })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Check card data' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Card data is missing or unreadable on this build')
  })

  it('announces the error with role alert', async () => {
    render(<CardDataSection load={vi.fn(async () => { throw new Error('x') })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Check card data' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Card data is missing or unreadable on this build')
  })

  it('puts the loaded summary inside a polite live region', async () => {
    render(<CardDataSection load={okLoad()} />)
    await tapCheck()
    const region = screen.getByRole('status')
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(region.textContent).toContain('8 cards from 4 sets')
  })

  it('singularizes one set and hides the gaps disclosure when there are none', async () => {
    const clean = {
      ...smallArtifact,
      sets: smallArtifact.sets.slice(0, 1),
      cards: smallArtifact.cards.filter((c) => c.gaps.length === 0).slice(0, 1),
    }
    render(<CardDataSection load={vi.fn(async () => createCardIndex(clean))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Check card data' }))
    await screen.findByText(/from 1 set/)
    expect(screen.getByText(/1 card from 1 set · newest/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Show gaps' })).toBeNull()
    expect(screen.queryByText(/incomplete data/)).toBeNull()
  })
})
