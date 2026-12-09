import { useState } from 'react';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';

// Three cards the first time the studio opens, so a teacher who has never seen it knows the three things
// that make a lesson: open a sheet, write with the pen, wipe with the eraser. Seen once, then never again
// unless Settings asks for it.
const SEEN_KEY = 'yas.guideSeen';
const STEPS = [
  { icon: 'filePlus', key: 'open' },
  { icon: 'pen', key: 'write' },
  { icon: 'eraser', key: 'erase' },
];

export function guideSeen() {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

export function resetGuide() {
  try {
    localStorage.removeItem(SEEN_KEY);
  } catch {
    // Nothing to forget.
  }
}

export default function FirstRunGuide({ t, onDone }) {
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;
  const finish = () => {
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      // Shown again next time; harmless.
    }
    onDone?.();
  };
  const current = STEPS[step];

  return (
    <div className="guide" role="dialog" aria-modal="true" aria-label={t('guide.title')} data-testid="first-run-guide">
      <div className="guide__card">
        <span className="guide__icon">
          <Icon name={current.icon} size={44} />
        </span>
        <h2>{t(`guide.${current.key}.title`)}</h2>
        <p>{t(`guide.${current.key}.body`)}</p>
        <div className="guide__dots" aria-hidden="true">
          {STEPS.map((item, index) => (
            <span key={item.key} className={index === step ? 'is-on' : ''} />
          ))}
        </div>
        <div className="guide__actions">
          <Button variant="ghost" onClick={finish}>
            {t('guide.skip')}
          </Button>
          <Button variant="primary" size="wide" onClick={() => (last ? finish() : setStep(step + 1))}>
            {last ? t('guide.start') : t('guide.next')}
          </Button>
        </div>
      </div>
    </div>
  );
}
