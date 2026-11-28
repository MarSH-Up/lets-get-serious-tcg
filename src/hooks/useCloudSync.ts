import { useEffect, useState } from 'react'
import { db, cloudEnabled } from '../db/database'

export type SyncPhase = 'initial' | 'not-in-sync' | 'pushing' | 'pulling' | 'in-sync' | 'error' | 'offline'

export interface CloudSyncState {
  /** False when no database URL is configured: the app is purely local. */
  enabled: boolean
  signedIn: boolean
  email?: string
  name?: string
  phase: SyncPhase
  /** Short human sentence for the UI, so status is never a bare enum. */
  label: string
}

const PHASE_LABEL: Record<SyncPhase, string> = {
  initial: 'Starting up',
  'not-in-sync': 'Changes pending',
  pushing: 'Sending changes',
  pulling: 'Getting changes',
  'in-sync': 'Up to date',
  error: 'Sync problem',
  offline: 'Offline — will sync later',
}

/**
 * Live account and sync status. Subscribes to the addon's observables directly
 * so the app does not need another React binding library.
 */
export function useCloudSync(): CloudSyncState {
  // Seed from the current values of the observables: they are BehaviorSubjects,
  // so waiting for the first emission would briefly claim you are signed out.
  const [state, setState] = useState<CloudSyncState>(() => {
    if (!cloudEnabled) {
      return { enabled: false, signedIn: false, phase: 'initial', label: PHASE_LABEL.initial }
    }
    const user = db.cloud.currentUser.value
    const phase = (db.cloud.syncState.value?.phase ?? 'initial') as SyncPhase
    return {
      enabled: true,
      signedIn: user?.isLoggedIn === true,
      email: user?.email,
      name: user?.name,
      phase,
      label: PHASE_LABEL[phase] ?? phase,
    }
  })

  useEffect(() => {
    if (!cloudEnabled) return

    const userSub = db.cloud.currentUser.subscribe(user => {
      setState(prev => ({
        ...prev,
        signedIn: user?.isLoggedIn === true,
        email: user?.email,
        name: user?.name,
      }))
    })
    const syncSub = db.cloud.syncState.subscribe(sync => {
      const phase = (sync?.phase ?? 'initial') as SyncPhase
      setState(prev => ({ ...prev, phase, label: PHASE_LABEL[phase] ?? phase }))
    })

    return () => {
      userSub.unsubscribe()
      syncSub.unsubscribe()
    }
  }, [])

  return state
}

export async function signIn(): Promise<void> {
  await db.cloud.login()
}

export async function signOut(): Promise<void> {
  await db.cloud.logout()
}

export async function syncNow(): Promise<void> {
  await db.cloud.sync()
}
