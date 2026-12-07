import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { exportToCsv } from '@/utils/exportCsv'
import { restoreBundle } from '@/db/restore'
import { buildExportBundle, parseExportBundle } from '@/utils/exportBundle'
import type { Session } from '@/types'

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export default function ExportCsv() {
  const navigate = useNavigate()
  const [sessions, setSessions] = useState<Session[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [totalCount, setTotalCount] = useState(0)
  const [includeLogs, setIncludeLogs] = useState(true)
  const [officialCount, setOfficialCount] = useState(0)
  const [includeOfficial, setIncludeOfficial] = useState(false)
  const [restoring, setRestoring] = useState(false)

  useEffect(() => {
    db.sessions.orderBy('createdAt').reverse().toArray().then(setSessions)
    db.matchLogs.count().then(setTotalCount)
    metaDb.officialImports.count().then(setOfficialCount)
  }, [])

  async function handleExportAll() {
    const [all, seriesRows] = await Promise.all([
      db.matchLogs.orderBy('createdAt').reverse().toArray(),
      db.series.toArray(),
    ])
    if (all.length === 0) { toast.error('No matches to export'); return }
    exportToCsv(all, `pokemon-matches-all-${new Date().toISOString().split('T')[0]}.csv`, seriesRows)
    toast.success(`Exported ${all.length} matches`)
  }

  async function handleExportBySession() {
    if (!selectedSessionId) { toast.error('Select a session'); return }
    const [filtered, seriesRows] = await Promise.all([
      db.matchLogs.where('sessionId').equals(selectedSessionId).reverse().sortBy('createdAt'),
      db.series.where('sessionId').equals(selectedSessionId).toArray(),
    ])
    if (filtered.length === 0) { toast.error('No matches in this session'); return }
    const session = sessions.find((s) => s.id === selectedSessionId)
    const filename = `pokemon-matches-${session?.sessionDate ?? 'session'}.csv`
    exportToCsv(filtered, filename, seriesRows)
    toast.success(`Exported ${filtered.length} matches`)
  }

  async function handleExportBundle() {
    const withOfficial = includeOfficial && officialCount > 0
    const [
      matches, seriesRows, testingPlans, sessionRows, decks, versions, archetypes,
      archetypeMappings, competitivePeriods, tournamentPeriodOverrides, metaSnapshots, aiReviews, officialImports,
    ] = await Promise.all([
      db.matchLogs.orderBy('createdAt').toArray(),
      db.series.toArray(),
      db.testingPlans.orderBy('createdAt').toArray(),
      db.sessions.orderBy('createdAt').toArray(),
      db.decks.orderBy('createdAt').toArray(),
      db.deckVersions.orderBy('createdAt').toArray(),
      db.archetypes.orderBy('name').toArray(),
      db.archetypeMappings.toArray(),
      db.competitivePeriods.toArray(),
      db.tournamentPeriodOverrides.toArray(),
      db.metaSnapshots.orderBy('createdAt').toArray(),
      db.aiReviews.orderBy('createdAt').toArray(),
      withOfficial ? metaDb.officialImports.orderBy('importedAt').toArray() : Promise.resolve([]),
    ])
    // Bundled periods and seed or downloaded archetypes come with the app; anything else is the user's own.
    const nothingOwn =
      [matches, seriesRows, testingPlans, sessionRows, decks, versions, archetypeMappings, tournamentPeriodOverrides, metaSnapshots, aiReviews, officialImports]
        .every((rows) => rows.length === 0) &&
      !competitivePeriods.some((p) => p.source === 'user') &&
      !archetypes.some((a) => a.source === 'custom')
    if (nothingOwn) { toast.error('Nothing to export yet'); return }

    const bundle = buildExportBundle({
      matches, seriesRows, testingPlans, sessions: sessionRows, decks, versions, archetypes,
      archetypeMappings, competitivePeriods, tournamentPeriodOverrides, metaSnapshots, aiReviews,
      officialImports: officialImports.map((entry) => entry.document),
      exportedAt: new Date().toISOString(),
      includeGameLogs: includeLogs,
      includeOfficialImports: withOfficial,
    })
    downloadJson(bundle, `lets-get-serious-${new Date().toISOString().split('T')[0]}.json`)
    toast.success(`Exported ${bundle.summary.matches} matches and ${decks.length} decks`)
  }

  async function handleRestore(file: File) {
    setRestoring(true)
    try {
      const payload = parseExportBundle(await file.text())
      const { added, merged, danglingPlanRefs, officialImports, largeSnapshots } = await restoreBundle(payload)
      setTotalCount(await db.matchLogs.count())
      setOfficialCount(await metaDb.officialImports.count())
      toast.success(`Restored ${added} new and ${merged} existing records`)
      if (officialImports.added > 0) {
        toast.success(
          `Imported ${officialImports.added} official ${officialImports.added === 1 ? 'dataset' : 'datasets'} again`,
        )
      }
      if (largeSnapshots > 0) {
        toast.warning(
          `${largeSnapshots} restored ${largeSnapshots === 1 ? 'snapshot is' : 'snapshots are'} larger than 1 MB. ${largeSnapshots === 1 ? 'It syncs' : 'Each syncs'} as one record; delete ${largeSnapshots === 1 ? 'it' : 'them'} from Snapshots if sync struggles.`,
        )
      }
      if (danglingPlanRefs.length > 0) {
        toast.warning(
          `${danglingPlanRefs.length} ${danglingPlanRefs.length === 1 ? 'match points' : 'matches point'} to a testing plan that is not on this device. They were kept as they are.`,
        )
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not read that file')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div className="min-h-svh flex flex-col bg-background">
      <header className="sticky top-0 z-10 bg-background border-b px-4 py-3 flex items-center justify-between">
        <h1 className="text-xl font-bold">Export &amp; backup</h1>
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>← Back</Button>
      </header>

      <main className="flex-1 px-4 py-6 flex flex-col gap-6">
        {/* Full bundle — the one to hand to an analysis tool, and the real backup */}
        <div className="rounded-lg border p-4 flex flex-col gap-2" style={{ borderColor: 'rgba(20,18,14,0.16)' }}>
          <p className="font-semibold">Full export (JSON)</p>
          <p className="text-sm text-muted-foreground">
            Matches grouped by series, decklists with roles and version diffs, testing plans, sessions and archetypes — plus a codebook
            defining every field and its caveats. This is the file to hand to an analysis agent, and your only complete backup.
          </p>
          <label className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
            <input type="checkbox" checked={includeLogs} onChange={(e) => setIncludeLogs(e.target.checked)} />
            Include raw PTCG Live logs (bigger file, lets the analysis re-read games)
          </label>
          {officialCount > 0 && (
            <label className="flex min-h-10 items-center gap-3 py-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0"
                checked={includeOfficial}
                onChange={(e) => setIncludeOfficial(e.target.checked)}
              />
              Include imported official datasets ({officialCount})
            </label>
          )}
          <Button className="w-full mt-2" size="lg" onClick={handleExportBundle}>
            Download full export
          </Button>
        </div>

        {/* Restore */}
        <div className="rounded-lg border p-4 flex flex-col gap-2">
          <p className="font-semibold">Restore from a full export</p>
          <p className="text-sm text-muted-foreground">
            Merges the file into what you already have, matching on id: values in the backup win, anything the backup
            does not have is kept, and nothing is deleted. Saved meta snapshots are never changed by a restore: only the
            ones missing here are added. Re-importing the same backup changes nothing.
          </p>
          <input
            type="file"
            accept="application/json,.json"
            disabled={restoring}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleRestore(f); e.target.value = '' }}
            className="text-sm mt-1"
          />
        </div>

        <div className="rounded-lg border p-4 flex flex-col gap-2">
          <p className="font-semibold">Export all matches</p>
          <p className="text-sm text-muted-foreground">{totalCount} {totalCount === 1 ? 'match' : 'matches'} total</p>
          <Button className="w-full mt-2" size="lg" onClick={handleExportAll}>
            Download all ({totalCount})
          </Button>
        </div>

        <div className="rounded-lg border p-4 flex flex-col gap-3">
          <p className="font-semibold">Export by session</p>
          <div className="flex flex-col gap-1.5">
            <Label>Session</Label>
            <Select value={selectedSessionId} onValueChange={setSelectedSessionId}>
              <SelectTrigger className="py-3">
                <SelectValue placeholder="Select a session…" />
              </SelectTrigger>
              <SelectContent>
                {sessions.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.sessionDate} · {s.type} · {s.location}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            className="w-full"
            size="lg"
            disabled={!selectedSessionId}
            onClick={handleExportBySession}
          >
            Download session
          </Button>
        </div>

        <div className="rounded-lg bg-muted/40 p-4 text-xs text-muted-foreground">
          <p className="font-medium mb-1">CSV columns (one row per game, flat)</p>
          <p className="font-mono leading-relaxed">
            id · session_id · session_date · session_type · location · my_deck · my_deck_version · opponent_deck · result · first_or_second · setup_quality · brick_level · primary_cause · avoidable_loss · … and all optional fields
          </p>
        </div>
      </main>
    </div>
  )
}
