import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { v4 as uuidv4 } from 'uuid'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useDecks } from '@/hooks/useDecks'
import { useActiveSession } from '@/store/useActiveSession'
import { db } from '@/db/database'
import { PlanPicker } from '@/components/testing/PlanPicker'
import { acceptsSession, type PlanChoice } from '@/components/testing/planChoice'
import { SESSION_TYPES } from '@/constants/enums'
import type { Session } from '@/types'

export default function CreateSession() {
  const navigate = useNavigate()
  const { decks, versionsForDeck, createDeck, createVersion } = useDecks()
  const { setActiveSession } = useActiveSession()

  const [sessionType, setSessionType] = useState('')
  const [bestOf, setBestOf] = useState<1 | 3 | null>(null)
  const [deckId, setDeckId] = useState('')
  const [versionId, setVersionId] = useState('')
  const [location, setLocation] = useState('')
  const [sessionDate, setSessionDate] = useState(new Date().toISOString().split('T')[0])
  const [goal, setGoal] = useState('')
  // Optional default plan for the series logged in this session; each series may override it.
  const [planChoice, setPlanChoice] = useState<PlanChoice>(undefined)

  const [newDeckName, setNewDeckName] = useState('')
  const [newDeckArchetype, setNewDeckArchetype] = useState('')
  const [addingDeck, setAddingDeck] = useState(false)

  const [newVersionLabel, setNewVersionLabel] = useState('')
  const [addingVersion, setAddingVersion] = useState(false)

  const deckVersions = deckId ? versionsForDeck(deckId) : []

  async function handleAddDeck() {
    if (!newDeckName.trim()) return
    const deck = await createDeck({ name: newDeckName.trim(), archetype: newDeckArchetype.trim() })
    const version = await createVersion({ deckId: deck.id, versionLabel: 'v1.0.0' })
    setDeckId(deck.id)
    setVersionId(version.id)
    setNewDeckName('')
    setNewDeckArchetype('')
    setAddingDeck(false)
  }

  async function handleAddVersion() {
    if (!deckId) return
    const version = await createVersion({ deckId, versionLabel: newVersionLabel.trim() || 'v1.0.0' })
    setVersionId(version.id)
    setNewVersionLabel('')
    setAddingVersion(false)
  }

  async function handleStart() {
    if (!sessionType || !deckId || !versionId || !location.trim()) {
      toast.error('Fill in session type, location, deck, and version')
      return
    }

    const deck = decks.find((d) => d.id === deckId)
    const version = deckVersions.find((v) => v.id === versionId)
    if (!deck || !version) return

    // The forms log BO1 unless the session says BO3, so the plan must take that format.
    const plan = planChoice ? await db.testingPlans.get(planChoice) : undefined
    if (planChoice && (!plan || !acceptsSession(plan, { myDeckVersionId: versionId }, bestOf ?? 1))) {
      toast.error('The testing plan does not take this deck version or format')
      return
    }

    const session: Session = {
      id: uuidv4(),
      type: sessionType as Session['type'],
      location: location.trim(),
      sessionDate,
      myDeckId: deckId,
      myDeckVersionId: versionId,
      bestOf: bestOf ?? undefined,
      goal: goal.trim() || undefined,
      ...(plan ? { testingPlanId: plan.id } : {}),
      isActive: true,
      createdAt: new Date().toISOString(),
    }

    // IndexedDB cannot index booleans, so active sessions are found by scanning.
    await db.transaction('rw', db.sessions, async () => {
      await db.sessions.filter(s => s.isActive).modify({ isActive: false })
      await db.sessions.add(session)
    })
    setActiveSession(session, deck, version)
    toast.success('Session started!')
    navigate('/')
  }

  return (
    <div className="min-h-svh flex flex-col bg-background">
      {/* AppBar */}
      <header className="sticky top-0 z-10 bg-background px-4 pt-2.5 pb-3 flex items-center gap-3 border-b border-border">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-8 h-8 rounded-full flex items-center justify-center bg-card border border-border text-muted-foreground cursor-pointer"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <div className="flex-1">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">New Session</h1>
        </div>
      </header>

      <main className="flex-1 overflow-auto px-4 py-4 flex flex-col gap-4">

        {/* Group 1: Session type + Format */}
        <div className="bg-card rounded-2xl p-4 flex flex-col gap-4" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
          <div className="flex flex-col gap-1.5">
            <div className="text-sm font-medium text-muted-foreground">Session type</div>
            <Select value={sessionType} onValueChange={setSessionType}>
              <SelectTrigger className="py-3 bg-card border-border">
                <SelectValue placeholder="Select type…" />
              </SelectTrigger>
              <SelectContent>
                {SESSION_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="text-sm font-medium text-muted-foreground">Format</div>
            <div className="grid grid-cols-2 gap-2">
              {([1, 3] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setBestOf(n)}
                  style={{
                    padding: '14px 8px',
                    borderRadius: 10,
                    border: `${bestOf === n ? '1.5' : '1'}px solid ${bestOf === n ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                    background: bestOf === n ? '#EFEBE3' : 'transparent',
                    color: bestOf === n ? '#1A1814' : '#8C857A',
                    fontFamily: "'JetBrains Mono',monospace",
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column' as const,
                    alignItems: 'center',
                    gap: 2,
                  }}
                >
                  BO{n}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Group 2: Location + Date */}
        <div className="bg-card rounded-2xl p-4 flex flex-col gap-4" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
          <div className="flex flex-col gap-1.5">
            <div className="text-sm font-medium text-muted-foreground">Location</div>
            <Input
              placeholder="Location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="py-3 bg-card border-border"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="text-sm font-medium text-muted-foreground">Date</div>
            <Input
              type="date"
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
              className="py-3 bg-card border-border"
            />
          </div>
        </div>

        {/* Group 3: My Deck + Deck Version */}
        <div className="bg-card rounded-2xl p-4 flex flex-col gap-4" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-muted-foreground">My Deck</div>
              <button
                type="button"
                className="text-xs font-medium"
                style={{ color: '#D9B36A', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                onClick={() => setAddingDeck(!addingDeck)}
              >
                {addingDeck ? 'Cancel' : '+ Add deck'}
              </button>
            </div>

            {addingDeck ? (
              <div className="flex flex-col gap-2 p-3 rounded-xl border border-border bg-muted/40">
                <Input placeholder="Name" value={newDeckName} onChange={(e) => setNewDeckName(e.target.value)} className="bg-card border-border" />
                <Input placeholder="Archetype" value={newDeckArchetype} onChange={(e) => setNewDeckArchetype(e.target.value)} className="bg-card border-border" />
                <button
                  type="button"
                  onClick={handleAddDeck}
                  style={{ padding: '10px 16px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                >
                  Save deck
                </button>
              </div>
            ) : (
              <Select
                value={deckId}
                onValueChange={(v) => {
                  setDeckId(v)
                  const vs = versionsForDeck(v)
                  setVersionId(vs.length === 1 ? vs[0].id : '')
                }}
              >
                <SelectTrigger className="py-3 bg-card border-border">
                  <SelectValue placeholder="Select deck…" />
                </SelectTrigger>
                <SelectContent>
                  {decks.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {deckId && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-muted-foreground">Deck Version</div>
                <button
                  type="button"
                  className="text-xs font-medium"
                  style={{ color: '#D9B36A', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                  onClick={() => setAddingVersion(!addingVersion)}
                >
                  {addingVersion ? 'Cancel' : '+ Add version'}
                </button>
              </div>

              {addingVersion ? (
                <div className="flex flex-col gap-2 p-3 rounded-xl border border-border bg-muted/40">
                  <Input placeholder="v1.0.0" value={newVersionLabel} onChange={(e) => setNewVersionLabel(e.target.value)} className="bg-card border-border" />
                  <button
                    type="button"
                    onClick={handleAddVersion}
                    style={{ padding: '10px 16px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 8, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                  >
                    Save version
                  </button>
                </div>
              ) : (
                <Select value={versionId} onValueChange={setVersionId}>
                  <SelectTrigger className="py-3 bg-card border-border">
                    <SelectValue placeholder="Select version…" />
                  </SelectTrigger>
                  <SelectContent>
                    {deckVersions.map((v) => (
                      <SelectItem key={v.id} value={v.id}>{v.versionLabel}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}

          {versionId && (
            <PlanPicker
              session={{ myDeckVersionId: versionId }}
              bestOf={bestOf ?? 1}
              value={planChoice}
              onChange={setPlanChoice}
            />
          )}
        </div>

        {/* Group 4: Goal */}
        <div className="bg-card rounded-2xl p-4 flex flex-col gap-1.5" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
          <div className="text-sm font-medium text-muted-foreground">
            Goal <span className="text-muted-foreground text-xs">(optional)</span>
          </div>
          <Textarea
            placeholder="Goal for this session"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            rows={2}
            className="bg-card border-border"
          />
        </div>
      </main>

      <footer className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border bg-background flex gap-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          style={{ flex: 1, padding: '15px 16px', background: '#FFFFFF', color: '#1A1814', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 14, fontFamily: 'inherit', fontSize: 15, fontWeight: 500, cursor: 'pointer' }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleStart}
          style={{ flex: 1, padding: '15px 16px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'inherit', fontSize: 15, fontWeight: 600, letterSpacing: '-0.005em', cursor: 'pointer' }}
        >
          Start Session
        </button>
      </footer>
    </div>
  )
}
