import { useState } from 'react'
import { loadCardKnowledge } from '@/cards/load'
import { artifactSummary } from '@/cards/lookup'
import { describeLimitation } from '@/cards/limitations'
import type { ArtifactLimitation, CardGap, CardIndex, CardKnowledgeSummary } from '@/cards/types'
import { Button } from '@/components/ui/button'

type State =
  | { status: 'idle' }
  | { status: 'loading'; retry: boolean }
  | { status: 'error' }
  | { status: 'loaded'; summary: CardKnowledgeSummary }

const GAP_LABEL: Record<CardGap, string> = {
  regulationMark: 'regulation mark',
  legality: 'legality',
  text: 'text',
  hp: 'HP',
  retreat: 'retreat cost',
}

const CARD_SHADOW = { boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }
const BUTTON_CLASS = 'w-full min-h-11 h-auto text-sm'

function count(n: number): string {
  return n.toLocaleString('en-US')
}

function cardsPhrase(n: number): string {
  return `${count(n)} ${n === 1 ? 'card' : 'cards'}`
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

function sourceFailureLine(n: number): string {
  return `${count(n)} ${n === 1 ? 'card or set' : 'cards or sets'} could not be read from the source`
}

function shownLimitations(limitations: ArtifactLimitation[]): ArtifactLimitation[] {
  return limitations.filter((l) => l.kind === 'field_not_in_source' || l.kind === 'key_collision')
}

function Loaded({ summary }: { summary: CardKnowledgeSummary }) {
  const [gapsOpen, setGapsOpen] = useState(false)
  const limitations = shownLimitations(summary.limitations)
  const failures = summary.limitations.filter((l) => l.kind === 'source_failure').length
  const newest = summary.newestSet
    ? ` · newest: ${summary.newestSet.name} (${summary.newestSet.releaseDate})`
    : ''

  return (
    <>
      <div>
        <p className="text-sm font-medium text-foreground">
          {cardsPhrase(summary.cards)} from {count(summary.sets)} {summary.sets === 1 ? 'set' : 'sets'}{newest}
        </p>
        <p className="text-xs text-muted-foreground mt-0.5">
          Source: {summary.sourceName} ({summary.license} licence) · data {summary.dataVersion}
        </p>
        <p className="text-xs text-muted-foreground mt-0.5">Retrieved up to {formatDate(summary.generatedAt)}</p>
      </div>

      {summary.recordsWithGaps > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-foreground">
            {cardsPhrase(summary.recordsWithGaps)} {summary.recordsWithGaps === 1 ? 'has' : 'have'} incomplete data
          </p>
          <Button
            type="button"
            variant="outline"
            className={BUTTON_CLASS}
            aria-expanded={gapsOpen}
            onClick={() => setGapsOpen((open) => !open)}
          >
            {gapsOpen ? 'Hide gaps' : 'Show gaps'}
          </Button>
          {gapsOpen && (
            <ul className="flex flex-col gap-1.5">
              {summary.gapsBySet.map((row) => (
                <li key={row.setCode} className="text-xs text-muted-foreground">
                  {row.setName}: {cardsPhrase(row.records)} · {row.gaps.map((gap) => GAP_LABEL[gap]).join(', ')}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {failures > 0 && <p className="text-sm text-foreground">{sourceFailureLine(failures)}</p>}

      {limitations.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {limitations.map((limitation, i) => (
            <li key={i} className="text-xs text-muted-foreground">
              {describeLimitation(limitation)}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function CardDataSection({ load = loadCardKnowledge }: { load?: () => Promise<CardIndex> }) {
  const [state, setState] = useState<State>({ status: 'idle' })

  const run = () => {
    setState({ status: 'loading', retry: state.status === 'error' })
    load().then(
      (index) => setState({ status: 'loaded', summary: artifactSummary(index) }),
      () => setState({ status: 'error' }),
    )
  }

  const loading = state.status === 'loading'
  const retry = state.status === 'error' || (state.status === 'loading' && state.retry)

  return (
    <section className="flex flex-col gap-2">
      <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">Card data</p>
      <div className="bg-card rounded-2xl overflow-hidden" style={CARD_SHADOW}>
        <div className="px-4 py-3.5 flex flex-col gap-3">
          <div role="status" aria-live="polite" className="flex flex-col gap-3 empty:hidden">
            {state.status === 'idle' && (
              <p className="text-xs text-muted-foreground">Card text for decklists and AI review. Not loaded yet.</p>
            )}
            {loading && <p className="text-xs text-muted-foreground">Loading card data…</p>}
            {state.status === 'loaded' && <Loaded summary={state.summary} />}
          </div>
          {state.status === 'error' && (
            <p role="alert" className="text-xs text-muted-foreground">
              Card data is missing or unreadable on this build, or the connection failed. Card lookups will report every card as unknown.
            </p>
          )}
          {state.status !== 'loaded' && (
            <Button
              type="button"
              variant={retry ? 'outline' : 'default'}
              className={BUTTON_CLASS}
              disabled={loading}
              aria-busy={loading}
              onClick={run}
            >
              {retry ? 'Try again' : 'Check card data'}
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}
