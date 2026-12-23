// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { db } from '../db/database'
import { ARCHETYPE_SEED, ensureArchetypeSeed } from '../data/archetypeSeed'
import { useArchetypes } from './useArchetypes'

import { Component, type ReactNode } from 'react'

function Probe() {
  const { archetypes } = useArchetypes()
  return <div data-testid="count">{archetypes.length}</div>
}

class Boundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null }
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.name : String((e as { name?: string })?.name ?? e) }
  }
  render() {
    return this.state.error ? <div data-testid="crash">{this.state.error}</div> : this.props.children
  }
}

beforeEach(async () => {
  await db.archetypes.clear()
})

afterEach(() => cleanup())

describe('archetype seeding on an empty database (first run, new device)', () => {
  it('useArchetypes never writes inside its live query, so an empty table does not crash', async () => {
    const original = console.error
    console.error = () => {}
    try {
      render(<Boundary><Probe /></Boundary>)
      // Let the live query resolve: a write inside it throws ReadOnlyError into render.
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(screen.queryByTestId('crash')).toBeNull()
      expect(screen.getByTestId('count').textContent).toBe('0')
    } finally {
      console.error = original
    }
  })

  it('ensureArchetypeSeed fills an empty table once and the live view picks it up', async () => {
    render(<Probe />)
    await ensureArchetypeSeed()
    await waitFor(() =>
      expect(screen.getByTestId('count').textContent).toBe(String(ARCHETYPE_SEED.length)),
    )
  })

  it('ensureArchetypeSeed is idempotent and never overwrites existing rows', async () => {
    await db.archetypes.put({ id: 'custom-klawf', name: 'Klawf Stall', icons: ['klawf'], source: 'custom', updatedAt: 'x' })
    await ensureArchetypeSeed()
    await ensureArchetypeSeed()
    expect(await db.archetypes.count()).toBe(1)
  })

  it('ensureArchetypeSeed twice on an empty table seeds exactly once', async () => {
    await Promise.all([ensureArchetypeSeed(), ensureArchetypeSeed()])
    expect(await db.archetypes.count()).toBe(ARCHETYPE_SEED.length)
  })
})
