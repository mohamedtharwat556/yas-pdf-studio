import { useCallback, useRef, useState } from 'react';
import Button from '../../components/ui/Button';
import Notice from '../../components/ui/Notice';

// Boards that report both ends of a passive pen as a touch can still tell them apart by contact size: the
// nib lays down a few pixels, the thick back end several times that. The two are measured on the board
// itself — every board and every pen differs — and the threshold is set halfway between them.
const STEPS = ['tip', 'back'];

function largest(event) {
  return Math.max(Number(event.width) || 0, Number(event.height) || 0);
}

export default function PenCalibration({ t, current, onSave }) {
  const [step, setStep] = useState(null);
  const [sizes, setSizes] = useState({ tip: 0, back: 0 });
  const [live, setLive] = useState(null);
  const [problem, setProblem] = useState(null);
  const activeRef = useRef(false);

  const record = useCallback(
    (event) => {
      if (event.pointerType === 'mouse') return;
      const size = largest(event);
      setLive({ size: Math.round(size * 10) / 10, type: event.pointerType });
      if (!step || !activeRef.current) return;
      setSizes((prev) => ({ ...prev, [step]: Math.max(prev[step], size) }));
    },
    [step]
  );

  const start = () => {
    setSizes({ tip: 0, back: 0 });
    setProblem(null);
    setStep('tip');
  };

  const next = () => {
    if (step === 'tip') {
      if (!(sizes.tip > 0)) {
        setProblem(t('calib.noSize'));
        return;
      }
      setProblem(null);
      setStep('back');
      return;
    }
    if (!(sizes.back > sizes.tip * 1.25)) {
      setProblem(t('calib.same'));
      return;
    }
    onSave(Math.round(((sizes.tip + sizes.back) / 2) * 10) / 10);
    setStep(null);
    setProblem(null);
  };

  return (
    <div className="calib">
      <div
        className={`calib__pad${step ? ' calib__pad--on' : ''}`}
        onPointerDown={(event) => {
          activeRef.current = true;
          record(event);
        }}
        onPointerMove={record}
        onPointerUp={() => {
          activeRef.current = false;
        }}
        onPointerCancel={() => {
          activeRef.current = false;
        }}
      >
        <strong>{step ? t(`calib.step.${step}`) : t('calib.idle')}</strong>
        {step ? (
          <span className="calib__reading">
            <span className={sizes.tip > 0 ? 'calib__done' : ''}>
              {t('calib.tipReading', { n: sizes.tip > 0 ? Math.round(sizes.tip) : '—' })}
              {sizes.tip > 0 ? ' ✓' : ''}
            </span>
            <span className={sizes.back > 0 ? 'calib__done' : ''}>
              {t('calib.backReading', { n: sizes.back > 0 ? Math.round(sizes.back) : '—' })}
              {sizes.back > 0 ? ' ✓' : ''}
            </span>
          </span>
        ) : live ? (
          <span>{t('calib.lastTouch', { n: Math.round(live.size) })}</span>
        ) : null}
      </div>
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      <div className="row">
        {step ? (
          <>
            <Button variant="primary" onClick={next}>
              {step === STEPS[0] ? t('calib.next') : t('calib.save')}
            </Button>
            <Button variant="ghost" onClick={() => setStep(null)}>
              {t('common.cancel')}
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={start}>
            {current > 0 ? t('calib.redo', { size: current }) : t('calib.start')}
          </Button>
        )}
      </div>
    </div>
  );
}
