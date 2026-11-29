// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import * as archetypeSync from '@/meta/archetypeSync'
import fixture from '@/meta/__fixtures__/official-dataset.v1.json'
import { OfficialImportDialog } from './OfficialImportDialog'

/** Phone viewport (useIsDesktop false): the dialog is a full-screen sheet. */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/meta/archetypeSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/meta/archetypeSync')>()
  return { ...actual, syncArchetypes: vi.fn(actual.syncArchetypes) }
})

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

beforeEach(async () => {
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.warning).mockClear()
  await Promise.all(metaDb.tables.map((t) => t.clear()))
  await db.archetypeMappings.clear()
  await db.archetypes.clear()
})
afterEach(cleanup)

function renderDialog(onOpenChange = vi.fn()) {
  render(<OfficialImportDialog open onOpenChange={onOpenChange} />)
  return onOpenChange
}

function paste(text: string) {
  fireEvent.change(screen.getByLabelText('Dataset JSON'), { target: { value: text } })
}

describe('OfficialImportDialog on a phone', () => {
  it('invalid JSON shows the error and imports nothing', async () => {
    renderDialog()
    expect(screen.getByRole('dialog').className).toContain('h-dvh')
    paste('{ "kind": ')
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect((await screen.findByRole('alert')).textContent).toContain('not valid JSON')
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
    expect(await metaDb.officialImports.count()).toBe(0)
    expect(await metaDb.tournaments.count()).toBe(0)
  })

  it('review then import shows a success toast and rows exist', async () => {
    const onOpenChange = renderDialog()
    paste(JSON.stringify(fixture))
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))

    const regionalB = await screen.findByRole('region', { name: 'Sample Regional B' })
    expect(within(regionalB).getByText(/Enables:/).textContent).toContain('Meta share')
    expect(within(regionalB).getByText(/Not available for this dataset:/).textContent).toContain('Official records')
    expect(screen.getByText(/stay unclassified until mapped/)).toBeTruthy()
    expect(screen.getByText('Fictional Pile')).toBeTruthy()
    expect(await metaDb.tournaments.count()).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(await metaDb.officialImports.count()).toBe(1)
    expect(await metaDb.tournaments.count()).toBe(2)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('an already imported dataset needs "Replace previous import"', async () => {
    renderDialog()
    paste(JSON.stringify(fixture))
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    await screen.findByRole('region', { name: 'Sample Regional A' })
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    cleanup()

    renderDialog()
    paste(JSON.stringify(fixture))
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    await screen.findByRole('region', { name: 'Sample Regional A' })
    expect(screen.getAllByText(/Already imported/)).toHaveLength(2)
    const importButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Import' })
    expect(importButton.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Replace previous import'))
    expect(importButton.disabled).toBe(false)
    fireEvent.click(importButton)
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2))
    expect(await metaDb.officialImports.count()).toBe(1)
    expect(await metaDb.tournaments.count()).toBe(2)
  })

  it('archetype sync failing after the import says so and retries on the next visit', async () => {
    vi.mocked(archetypeSync.syncArchetypes).mockRejectedValueOnce(new Error('personal db busy'))
    const onOpenChange = renderDialog()
    paste(JSON.stringify(fixture))
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    await screen.findByRole('region', { name: 'Sample Regional A' })
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('Imported. Archetype mapping will retry later.'))
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.queryByText(/Could not read this dataset/)).toBeNull()
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(await metaDb.tournaments.count()).toBe(2)
    expect(await db.archetypeMappings.get('manual-import:dragapult-ex')).toBeUndefined()
    cleanup()

    renderDialog()
    await waitFor(async () =>
      expect((await db.archetypeMappings.get('manual-import:dragapult-ex'))?.archetypeId).toBe('dragapult-ex'),
    )
  })

  it('a file that cannot be read shows a friendly error and can be chosen again', async () => {
    renderDialog()
    const input = screen.getByLabelText<HTMLInputElement>('Or choose a JSON file')
    const file = new File(['{}'], 'results.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: () => Promise.reject(new Error('permission revoked')) })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    const setValue = vi.fn()
    Object.defineProperty(input, 'value', { get: () => '', set: setValue, configurable: true })

    fireEvent.change(input)

    expect((await screen.findByRole('alert')).textContent).toBe('Could not read that file. Try choosing it again.')
    expect(setValue).toHaveBeenCalledWith('')
    expect(await metaDb.tournaments.count()).toBe(0)
  })
})
