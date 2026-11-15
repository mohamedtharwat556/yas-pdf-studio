import { memo, useCallback, useMemo, useState } from 'react';
import Button from '../../components/ui/Button';
import Notice from '../../components/ui/Notice';
import StatusPill from '../../components/ui/StatusPill';
import TouchTestPad from './TouchTestPad';
import { useApp } from '../../app/providers/SettingsProvider';
import useDiagnostics from '../../hooks/useDiagnostics';
import { buildRawSummary, copyText, countByStatus } from '../../services/diagnostics';
import { STATUS } from '../../services/diagnostics/status';
import { statusLabel } from '../../utils/statusLabel';
import { dictionary, DEFAULT_LANGUAGE } from '../../utils/i18n/dictionary';
import { formatDateTime } from '../../utils/format';

function DiagnosticsScreen() {
  const { t, locale } = useApp();
  const { report, loading, error, rerun } = useDiagnostics();
  const [copied, setCopied] = useState(null);

  const totals = useMemo(() => (report ? countByStatus(report) : null), [report]);
  const raw = useMemo(() => (report ? buildRawSummary(report, dictionary[DEFAULT_LANGUAGE]) : ''), [report]);

  const copy = useCallback(async () => {
    const ok = await copyText(raw);
    setCopied(ok ? 'ok' : 'failed');
    if (ok) setTimeout(() => setCopied(null), 4000);
  }, [raw]);

  return (
    <div className="screen">
      <header className="screen__head">
        <div className="screen__head-row">
          <div className="stack" style={{ flex: '1 1 360px' }}>
            <h1>{t('diag.title')}</h1>
            <p>{t('diag.body')}</p>
          </div>
          <div className="screen__actions">
            <Button variant="primary" icon="refresh" onClick={rerun} disabled={loading}>
              {t('common.retry')}
            </Button>
            <Button variant="outline" icon="download" onClick={copy} disabled={!report}>
              {copied === 'ok' ? t('common.copied') : t('common.copy')}
            </Button>
            <Button variant="ghost" icon="touch" href="#pointer-test">
              {t('diag.cta.pad')}
            </Button>
          </div>
        </div>

        {report ? (
          <div className="row">
            <StatusPill status={STATUS.SUPPORTED} label={`${t('status.supported')}: ${totals.supported}`} />
            <StatusPill status={STATUS.UNSUPPORTED} label={`${t('status.unsupported')}: ${totals.unsupported}`} />
            <StatusPill status={STATUS.UNKNOWN} label={`${t('status.unknown')}: ${totals.unknown}`} />
            <StatusPill status={STATUS.NEEDS_TESTING} label={`${t('status.needsTesting')}: ${totals.needsTesting}`} />
            <span className="card__meta">{formatDateTime(report.generatedAt, locale)}</span>
          </div>
        ) : null}
      </header>

      <Notice tone="warn" icon="alert" title={t('diag.banner.title')}>
        {t('diag.banner.body')}
      </Notice>

      {report?.failures?.length ? (
        <Notice tone="warn" icon="alert" title={t('diag.error')}>
          {report.failures.join(' · ')}
        </Notice>
      ) : null}

      {copied === 'failed' ? <Notice tone="error">{t('common.copyFailed')}</Notice> : null}
      {error ? <Notice tone="error" title={t('diag.error')}>{error}</Notice> : null}
      {loading && !report ? <p>{t('common.running')}</p> : null}

      {report
        ? report.groups.map((group) => (
            <section className="diag-group" key={group.key}>
              <h2>{t(group.key)}</h2>
              <div className="diag-rows">
                {group.items.map((row) => (
                  <div className="diag-row" key={row.id}>
                    <span className="diag-row__label">{t(row.labelKey)}</span>
                    <span className="diag-row__value">
                      <span className="diag-row__data">{row.value}</span>
                      {row.note ? <span className="diag-row__note">{row.note}</span> : null}
                    </span>
                    <StatusPill status={row.status} label={statusLabel(t, row.status)} />
                  </div>
                ))}
              </div>
            </section>
          ))
        : null}

      <TouchTestPad />

      <section className="card diag-raw">
        <div className="card__title">
          <div className="stack">
            <h2>{t('diag.raw.title')}</h2>
            <p>{t('diag.raw.body')}</p>
          </div>
        </div>
        <code>{raw || '—'}</code>
      </section>
    </div>
  );
}

export default memo(DiagnosticsScreen);
