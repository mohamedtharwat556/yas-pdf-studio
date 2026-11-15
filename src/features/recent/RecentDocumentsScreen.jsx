import { memo, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import Icon from '../../components/ui/Icon';
import Notice from '../../components/ui/Notice';
import StatusPill from '../../components/ui/StatusPill';
import { useApp } from '../../app/providers/SettingsProvider';
import useLibraryStats from '../../hooks/useLibraryStats';
import { STATUS } from '../../services/diagnostics/status';
import { deleteDocument, listDocuments } from '../../services/db/documents';
import { formatBytes, formatDateTime, formatNumber } from '../../utils/format';

function DocumentRow({ document, onOpen, onRequestDelete, onConfirmDelete, confirming }) {
  const { t, locale, tn } = useApp();
  return (
    <li className="list__row" style={{ flexWrap: 'wrap' }}>
      <span className="card__icon" aria-hidden="true">
        <Icon name="filePlus" size={22} />
      </span>
      <span className="stack" style={{ flex: '1 1 220px', gap: 2, minWidth: 0 }}>
        <strong style={{ overflowWrap: 'anywhere' }}>{document.name || t('doc.untitled')}</strong>
        <span className="card__meta">
          {formatBytes(document.sizeBytes, locale)}
          <span className="dot-sep" />
          {document.numPages ? `${t('ws.page.label')}: ${tn(document.numPages)}` : `${t('ws.page.label')}: —`}
          <span className="dot-sep" />
          {document.metricsCached ? t('recent.cached') : t('recent.notMeasured')}
          <span className="dot-sep" />
          {t('recent.added')}: {formatDateTime(document.addedAt, locale)}
          <span className="dot-sep" />
          {document.lastOpenedAt ? `${t('recent.lastOpened')}: ${formatDateTime(document.lastOpenedAt, locale)}` : t('recent.neverOpened')}
        </span>
      </span>
      <span className="row">
        {document.requiresPassword ? <StatusPill status={STATUS.NEEDS_TESTING} label={t('pdf.info.encrypted')} /> : null}
        {confirming ? (
          <>
            <span style={{ fontWeight: 600 }}>{t('recent.confirm')}</span>
            <Button variant="danger" icon="check" onClick={() => onConfirmDelete(document.id)}>
              {t('common.delete')}
            </Button>
            <Button variant="ghost" onClick={() => onRequestDelete(null)}>
              {t('common.cancel')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" icon="pen" onClick={() => onOpen(document.id)}>
              {t('ws.title')}
            </Button>
            <Button variant="ghost" icon="trash" aria-label={`${t('common.delete')} ${document.name}`} onClick={() => onRequestDelete(document.id)} />
          </>
        )}
      </span>
    </li>
  );
}

function RecentDocumentsScreen() {
  const { t, locale } = useApp();
  const navigate = useNavigate();
  const library = useLibraryStats();
  const [documents, setDocuments] = useState(null);
  const [error, setError] = useState(null);
  const [confirmId, setConfirmId] = useState(null);

  const load = useCallback(async () => {
    try {
      setDocuments(await listDocuments());
      setError(null);
    } catch (reason) {
      setError(reason?.message || 'Database unavailable.');
      setDocuments([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = useCallback(
    async (id) => {
      await deleteDocument(id);
      setConfirmId(null);
      await load();
      await library.refresh();
    },
    [load, library]
  );

  const empty = !documents || documents.length === 0;

  return (
    <div className="screen">
      <header className="screen__head">
        <div className="screen__head-row">
          <div className="stack" style={{ flex: '1 1 320px' }}>
            <h1>{t('recent.title')}</h1>
            <p>{t('recent.body')}</p>
          </div>
          <Button variant="primary" icon="filePlus" to="/open">
            {t('home.cta.open')}
          </Button>
        </div>
        <div className="row">
          <span className="pill pill--unknown">
            {documents ? formatNumber(documents.length, locale) : '…'} {t('recent.count')}
          </span>
          <span className="pill pill--unknown">
            {t('recent.storage')}: {formatBytes(library.bytes, locale)}
          </span>
        </div>
      </header>

      {error ? (
        <Notice tone="error" title={t('open.error.storage')}>
          {error}
        </Notice>
      ) : null}

      {empty && !error ? (
        <EmptyState icon="database" title={t('recent.empty.title')}>
          {t('recent.empty.body')}
        </EmptyState>
      ) : null}

      {!empty ? (
        <ul className="list">
          {documents.map((document) => (
            <DocumentRow
              key={document.id}
              document={document}
              confirming={confirmId === document.id}
              onRequestDelete={setConfirmId}
              onConfirmDelete={remove}
              onOpen={(id) => navigate(`/workspace/${id}`)}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default memo(RecentDocumentsScreen);
