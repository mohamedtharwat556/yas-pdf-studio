import { memo } from 'react';
import Button from '../../components/ui/Button';
import StatusPill from '../../components/ui/StatusPill';
import usePointerTrace from '../../hooks/usePointerTrace';
import { useApp } from '../../app/providers/SettingsProvider';
import { STATUS } from '../../services/diagnostics/status';
import { formatNumber, formatRatio } from '../../utils/format';

function Readout({ label, value }) {
  return (
    <div className="card card--stat" style={{ padding: 'var(--space-3) var(--space-4)' }}>
      <span className="ws__pageind-label">{label}</span>
      <span className="stat__value" style={{ fontSize: '1.2rem' }}>
        {value}
      </span>
    </div>
  );
}

function TouchTestPad() {
  const { t, locale } = useApp();
  const trace = usePointerTrace();
  const { stats } = trace;

  const pressure =
    stats.pressureMin === null || stats.pressureMax === null
      ? '—'
      : `${formatRatio(stats.pressureMin, locale, 2)} – ${formatRatio(stats.pressureMax, locale, 2)}`;

  return (
    <section className="card" id="pointer-test">
      <div className="card__title">
        <div className="stack" style={{ flex: '1 1 auto' }}>
          <h2>{t('diag.pad.title')}</h2>
          <p>{t('diag.pad.body')}</p>
        </div>
        <Button variant="outline" icon="trash" onClick={trace.clear}>
          {t('diag.pad.clear')}
        </Button>
      </div>

      <div className="touchpad">
        <canvas ref={trace.canvasRef} className="touchpad__canvas" {...trace.handlers} />
        {!trace.hasOutput ? <span className="touchpad__hint">{t('diag.pad.hint')}</span> : null}
      </div>

      <div className="row">
        <StatusPill
          status={trace.hasOutput ? STATUS.SUPPORTED : STATUS.NEEDS_TESTING}
          label={trace.hasOutput ? t('diag.pad.pass') : t('diag.pad.fail')}
        />
      </div>

      <div className="touchpad__readout">
        <Readout label={t('diag.pad.pointers')} value={formatNumber(stats.active, locale)} />
        <Readout label={t('diag.pad.maxConcurrent')} value={formatNumber(stats.maxConcurrent, locale)} />
        <Readout label={t('diag.pad.samples')} value={`${formatNumber(stats.samples, locale)}${stats.coalescedSamples ? ` (+${formatNumber(stats.coalescedSamples, locale)} coalesced)` : ''}`} />
        <Readout label={t('diag.pad.types')} value={stats.types.length ? stats.types.join(', ') : '—'} />
        <Readout label={t('diag.pad.pressure')} value={pressure} />
        <Readout label={t('diag.pad.events')} value={stats.events.length ? stats.events.join(', ') : '—'} />
        <Readout label={t('diag.pad.coarse')} value={stats.coarseSeen ? t('common.yes') : t('common.unknown')} />
        <Readout label={t('diag.pad.touchEvents')} value={formatNumber(stats.touchEvents, locale)} />
      </div>
    </section>
  );
}

export default memo(TouchTestPad);
