import { Capacitor, registerPlugin } from '@capacitor/core';
import { STORES, readOne, writeOne } from '../db/database.js';
import { verifyActivationWith, verifyShortCode } from './verify.js';

// Selling the studio: three days to try it on the real board, then one activation code per device.
//
// The code is an ECDSA signature over the device id, made with a private key only the seller holds
// (scripts/license-keygen.mjs). The app carries the public key and can check a code but never make one, so
// a code bought for one board does not open another, and nothing here needs the internet.
//
// The trial's start is written in three places — localStorage, IndexedDB and, on the desktop, a file beside
// the app's data — and the earliest one wins, so clearing one of them does not restart the trial. A clock
// that goes backwards (a board whose clock reset to an old date after a power cut) does not end the trial
// and does not extend it either: time keeps being counted from wherever the clock now stands.

export const TRIAL_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;
const ROLLBACK_SLACK = 2 * 60 * 60 * 1000;

const PUBLIC_KEY = {
  kty: 'EC',
  crv: 'P-256',
  x: 'zzdFeP1Hf58CT1cTARzTUJk9QeNAeujtiKIdVENwBGM',
  y: 'OedLio1ocwo6CfK5VN5dtjX-lMKzek90qOjDqAsiQwI',
};

const LOCAL_KEY = 'yas.license';
const DB_KEY = 'license.state';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(bytes, length) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < length) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

async function rawDeviceSource() {
  if (typeof window !== 'undefined' && window.yasDesktop?.getMachineId) {
    const id = await window.yasDesktop.getMachineId().catch(() => null);
    if (id) return `win:${id}`;
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const { Device } = await import('@capacitor/device');
      const { identifier } = await Device.getId();
      if (identifier) return `android:${identifier}`;
    } catch {
      // Falls through to the browser id below.
    }
  }
  try {
    let id = localStorage.getItem('yas.device');
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('yas.device', id);
    }
    return `web:${id}`;
  } catch {
    return 'web:unknown';
  }
}

let deviceIdPromise = null;

// Sixteen letters and digits in four groups: short enough to read out over the phone or send on WhatsApp,
// and the same every time the app starts on this device.
export function getDeviceId() {
  if (!deviceIdPromise) {
    deviceIdPromise = (async () => {
      const source = await rawDeviceSource();
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`yas-device|${source}`)));
      return base32(digest, 16).match(/.{4}/g).join('-');
    })();
  }
  return deviceIdPromise;
}

// The seller's universal code opens the studio on any device. Only its SHA-256 fingerprint ships in the
// app, so the words themselves cannot be read out of the installed files. Case and spaces do not matter.
const MASTER_FINGERPRINT = '18aebb4ba81daf616f4bfd612ee1946f9935ba222bb5f99a375c37c8a1d20984';

export async function isMasterCode(code) {
  const text = String(code || '').toLowerCase().replace(/\s+/g, '');
  if (!text || text.length > 64) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`yas-master|${text}`)));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex === MASTER_FINGERPRINT;
}

export async function verifyActivation(deviceId, code) {
  if (await isMasterCode(code)) return true;
  if (await verifyShortCode(deviceId, code)) return true;
  return verifyActivationWith(PUBLIC_KEY, deviceId, code);
}

// On Android the start day is also kept in shared storage (TrialMarkPlugin.java), which outlives
// uninstalling the app and clearing its data, so a reinstall does not start a fresh trial.
const TrialMark = registerPlugin('TrialMark');
const MARK_EPOCH = Date.UTC(2024, 0, 1);
let markDay;

function markTag(deviceId) {
  return deviceId.replace(/-/g, '').slice(0, 8);
}

async function readMark() {
  if (Capacitor.getPlatform() !== 'android') return null;
  if (markDay === undefined) {
    try {
      const { day } = await TrialMark.read({ tag: markTag(await getDeviceId()) });
      markDay = Number.isInteger(day) ? day : null;
    } catch {
      markDay = null;
    }
  }
  return markDay === null ? null : { firstRun: MARK_EPOCH + markDay * DAY };
}

async function writeMark(firstRun) {
  if (Capacitor.getPlatform() !== 'android' || markDay !== null) return;
  const day = Math.max(0, Math.floor((firstRun - MARK_EPOCH) / DAY));
  markDay = day;
  try {
    await TrialMark.write({ tag: markTag(await getDeviceId()), day });
  } catch {
    // The in-app copies still hold it.
  }
}

