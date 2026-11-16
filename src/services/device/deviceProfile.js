// What machine this studio is running on.
//
// The depth of the answer depends on the shell. The packaged desktop application talks to the Electron main
// process, which can read the real operating-system name, the exact build, the processor, the physical
// memory and the free space of the drive the library lives on. The Android build talks to the Capacitor
// bridge, which knows the tablet by name, its Android release, the SDK level and the true free space of the
// data volume. A browser tab is walled off from all of that: Chromium grants it a Client Hint naming the OS
// family and a storage quota for this origin, and nothing more. Nothing here is guessed — a value the
// current shell cannot read is reported as unread together with the reason, so a report from a classroom
// board never claims more than the board gave.
import { Capacitor } from '@capacitor/core';
import { readHighEntropyEnvironment } from '../../utils/platform';
import { formatBytes } from '../../utils/format';

// Chromium reports the Windows release in `platformVersion` on a scale of its own: the whole Windows 10
// line stays on 10.x, while Windows 11 starts at 13.0.0. That major number is the only honest way to tell
// the two apart from inside a page, which is why the exact build needs the desktop application.
const WINDOWS_11_PLATFORM_MAJOR = 13;
const WINDOWS_11_BUILD = 22000;

function cleanVersion(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^\d+(\.\d+)*$/.test(trimmed) ? trimmed : null;
}

function familyFromUserAgent(userAgent) {
  const ua = typeof userAgent === 'string' ? userAgent : '';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
  if (/CrOS/i.test(ua)) return 'Chrome OS';
  if (/Linux/i.test(ua)) return 'Linux';
  return null;
}

function desktopFamily(platform) {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return platform || null;
}

// The build number is the only value that separates Windows 10 from Windows 11: both report the kernel as
// "10.0", and the split happens at 22000. Everything below that line is Windows 10, everything above is 11.
export function windowsReleaseFromBuild(build) {
  if (!Number.isFinite(build)) return null;
  return build >= WINDOWS_11_BUILD ? 'Windows 11' : 'Windows 10';
}

export function describeOperatingSystem({ platform = null, platformVersion = null, userAgent = '' } = {}) {
  const family = platform || familyFromUserAgent(userAgent);
  const version = cleanVersion(platformVersion);
  if (!family) return { family: null, name: null, version, build: null };
  if (family === 'Windows') {
    const major = version ? Number(version.split('.')[0]) : Number.NaN;
    const name = Number.isFinite(major) && major > 0
      ? major >= WINDOWS_11_PLATFORM_MAJOR ? 'Windows 11' : 'Windows 10'
      : null;
    return { family, name, version, build: null };
  }
  return { family, name: version ? `${family} ${version}` : family, version, build: null };
}

function fromDesktop(raw) {
  const family = desktopFamily(raw.platform);
  const release = cleanVersion(raw.release);
  // Only Windows carries a build in the third component of its release; Darwin and Linux version strings
  // have a different meaning, so they are reported as read and never turned into a Windows verdict.
  const build = family === 'Windows' && release ? Number(release.split('.')[2]) : Number.NaN;
  const buildNumber = Number.isFinite(build) ? build : null;
  return {
    source: 'desktop',
    os: {
      family,
      name: family === 'Windows' ? windowsReleaseFromBuild(buildNumber) : family,
      edition: raw.version || null,
      version: release,
      build: buildNumber,
    },
    arch: raw.arch || null,
    cpu: { model: raw.cpuModel || null, threads: Number.isFinite(raw.threads) ? raw.threads : null },
    memory: {
      total: Number.isFinite(raw.memory?.total) ? raw.memory.total : null,
      free: Number.isFinite(raw.memory?.free) ? raw.memory.free : null,
      hint: null,
    },
    disk: raw.disk && Number.isFinite(raw.disk.free)
      ? { total: raw.disk.total ?? null, free: raw.disk.free, path: raw.disk.path || null }
      : null,
    runtime: raw.runtime || null,
    hostname: raw.hostname || null,
  };
}

async function fromBrowser() {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  // Client Hints are the only operating-system reading a page is granted, and only Chromium grants them.
  const values = (await readHighEntropyEnvironment()).values || {};
  const described = describeOperatingSystem({
    platform: values.platform || null,
    platformVersion: values.platformVersion || null,
    userAgent: nav.userAgent || '',
  });
  return {
    source: 'browser',
    os: { family: described.family, name: described.name, edition: null, version: described.version, build: null },
    arch: values.architecture || null,
    cpu: { model: null, threads: Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : null },
    memory: { total: null, free: null, hint: Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : null },
    disk: null,
    runtime: null,
    hostname: null,
  };
}

const NATIVE_OS_FAMILY = { android: 'Android', ios: 'iOS', windows: 'Windows', mac: 'macOS' };

