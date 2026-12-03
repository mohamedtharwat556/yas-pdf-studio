import { memo, useCallback, useMemo, useState } from 'react';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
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

// What a teacher or an installer needs to see first: the device, its screen, its touch input and its
// storage. The browser's identity strings and the offline shell's internals are for whoever supports the
// install, so they are folded away under "technical details" instead of filling the page.
const MAIN_GROUPS = ['diag.group.device', 'diag.group.display', 'diag.group.input', 'diag.group.storage'];

function GroupRows({ group, t }) {
  return (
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
  );
}

function DiagnosticsScreen() {
  const { t, locale } = useApp();
  const { report, loading, error, rerun } = useDiagnostics();
  const [copied, setCopied] = useState(null);

  const totals = useMemo(() => (report ? countByStatus(report) : null), [report]);
  // The shareable report keeps English headings so two boards can be compared line by line; it is only
  // produced on demand now, for the copy and download buttons, never printed on the page.
  const summary = useMemo(() => (report ? buildRawSummary(report, dictionary[DEFAULT_LANGUAGE]) : ''), [report]);
  const mainGroups = report ? report.groups.filter((group) => MAIN_GROUPS.includes(group.key)) : [];
  const technicalGroups = report ? report.groups.filter((group) => !MAIN_GROUPS.includes(group.key)) : [];

  const copy = useCallback(async () => {
    const ok = await copyText(summary);
    setCopied(ok ? 'ok' : 'failed');
    if (ok) setTimeout(() => setCopied(null), 4000);
  }, [summary]);

  // Written to a file so it can be sent without the clipboard, which some board browsers refuse.
  const download = useCallback(() => {
    if (!summary) return;
    try {
      const stamp = new Date(report?.generatedAt || Date.now()).toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const url = URL.createObjectURL(new Blob([summary], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `yas-device-report-${stamp}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setCopied('failed');
    }
  }, [summary, report]);

  const ready = totals && totals.unsupported === 0;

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
            <Button variant="outline" icon="touch" href="#pointer-test">
              {t('diag.cta.pad')}
            </Button>
          </div>
        </div>
      </header>

      {report ? (
        <section className={`card diag-verdict${ready ? ' diag-verdict--ok' : ' diag-verdict--bad'}`}>
          <div className="diag-verdict__head">
            <span className="diag-verdict__icon" aria-hidden="true">
              <Icon name={ready ? 'check' : 'alert'} size={30} />
            </span>
            <div className="stack">
              <h2>{ready ? t('diag.verdict.ok') : t('diag.verdict.bad', { n: totals.unsupported })}</h2>
              <p>{ready ? t('diag.verdict.okBody') : t('diag.verdict.badBody')}</p>
            </div>
          </div>
          <div className="row">
            <StatusPill status={STATUS.SUPPORTED} label={`${t('status.supported')}: ${totals.supported}`} />
            {totals.unsupported ? (
              <StatusPill status={STATUS.UNSUPPORTED} label={`${t('status.unsupported')}: ${totals.unsupported}`} />
            ) : null}
            <StatusPill status={STATUS.NEEDS_TESTING} label={`${t('status.needsTesting')}: ${totals.needsTesting}`} />
            <StatusPill status={STATUS.UNKNOWN} label={`${t('status.unknown')}: ${totals.unknown}`} />
            <span className="card__meta">{formatDateTime(report.generatedAt, locale)}</span>
          </div>
          <div className="row">
            <Button variant="outline" icon="copy" onClick={copy}>
              {copied === 'ok' ? t('common.copied') : t('diag.report.copy')}
            </Button>
            <Button variant="ghost" icon="download" onClick={download}>
              {t('diag.raw.download')}
            </Button>
          </div>
        </section>
      ) : null}

      {report?.failures?.length ? (
        <Notice tone="warn" icon="alert" title={t('diag.error')}>
          {report.failures.join(' · ')}
        </Notice>
      ) : null}
      {copied === 'failed' ? <Notice tone="error">{t('common.copyFailed')}</Notice> : null}
      {error ? (
        <Notice tone="error" title={t('diag.error')}>
          {error}
        </Notice>
      ) : null}
      {loading && !report ? <p>{t('common.running')}</p> : null}

      {mainGroups.map((group) => (
        <section className="diag-group" key={group.key}>
          <h2>{t(group.key)}</h2>
          <GroupRows group={group} t={t} />
        </section>
      ))}

      <Notice tone="info" icon="touch" title={t('diag.banner.title')}>
        {t('diag.banner.body')}
      </Notice>

      <TouchTestPad />

      {technicalGroups.length ? (
        <details className="diag-tech">
          <summary>{t('diag.tech.title')}</summary>
          <p className="field__hint">{t('diag.tech.body')}</p>
          {technicalGroups.map((group) => (
            <section className="diag-group" key={group.key}>
              <h2>{t(group.key)}</h2>
              <GroupRows group={group} t={t} />
            </section>
          ))}
        </details>
      ) : null}
    </div>
  );
}

export default memo(DiagnosticsScreen);
