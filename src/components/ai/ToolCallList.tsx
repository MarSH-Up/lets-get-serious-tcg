import type { JSX } from 'react'
import type { ToolCallRecord } from '../../../shared/ai/tools.ts'
import { coverageText, toolErrorText, toolLabel } from './copy'

/** The data requests of one review, as recorded: what was asked, what it was based on and how much of it was there. */
export function ToolCallList({ calls }: { calls: ToolCallRecord[] }): JSX.Element {
  if (calls.length === 0) {
    return <p className="text-sm text-muted-foreground">The reviewer did not ask for any data.</p>
  }
  return (
    <ul aria-label="Data requests" className="grid min-w-0 gap-3">
      {calls.map((call, index) => (
        <li key={`${call.callId}-${index}`} className="grid min-w-0 gap-0.5 text-sm">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 break-words font-medium">{toolLabel(call.name)}</span>
            {call.status === 'error' ? (
              <span className="rounded-md bg-lgs-loss/10 px-1.5 py-0.5 text-xs font-medium">{toolErrorText(call.error)}</span>
            ) : (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium">Answered</span>
            )}
            {call.truncated && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium">trimmed</span>}
          </span>
          {call.status === 'ok' && call.provenance !== null && (
            <span className="break-words text-xs text-muted-foreground">{call.provenance.description}</span>
          )}
          {call.status === 'ok' && call.coverage !== null && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {coverageText(call.coverage)}
              {call.coverage.provisional ? ' · Provisional' : ''}
            </span>
          )}
          {call.status === 'ok' && call.coverage?.note ? (
            <span className="break-words text-xs text-muted-foreground">{call.coverage.note}</span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
