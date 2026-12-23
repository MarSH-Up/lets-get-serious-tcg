// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { LogEvent } from '../../../shared/ai/gameInput.ts'
import type { Finding } from '../../../shared/ai/reviewOutput.ts'
import type { ToolCallRecord } from '../../../shared/ai/tools.ts'
import { FindingTile } from './FindingTile'

afterEach(cleanup)

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: 'f1',
    turn: 3,
    kind: 'mistake',
    category: 'sequencing',
    severity: 'major',
    claim: 'The claim',
    reasoning: 'The reasoning',
    suggestion: 'The suggestion',
    basis: 'observed',
    confidence: 'medium',
    evidence: [{ kind: 'log_event', ref: 'e1', quote: null }],
    ...overrides,
  }
}

function event(overrides: Partial<LogEvent> = {}): LogEvent {
  return {
    id: 'e1',
    parentId: null,
    turn: 3,
    turnPlayer: 'me',
    actor: 'me',
    type: 'other',
    cards: [],
    count: null,
    text: 'Player attached Probe Energy.',
    certainty: 'observed',
    inferredFrom: null,
    ...overrides,
  }
}

const CALL: ToolCallRecord = {
  callId: 'c1',
  name: 'get_meta_shares',
  executedBy: 'client',
  status: 'ok',
  error: null,
  arguments: {},
  bytes: 10,
  provenance: null,
  coverage: { numerator: 5, denominator: 8, unit: 'tournaments', provisional: false, exclusions: {}, note: null },
  truncated: false,
}

function renderTile(f: Finding, events: LogEvent[] = [event()], calls: ToolCallRecord[] = [CALL]) {
  return render(
    <FindingTile finding={f} events={new Map(events.map(e => [e.id, e]))} toolCalls={calls} feedback={undefined} onFeedback={vi.fn()} />,
  )
}

describe('FindingTile', () => {
  it('inferred basis shows the Inferred badge', () => {
    renderTile(finding({ basis: 'inferred' }))
    expect(screen.getByText('Inferred')).toBeTruthy()
    cleanup()
    renderTile(finding({ basis: 'observed' }))
    expect(screen.queryByText('Inferred')).toBeNull()
  })

  it('unknown evidence ref is shown as "evidence unavailable", never hidden', () => {
    renderTile(
      finding({
        evidence: [
          { kind: 'log_event', ref: 'e404', quote: 'invented quote' },
          { kind: 'tool_result', ref: 'nope', quote: null },
          { kind: 'card', ref: '  ', quote: null },
        ],
      }),
    )
    const list = screen.getByRole('list', { name: 'Evidence' })
    expect(within(list).getAllByText('evidence unavailable')).toHaveLength(3)
    expect(screen.queryByText(/invented quote/)).toBeNull()
  })

  it('shows the event own text, marks an inferred event and labels the model quote as its wording', () => {
    renderTile(
      finding({ evidence: [{ kind: 'log_event', ref: 'e1', quote: 'Player discarded the Stadium' }] }),
      [event({ certainty: 'inferred', inferredFrom: 'turn_owner' })],
    )
    const chip = screen.getByText('Turn 3 · Player attached Probe Energy.').closest('li') as HTMLElement
    expect(within(chip).getByText('inferred')).toBeTruthy()
    expect(within(chip).getByText("Reviewer's wording: Player discarded the Stadium")).toBeTruthy()
  })

  it('a tool reference shows its label and recorded status; a card reference shows its name', () => {
    const failed: ToolCallRecord = { ...CALL, callId: 'c2', status: 'error', error: 'no_data', coverage: null }
    renderTile(
      finding({
        evidence: [
          { kind: 'tool_result', ref: 'c1', quote: null },
          { kind: 'tool_result', ref: 'c2', quote: null },
          { kind: 'card', ref: 'Testmon ex', quote: null },
        ],
      }),
      [event()],
      [CALL, failed],
    )
    expect(screen.getAllByText('Checking the share of each archetype in the meta')).toHaveLength(2)
    expect(screen.getByText('5 of 8 tournaments')).toBeTruthy()
    expect(screen.getByText('No data')).toBeTruthy()
    expect(screen.getByText('Testmon ex')).toBeTruthy()
  })

  it('feedback buttons toggle: a second tap on the chosen verdict clears it', () => {
    const onFeedback = vi.fn()
    const { rerender } = render(
      <FindingTile finding={finding()} events={new Map()} toolCalls={[]} feedback={undefined} onFeedback={onFeedback} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Disagree' }))
    expect(onFeedback).toHaveBeenLastCalledWith('disagree')
    rerender(
      <FindingTile finding={finding()} events={new Map()} toolCalls={[]} feedback={{ verdict: 'disagree', at: 'x' }} onFeedback={onFeedback} />,
    )
    expect(screen.getByRole('button', { name: 'Disagree' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Disagree' }))
    expect(onFeedback).toHaveBeenLastCalledWith(null)
  })

  it('says why a log event cannot be shown: the game changed, it is loading, or it cannot be read', () => {
    const f = finding({ evidence: [{ kind: 'log_event', ref: 'e1', quote: 'a quote' }] })
    const view = (eventsStatus: 'stale' | 'loading' | 'unreadable' | 'ready') =>
      render(<FindingTile finding={f} events={new Map([['e1', event()]])} toolCalls={[]} feedback={undefined} onFeedback={vi.fn()} eventsStatus={eventsStatus} />)
    view('stale')
    expect(screen.getByText('The game changed after this review')).toBeTruthy()
    expect(screen.queryByText('evidence unavailable')).toBeNull()
    expect(screen.queryByText(/Player attached/)).toBeNull()
    cleanup()
    view('loading')
    expect(screen.getByText('Loading the game')).toBeTruthy()
    expect(screen.queryByText('evidence unavailable')).toBeNull()
    cleanup()
    view('unreadable')
    expect(screen.getByText('This game cannot be read right now')).toBeTruthy()
    cleanup()
    view('ready')
    expect(screen.getByText('Turn 3 · Player attached Probe Energy.')).toBeTruthy()
  })

  it('a tool chip always shows its recorded status and marks a partial result', () => {
    const bare: ToolCallRecord = { ...CALL, callId: 'c3', coverage: null, truncated: true }
    renderTile(finding({ evidence: [{ kind: 'tool_result', ref: 'c3', quote: null }] }), [event()], [bare])
    expect(screen.getByText(/Answered/)).toBeTruthy()
    expect(screen.getByText('partial')).toBeTruthy()
  })
})
