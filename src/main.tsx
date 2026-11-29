import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startReconciliation } from './db/reconcile'
import { ensureArchetypeSeed } from './data/archetypeSeed'
import { ensurePeriodSeed } from './meta/periods'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Seed outside any live query: Dexie forbids writes inside one.
ensureArchetypeSeed().catch(() => {
  // Non-fatal: archetype pickers stay empty until the next start.
})
ensurePeriodSeed().catch(() => {
  // Non-fatal: the period filter treats a missing seed as "no current period".
})
startReconciliation()
