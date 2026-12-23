import { useId } from 'react'
import { useTestingPlans } from '@/hooks/useTestingPlans'
import { acceptsSession, sessionDefault, type PlanChoice, type PlanSession } from './planChoice'

const T = {
  ink: '#1A1814',
  ink2: '#5A554C',
  ink3: '#8C857A',
  warn: '#8A6A28',
  hairline: 'rgba(20,18,14,0.08)',
}

/**
 * Lists the active plans that accept a series of this session in the form's
 * BO1/BO3 mode, plus "No plan". Renders nothing when there is nothing to choose.
 */
export function PlanPicker({
  session,
  bestOf,
  value,
  onChange,
}: {
  session: PlanSession
  /** The form's own mode; a session without bestOf logs BO1 unless the form says otherwise. */
  bestOf: 1 | 3
  value: PlanChoice
  onChange: (choice: PlanChoice) => void
}) {
  const labelId = useId()
  const { plans, loading } = useTestingPlans()
  const options = plans.filter(p => acceptsSession(p, session, bestOf))
  const fallback = sessionDefault(session, options)
  const selected = value === undefined ? fallback : value ?? undefined
  const refused = typeof value === 'string' && !loading && !options.some(p => p.id === value)

  if (loading || (options.length === 0 && !refused)) return null

  const choices: { id: string | null; label: string }[] = [
    { id: null, label: 'No plan' },
    ...options.map(p => ({ id: p.id, label: p.name })),
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div id={labelId} style={{ fontSize: 14, fontWeight: 600, color: T.ink }}>Testing plan</div>
      <div role="radiogroup" aria-labelledby={labelId} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {choices.map(choice => {
          const checked = (selected ?? null) === choice.id
          return (
            <button
              key={choice.id ?? 'none'}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => onChange(choice.id)}
              style={{
                minHeight: 40, padding: '0 14px', borderRadius: 999, cursor: 'pointer',
                fontSize: 13, fontWeight: checked ? 600 : 500, maxWidth: '100%',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                background: checked ? T.ink : '#FFFFFF',
                color: checked ? '#FFFFFF' : T.ink2,
                border: `1px solid ${checked ? T.ink : T.hairline}`,
              }}
            >
              {choice.label}
            </button>
          )
        })}
      </div>
      {value === undefined && fallback !== undefined && (
        <p style={{ fontSize: 12, color: T.ink3, margin: 0 }}>Default plan of this session</p>
      )}
      {refused && (
        <p role="alert" style={{ fontSize: 12, color: T.warn, margin: 0 }}>
          The chosen plan does not take this match. Choose another plan or No plan.
        </p>
      )}
    </div>
  )
}
