export function readLowLevelEnvironment() {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  return {
    userAgent: nav.userAgent || null,
    vendor: nav.vendor || null,
    legacyPlatform: nav.platform || null,
    languages: Array.isArray(nav.languages) && nav.languages.length ? nav.languages : [nav.language].filter(Boolean),
    cookieEnabled: typeof nav.cookieEnabled === 'boolean' ? nav.cookieEnabled : null,
    hardwareConcurrency: Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : null,
    deviceMemory: Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : null,
    timezone: safeTimezone(),
    uaData: nav.userAgentData && typeof nav.userAgentData === 'object' ? nav.userAgentData : null,
  };
}

function safeTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

// High-entropy Client Hints are only granted by Chromium-based browsers; absence is reported as unknown, never guessed.
export async function readHighEntropyEnvironment() {
  const data = typeof navigator !== 'undefined' ? navigator.userAgentData : null;
  if (!data || typeof data.getHighEntropyValues !== 'function') {
    return { available: false, values: null };
  }
  try {
    const values = await data.getHighEntropyValues([
      'platform',
      'platformVersion',
      'architecture',
      'bitness',
      'model',
      'uaFullVersion',
      'fullVersionList',
      'wow64',
    ]);
    return { available: true, values: values || null };
  } catch {
    return { available: false, values: null, error: true };
  }
}

export function readBrowserBrands() {
  const data = typeof navigator !== 'undefined' ? navigator.userAgentData : null;
  if (!data || !Array.isArray(data.brands)) return null;
  return data.brands.map((brand) => `${brand.brand} ${brand.version}`).join(', ');
}

export function isStandaloneDisplay() {
  if (typeof window === 'undefined') return false;
  const nav = navigator || {};
  const media = typeof window.matchMedia === 'function' ? window.matchMedia : null;
  return Boolean(
    nav.standalone === true ||
      (media && media('(display-mode: standalone)').matches) ||
      (media && media('(display-mode: fullscreen)').matches) ||
      (media && media('(display-mode: window-controls-overlay)').matches)
  );
}
