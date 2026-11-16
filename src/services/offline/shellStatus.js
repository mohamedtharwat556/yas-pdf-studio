let registrationPromise = null;
let shellRegistration = null;

export function registerShell() {
  if (registrationPromise) return registrationPromise;
  // Inside the packaged tablet app the shell is already on disk, so a service worker can only add a
  // second caching layer in front of it; the WebView does not run one reliably anyway.
  if (isNativeShell()) {
    registrationPromise = Promise.resolve(null);
    return registrationPromise;
  }
  registrationPromise = import('virtual:pwa-register')
    .then(({ registerSW }) =>
      registerSW({
        immediate: true,
        onRegisteredSW(_url, registration) {
          shellRegistration = registration || null;
          notify();
        },
        onUpdatedSW(_response, registration) {
          shellRegistration = registration || shellRegistration;
          notifyShellUpdated();
        },
      })
    )
    .catch(() => null);
  return registrationPromise;
}

function isNativeShell() {
  return typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.());
}

function notifyShellUpdated() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('yas-shell-updated'));
}

export function getShellRegistration() {
  return shellRegistration;
}

export function serviceWorkerSupported() {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

export async function readShellStatus() {
  const base = {
    secureContext: typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false,
    serviceWorkerApi: serviceWorkerSupported(),
    controlledByServiceWorker: false,
    registrationActive: false,
    registrationWaiting: false,
    precache: { found: false, cacheName: null, entries: 0, sample: [] },
    cacheApi: typeof caches !== 'undefined',
  };

  if (serviceWorkerSupported()) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      shellRegistration = registration || shellRegistration;
      base.controlledByServiceWorker = Boolean(navigator.serviceWorker.controller);
      base.registrationActive = Boolean(registration?.active);
      base.registrationWaiting = Boolean(registration?.waiting);
    } catch {
      /* getRegistration can reject when the origin is not trusted */
    }
  }

  if (base.cacheApi) {
    try {
      const names = await caches.keys();
      const precacheName = names.find((name) => name.includes('precache')) || null;
      if (precacheName) {
        const cache = await caches.open(precacheName);
        const keys = await cache.keys();
        base.precache = {
          found: true,
          cacheName: precacheName,
          entries: keys.length,
          sample: keys.slice(0, 6).map((request) => new URL(request.url).pathname),
        };
      }
    } catch {
      /* cache inventory is best-effort */
    }
  }

  return base;
}

export async function readStorageEstimate() {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const estimate = await navigator.storage.estimate();
    return { quota: estimate.quota ?? null, usage: estimate.usage ?? null };
  } catch {
    return null;
  }
}

export async function readPersistenceStatus() {
  if (typeof navigator === 'undefined' || !navigator.storage?.persisted) return null;
  try {
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}

export async function requestPersistence() {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return { supported: false };
  try {
    return { supported: true, granted: Boolean(await navigator.storage.persist()) };
  } catch {
    return { supported: true, granted: false, error: true };
  }
}

export function reloadShell() {
  if (typeof window === 'undefined') return;
  window.location.reload();
}

export function shellNotified() {
  return notified;
}