// The Capacitor bridge is the only reader a page cannot imitate: the Android release, the SDK level and the
// free space of the data volume are all outside the WebView's reach. `realDisk*` is preferred over the
// deprecated `disk*` pair, which on Android answers for the read-only system partition instead.
function fromNative(info = {}, hints = {}) {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  const family = NATIVE_OS_FAMILY[info.operatingSystem] || null;
  const version = cleanVersion(info.osVersion);
  const api = Number.isFinite(info.androidSDKVersion) ? info.androidSDKVersion : null;
  const name = family ? (version ? `${family} ${version}` : family) : null;
  const model = [info.manufacturer, info.model].filter(Boolean).join(' ');
  const free = Number.isFinite(info.realDiskFree) ? info.realDiskFree : Number.isFinite(info.diskFree) ? info.diskFree : null;
  const total = Number.isFinite(info.realDiskTotal)
    ? info.realDiskTotal
    : Number.isFinite(info.diskTotal)
      ? info.diskTotal
      : null;
  return {
    source: 'native',
    os: { family, name, edition: info.name || model || null, version, build: null, api },
    arch: hints.architecture || null,
    cpu: { model: null, threads: Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : null },
    memory: {
      total: null,
      free: null,
      used: Number.isFinite(info.memUsed) ? info.memUsed : null,
      hint: Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : null,
    },
    disk: free === null ? null : { total, free, path: null },
    runtime: info.webViewVersion ? { webview: info.webViewVersion } : null,
    hostname: null,
  };
}

async function fromNativeShell() {
  const hints = (await readHighEntropyEnvironment()).values || {};
  const { Device } = await import('@capacitor/device');
  return fromNative(await Device.getInfo(), hints);
}

export async function readDeviceProfile() {
  const bridge = typeof window !== 'undefined' ? window.yasDesktop : null;
  if (bridge && typeof bridge.getSystemInfo === 'function') {
    try {
      const raw = await bridge.getSystemInfo();
      if (raw) return fromDesktop(raw);
    } catch {
      /* The bridge exists but refused the call; the next reader is still worth trying. */
    }
  }
  if (isNativeShell()) {
    try {
      return await fromNativeShell();
    } catch {
      /* The native bridge refused the call; the page reading is still worth reporting. */
    }
  }
  return fromBrowser();
}

export function isNativeShell() {
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isDesktopShell() {
  return typeof window !== 'undefined' && typeof window.yasDesktop?.getSystemInfo === 'function';
}

export function isBrowserShell() {
  return typeof window !== 'undefined' && !isDesktopShell();
}

// One wording for the diagnostics rows and the settings card, so a teacher reading both screens sees the
// same sentence about the same machine.
export function deviceSummary(profile = {}, locale = 'en') {
  const os = profile.os || {};
  const cpu = profile.cpu || {};
  const memory = profile.memory || {};
  const disk = profile.disk;
  const native = profile.source === 'native';
  // The desktop and the Android shells both read the machine itself; only a browser tab is reduced to hints.
  const measured = profile.source === 'desktop' || native;
  const osValue = [os.edition || os.name || os.family, os.version ? `(${os.version})` : null].filter(Boolean).join(' ') || null;
  const osNote = measured
    ? os.build
      ? `Build ${os.build}${os.name ? ` · ${os.name}` : ''}`
      : native && os.api
        ? `${os.name || 'Android'} · API level ${os.api}`
        : null
    : os.family
      ? 'The browser reports the operating system family only; the exact build needs the desktop application.'
      : null;

  return {
    os: osValue,
    osNote,
    cpu: cpu.model
      ? `${cpu.model}${cpu.threads ? ` · ${cpu.threads} threads` : ''}`
      : cpu.threads
        ? `${cpu.threads} logical processors`
        : null,
    memory: memory.total
      ? `${formatBytes(memory.free, locale)} free of ${formatBytes(memory.total, locale)}`
      : memory.used
        ? `${formatBytes(memory.used, locale)} held by this application; Android keeps the tablet total to itself`
        : memory.hint
          ? `${memory.hint} GB device memory hint reported by the browser`
          : null,
    disk: disk && Number.isFinite(disk.free) ? `${formatBytes(disk.free, locale)} free of ${formatBytes(disk.total, locale)}` : null,
    diskPath: disk?.path || null,
    runtime: profile.runtime
      ? profile.runtime.webview
        ? `Android WebView ${profile.runtime.webview}`
        : `Electron ${profile.runtime.electron || '—'} · Chromium ${profile.runtime.chrome || '—'} · Node ${profile.runtime.node || '—'}`
      : null,
    source: profile.source === 'desktop' ? 'desktop' : native ? 'native' : 'browser',
  };
}
