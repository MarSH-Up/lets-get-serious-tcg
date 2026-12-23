import { useEffect, useId, useState, type ChangeEvent, type JSX } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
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
import { Textarea } from '@/components/ui/textarea'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { cn } from '@/lib/utils'
import { metaDb } from '@/meta/db'
import type { MetaAnalysis } from '@/meta/metaStats'
import {
  deleteOfficialImport,
  draftOfficialImport,
  importOfficialDataset,
  retryOfficialImportArchetypes,
  type ImportDraft,
} from '@/meta/officialImport/importer'
import { OfficialImportError } from '@/meta/officialImport/schema'
import type { OfficialImport } from '@/meta/types'
import type { DatasetGranularity } from '@/providers/types'

const LEVEL_LABELS: Record<DatasetGranularity, string> = {
  tournamentMetadata: 'Tournament metadata',
  aggregateMetagameCounts: 'Aggregate metagame counts',
  aggregateMatchupCounts: 'Aggregate matchup counts',
  standings: 'Standings',
  individualPairings: 'Individual pairings',
  decklists: 'Decklists',
}

const ANALYSIS_LABELS: Record<MetaAnalysis, string> = {
  tournamentList: 'Tournament list',
  filters: 'Filters',
  periodResolution: 'Period resolution',
  metaShare: 'Meta share',
  playerCounts: 'Player counts',
  officialRecords: 'Official records',
  placings: 'Placings',
  conversion: 'Conversion',
  topCut: 'Top cut',
  matchupCells: 'Matchup cells',
  pairingRecords: 'Pairing records',
  perRound: 'Per-round detail',
  decklists: 'Decklists',
}

type DraftTournament = ImportDraft['tournaments'][number]

