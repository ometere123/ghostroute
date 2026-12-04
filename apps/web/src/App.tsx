import type { ReactNode } from 'react';
import { Outlet, Route, Routes } from 'react-router';
import { AppShell } from './components/layout/AppShell';
import { RouteFocus } from './components/layout/RouteFocus';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AuthorDashboard } from './flows/author/AuthorDashboard';
import { AmbiguityReviewScreen } from './flows/create/AmbiguityReviewScreen';
import { TextInputScreen } from './flows/create/TextInputScreen';
import { CheckpointEditorScreen } from './flows/editor/CheckpointEditorScreen';
import { PreviewMode } from './flows/editor/PreviewMode';
import { DemoPage } from './flows/home/DemoPage';
import { HomePage } from './flows/home/HomePage';
import { PlanRoutePage } from './flows/PlanRoute/PlanRoutePage';
import { JourneyScreen } from './flows/navigate/JourneyScreen';
import { PublishSuccessPage } from './flows/publish/PublishSuccessPage';
import { QueuedPublishBanner } from './flows/publish/QueuedPublishBanner';
import { SavedRoutesPage } from './flows/saved/SavedRoutesPage';
import { VersionUpdateBanner } from './flows/saved/VersionUpdateBanner';
import { useSyncManager } from './hooks/useSyncManager';
import { DraftProvider } from './store/draftStore';
import { DraftAutosave } from './store/DraftAutosave';

function Page({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-4 text-2xl font-bold text-inkCharcoal">{title}</h1>
      {children}
    </div>
  );
}

/** One DraftProvider for every /create* screen and /plan, so the draft survives moving between them. */
function CreateLayout() {
  return (
    <DraftProvider>
      <DraftAutosave />
      <Outlet />
    </DraftProvider>
  );
}

export function App() {
  useSyncManager();
  return (
    <AppShell statusSlot={<OfflineIndicator />}>
      <RouteFocus />
      <VersionUpdateBanner />
      <QueuedPublishBanner />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route element={<CreateLayout />}>
          <Route path="/plan" element={<PlanRoutePage />} />
          <Route path="/create">
            <Route index element={<TextInputScreen />} />
            <Route path="review" element={<AmbiguityReviewScreen />} />
            <Route path="edit" element={<CheckpointEditorScreen />} />
            <Route path="preview" element={<PreviewMode />} />
            <Route path="published" element={<PublishSuccessPage />} />
          </Route>
        </Route>
        <Route path="/route/:id" element={<JourneyScreen />} />
        <Route path="/saved" element={<SavedRoutesPage />} />
        <Route path="/author" element={<AuthorDashboard />} />
        <Route path="/author/:routeId" element={<AuthorDashboard />} />
        <Route path="*" element={<Page title="Page not found" />} />
      </Routes>
    </AppShell>
  );
}

