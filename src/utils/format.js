const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function formatBytes(value, locale = 'en') {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value === 0) return '0 B';
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), BYTE_UNITS.length - 1);
  const scaled = value / 1024 ** exponent;
  const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(scaled);
  return `${formatted} ${BYTE_UNITS[exponent]}`;
}

export function formatNumber(value, locale = 'en') {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(locale).format(value);
}

export function formatDateTime(epochMs, locale = 'en') {
  if (!Number.isFinite(epochMs)) return '—';
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toISOString();
  }
}

export function formatRatio(value, locale = 'en', digits = 2) {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
}

export function joinParts(parts, separator = ' · ') {
  return parts.filter((part) => part !== null && part !== undefined && part !== '').join(separator);
}

export const NOT_AVAILABLE = '—';
