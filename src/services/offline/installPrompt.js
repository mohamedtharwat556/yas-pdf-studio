let deferredPrompt = null;
let installChoice = null;
const subscribers = new Set();

function emit() {
  for (const listener of subscribers) {
    try {
      listener(getInstallState());
    } catch {
      /* a failing listener must not break the prompt pipeline */
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installChoice = 'installed';
    emit();
  });
}

export function getInstallState() {
  if (typeof window === 'undefined') return { canPrompt: false, reason: 'no-window' };
  const standalone =
    typeof navigator !== 'undefined' && navigator.standalone === true;
  if (deferredPrompt) return { canPrompt: true, reason: 'prompt-ready' };
  if (installChoice === 'dismissed') return { canPrompt: false, reason: 'prompt-dismissed' };
  if (standalone) return { canPrompt: false, reason: 'already-installed' };
  if (!window.isSecureContext) return { canPrompt: false, reason: 'insecure-context' };
  return { canPrompt: false, reason: 'no-prompt-yet' };
}

export function subscribeToInstall(listener) {
  subscribers.add(listener);
  listener(getInstallState());
  return () => subscribers.delete(listener);
}

export async function requestInstall() {
  if (!deferredPrompt) return { accepted: false, reason: getInstallState().reason };
  const prompt = deferredPrompt;
  deferredPrompt = null;
  await prompt.prompt();
  const outcome = await prompt.userChoice.catch(() => ({ outcome: 'unknown' }));
  installChoice = outcome?.outcome === 'accepted' ? 'installed' : 'dismissed';
  emit();
  return { accepted: outcome?.outcome === 'accepted', reason: outcome?.outcome || 'unknown' };
}
