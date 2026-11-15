import { STATUS } from '../services/diagnostics/status';

const LABEL_KEYS = {
  [STATUS.SUPPORTED]: 'status.supported',
  [STATUS.UNSUPPORTED]: 'status.unsupported',
  [STATUS.UNKNOWN]: 'status.unknown',
  [STATUS.NEEDS_TESTING]: 'status.needsTesting',
};

export function statusLabel(t, status) {
  return t(LABEL_KEYS[status] || LABEL_KEYS[STATUS.UNKNOWN]);
}

export default statusLabel;
