import type { JSX } from 'react'
import type { LogEvent } from '../../../shared/ai/gameInput.ts'
import type { EvidenceRef, Finding } from '../../../shared/ai/reviewOutput.ts'
import type { ToolCallRecord } from '../../../shared/ai/tools.ts'
import type { FindingFeedback } from '@/ai/types'
import { BentoTile } from '@/components/bento'
import { cn } from '@/lib/utils'
import { CONFIDENCE_LABEL, coverageText, KIND_LABEL, SEVERITY_LABEL, toolErrorText, toolLabel } from './copy'

type Verdict = FindingFeedback['verdict']

const VERDICTS: Array<{ verdict: Verdict; label: string }> = [
  { verdict: 'agree', label: 'Agree' },
  { verdict: 'disagree', label: 'Disagree' },
  { verdict: 'unsure', label: 'Unsure' },
]

const CHIP = 'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium'
const EVIDENCE_ITEM = 'grid min-w-0 gap-0.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs'

/** Why log events may not resolve: the game changed since the review, it is still being read, or it cannot be read now. */
export type EventsStatus = 'ready' | 'stale' | 'loading' | 'unreadable'

const UNRESOLVED_TEXT: Record<EventsStatus, string> = {
  ready: 'evidence unavailable',
  stale: 'The game changed after this review',
  loading: 'Loading the game',
  unreadable: 'This game cannot be read right now',
}

/** Anything the model cited that this device cannot resolve to its own data. Never hidden. */
function Unavailable({ status = 'ready' }: { status?: EventsStatus }): JSX.Element {
  return <li className={cn(EVIDENCE_ITEM, 'text-muted-foreground')}>{UNRESOLVED_TEXT[status]}</li>
}

/**
 * A log event is shown with the event's OWN text from the review input, by id. The server checks that the id
 * exists but not that the model's quote matches it, so the quote is only ever secondary and labelled as the
 * reviewer's wording.
 */
function LogEventEvidence(props: { evidence: EvidenceRef; events: Map<string, LogEvent>; eventsStatus: EventsStatus }): JSX.Element {
  const { evidence } = props
  const event = props.eventsStatus === 'ready' ? props.events.get(evidence.ref) : undefined
  if (event === undefined) return <Unavailable status={props.eventsStatus} />
  return (
    <li className={EVIDENCE_ITEM}>
      <span className="break-words">
        {`Turn ${event.turn} · ${event.text}`}
        {event.certainty !== 'observed' && <span className={cn(CHIP, 'ml-1.5 bg-background')}>inferred</span>}
      </span>
      {evidence.quote !== null && evidence.quote !== '' && (
        <span className="break-words text-muted-foreground">{`Reviewer's wording: ${evidence.quote}`}</span>
      )}
    </li>
  )
}

function ToolEvidence({ evidence, toolCalls }: { evidence: EvidenceRef; toolCalls: ToolCallRecord[] }): JSX.Element {
  const call = toolCalls.find(candidate => candidate.callId === evidence.ref)
  if (call === undefined) return <Unavailable />
  return (
    <li className={EVIDENCE_ITEM}>
      <span className="break-words font-medium">{toolLabel(call.name)}</span>
      {call.status === 'error' ? (
        <span className="text-muted-foreground">{toolErrorText(call.error)}</span>
      ) : (
        <span className="text-muted-foreground tabular-nums">
          {call.coverage !== null ? coverageText(call.coverage) : 'Answered'}
          {call.coverage?.provisional && <span className={cn(CHIP, 'ml-1.5 bg-background')}>Provisional</span>}
          {call.truncated && <span className={cn(CHIP, 'ml-1.5 bg-background')}>partial</span>}
        </span>
      )}
    </li>
  )
}

function CardEvidence({ evidence }: { evidence: EvidenceRef }): JSX.Element {
  if (evidence.ref.trim() === '') return <Unavailable />
  return (
    <li className={EVIDENCE_ITEM}>
      <span className="break-words">{evidence.ref}</span>
    </li>
  )
}

function EvidenceItem(props: { evidence: EvidenceRef; events: Map<string, LogEvent>; eventsStatus: EventsStatus; toolCalls: ToolCallRecord[] }): JSX.Element {
  const { evidence } = props
  if (evidence.kind === 'log_event') return <LogEventEvidence evidence={evidence} events={props.events} eventsStatus={props.eventsStatus} />
  if (evidence.kind === 'tool_result') return <ToolEvidence evidence={evidence} toolCalls={props.toolCalls} />
  return <CardEvidence evidence={evidence} />
}

interface FindingTileProps {
  finding: Finding
  events: Map<string, LogEvent>
  toolCalls: ToolCallRecord[]
  feedback: FindingFeedback | undefined
  onFeedback: (verdict: Verdict | null) => void
  /** An unsaved review has nothing to attach feedback to yet. */
  readOnly?: boolean
  /** Whether the events can be trusted to match this review. Default: ready. */
  eventsStatus?: EventsStatus
}

/** One finding with its evidence and feedback. Every model string is a text node: no markup, links or images. */
export function FindingTile({ finding, events, toolCalls, feedback, onFeedback, readOnly = false, eventsStatus = 'ready' }: FindingTileProps): JSX.Element {
  return (
    <BentoTile size="2x2" className="min-h-0 gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn(CHIP, 'bg-primary text-primary-foreground')}>{KIND_LABEL[finding.kind]}</span>
        <span className={cn(CHIP, finding.severity === 'major' ? 'bg-lgs-loss/15' : 'bg-muted')}>{SEVERITY_LABEL[finding.severity]}</span>
        {finding.turn !== null && <span className={cn(CHIP, 'bg-muted')}>{`Turn ${finding.turn}`}</span>}
        {finding.basis === 'inferred' && <span className={cn(CHIP, 'bg-muted')}>Inferred</span>}
      </div>
      <p className="text-base font-semibold break-words">{finding.claim}</p>
      <p className="text-sm break-words">{finding.reasoning}</p>
      {finding.suggestion !== null && <p className="text-sm break-words">{`Suggestion: ${finding.suggestion}`}</p>}
      <p className="text-xs text-muted-foreground">{`Confidence: ${CONFIDENCE_LABEL[finding.confidence]}`}</p>
      <ul aria-label="Evidence" className="grid min-w-0 gap-1.5">
        {finding.evidence.map((evidence, index) => (
          <EvidenceItem key={index} evidence={evidence} events={events} eventsStatus={eventsStatus} toolCalls={toolCalls} />
        ))}
      </ul>
      {!readOnly && (
        <div role="group" aria-label="Your feedback" className="mt-auto flex gap-2 pt-1">
          {VERDICTS.map(({ verdict, label }) => {
            const selected = feedback?.verdict === verdict
            return (
              <button
                key={verdict}
                type="button"
                aria-pressed={selected}
                onClick={() => onFeedback(selected ? null : verdict)}
                className={cn(
                  'min-h-10 flex-1 rounded-lg border px-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  selected ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-background',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}
    </BentoTile>
  )
}
