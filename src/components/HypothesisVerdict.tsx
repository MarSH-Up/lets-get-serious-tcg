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
}: {
  hypothesis: string
  verdict?: Verdict
  onChange: (v: Verdict | undefined) => void
}) {
  return (
    <div style={{ marginTop: 7 }}>
      <div style={{ fontSize: 13, color: '#5A554C', fontStyle: 'italic' }}>{hypothesis}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, color: '#8C857A' }}>Verdict</span>
        {OPTIONS.map(o => {
          const active = verdict === o.value
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => onChange(active ? undefined : o.value)}
              style={{
                padding: '3px 9px', borderRadius: 999, cursor: 'pointer', fontSize: 11, fontWeight: 600,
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
