import { STATUS } from '../../services/diagnostics/status';

const VARIANTS = {
  [STATUS.SUPPORTED]: 'pill--supported',
  [STATUS.UNSUPPORTED]: 'pill--unsupported',
  [STATUS.UNKNOWN]: 'pill--unknown',
  [STATUS.NEEDS_TESTING]: 'pill--attention',
};

export default function StatusPill({ status, label }) {
  return (
    <span className={`pill ${VARIANTS[status] || 'pill--unknown'}`}>
      <span className="pill__dot" aria-hidden="true" />
      {label}
    </span>
  );
}
