import type { HypothesisVerdict as Verdict } from '@/types'

const OPTIONS: { value: Verdict; label: string; color: string; soft: string }[] = [
  { value: 'confirmed', label: 'Held up', color: '#2F7D5C', soft: '#E5F0E9' },
  { value: 'rejected', label: 'Rejected', color: '#C2553B', soft: '#F6E6E0' },
  { value: 'inconclusive', label: 'Not enough data', color: '#C99A4A', soft: '#F4ECDB' },
]

/**
 * Closes the loop on what a version set out to test. Without a verdict the
 * hypothesis is just a note; with one, the export can show whether a list
 * change actually did what it was supposed to.
 */
export function HypothesisVerdict({
  hypothesis,
  verdict,
  onChange,
  label = 'Verdict',
  size = 'compact',
}: {
  hypothesis: string
  verdict?: Verdict
  onChange: (v: Verdict | undefined) => void
  /** Names the control, e.g. "Plan verdict" where it sits next to a version's own verdict. */
  label?: string
  /** 'touch' gives each button a 40 px target for phone layouts; 'compact' keeps the desktop pill. */
  size?: 'compact' | 'touch'
}) {
  const sizing = size === 'touch' ? { minHeight: 40, padding: '3px 12px' } : { padding: '3px 9px' }
  return (
    <div role="group" aria-label={label} style={{ marginTop: 7 }}>
      <div style={{ fontSize: 13, color: '#5A554C', fontStyle: 'italic' }}>{hypothesis}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, color: '#8C857A' }}>{label}</span>
        {OPTIONS.map(o => {
          const active = verdict === o.value
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active ? undefined : o.value)}
              style={{
                ...sizing, borderRadius: 999, cursor: 'pointer', fontSize: 11, fontWeight: 600,
                background: active ? o.soft : 'transparent',
                color: active ? o.color : '#8C857A',
                border: `1px solid ${active ? o.color + '55' : 'rgba(20,18,14,0.08)'}`,
              }}
            >
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** A verdict as a read-only pill, or "No verdict" while none is set. */
export function VerdictLabel({ verdict }: { verdict?: Verdict }) {
  const option = OPTIONS.find(o => o.value === verdict)
  return (
    <span
      style={{
        padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
        background: option?.soft ?? 'transparent',
        color: option?.color ?? '#8C857A',
        border: `1px solid ${option ? option.color + '55' : 'rgba(20,18,14,0.08)'}`,
      }}
    >
      {option?.label ?? 'No verdict'}
    </span>
  )
}
