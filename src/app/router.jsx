import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import AppShell from '../components/layout/AppShell';

const WelcomeScreen = lazy(() => import('../features/home/WelcomeScreen'));
const OpenPdfScreen = lazy(() => import('../features/pdf-open/OpenPdfScreen'));
const RecentDocumentsScreen = lazy(() => import('../features/recent/RecentDocumentsScreen'));
const SettingsScreen = lazy(() => import('../features/settings/SettingsScreen'));
const DiagnosticsScreen = lazy(() => import('../features/diagnostics/DiagnosticsScreen'));
const WorkspaceScreen = lazy(() => import('../features/workspace/WorkspaceScreen'));

function Fallback() {
  return (
    <div className="screen">
      <div className="row" aria-busy="true">
        <span className="pill pill--unknown">• • •</span>
      </div>
    </div>
  );
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<AppShell />}>
        <Route index element={<WelcomeScreen />} />
        <Route path="open" element={<OpenPdfScreen />} />
        <Route path="recent" element={<RecentDocumentsScreen />} />
        <Route path="settings" element={<SettingsScreen />} />
        <Route path="diagnostics" element={<DiagnosticsScreen />} />
      </Route>
      <Route
        path="/workspace"
        element={
          <Suspense fallback={<Fallback />}>
            <WorkspaceScreen />
          </Suspense>
        }
      />
      <Route
        path="/workspace/:docId"
        element={
          <Suspense fallback={<Fallback />}>
            <WorkspaceScreen />
          </Suspense>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
