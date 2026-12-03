import { useRef, useState } from 'react';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import Notice from '../../components/ui/Notice';
import { BACKUP_ACCEPT, createBackup, restoreBackup } from '../../services/files/backup';
import { saveBlob } from '../../services/files/download';

// Save every lesson and its writing in one file (to a flash drive, WhatsApp, Drive…) and bring it back on
// this board or another one. The card says what happened in words a teacher reads at a glance.
export default function BackupSection({ t, onRestored }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(null);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);

  const save = async () => {
    setBusy('save');
    setResult(null);
    try {
      const { blob, count } = await createBackup(setProgress);
      if (!count) {
        setResult({ tone: 'info', text: t('backup.empty') });
        return;
      }
      const day = new Date().toISOString().slice(0, 10);
      const ok = await saveBlob(blob, `YAS-backup-${day}.zip`);
      setResult(ok ? { tone: 'info', text: t('backup.saved', { n: count }) } : { tone: 'error', text: t('backup.failed') });
    } catch {
      setResult({ tone: 'error', text: t('backup.failed') });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const restore = async (file) => {
    if (!file) return;
    setBusy('restore');
    setResult(null);
    try {
      const out = await restoreBackup(file, setProgress);
      setResult({
        tone: out.failed ? 'warn' : 'info',
        text: out.failed ? t('backup.restoredSome', { n: out.restored, m: out.failed }) : t('backup.restored', { n: out.restored }),
      });
      onRestored?.();
    } catch (error) {
      setResult({ tone: 'error', text: error?.code === 'NOT_BACKUP' ? t('backup.notBackup') : t('backup.failed') });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  return (
    <section className="card" id="backup">
      <div className="card__title">
        <span className="card__icon">
          <Icon name="download" size={22} />
        </span>
        <h2>{t('backup.title')}</h2>
      </div>
      <p className="field__hint">{t('backup.hint')}</p>
      <div className="row">
        <Button variant="primary" icon="download" onClick={save} disabled={Boolean(busy)} data-testid="backup-save">
          {busy === 'save' ? t('backup.working') : t('backup.save')}
        </Button>
        <Button variant="outline" icon="refresh" onClick={() => inputRef.current?.click()} disabled={Boolean(busy)}>
          {busy === 'restore' ? t('backup.working') : t('backup.restore')}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={BACKUP_ACCEPT}
          hidden
          data-testid="backup-input"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            restore(file);
          }}
        />
      </div>
      {progress && progress.total ? (
        <p className="field__hint">{t('backup.progress', { n: progress.done, m: progress.total })}</p>
      ) : null}
      {result ? <Notice tone={result.tone}>{result.text}</Notice> : null}
    </section>
  );
}