function errorMessage(error: unknown): string {
  if (error instanceof OfficialImportError) return error.message
  return 'Could not read this dataset.'
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function TournamentReview({ tournament, linkedNames }: { tournament: DraftTournament; linkedNames: Map<string, string> }) {
  const { input } = tournament
  const others = tournament.suggestedLinks.map((link) => (link.a === tournament.id ? link.b : link.a))
  return (
    <section aria-label={input.name} className="grid gap-1.5 rounded-lg border p-3">
      <h3 className="font-medium">{input.name}</h3>
      <p className="text-xs text-muted-foreground">
        {input.date} · {input.format}
        {input.players !== undefined ? ` · ${plural(input.players, 'player')}` : ''}
      </p>
      {tournament.alreadyImported && <p className="text-sm text-destructive">Already imported.</p>}
      <p className="text-sm">Levels: {input.granularity.map((level) => LEVEL_LABELS[level]).join(', ')}</p>
      <p className="text-sm">Enables: {tournament.enables.map((a) => ANALYSIS_LABELS[a]).join(', ')}</p>
      {tournament.unavailable.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Not available for this dataset: {tournament.unavailable.map((a) => ANALYSIS_LABELS[a]).join(', ')}
        </p>
      )}
      {others.length > 0 && (
        <div className="text-sm">
          <p>Possibly the same event as:</p>
          <ul className="list-disc pl-5">
            {others.map((id) => (
              <li key={id}>{linkedNames.get(id) ?? id}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Confirm or reject links later in the tournament detail.</p>
        </div>
      )}
    </section>
  )
}

function useLinkedNames(draft: ImportDraft): Map<string, string> {
  const ids = [...new Set(draft.tournaments.flatMap((t) => t.suggestedLinks.flatMap((l) => [l.a, l.b])))]
  const key = ids.join('\n')
  const rows = useLiveQuery(() => metaDb.tournaments.bulkGet(key ? key.split('\n') : []), [key])
  const names = new Map<string, string>()
  for (const row of rows ?? []) {
    if (row) names.set(row.id, `${row.name} (${row.date.slice(0, 10)}, ${row.provenance.sourceName})`)
  }
  return names
}

function ImportedDataset({ entry }: { entry: OfficialImport }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const tournaments = plural(entry.tournamentIds.length, 'tournament')

  async function remove() {
    setBusy(true)
    try {
      await deleteOfficialImport(entry.id)
      toast.success(`Deleted ${entry.sourceName}`)
    } catch {
      toast.error('Could not delete the import')
      setBusy(false)
    }
  }

  return (
    <li className="grid gap-1.5 rounded-lg border p-3">
      <p className="font-medium break-words">{entry.sourceName}</p>
      <p className="text-xs text-muted-foreground">
        Imported {entry.importedAt.slice(0, 10)} · {tournaments}
      </p>
      <p className="text-sm">Levels: {entry.granularity.map((level) => LEVEL_LABELS[level]).join(', ')}</p>
      {confirming ? (
        <div role="alert" className="grid gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
          <p>
            Delete this import? Its {tournaments}, their standings, pairings, decklists and links leave every view and
            future exports. Your personal data is kept.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" className="min-h-10 flex-1" onClick={remove} disabled={busy}>
              Delete
            </Button>
            <Button variant="outline" className="min-h-10 flex-1" onClick={() => setConfirming(false)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" className="min-h-10 self-start text-destructive" onClick={() => setConfirming(true)}>
          Delete import
        </Button>
      )}
    </li>
  )
}

/** Stored imports, newest first, each with a confirmed delete. Nothing when there are none. */
function ImportedDatasets() {
  const headingId = useId()
  const imports = useLiveQuery(() => metaDb.officialImports.orderBy('importedAt').reverse().toArray(), [])
  if (!imports || imports.length === 0) return null
  return (
    <section aria-labelledby={headingId} className="grid gap-2">
      <h3 id={headingId} className="text-sm font-semibold">
        Imported datasets
      </h3>
      <ul aria-label="Imported datasets" className="grid gap-2">
        {imports.map((entry) => (
          <ImportedDataset key={entry.id} entry={entry} />
        ))}
      </ul>
    </section>
  )
}

function ReviewStep({
  draft,
  replace,
  onReplaceChange,
}: {
  draft: ImportDraft
  replace: boolean
  onReplaceChange: (replace: boolean) => void
}) {
  const linkedNames = useLinkedNames(draft)
  const anyImported = draft.tournaments.some((t) => t.alreadyImported)
  return (
    <div className="grid gap-3">
      <p className="text-sm">
        {plural(draft.tournaments.length, 'tournament')} from {draft.dataset.source.name}
      </p>
      {draft.tournaments.map((t) => (
        <TournamentReview key={t.id} tournament={t} linkedNames={linkedNames} />
      ))}
      {draft.unresolvedArchetypes.length > 0 && (
        <div className="grid gap-1 text-sm">
          <p>These archetype names stay unclassified until mapped:</p>
          <ul className="list-disc pl-5">
            {draft.unresolvedArchetypes.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      )}
      {anyImported && (
        <div className="grid gap-1 rounded-lg border border-destructive/40 p-3 text-sm">
          <p>
            Some tournaments were imported before. Replacing deletes that previous import first, including any of its
            other tournaments.
          </p>
          <Label className="min-h-11">
            <input type="checkbox" checked={replace} onChange={(e) => onReplaceChange(e.target.checked)} />
            Replace previous import
          </Label>
        </div>
      )}
    </div>
  )
}

export function OfficialImportDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): JSX.Element {
  const { open, onOpenChange } = props
  const isDesktop = useIsDesktop()
  const textId = useId()
  const fileId = useId()
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<ImportDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)

  // Catch up archetype mapping an earlier import could not finish. Idempotent; a failure waits for the next visit.
  useEffect(() => {
    if (!open) return
    retryOfficialImportArchetypes(new Date().toISOString()).catch(() => undefined)
  }, [open])

  function reset() {
    setText('')
    setDraft(null)
    setError(null)
    setReplace(false)
    setBusy(false)
  }

  function handleOpenChange(next: boolean) {
    if (!next) reset()
    onOpenChange(next)
  }

  function editText(value: string) {
    setText(value)
    setDraft(null)
    setError(null)
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    try {
      editText(await file.text())
    } catch {
      setDraft(null)
      setError('Could not read that file. Try choosing it again.')
    } finally {
      // Clearing the value lets the same file be chosen again.
      input.value = ''
    }
  }

  async function review() {
    setBusy(true)
    setError(null)
    try {
      setDraft(await draftOfficialImport(text))
    } catch (e) {
      setDraft(null)
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function runImport() {
    if (!draft) return
    setBusy(true)
    setError(null)
    try {
      const result = await importOfficialDataset(draft.dataset, new Date().toISOString(), { replace })
      if (result.archetypeSync === 'pending') toast.warning('Imported. Archetype mapping will retry later.')
      else toast.success(`Imported ${plural(result.tournamentIds.length, 'tournament')} from ${result.sourceName}`)
      handleOpenChange(false)
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  const blockedByPrevious = draft !== null && draft.tournaments.some((t) => t.alreadyImported) && !replace
  const touch = isDesktop ? '' : 'min-h-11'

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className={cn(
          'max-h-[85vh] overflow-y-auto sm:max-w-lg',
          !isDesktop &&
            'top-0 left-0 h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 content-start rounded-none sm:max-w-none',
        )}
      >
        <DialogHeader>
          <DialogTitle>Import official results</DialogTitle>
          <DialogDescription>
            Paste a dataset in the LGS official format or choose a JSON file. Nothing is saved until you import.
          </DialogDescription>
        </DialogHeader>

        {draft === null ? (
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={textId}>Dataset JSON</Label>
              <Textarea
                id={textId}
                value={text}
                onChange={(e) => editText(e.target.value)}
                className="max-h-64 min-h-32 font-mono text-xs"
                spellCheck={false}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={fileId}>Or choose a JSON file</Label>
              <input
                id={fileId}
                type="file"
                accept=".json,application/json"
                onChange={chooseFile}
                className={cn('text-sm', touch)}
              />
            </div>
            <ImportedDatasets />
          </div>
        ) : (
          <ReviewStep draft={draft} replace={replace} onReplaceChange={setReplace} />
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          {draft === null ? (
            <Button className={touch} onClick={review} disabled={busy || text.trim() === ''}>
              Review
            </Button>
          ) : (
            <>
              <Button variant="outline" className={touch} onClick={() => setDraft(null)} disabled={busy}>
                Back
              </Button>
              <Button className={touch} onClick={runImport} disabled={busy || blockedByPrevious}>
                Import
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
