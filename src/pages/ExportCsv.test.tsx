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
import { sampleReview } from '../ai/reviews/__fixtures__/review'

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
  await Promise.all([
    db.decks.clear(), db.matchLogs.clear(), db.sessions.clear(), db.metaSnapshots.clear(), db.archetypeMappings.clear(),
    db.aiReviews.clear(),
    ...metaDb.tables.map((t) => t.clear()),
  ])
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

describe('ExportCsv with no matches and no decks', () => {
  it('exports when there are only saved snapshots', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Download full export' }))
    await waitFor(() => expect(buildExportBundle).toHaveBeenCalledTimes(1))
    expect(toast.error).not.toHaveBeenCalledWith('Nothing to export yet')
    expect(vi.mocked(buildExportBundle).mock.results[0].value.metaSnapshots).toHaveLength(1)
  })

  it('says Nothing to export yet when there is truly nothing of yours', async () => {
    toast.error.mockClear()
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Download full export' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nothing to export yet'))
    expect(buildExportBundle).not.toHaveBeenCalled()
  })

  it('says that a restore never changes saved snapshots', async () => {
    renderPage()
    expect(await screen.findByText(/Saved meta snapshots are never changed by a restore/)).toBeTruthy()
  })

  it('restore summary names the large snapshots it added', async () => {
    toast.warning.mockClear()
    const json = JSON.stringify(buildExportBundle({
      matches: [], sessions: [], decks: [], versions: [], archetypes: [], exportedAt: '2026-12-01T00:00:00.000Z',
      metaSnapshots: [sampleSnapshot({ name: 'x'.repeat(1024 * 1024) })],
    }))
    const file = new File([json], 'backup.json', { type: 'application/json' })
    // jsdom's File has no text().
    Object.defineProperty(file, 'text', { value: async () => json })
    const { container } = render(<MemoryRouter><ExportCsv /></MemoryRouter>)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
      '1 restored snapshot is larger than 1 MB. It syncs as one record; delete it from Snapshots if sync struggles.',
    ))
    expect(await db.metaSnapshots.count()).toBe(1)
  })
})


function restoreFile(json: string): void {
  const file = new File([json], 'backup.json', { type: 'application/json' })
  // jsdom's File has no text().
  Object.defineProperty(file, 'text', { value: async () => json })
  const { container } = render(<MemoryRouter><ExportCsv /></MemoryRouter>)
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [file] } })
}

const MATCH = {
  id: 'g1', sessionId: 'session-1', sessionDate: '2026-08-18', sessionType: 'league', location: 'Fictional Store',
  myDeck: 'Testmon ex', myDeckVersion: 'v1', bestOf: 1, opponentDeck: 'Othermon', opponentDeckConfidence: 'certain',
  result: 'win', firstOrSecond: 'first', setupQuality: 4, brickLevel: 'none', primaryCause: '', createdAt: '2026-08-18T10:00:00.000Z',
} as const

function v6With(aiReviews: unknown[]): string {
  const bundle = buildExportBundle({ matches: [MATCH], sessions: [], decks: [], versions: [], archetypes: [], exportedAt: '2026-12-01T00:00:00.000Z' })
  return JSON.stringify({ ...bundle, aiReviews })
}

describe('ExportCsv restore of AI reviews', () => {
  beforeEach(() => {
    toast.error.mockClear()
    toast.success.mockClear()
  })

  it.each([
    ['a null finding', { ...sampleReview(), output: { ...sampleReview().output, findings: [null] } }],
    ['a null feedback entry on a review this device has', { ...sampleReview(), feedback: { f1: null } }],
  ])('a damaged v6 file with %s is refused with a readable message and writes nothing', async (_label, damaged) => {
    const local = sampleReview({ feedback: {} })
    await db.aiReviews.put(local)
    restoreFile(v6With([damaged]))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This backup has malformed AI reviews and was not restored'))
    expect(toast.success).not.toHaveBeenCalled()
    expect(await db.matchLogs.count()).toBe(0)
    expect(await db.aiReviews.toArray()).toEqual([local])
  })

  it('a valid v6 file restores its game and its review', async () => {
    restoreFile(v6With([sampleReview()]))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored 2 new and 0 existing records'))
    expect(await db.aiReviews.toArray()).toEqual([sampleReview()])
    expect(await db.matchLogs.count()).toBe(1)
  })

  it('a v5 file still restores and leaves the reviews alone', async () => {
    await db.aiReviews.put(sampleReview())
    const v5 = JSON.parse(v6With([])) as Record<string, unknown>
    delete v5.aiReviews
    restoreFile(JSON.stringify({ ...v5, version: 5 }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored 1 new and 0 existing records'))
    expect(await db.matchLogs.count()).toBe(1)
    expect(await db.aiReviews.toArray()).toEqual([sampleReview()])
  })
})

describe('ExportCsv AI reviews', () => {
  it('the exported bundle carries the reviews', async () => {
    await db.decks.put({ id: 'd1', name: 'Dragapult Dusknoir', archetype: '', createdAt: '2026-08-01T00:00:00.000Z' })
    await db.aiReviews.put(sampleReview())
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Download full export' }))
    await waitFor(() => expect(buildExportBundle).toHaveBeenCalledTimes(1))
    const bundle = vi.mocked(buildExportBundle).mock.results[0].value
    expect(bundle.aiReviews).toEqual([sampleReview()])
    expect(bundle.summary.aiReviews).toBe(1)
  })
})
