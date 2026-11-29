// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { FILTERS_STORAGE_KEY, DEFAULT_FILTERS, useMetaFilters, type MetaFilters } from './filters'

const handle: { current: ReturnType<typeof useMetaFilters> | null } = { current: null }
const api = () => handle.current as ReturnType<typeof useMetaFilters>

function Probe() {
  const hook = useMetaFilters()
  useEffect(() => {
    handle.current = hook
  })
  const { search } = useLocation()
  return (
    <div>
      <span data-testid="min">{hook.filters.minPlayers}</span>
      <span data-testid="search">{search}</span>
    </div>
  )
}

const mount = (entry: string) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Probe />
    </MemoryRouter>,
  )

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe('useMetaFilters', () => {
  it('reads the URL', () => {
    mount('/meta?min=128')
    expect(api().filters.minPlayers).toBe(128)
  })

  it('setFilters writes the URL and localStorage', () => {
    mount('/meta?min=128')
    act(() => api().setFilters({ minPlayers: 256 }))
    expect(screen.getByTestId('search').textContent).toBe('?min=256')
    expect(screen.getByTestId('min').textContent).toBe('256')
    const stored = JSON.parse(localStorage.getItem(FILTERS_STORAGE_KEY) ?? '{}') as MetaFilters
    expect(stored.minPlayers).toBe(256)
  })

  it('restores stored filters when the URL has none', () => {
    localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify({ ...DEFAULT_FILTERS, source: 'all' }))
    mount('/meta')
    expect(api().filters.source).toBe('all')
  })

  it('reset returns to defaults and clears the URL', () => {
    mount('/meta?min=128&src=all')
    act(() => api().reset())
    expect(api().filters).toEqual(DEFAULT_FILTERS)
    expect(screen.getByTestId('search').textContent).toBe('')
    expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toBeNull()
  })

  it('keeps working when localStorage throws', () => {
    const original = Storage.prototype.getItem
    const originalSet = Storage.prototype.setItem
    Storage.prototype.getItem = () => {
      throw new Error('blocked')
    }
    Storage.prototype.setItem = () => {
      throw new Error('blocked')
    }
    try {
      mount('/meta?min=128')
      act(() => api().setFilters({ minPlayers: 32 }))
      expect(screen.getByTestId('min').textContent).toBe('32')
    } finally {
      Storage.prototype.getItem = original
      Storage.prototype.setItem = originalSet
    }
  })

  it('preserves unrelated search params', () => {
    mount('/meta?tab=a&min=128')
    act(() => api().setFilters({ source: 'all' }))
    const params = new URLSearchParams(screen.getByTestId('search').textContent ?? '')
    expect(params.get('tab')).toBe('a')
    expect(params.get('src')).toBe('all')
    expect(params.get('min')).toBe('128')
  })
})
