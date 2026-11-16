import {
  applyHighEntropy,
  buildGroup,
  collectAppShell,
  collectDevice,
  collectDisplay,
  collectEnvironment,
  collectInput,
  collectStorage,
  measureRefreshRate,
} from './detectors';
import { readDeviceProfile } from '../device/deviceProfile';
import { STATUS } from './status';

export async function runDiagnostics() {
  const failures = [];
  const TASK_TIMEOUT_MS = 6000;
  // A single unsupported or stalled API must not blank the whole report on classroom hardware.
  const safe = (label, task, fallback) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out after ${TASK_TIMEOUT_MS}ms`)), TASK_TIMEOUT_MS);
      Promise.resolve()
        .then(task)
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        }, (reason) => {
          clearTimeout(timer);
          reject(reason);
        });
    }).catch((reason) => {
      failures.push(`${label}: ${reason?.message || reason}`);
      return fallback;
    });

  const environment = collectEnvironment();
  const display = safe('display', collectDisplay, []);
  const input = safe('input', collectInput, []);

  const [profile, highEntropy, storage, appShell, refreshRate] = await Promise.all([
    safe('device', readDeviceProfile, null),
    safe('client-hints', () => applyHighEntropy(environment), environment),
    safe('storage', collectStorage, []),
    safe('app-shell', collectAppShell, []),
    safe('refresh', measureRefreshRate, null),
  ]);

  const displayRows = await display;
  const refreshRow = displayRows.find((row) => row.id === 'refresh');
  if (refreshRow) {
    refreshRow.status = refreshRate ? STATUS.SUPPORTED : STATUS.UNKNOWN;
    refreshRow.value = refreshRate ? `${refreshRate} fps measured in this browser` : 'could not sample frames';
  }

  return {
    generatedAt: Date.now(),
    refreshRate,
    failures,
    profile,
    groups: [
      buildGroup('diag.group.device', collectDevice(profile || {})),
      buildGroup('diag.group.environment', environment.items),
      buildGroup('diag.group.display', displayRows),
      buildGroup('diag.group.input', await input),
      buildGroup('diag.group.storage', storage),
      buildGroup('diag.group.app', appShell),
    ],
  };
}

export function countByStatus(report) {
  const totals = { supported: 0, unsupported: 0, unknown: 0, needsTesting: 0 };
  for (const group of report.groups) {
    for (const row of group.items) {
      if (totals[row.status] !== undefined) totals[row.status] += 1;
    }
  }
  return totals;
}

// English labels keep device reports comparable across classrooms regardless of the operator's UI language.
export function buildRawSummary(report, labels = {}) {
  const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'unknown';
  const totals = countByStatus(report);
  const findRow = (groupKey, id) =>
    report.groups.find((group) => group.key === groupKey)?.items.find((row) => row.id === id);
  // One line a rollout ticket can be triaged from without reading the whole dump: the machine, then the
  // counts. A row the shell could not read is left out rather than written as a blank that looks broken.
  const device = ['deviceOs', 'deviceCpu', 'deviceMemory', 'deviceDisk']
    .map((id) => findRow('diag.group.device', id))
    .filter((row) => row && row.status === STATUS.SUPPORTED)
    .map((row) => `${labels[row.labelKey] || row.labelKey}=${row.value}`)
    .join(' | ');

  const lines = [
    'YAS PDF Studio — device report',
    `Version: v${appVersion}`,
    `Generated: ${new Date(report.generatedAt).toISOString()}`,
  ];
  if (device) lines.push(`Device: ${device}`);
  lines.push(
    `Checks: ${totals.supported} supported · ${totals.unsupported} not supported · ${totals.unknown} unknown · ${totals.needsTesting} needs testing`,
  );

  for (const group of report.groups) {
    lines.push('', `[${labels[group.key] || group.key}]`);
    for (const row of group.items) {
      lines.push(`- ${labels[row.labelKey] || row.labelKey}: ${row.value} (${row.status})${row.note ? ` — ${row.note}` : ''}`);
    }
  }
  if (report.failures?.length) {
    lines.push('', '[collector failures]');
    for (const failure of report.failures) lines.push(`- ${failure}`);
  }
  return lines.join('\n');
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the execCommand path */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
