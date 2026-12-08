import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Icon from '../../components/ui/Icon';
import Notice from '../../components/ui/Notice';
import Popover, { TapButton } from '../../components/ui/Popover';
import { useApp } from '../../app/providers/SettingsProvider';
import FirstRunGuide, { guideSeen } from './FirstRunGuide';
import { createBlankBoard } from '../../services/files/pdfFiles';
import { ANY_ACCEPT, openPickedFile } from '../../services/files/openAny';
import { deleteDocument, listDocuments } from '../../services/db/documents';
import { formatDateTime } from '../../utils/format';
import { cachedThumb, forgetThumb, loadThumb } from '../../services/files/docThumbs';

function Thumb({ id }) {
  const [url, setUrl] = useState(() => cachedThumb(id));
  useEffect(() => {
    if (url) return undefined;
    let alive = true;
    loadThumb(id).then((made) => {
      if (alive && made) setUrl(made);
    });
    return () => {
      alive = false;
    };
  }, [id, url]);
  return (
    <span className="xh__thumb">
      {url ? <img src={url} alt="" className="xh__img" /> : <span className="xh__pdf">PDF</span>}
    </span>
  );
}

// The home screen of a PDF reader: two big actions on top (open a file, a blank board) and the files
// opened before as cards underneath, newest first. One tap on a card opens it.
function WelcomeScreen() {
  const { t, tn, locale } = useApp();
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [docs, setDocs] = useState(null);
  const [menu, setMenu] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [showGuide, setShowGuide] = useState(() => !guideSeen());

  const load = useCallback(() => {
    listDocuments()
      .then((list) =>
        setDocs(
          [...list].sort((a, b) => (b.lastOpenedAt || b.addedAt || 0) - (a.lastOpenedAt || a.addedAt || 0))
        )
      )
      .catch(() => setDocs([]));
  }, []);
  useEffect(load, [load]);

  const pick = async (file) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const id = await openPickedFile(file);
      navigate(`/workspace/${id}`);
    } catch (reason) {
      const kind = String(reason?.kind || 'storage');
      setError(kind.startsWith('lesson:') ? t(`open.lesson.error.${kind.slice(7)}`) : t(`open.error.${kind}`));
      setBusy(false);
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const blank = async () => {
    setBusy(true);
    try {
      const record = await createBlankBoard(t('home.board.name'));
      navigate(`/workspace/${record.id}`);
    } catch {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    setConfirm(null);
    await deleteDocument(id).catch(() => null);
    forgetThumb(id);
    load();
  };

  return (
    <div className="xh">
      {showGuide ? <FirstRunGuide t={t} onDone={() => setShowGuide(false)} /> : null}

      <div className="xh__actions">
        <TapButton className="xh__big xh__big--primary" disabled={busy} onTap={() => inputRef.current?.click()}>
          <Icon name="filePlus" size={40} />
          <span>{busy ? t('common.running') : t('home.cta.open')}</span>
        </TapButton>
        <TapButton className="xh__big" disabled={busy} onTap={blank} data-testid="blank-board">
          <Icon name="board" size={40} />
          <span>{t('home.cta.board')}</span>
        </TapButton>
        <input
          ref={inputRef}
          type="file"
          accept={ANY_ACCEPT}
          hidden
          id="pdf-file-input"
          data-testid="open-input"
          onChange={(event) => pick(event.target.files?.[0])}
        />
      </div>

      {error ? (
        <div className="xh__error">
          <Notice tone="error" title={error} />
        </div>
      ) : null}

      <h2 className="xh__heading">{t('xo.recent')}</h2>

      {docs && docs.length === 0 ? <p className="xh__empty">{t('recent.empty.body')}</p> : null}

      <div className="xh__grid">
        {(docs || []).map((doc) => (
          <div className="xh__card" key={doc.id}>
            <TapButton className="xh__open" onTap={() => navigate(`/workspace/${doc.id}`)}>
              <Thumb id={doc.id} />
              <span className="xh__name">{doc.name || t('doc.untitled')}</span>
              <span className="xh__meta">
                {doc.numPages ? `${tn(doc.numPages)} ${t('ws.page.label')} · ` : ''}
                {formatDateTime(doc.lastOpenedAt || doc.addedAt, locale)}
              </span>
            </TapButton>
            <TapButton
              className="xh__more"
              aria-label={t('xo.more')}
              onTap={(event) => {
                const anchor = event.currentTarget;
                setMenu((current) => (current?.id === doc.id ? null : { id: doc.id, anchor }));
              }}
            >
              <Icon name="more" size={22} />
            </TapButton>
          </div>
        ))}
      </div>

      {menu ? (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} width={240} className="xo-menu">
          <TapButton
            className="xo-menu__item"
            onTap={() => {
              setMenu(null);
              navigate(`/workspace/${menu.id}`);
            }}
          >
            <Icon name="pen" size={22} />
            <span>{t('ws.title')}</span>
          </TapButton>
          <TapButton
            className="xo-menu__item is-danger"
            onTap={() => {
              setConfirm(menu.id);
              setMenu(null);
            }}
          >
            <Icon name="trash" size={22} />
            <span>{t('common.delete')}</span>
          </TapButton>
        </Popover>
      ) : null}

      {confirm ? (
        <div className="xh__dialog-scrim" onPointerDown={() => setConfirm(null)}>
          <div className="xh__dialog" onPointerDown={(event) => event.stopPropagation()}>
            <p>{t('recent.confirm')}</p>
            <div className="xh__dialog-row">
              <TapButton className="xo-chip" onTap={() => setConfirm(null)}>
                {t('common.cancel')}
              </TapButton>
              <TapButton className="xo-chip xh__danger" onTap={() => remove(confirm)}>
                {t('common.delete')}
              </TapButton>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default memo(WelcomeScreen);
