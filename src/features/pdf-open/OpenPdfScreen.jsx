import { memo, useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import Notice from '../../components/ui/Notice';
import StatusPill from '../../components/ui/StatusPill';
import { useApp } from '../../app/providers/SettingsProvider';
import useLibraryStats from '../../hooks/useLibraryStats';
import { findByFingerprint, updateDocumentMeta } from '../../services/db/documents';
import { PDF_ACCEPT, classifyImportFailure, inspectPdfBlob, metaFromInspection, storePdfFile, validatePdfFile } from '../../services/files/pdfFiles';
import { STATUS } from '../../services/diagnostics/status';
import { formatBytes, formatDateTime } from '../../utils/format';

function InfoRow({ label, value }) {
  if (!value) return null;
  return (
    <div className="open__info-row">
      <span className="open__info-label">{label}</span>
      <span className="open__info-value">{value}</span>
    </div>
  );
}

function OpenPdfScreen() {
  const { t, locale, tn } = useApp();
  const navigate = useNavigate();
  const library = useLibraryStats();
  const fileInputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [added, setAdded] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFile = useCallback(
    async (file) => {
      if (!file) return;
      setBusy(true);
      setError(null);
      setAdded(null);
      try {
        // Header validation runs before the parser so a non-PDF byte stream reports "not a PDF"
        // instead of the parser's generic "damaged file" message.
        await validatePdfFile(file);
        const inspection = await inspectPdfBlob(file);
        // The same PDF picked again already has a stored copy, so only its metadata is refreshed.
        const existing = await findByFingerprint(inspection.fingerprint).catch(() => null);
        const record = existing || (await storePdfFile(file));
        const patched = await updateDocumentMeta(record.id, metaFromInspection(inspection)).catch(() => record);
        setAdded({ ...record, ...(patched || {}), inspection, duplicated: Boolean(existing) });
        await library.refresh();
      } catch (reason) {
        const kind = classifyImportFailure(reason);
        setError({ kind, detail: reason?.message || '' });
      } finally {
        setBusy(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    },
    [library]
  );

  const info = added?.inspection || null;
  const messages = {
    notPdf: { title: t('open.error.notPdf'), tone: 'warn' },
    corrupt: { title: t('open.error.corrupt'), tone: 'error' },
    unsupported: { title: t('open.error.unsupported'), tone: 'error' },
    storage: { title: t('open.error.storage'), tone: 'error' },
  };

  return (
    <div className="screen screen--narrow">
      <header className="screen__head">
        <h1>{t('open.title')}</h1>
        <p>{t('open.body')}</p>
      </header>

      {library.error ? (
        <Notice tone="error" title={t('open.error.storage')}>
          {library.error}
        </Notice>
      ) : null}

      {/* A label, not role="button": the file input inside is a real focusable control, and an
          interactive child is invalid inside a button. The label still makes the whole zone open
          the picker, and keyboard users reach the input itself. */}
      <label
        className={`dropzone ${dragOver ? 'dropzone--over' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={async (event) => {
          event.preventDefault();
          setDragOver(false);
          await handleFile(event.dataTransfer?.files?.[0]);
        }}
      >
        <Icon name="filePlus" size={44} />
        <span className="tile__title">{dragOver ? t('open.drop.prompt') : t('open.drop.pick')}</span>
        <span className="tile__desc">{t('open.drop.hint')}</span>
        <span className="open__file-field">
          <span className="field__label">{t('open.file.label')}</span>
          <input
            ref={fileInputRef}
            id="pdf-file-input"
            className="open__file-input"
            type="file"
            accept={PDF_ACCEPT}
            disabled={busy}
            onChange={(event) => handleFile(event.target.files?.[0])}
          />
        </span>
      </label>

      {busy ? (
        <p className="card__meta" aria-busy="true">
          {t('open.checking')}
        </p>
      ) : null}

      {error ? (
        <Notice tone={messages[error.kind]?.tone || 'error'} title={messages[error.kind]?.title || t('open.error.storage')}>
          {error.detail ? <span className="pdf__error-detail">{error.detail}</span> : null}
        </Notice>
      ) : null}

      {added ? (
        <section className="card" aria-live="polite">
          <div className="card__title">
            <span className="card__icon">
              <Icon name="check" size={22} />
            </span>
            <div className="stack" style={{ gap: 2, minWidth: 0 }}>
              <h2>{t('open.saved.title')}</h2>
              <span className="card__meta">{added.name}</span>
            </div>
          </div>

          <div className="row">
            <StatusPill status={STATUS.SUPPORTED} label={t('diag.storage.blob')} />
            {info?.numPages ? <StatusPill status={STATUS.SUPPORTED} label={`${t('ws.page.label')} ${tn(info.numPages)}`} /> : null}
            {info?.requiresPassword ? <StatusPill status={STATUS.NEEDS_TESTING} label={t('pdf.info.encrypted')} /> : null}
            <span className="card__meta">
              {formatBytes(added.sizeBytes, locale)} · {added.mimeType} · {formatDateTime(added.addedAt, locale)}
            </span>
          </div>

          <div className="open__info">
            <InfoRow label={t('open.info.pages')} value={info?.requiresPassword ? t('pdf.password.title') : info?.numPages ? tn(info.numPages) : null} />
            <InfoRow label={t('open.info.title')} value={info?.title} />
            <InfoRow label={t('open.info.author')} value={info?.author} />
            <InfoRow label={t('open.info.creator')} value={info?.creator} />
            <InfoRow label={t('open.info.producer')} value={info?.producer} />
            <InfoRow label={t('open.info.fingerprint')} value={info?.fingerprint} />
          </div>

          <p>
            {added.duplicated
              ? t('open.saved.duplicate')
              : info?.requiresPassword
                ? t('open.saved.password')
                : t('open.saved.body')}
          </p>

          <div className="screen__actions">
            <Button variant="primary" icon="pen" onClick={() => navigate(`/workspace/${added.id}`)}>
              {t('open.action.workspace')}
            </Button>
            <Button variant="outline" icon="clock" to="/recent">
              {t('open.action.recent')}
            </Button>
          </div>
        </section>
      ) : null}

      <section className="card">
        <div className="card__title">
          <span className="card__icon">
            <Icon name="database" size={22} />
          </span>
          <h2>{t('open.library')}</h2>
        </div>
        <span className="stat__value">{library.loading ? '…' : formatBytes(library.bytes, locale)}</span>
        <span className="card__meta">
          {t('recent.count')}: {library.error ? '—' : library.count}
        </span>
      </section>
    </div>
  );
}

export default memo(OpenPdfScreen);
