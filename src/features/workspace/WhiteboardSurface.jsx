import { useMemo, useState } from 'react';
import AnnotationLayer from '../../components/annotation/AnnotationLayer';
import Icon from '../../components/ui/Icon';
import { BOARD_METRIC, BOARD_PAGE, boardViewport } from '../../engines/annotation';
import useElementSize from '../../hooks/useElementSize';
import { useApp } from '../../app/providers/SettingsProvider';

// The whiteboard is a surface laid over the viewer, never a replacement for it. The sheet underneath stays
// mounted while the board is up, which is the whole point of the toggle: the zoom, the page and the scroll
// offset are still standing when the teacher comes back, so "back to the page" lands them exactly where
// they left off without either surface having to be torn down and rebuilt.
//
// It borrows the ink layer wholesale — the same tools, the same store, the same gestures — and differs in a
// single number: it draws on BOARD_PAGE, a page this document does not have. That number is what keeps the
// two surfaces from ever seeing each other's strokes, and what the exporter is told to skip.
export default function WhiteboardSurface({ ink, draw, onExit }) {
  const { t } = useApp();
  const [host, setHost] = useState(null);
  const size = useElementSize(host);
  const viewport = useMemo(() => boardViewport(size.width, size.height), [size.width, size.height]);

  const labels = useMemo(
    () => ({
      delete: t('ink.delete'),
      text: t('ink.text.label'),
      textPlaceholder: t('ink.text.placeholder'),
      needLine: t('ink.needLine'),
    }),
    [t]
  );

  return (
    <div className="ws__board">
      <div className="ws__board-bar">
        <span className="ws__board-title">
          <Icon name="board" size={18} />
          {t('ws.tool.board')}
        </span>
        <button type="button" className="ws__board-exit" onClick={onExit} title={t('ws.board.exit')}>
          <Icon name="arrowLeft" size={18} />
          {t('ws.board.exit')}
        </button>
      </div>

      <div className="ws__board-area" ref={setHost}>
        {viewport ? (
          <div
            className="ws__board-surface"
            style={{
              inlineSize: `${BOARD_METRIC.width * viewport.scale}px`,
              blockSize: `${BOARD_METRIC.height * viewport.scale}px`,
            }}
          >
            <AnnotationLayer
              pageNumber={BOARD_PAGE}
              metric={BOARD_METRIC}
              scale={viewport.scale}
              ink={ink}
              draw={draw}
              labels={labels}
            />
          </div>
        ) : null}
      </div>

      <p className="ws__board-note">{t('ws.board.note')}</p>
    </div>
  );
}
