import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Session, Deck, DeckVersion } from '../types'

interface ActiveSessionStore {
  activeSession: Session | null
  activeDeck: Deck | null
  activeVersion: DeckVersion | null
  setActiveSession: (session: Session, deck: Deck, version: DeckVersion) => void
  clearSession: () => void
}

export const useActiveSession = create<ActiveSessionStore>()(
  persist(
    (set) => ({
      activeSession: null,
      activeDeck: null,
      activeVersion: null,
      setActiveSession: (session, deck, version) =>
        set({ activeSession: session, activeDeck: deck, activeVersion: version }),
      clearSession: () =>
        set({ activeSession: null, activeDeck: null, activeVersion: null }),
    }),
    { name: 'active-session' },
  ),
)
