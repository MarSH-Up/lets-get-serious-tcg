// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import DeckImageView from './DeckImageView'

function setViewport(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

beforeAll(() => setViewport(false))
afterEach(cleanup)

function renderMissing() {
  return render(
    <MemoryRouter initialEntries={['/deck-view/none']}>
      <Routes><Route path="/deck-view/:versionId" element={<DeckImageView />} /></Routes>
    </MemoryRouter>,
  )
}

describe('Deck image view loading state on a phone', () => {
  it('uses the min-h-svh class so the mobile column can subtract the nav bar', () => {
    const { container } = renderMissing()
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('min-h-svh')
    expect(root.style.minHeight).toBe('')
  })
})
