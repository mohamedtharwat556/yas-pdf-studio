import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import NavRail from './NavRail';
import TopBar from './TopBar';
import useOnlineStatus from '../../hooks/useOnlineStatus';

export default function AppShell() {
  const online = useOnlineStatus();
  return (
    <div className="shell">
      <TopBar online={online} />
      <NavRail />
      <main className="shell__main">
        <Suspense
          fallback={
            <div className="screen">
              <span className="pill pill--unknown" aria-busy="true">
                • • •
              </span>
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
