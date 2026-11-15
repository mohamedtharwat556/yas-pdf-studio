export const STATUS = {
  SUPPORTED: 'supported',
  UNSUPPORTED: 'unsupported',
  UNKNOWN: 'unknown',
  NEEDS_TESTING: 'needsTesting',
};

export function item(id, labelKey, status, value, note = null) {
  return { id, labelKey, status, value, note };
}

export function booleanStatus(condition) {
  return condition ? STATUS.SUPPORTED : STATUS.UNSUPPORTED;
}
