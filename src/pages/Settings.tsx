import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { Input } from '@/components/ui/input'
import { db } from '@/db/database'
import { useActiveSession } from '@/store/useActiveSession'
import { clearApiKey, getApiKey } from '@/services/pokewallet'
import {
  clearLimitlessApiKey, getLimitlessApiKey, setLimitlessApiKey, syncArchetypesFromLimitless,
} from '@/services/limitless'
import { useLang } from '@/hooks/useLang'
import { getPtcgLiveUsername, setPtcgLiveUsername } from '@/services/ptcgLive'
import { APP_VERSION } from '@/constants/version'
import { CardDataSection } from '@/components/cards/CardDataSection'
import { AiSettingsSection } from '@/components/ai/AiSettingsSection'
import { useCloudSync, signIn, signOut, syncNow } from '@/hooks/useCloudSync'
import { loadSampleData, removeSampleData } from '@/utils/sampleData'

export default function Settings() {
  const navigate = useNavigate()
  const { clearSession } = useActiveSession()
  const { lang, setLang, t } = useLang()
  const [showConfirm, setShowConfirm] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [hasApiKey, setHasApiKey] = useState(!!getApiKey())
  const [hasLimitlessKey, setHasLimitlessKey] = useState(!!getLimitlessApiKey())
  const [limitlessKeyInput, setLimitlessKeyInput] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [liveName, setLiveName] = useState(getPtcgLiveUsername())
  const cloud = useCloudSync()
  const [syncBusy, setSyncBusy] = useState(false)
  const [sampleBusy, setSampleBusy] = useState(false)

  async function handleClearAll() {
    setClearing(true)
    try {
      await db.transaction('rw', [db.sessions, db.decks, db.deckVersions, db.matchLogs, db.series, db.metaSnapshots, db.aiReviews], async () => {
        await db.matchLogs.clear()
        await db.series.clear()
        await db.sessions.clear()
        await db.deckVersions.clear()
        await db.decks.clear()
        await db.metaSnapshots.clear()
        await db.aiReviews.clear()
      })
      clearSession()
      clearApiKey()
      setShowConfirm(false)
      toast.success(t('All data cleared', 'Todos los datos eliminados'))
      navigate('/')
    } catch {
      toast.error(t('Something went wrong', 'Algo salió mal'))
    } finally {
      setClearing(false)
    }
  }

  function handleClearApiKey() {
    clearApiKey()
    setHasApiKey(false)
    toast.success(t('API key removed', 'Clave API eliminada'))
  }

  async function handleSignIn() {
    try {
      await signIn()
    } catch {
      toast.error(t('Could not sign in', 'No se pudo iniciar sesión'))
    }
  }

  async function handleSyncNow() {
    setSyncBusy(true)
    try {
      await syncNow()
      toast.success(t('Synced', 'Sincronizado'))
    } catch {
      toast.error(t('Sync failed', 'Falló la sincronización'))
    } finally {
      setSyncBusy(false)
    }
  }

  async function handleLoadSample() {
    setSampleBusy(true)
    try {
      const c = await loadSampleData()
      toast.success(t(
        `Added ${c.matches} sample matches (${c.games} games) and 1 deck`,
        `Se agregaron ${c.matches} partidas de ejemplo (${c.games} games) y 1 mazo`,
      ))
    } finally {
      setSampleBusy(false)
    }
  }

  async function handleRemoveSample() {
    setSampleBusy(true)
    try {
      const c = await removeSampleData()
      toast.success(t(
        `Removed ${c.games} sample games`,
        `Se quitaron ${c.games} games de ejemplo`,
      ))
    } finally {
      setSampleBusy(false)
    }
  }

  function handleSaveLiveName() {
    setPtcgLiveUsername(liveName)
    toast.success(t('PTCG Live username saved', 'Usuario de PTCG Live guardado'))
  }

  function handleSaveLimitlessKey() {
    const key = limitlessKeyInput.trim()
    if (!key) return
    setLimitlessApiKey(key)
    setHasLimitlessKey(true)
    setLimitlessKeyInput('')
    toast.success(t('Limitless key saved', 'Clave de Limitless guardada'))
  }

  function handleClearLimitlessKey() {
    clearLimitlessApiKey()
    setHasLimitlessKey(false)
    toast.success(t('API key removed', 'Clave API eliminada'))
  }

  async function handleSyncArchetypes() {
    setSyncing(true)
    try {
      const count = await syncArchetypesFromLimitless()
      toast.success(t(`${count} archetypes synced from Limitless`, `${count} arquetipos sincronizados desde Limitless`))
    } catch {
      toast.error(t('Sync failed, check your API key', 'Falló la sincronización, revisa tu clave API'))
    } finally {
      setSyncing(false)
    }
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
          <h1 className="text-lg font-semibold tracking-tight text-foreground">{t('Settings', 'Ajustes')}</h1>
        </div>
        <button
          type="button"
          onClick={() => setLang(lang === 'en' ? 'es' : 'en')}
          style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid rgba(20,18,14,0.08)', background: 'transparent', color: '#5A554C', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, letterSpacing: '0.12em', cursor: 'pointer' }}
        >
          {lang === 'en' ? 'ES' : 'EN'}
        </button>
      </header>

      <main className="flex-1 px-4 py-6 flex flex-col gap-6">

        {/* Sync across devices */}
        {cloud.enabled && (
          <section className="flex flex-col gap-2">
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">
              {t('Sync across devices', 'Sincronización entre dispositivos')}
            </p>
            <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
              <div className="px-4 py-3.5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {cloud.signedIn ? (cloud.email ?? cloud.name ?? t('Signed in', 'Sesión iniciada')) : t('Not signed in', 'Sin sesión')}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {cloud.signedIn
                        ? cloud.label
                        : t(
                            'Sign in to see the same matches on your phone and your computer.',
                            'Inicia sesión para ver las mismas partidas en el celular y en la compu.',
                          )}
                    </p>
                  </div>
                  <span
                    title={cloud.label}
                    style={{
                      width: 8, height: 8, borderRadius: 999, flexShrink: 0,
                      background: !cloud.signedIn ? '#B8B0A2'
                        : cloud.phase === 'in-sync' ? '#2F7D5C'
                        : cloud.phase === 'error' ? '#C2553B' : '#C99A4A',
                    }}
                  />
                </div>

                {cloud.signedIn ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSyncNow}
                      disabled={syncBusy}
                      style={{ flex: 1, padding: '11px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: syncBusy ? 0.6 : 1 }}
                    >
                      {syncBusy ? t('Syncing…', 'Sincronizando…') : t('Sync now', 'Sincronizar ahora')}
                    </button>
                    <button
                      type="button"
                      onClick={signOut}
                      style={{ padding: '11px 16px', background: 'transparent', color: '#5A554C', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 10, fontSize: 13, fontWeight: 500, cursor: 'pointer' }}
                    >
                      {t('Sign out', 'Cerrar sesión')}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleSignIn}
                    style={{ width: '100%', padding: '11px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                  >
                    {t('Sign in with email', 'Iniciar sesión con email')}
                  </button>
                )}

                <p className="text-xs text-muted-foreground">
                  {t(
                    'Matches logged before signing in stay on this device until you sign in, then they upload.',
                    'Las partidas cargadas antes de iniciar sesión quedan en este dispositivo hasta que inicies sesión, y ahí se suben.',
                  )}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* PokeWallet API */}
        <section className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">
            PokeWallet API
          </p>
          <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <div className="px-4 py-3.5 flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-foreground">{t('API key', 'Clave API')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {hasApiKey
                    ? t('Key saved in local storage', 'Clave guardada en almacenamiento local')
                    : t('No key saved', 'Sin clave guardada')}
                </p>
              </div>
              {hasApiKey && (
                <button
                  type="button"
                  onClick={handleClearApiKey}
                  style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(20,18,14,0.08)', background: 'transparent', color: '#5A554C', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                >
                  REMOVE
                </button>
              )}
            </div>
          </div>
        </section>

        {/* PTCG Live */}
        <section className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">
            PTCG Live
          </p>
          <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <div className="px-4 py-3.5 flex flex-col gap-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t('Your username', 'Tu usuario')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t(
                    'Used to tell which side of an imported game log is you.',
                    'Sirve para saber cual lado de un log importado sos vos.',
                  )}
                </p>
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Your PTCG Live name"
                  value={liveName}
                  onChange={(e) => setLiveName(e.target.value)}
                  className="py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={handleSaveLiveName}
                  style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid rgba(20,18,14,0.08)', background: '#1A1814', color: '#fff', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                >
                  SAVE
                </button>
              </div>
              <button
                type="button"
                onClick={() => navigate('/import-log')}
                style={{ width: '100%', padding: '11px', background: 'transparent', color: '#5A554C', border: '1px dashed rgba(20,18,14,0.16)', borderRadius: 10, fontSize: 13, fontWeight: 500, cursor: 'pointer' }}
              >
                {t('Import a game log', 'Importar un log de partida')}
              </button>
            </div>
          </div>
        </section>

        {/* Limitless API */}
        <section className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">
            Limitless API
          </p>
          <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <div className="px-4 py-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-foreground">{t('API key', 'Clave API')}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {hasLimitlessKey
                      ? t('Key saved in local storage', 'Clave guardada en almacenamiento local')
                      : t('Paste your key from play.limitlesstcg.com', 'Pega tu clave de play.limitlesstcg.com')}
                  </p>
                </div>
                {hasLimitlessKey && (
                  <button
                    type="button"
                    onClick={handleClearLimitlessKey}
                    style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(20,18,14,0.08)', background: 'transparent', color: '#5A554C', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                  >
                    REMOVE
                  </button>
                )}
              </div>
              {!hasLimitlessKey && (
                <div className="flex gap-2">
                  <Input
                    placeholder={t('API key', 'Clave API')}
                    value={limitlessKeyInput}
                    onChange={(e) => setLimitlessKeyInput(e.target.value)}
                    className="py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleSaveLimitlessKey}
                    style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid rgba(20,18,14,0.08)', background: '#1A1814', color: '#fff', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                  >
                    SAVE
                  </button>
                </div>
              )}
              {hasLimitlessKey && (
                <button
                  type="button"
                  onClick={handleSyncArchetypes}
                  disabled={syncing}
                  style={{ width: '100%', padding: '11px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: syncing ? 0.6 : 1 }}
                >
                  {syncing
                    ? t('Syncing…', 'Sincronizando…')
                    : t('Sync meta archetypes', 'Sincronizar arquetipos del meta')}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Opponent archetypes */}
        <section className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">
            {t('Opponent archetypes', 'Arquetipos rivales')}
          </p>
          <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <button
              type="button"
              onClick={() => navigate('/merge-opponents')}
              className="w-full px-4 py-3.5 flex items-center justify-between text-left cursor-pointer"
              style={{ background: 'transparent', border: 'none' }}
            >
              <div>
                <p className="text-sm font-medium text-foreground">{t('Merge logged opponents', 'Unificar rivales registrados')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t(
                    'Assign your old free-text opponent decks to archetypes so matchup stats group correctly.',
                    'Asigna los mazos rivales escritos a mano a un arquetipo para que las estadísticas de matchup se agrupen bien.',
                  )}
                </p>
              </div>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" style={{ color: '#8C857A', flexShrink: 0 }}><path d="m9 18 6-6-6-6" /></svg>
            </button>
          </div>
        </section>

        <CardDataSection />

        <AiSettingsSection />

        {/* Sample data — for trying sync and stats without waiting for real games */}
        <section className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">
            {t('Sample data', 'Datos de ejemplo')}
          </p>
          <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <div className="px-4 py-3.5 flex flex-col gap-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t('Load a sample history', 'Cargar un historial de ejemplo')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t(
                    'Twelve matches across two sessions and two deck versions, useful for checking sync and stats. Everything it adds is tagged and can be removed again without touching your real data.',
                    'Doce partidas en dos sesiones y dos versiones de mazo, sirve para probar el sync y las estadísticas. Todo lo que agrega queda marcado y se puede quitar sin tocar tus datos reales.',
                  )}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleLoadSample}
                  disabled={sampleBusy}
                  style={{ flex: 1, padding: '11px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: sampleBusy ? 0.6 : 1 }}
                >
                  {t('Load sample data', 'Cargar ejemplo')}
                </button>
                <button
                  type="button"
                  onClick={handleRemoveSample}
                  disabled={sampleBusy}
                  style={{ padding: '11px 16px', background: 'transparent', color: '#C2553B', border: '1px solid rgba(194,85,59,0.24)', borderRadius: 10, fontSize: 13, fontWeight: 500, cursor: 'pointer', opacity: sampleBusy ? 0.6 : 1 }}
                >
                  {t('Remove', 'Quitar')}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Data */}
        <section className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground px-0 pt-0 pb-1">
            {t('Data', 'Datos')}
          </p>
          <div className="bg-card rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <div className="px-4 py-3.5 flex flex-col gap-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('Clear all data', 'Borrar todos los datos')}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t(
                    'Permanently deletes all sessions, matches, decks, versions, saved meta snapshots and AI reviews stored in this browser.',
                    'Elimina permanentemente todas las sesiones, partidas, mazos, versiones, snapshots del meta guardados y revisiones con IA de este navegador.',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowConfirm(true)}
                style={{ width: '100%', padding: '13px', background: '#C2553B', color: '#fff', border: 'none', borderRadius: 12, fontFamily: 'inherit', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
              >
                {t('Clear all data', 'Borrar todos los datos')}
              </button>
            </div>
          </div>
        </section>

        <p style={{ textAlign: 'center', fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 600, color: '#B8B0A2', letterSpacing: '0.06em', marginTop: 4 }}>
          {"Let's Get Serious"} · {APP_VERSION}
        </p>
      </main>

      <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">
              {t('Are you sure?', '¿Estás seguro?')}
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-4 pt-1">
            <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-4 flex flex-col gap-2">
              <p className="text-sm font-medium">
                {t('This will permanently delete:', 'Esto borrará permanentemente:')}
              </p>
              <ul className="text-sm text-muted-foreground list-disc list-inside space-y-0.5">
                <li>{t('All sessions', 'Todas las sesiones')}</li>
                <li>{t('All logged matches', 'Todas las partidas registradas')}</li>
                <li>{t('All decks and versions', 'Todos los mazos y versiones')}</li>
                <li>{t('All saved meta snapshots', 'Todos los snapshots del meta guardados')}</li>
                <li>{t('All AI reviews and their feedback', 'Todas las revisiones con IA y tus respuestas')}</li>
                <li>{t('Your PokeWallet API key', 'Tu clave de API de PokeWallet')}</li>
              </ul>
              <Separator />
              <p className="text-sm text-muted-foreground">
                {t(
                  'There is no way to undo this.',
                  'No hay forma de deshacer esta acción.',
                )}{' '}
                <span className="font-semibold text-destructive">
                  {t('Download the full export (JSON) before continuing.', 'Descarga la exportación completa (JSON) antes de continuar.')}
                </span>
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                disabled={clearing}
                style={{ flex: 1, padding: '15px 16px', background: '#FFFFFF', color: '#1A1814', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 14, fontFamily: 'inherit', fontSize: 15, fontWeight: 500, cursor: 'pointer', opacity: clearing ? 0.5 : 1 }}
              >
                {t('Cancel', 'Cancelar')}
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                disabled={clearing}
                style={{ flex: 1, padding: '15px 16px', background: '#C2553B', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'inherit', fontSize: 15, fontWeight: 600, letterSpacing: '-0.005em', cursor: 'pointer', opacity: clearing ? 0.7 : 1 }}
              >
                {clearing ? t('Clearing…', 'Borrando…') : t('Delete everything', 'Borrar todo')}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
