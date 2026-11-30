// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ExportCsv from './ExportCsv'
import { db } from '../db/database'
import { metaDb } from '../meta/db'
import { importOfficialDataset } from '../meta/officialImport/importer'
import { OfficialDatasetSchema } from '../meta/officialImport/schema'
import officialDataset from '../meta/__fixtures__/official-dataset.v1.json'
import { buildExportBundle } from '../utils/exportBundle'
import { sampleSnapshot } from '../meta/__fixtures__/snapshot'

/** Export & backup: the opt-in for manually imported official datasets. */

const { toast } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('sonner', () => ({ toast }))
vi.mock('../utils/exportBundle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/exportBundle')>()
  return { ...actual, buildExportBundle: vi.fn(actual.buildExportBundle) }
})

const LABEL = /Include imported official datasets/

async function clearAll() {
  await Promise.all([db.decks.clear(), db.matchLogs.clear(), db.sessions.clear(), db.metaSnapshots.clear(), ...metaDb.tables.map((t) => t.clear())])
}

function renderPage() {
  render(<MemoryRouter><ExportCsv /></MemoryRouter>)
}

beforeEach(async () => {
  await clearAll()
  vi.mocked(buildExportBundle).mockClear()
  URL.createObjectURL = vi.fn(() => 'blob:export')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ExportCsv official datasets', () => {
  it('Export page shows the official datasets checkbox only when some exist', async () => {
    renderPage()
    await screen.findByText('Full export (JSON)')
    await waitFor(() => expect(screen.queryByLabelText(LABEL)).toBeNull())
    cleanup()

    await importOfficialDataset(OfficialDatasetSchema.parse(officialDataset), '2026-11-29T12:00:00.000Z')
    renderPage()
    const checkbox = await screen.findByLabelText('Include imported official datasets (1)')
    expect((checkbox as HTMLInputElement).checked).toBe(false)
  })

  it('writes the official datasets into the export only when the box is ticked', async () => {
    await db.decks.put({ id: 'd1', name: 'Dragapult Dusknoir', archetype: '', createdAt: '2026-08-01T00:00:00.000Z' })
    await importOfficialDataset(OfficialDatasetSchema.parse(officialDataset), '2026-11-29T12:00:00.000Z')
    renderPage()
    const checkbox = await screen.findByLabelText(LABEL)
    const download = screen.getByRole('button', { name: 'Download full export' })

    fireEvent.click(download)
    await waitFor(() => expect(buildExportBundle).toHaveBeenCalledTimes(1))
    expect(vi.mocked(buildExportBundle).mock.results[0].value).not.toHaveProperty('officialImports')

    fireEvent.click(checkbox)
    fireEvent.click(download)
    await waitFor(() => expect(buildExportBundle).toHaveBeenCalledTimes(2))
    expect(vi.mocked(buildExportBundle).mock.results[1].value.officialImports).toHaveLength(1)
  })
})

describe('ExportCsv meta snapshots', () => {
  it('export includes snapshots in the bundle', async () => {
    await db.decks.put({ id: 'd1', name: 'Dragapult Dusknoir', archetype: '', archetypeId: 'dragapult-ex', createdAt: '2026-08-01T00:00:00.000Z' })
    await db.metaSnapshots.put(sampleSnapshot())
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Download full export' }))
    await waitFor(() => expect(buildExportBundle).toHaveBeenCalledTimes(1))
    const bundle = vi.mocked(buildExportBundle).mock.results[0].value
    expect(bundle.metaSnapshots).toEqual([sampleSnapshot()])
    expect(bundle.summary.metaSnapshots).toBe(1)
    expect(bundle.decks[0].archetypeId).toBe('dragapult-ex')
  })
})
