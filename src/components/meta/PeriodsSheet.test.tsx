// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { db } from '@/db/database'
import { ensurePeriodSeed } from '@/meta/periods'
import { NOW } from '@/meta/__fixtures__/metaRows'
import { PeriodsSheet } from './PeriodsSheet'

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await db.competitivePeriods.clear()
  await ensurePeriodSeed()
  await db.competitivePeriods.put({
    id: 'fictional-verified', name: 'Fictional Verified Rules', format: 'STANDARD', platform: 'live',
    effectiveFrom: '2024-01-01', effectiveTo: '2024-12-31', legalExpansions: [], regulationMarks: ['F'],
    source: 'user', verification: 'verified', version: 1,
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function item(sheet: HTMLElement, name: string): HTMLElement {
  return within(sheet).getByText(name).closest('li') as HTMLElement
}

describe('PeriodsSheet', () => {
  it('periods sheet shows verification badges and saves a user period', async () => {
    render(<PeriodsSheet open onOpenChange={() => {}} />)
    const sheet = await screen.findByRole('dialog', { name: 'Competitive periods' })
    await within(sheet).findByText('Standard (H, I, J)')
    expect(within(item(sheet, 'Standard (H, I, J)')).getByText('Unverified')).toBeTruthy()
    expect(within(item(sheet, 'Standard (H, I, J)')).getByText('Current')).toBeTruthy()
    expect(within(item(sheet, 'Standard (G, H, I)')).queryByText('Current')).toBeNull()
    expect(within(item(sheet, 'Fictional Verified Rules')).getByText('Verified')).toBeTruthy()

    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Fictional League Rules' } })
    fireEvent.change(within(sheet).getByLabelText('Starts'), { target: { value: '2026-12-01' } })
    fireEvent.change(within(sheet).getByLabelText('Regulation marks'), { target: { value: 'I, J' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save period' }))

    await within(sheet).findByText('Fictional League Rules')
    const saved = (await db.competitivePeriods.toArray()).find(p => p.name === 'Fictional League Rules')
    expect(saved).toMatchObject({
      source: 'user', verification: 'unverified', version: 1, platform: 'any', format: 'STANDARD',
      effectiveFrom: '2026-12-01', regulationMarks: ['I', 'J'],
    })
    expect(saved?.effectiveTo).toBeUndefined()
    expect(within(item(sheet, 'Fictional League Rules')).getByText('Unverified')).toBeTruthy()
  })

  it('edits a bundled period into a user period and rejects an end before the start', async () => {
    render(<PeriodsSheet open onOpenChange={() => {}} />)
    const sheet = await screen.findByRole('dialog', { name: 'Competitive periods' })
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Edit Standard (H, I, J)' }))
    expect((within(sheet).getByLabelText('Name') as HTMLInputElement).value).toBe('Standard (H, I, J)')
    fireEvent.change(within(sheet).getByLabelText('Ends (optional)'), { target: { value: '2026-01-01' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save period' }))
    expect((await within(sheet).findByRole('alert')).textContent).toContain('cannot end before it starts')

    fireEvent.change(within(sheet).getByLabelText('Ends (optional)'), { target: { value: '' } })
    fireEvent.click(within(sheet).getByLabelText('Verified against an official source'))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save period' }))
    await waitFor(async () =>
      expect(await db.competitivePeriods.get('standard-2026-hij')).toMatchObject({ source: 'user', verification: 'verified', version: 2 }),
    )
  })
})
