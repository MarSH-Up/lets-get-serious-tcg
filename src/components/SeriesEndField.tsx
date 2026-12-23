import { gamesDecideMatch } from '@/utils/series'
import type { MatchResult, SeriesEnd } from '@/types'

export type ChosenEnd = Exclude<SeriesEnd, 'decided'>

type SeriesEndFieldProps = {
  bestOf: 1 | 3
  /** Results of the games played so far, in order. */
  games: MatchResult[]
  value: ChosenEnd | null
  override: MatchResult | null
  onChange: (end: ChosenEnd, override: MatchResult | null) => void
}

const ENDS: { value: ChosenEnd; label: string }[] = [
  { value: 'time', label: 'Ended by time' },
  { value: 'concession', label: 'Concession' },
  { value: 'administrative', label: 'Administrative result' },
  { value: 'intentional_draw', label: 'Intentional draw' },
  { value: 'abandoned', label: 'Abandoned (not finished)' },
]

/** Results each explicit end allows; ends missing here take their result from the games. */
const OVERRIDES: Partial<Record<ChosenEnd, MatchResult[]>> = {
  concession: ['win', 'loss'],
  administrative: ['win', 'loss', 'tie'],
  intentional_draw: ['tie'],
}

const RESULT_LABEL: Record<MatchResult, string> = { win: 'Win', loss: 'Loss', tie: 'Tie' }

function optionStyle(active: boolean): React.CSSProperties {
  return {
    minHeight: 40, padding: '11px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 500,
    background: active ? '#EFEBE3' : '#FFFFFF',
    color: active ? '#1A1814' : '#5A554C',
    border: `${active ? 1.5 : 1}px solid ${active ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
  }
}

/**
 * How a match ended. When the games decide it there is nothing to ask;
 * otherwise the player says why it stopped, and for concessions,
 * administrative results and intentional draws, what the result was.
 */
export function SeriesEndField({ bestOf, games, value, override, onChange }: SeriesEndFieldProps) {
  if (gamesDecideMatch(bestOf, games)) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>How it ended</span>
        <span style={{ fontSize: 12, fontWeight: 600, color: '#2F7D5C', background: '#2F7D5C14', borderRadius: 999, padding: '3px 10px' }}>
          Decided
        </span>
      </div>
    )
  }

  const allowed = value ? OVERRIDES[value] ?? [] : []

  function choose(end: ChosenEnd) {
    const options = OVERRIDES[end] ?? []
    if (options.length === 1) return onChange(end, options[0])
    onChange(end, override && options.includes(override) ? override : null)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>
        How did the match end? <span style={{ color: '#C2553B' }}>*</span>
      </span>
      <div role="radiogroup" aria-label="How the match ended" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {ENDS.map(end => (
          <button
            key={end.value}
            type="button"
            role="radio"
            aria-checked={value === end.value}
            onClick={() => choose(end.value)}
            style={optionStyle(value === end.value)}
          >
            {end.label}
          </button>
        ))}
      </div>
      {games.length === 0 && (
        <p style={{ fontSize: 12, color: '#8C857A', margin: 0 }}>
          No games played? Choose Concession, Administrative result or Intentional draw to record the result.
        </p>
      )}
      {allowed.length > 0 && (
        <>
          <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>
            Match result <span style={{ color: '#C2553B' }}>*</span>
          </span>
          <div role="radiogroup" aria-label="Match result" style={{ display: 'flex', gap: 6 }}>
            {allowed.map(r => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={override === r}
                onClick={() => value && onChange(value, r)}
                style={{ ...optionStyle(override === r), flex: 1 }}
              >
                {RESULT_LABEL[r]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
