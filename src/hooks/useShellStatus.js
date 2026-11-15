import { useCallback, useEffect, useState } from 'react';
import { readShellStatus } from '../services/offline/shellStatus';
import { getInstallState, requestInstall, subscribeToInstall } from '../services/offline/installPrompt';

export default function useShellStatus(pollMs = 20000) {
  const [shell, setShell] = useState(null);
  const [install, setInstall] = useState(() => getInstallState());

  const refresh = useCallback(async () => {
    setShell(await readShellStatus());
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, pollMs);
    window.addEventListener('yas-shell-updated', refresh);
    const unsubscribe = subscribeToInstall(setInstall);
    return () => {
      clearInterval(timer);
      window.removeEventListener('yas-shell-updated', refresh);
      unsubscribe();
    };
  }, [refresh, pollMs]);

  const installApp = useCallback(async () => {
    const outcome = await requestInstall();
    setInstall(getInstallState());
    return outcome;
  }, []);

  return { shell, install, refresh, installApp };
}
