import { getInstallState } from './installPrompt';
import { STATUS } from '../diagnostics/status';

export function hasManifestLink() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('link[rel="manifest"]'));
}

// Chrome decides installability internally; this reports the signals the page can actually observe.
export function getInstallStatusSnapshot() {
  const state = getInstallState();
  const secure = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;
  const manifest = hasManifestLink();

  if (state.reason === 'already-installed') {
    return { status: STATUS.SUPPORTED, detail: 'running installed, install prompt not applicable', hint: null, canPrompt: false };
  }
  if (state.canPrompt) {
    return { status: STATUS.SUPPORTED, detail: 'browser offered the install prompt', hint: null, canPrompt: true };
  }
  if (!secure) {
    return { status: STATUS.UNSUPPORTED, detail: 'page is not a secure context (https or localhost required)', hint: null, canPrompt: false };
  }
  if (!manifest) {
    return { status: STATUS.UNSUPPORTED, detail: 'no link rel=manifest in the served document', hint: null, canPrompt: false };
  }
  if (state.reason === 'prompt-dismissed') {
    return { status: STATUS.NEEDS_TESTING, detail: 'install prompt was dismissed earlier in this session', hint: 'Relaunch the app or use the browser menu install entry.', canPrompt: false };
  }
  return {
    status: STATUS.NEEDS_TESTING,
    detail: 'manifest and secure context present, browser has not offered a prompt yet',
    hint: 'Chromium fires beforeinstallprompt after engagement criteria; verify on the target device.',
    canPrompt: false,
  };
}