function readLocal() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY)) || null;
  } catch {
    return null;
  }
}

async function readStored() {
  const copies = [readLocal()];
  try {
    copies.push((await readOne(STORES.settings, DB_KEY))?.value || null);
  } catch {
    // IndexedDB unavailable: the other copies decide.
  }
  if (typeof window !== 'undefined' && window.yasDesktop?.readLicense) {
    copies.push(await window.yasDesktop.readLicense().catch(() => null));
  }
  copies.push(await readMark());
  const valid = copies.filter((copy) => copy && typeof copy === 'object');
  const firstRun = Math.min(...valid.map((copy) => Number(copy.firstRun)).filter((n) => n > 0), Infinity);
  const lastSeen = Math.max(0, ...valid.map((copy) => Number(copy.lastSeen) || 0));
  const used = Math.max(0, ...valid.map((copy) => Number(copy.used) || 0));
  // The clock reading of the last visit, which may be behind lastSeen if the clock went backwards.
  const clocks = valid.map((copy) => Number(copy.clock)).filter((n) => n > 0);
  const clock = clocks.length ? Math.max(...clocks) : lastSeen;
  const code = valid.map((copy) => copy.code).find((value) => typeof value === 'string' && value) || null;
  return { firstRun: Number.isFinite(firstRun) ? firstRun : null, lastSeen, clock, used, code };
}

async function writeStored(state) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
  } catch {
    // Private mode: the other copies still hold it.
  }
  try {
    await writeOne(STORES.settings, { key: DB_KEY, value: state });
  } catch {
    // Same.
  }
  if (typeof window !== 'undefined' && window.yasDesktop?.writeLicense) {
    await window.yasDesktop.writeLicense(state).catch(() => null);
  }
  await writeMark(state.firstRun);
}

// How much of the trial has been used, counted so a wrong clock can neither end it nor stretch it.
// `lastSeen` is the latest time ever read, `clock` the reading of the last visit and `used` the time counted
// so far. While the clock runs normally, time since the last visit counts. When it has gone backwards,
// nothing counts at the jump, and time keeps counting from the new reading; once it is set right again the
// jump forward up to the latest time ever seen is not counted twice. Calendar days since the first run are
// a floor whenever the clock is right, so leaving the studio closed does not pause the trial.
export function trialStep(stored, now) {
  const firstRun = stored.firstRun || now;
  const lastSeen = Math.max(stored.lastSeen || 0, 0);
  const clock = stored.clock || lastSeen || now;
  let used = stored.used || 0;
  const behind = clock < lastSeen - ROLLBACK_SLACK;
  if (now >= clock) {
    // Back from a wrong date to the right one: only time past the latest real reading is new.
    used += behind && now > lastSeen ? now - lastSeen : now - clock;
  }
  used = Math.max(used, now - firstRun);
  return { firstRun, lastSeen: Math.max(lastSeen, now), clock: now, used };
}

// The whole answer the app needs: licensed, still in the trial (and for how long), or locked.
export async function readLicense(now = Date.now()) {
  const deviceId = await getDeviceId();
  const stored = await readStored();
  const firstRun = stored.firstRun || now;
  const state = { ...trialStep({ ...stored, firstRun }, now), code: stored.code };
  await writeStored(state);

  if (stored.code && (await verifyActivation(deviceId, stored.code))) {
    return { state: 'licensed', deviceId, code: stored.code };
  }
  const msLeft = Math.max(0, TRIAL_DAYS * DAY - state.used);
  return {
    state: msLeft > 0 ? 'trial' : 'expired',
    deviceId,
    msLeft,
    daysLeft: Math.ceil(msLeft / DAY),
  };
}

export async function activate(code) {
  const deviceId = await getDeviceId();
  const clean = String(code || '').replace(/\s+/g, '');
  if (!(await verifyActivation(deviceId, clean))) return false;
  const stored = await readStored();
  await writeStored({ ...trialStep(stored, Date.now()), code: clean });
  return true;
}

export default { TRIAL_DAYS, getDeviceId, verifyActivation, readLicense, activate };
