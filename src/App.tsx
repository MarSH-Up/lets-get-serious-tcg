import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from '@/components/ui/sonner'
import Home from '@/pages/Home'
import CreateSession from '@/pages/CreateSession'
import QuickLogMatch from '@/pages/QuickLogMatch'
import FullLogMatch from '@/pages/FullLogMatch'
import MatchHistory from '@/pages/MatchHistory'
import DeckVersions from '@/pages/DeckVersions'
import DeckImageView from '@/pages/DeckImageView'
import ExportCsv from '@/pages/ExportCsv'
import Settings from '@/pages/Settings'
import MergeOpponents from '@/pages/MergeOpponents'
import ImportLog from '@/pages/ImportLog'
import SessionList from '@/pages/SessionList'
import Stats from '@/pages/Stats'
import TestingPlans from '@/pages/testing/TestingPlans'
import TestingPlanForm from '@/pages/testing/TestingPlanForm'
import TestingPlanDetail from '@/pages/testing/TestingPlanDetail'
import { MetaPlanBuilder } from '@/pages/testing/MetaPlanBuilder'
import { MetaOverview } from '@/pages/meta/MetaOverview'
import { TournamentExplorer } from '@/pages/meta/TournamentExplorer'
import { TournamentDetail } from '@/pages/meta/TournamentDetail'
import { MatchupMatrix } from '@/pages/meta/MatchupMatrix'
import { MetaTrends } from '@/pages/meta/MetaTrends'
import { Benchmark } from '@/pages/meta/Benchmark'
import { ArchetypeDetail } from '@/pages/meta/ArchetypeDetail'
import { SnapshotList } from '@/pages/meta/SnapshotList'
import { SnapshotDetail } from '@/pages/meta/SnapshotDetail'
import { GameReview } from '@/pages/ai/GameReview'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { DesktopLayout } from '@/components/DesktopLayout'
import { MobileNav } from '@/components/MobileNav'
import { MetaSyncHost } from '@/meta/sync/useMetaSync'

function AppContent() {
  const isDesktop = useIsDesktop()

  const routes = (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/create-session" element={<CreateSession />} />
      <Route path="/quick-log" element={<QuickLogMatch />} />
      <Route path="/full-log" element={<FullLogMatch />} />
      <Route path="/history" element={<MatchHistory />} />
      <Route path="/history/:id/edit" element={<FullLogMatch />} />
      <Route path="/history/:id/review" element={<GameReview />} />
      <Route path="/decks" element={<DeckVersions />} />
      <Route path="/deck-view/:versionId" element={<DeckImageView />} />
      <Route path="/export" element={<ExportCsv />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/merge-opponents" element={<MergeOpponents />} />
      <Route path="/import-log" element={<ImportLog />} />
      <Route path="/sessions" element={<SessionList />} />
      <Route path="/stats" element={<Stats />} />
      <Route path="/testing" element={<TestingPlans />} />
      <Route path="/testing/new" element={<TestingPlanForm />} />
      <Route path="/testing/from-meta" element={<MetaPlanBuilder />} />
      <Route path="/testing/:planId/edit" element={<TestingPlanForm />} />
      <Route path="/testing/:planId" element={<TestingPlanDetail />} />
      <Route path="/meta" element={<MetaOverview />} />
      <Route path="/meta/tournaments" element={<TournamentExplorer />} />
      <Route path="/meta/tournaments/:id" element={<TournamentDetail />} />
      <Route path="/meta/matchups" element={<MatchupMatrix />} />
      <Route path="/meta/trends" element={<MetaTrends />} />
      <Route path="/meta/benchmark" element={<Benchmark />} />
      <Route path="/meta/archetypes/:id" element={<ArchetypeDetail />} />
      <Route path="/meta/snapshots" element={<SnapshotList />} />
      <Route path="/meta/snapshots/:id" element={<SnapshotDetail />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )

  if (isDesktop) {
    return <DesktopLayout>{routes}</DesktopLayout>
  }

  return (
    <div className="max-w-[430px] mx-auto min-h-svh bg-background shadow-xl relative [&_.min-h-svh]:min-h-[calc(100svh-var(--mobile-nav-h,0px))]">
      {routes}
      <MobileNav />
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppContent />
      <MetaSyncHost />
      <Toaster position="bottom-center" />
    </BrowserRouter>
  )
}
