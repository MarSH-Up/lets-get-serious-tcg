import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { suspicionReasons, type MatchSeries } from '@/utils/series'
import type { MatchResult, SeriesEnd } from '@/types'

export interface LegacyFix {
  end: SeriesEnd
  resultOverride?: MatchResult
  removeGameIds?: string[]
}

const ENDS: { value: SeriesEnd; label: string }[] = [
  { value: 'decided', label: 'Decided by the games' },
  { value: 'time', label: 'Ended by time' },
  { value: 'concession', label: 'Concession' },
  { value: 'administrative', label: 'Administrative result' },
  { value: 'intentional_draw', label: 'Intentional draw' },
  { value: 'abandoned', label: 'Abandoned' },
]

const OVERRIDE_CHOICES: Partial<Record<SeriesEnd, { value: MatchResult; label: string }[]>> = {
  concession: [{ value: 'win', label: 'I won' }, { value: 'loss', label: 'I lost' }],
  administrative: [{ value: 'win', label: 'I won' }, { value: 'loss', label: 'I lost' }, { value: 'tie', label: 'Tie' }],
}

function letter(result: MatchResult): string {
  if (result === 'win') return 'W'
  if (result === 'loss') return 'L'
  return 'T'
}

function CorrectionForm({
  series,
  onClose,
  onConfirm,
}: {
  series: MatchSeries
  onClose: () => void
  onConfirm: (fix: LegacyFix) => Promise<string | null>
}) {
  const [end, setEnd] = useState<SeriesEnd | null>(null)
  const [override, setOverride] = useState<MatchResult | null>(null)
  const [removed, setRemoved] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const choices = end ? OVERRIDE_CHOICES[end] : undefined
  // An intentional draw is a tie by definition, so it is not asked.
  const resultOverride = end === 'intentional_draw' ? 'tie' : choices ? override ?? undefined : undefined
  const ready = end !== null && (!choices || override !== null)

  function toggleGame(id: string) {
    setRemoved(current => (current.includes(id) ? current.filter(x => x !== id) : [...current, id]))
  }

  async function save() {
    if (!end) return
    setSaving(true)
    setError(null)
    const message = await onConfirm({
      end,
      ...(resultOverride ? { resultOverride } : {}),
      ...(removed.length > 0 ? { removeGameIds: removed } : {}),
    })
    setSaving(false)
    if (message) setError(message)
    else onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Fix this match</DialogTitle>
        <DialogDescription>
          {series.context.opponentDeck}: choose how it ended. The match is then marked as verified.
        </DialogDescription>
      </DialogHeader>

      {series.suspicious.length > 0 && (
        <p className="text-sm text-destructive">{suspicionReasons(series)}</p>
      )}

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-xs text-muted-foreground">How did it end?</legend>
        {ENDS.map(option => (
          <Label key={option.value} className="min-h-10 py-2">
            <input
              type="radio"
              name="series-end"
              checked={end === option.value}
              onChange={() => { setEnd(option.value); setOverride(null) }}
            />
            {option.label}
          </Label>
        ))}
      </fieldset>

      {choices && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-xs text-muted-foreground">Result</legend>
          {choices.map(option => (
            <Label key={option.value} className="min-h-10 py-2">
              <input
                type="radio"
                name="series-result"
                checked={override === option.value}
                onChange={() => setOverride(option.value)}
              />
              {option.label}
            </Label>
          ))}
        </fieldset>
      )}

      {series.games.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-xs text-muted-foreground">Delete games that do not belong here (optional)</legend>
          {series.games.map((g, i) => (
            <Label key={g.id} className="min-h-10 py-2">
              <input type="checkbox" checked={removed.includes(g.id)} onChange={() => toggleGame(g.id)} />
              {`Remove game ${g.gameNumber ?? i + 1} (${letter(g.result)})`}
            </Label>
          ))}
        </fieldset>
      )}

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={!ready || saving}>Save correction</Button>
      </DialogFooter>
    </>
  )
}

/**
 * Manual fix for a suspicious legacy match. `onConfirm` resolves to null on
 * success, or to a message to show when the change was refused.
 */
export function SeriesCorrectionDialog({
  series,
  onClose,
  onConfirm,
}: {
  series: MatchSeries | null
  onClose: () => void
  onConfirm: (fix: LegacyFix) => Promise<string | null>
}) {
  return (
    <Dialog open={series !== null} onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {series && <CorrectionForm key={series.seriesId} series={series} onClose={onClose} onConfirm={onConfirm} />}
      </DialogContent>
    </Dialog>
  )
}
