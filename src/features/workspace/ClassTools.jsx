import { useCallback, useEffect, useRef, useState } from 'react';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import { useApp } from '../../app/providers/SettingsProvider';

// The three things a teacher reaches for in front of a class that have nothing to do with the page: a
// countdown for an exercise, a stopwatch for a race, and a fair way to pick who answers. The panel stays
// mounted while it is closed, so a five-minute countdown keeps running behind the page and still rings.
const PRESETS = [1, 3, 5, 10, 15];
const NAMES_KEY = 'yas.class.names';

function clock(ms, withTenths = false) {
  const total = Math.max(0, ms);
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const text = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return withTenths ? `${text}.${Math.floor((total % 1000) / 100)}` : text;
}

// Three short tones from the speakers: loud enough for a classroom, generated on the spot so no sound file
// has to ship with the app.
function ring() {
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    const audio = new Context();
    [0, 0.45, 0.9].forEach((offset) => {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.type = 'square';
      tone.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.35, audio.currentTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.35);
      tone.connect(gain).connect(audio.destination);
      tone.start(audio.currentTime + offset);
      tone.stop(audio.currentTime + offset + 0.4);
    });
    setTimeout(() => audio.close().catch(() => null), 2000);
  } catch {
    // No audio device: the flashing display still says the time is up.
  }
}

function useTicker(active) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 100);
    return () => clearInterval(id);
  }, [active]);
}

function TimerTab({ t }) {
  const [length, setLength] = useState(5 * 60000);
  const [endsAt, setEndsAt] = useState(null);
  const [left, setLeft] = useState(5 * 60000);
  const [done, setDone] = useState(false);
  useTicker(endsAt !== null);
  const remaining = endsAt !== null ? Math.max(0, endsAt - Date.now()) : left;

  useEffect(() => {
    if (endsAt === null || remaining > 0) return;
    setEndsAt(null);
    setLeft(0);
    setDone(true);
    ring();
  }, [endsAt, remaining]);

  const set = (ms) => {
    const value = Math.max(0, Math.min(99 * 60000, ms));
    setLength(value);
    setLeft(value);
    setEndsAt(null);
    setDone(false);
  };

  return (
    <div className="ct__pane">
      <output className={`ct__display${done ? ' ct__display--done' : ''}`} dir="ltr">
        {clock(remaining)}
      </output>
      <div className="ct__row">
        {PRESETS.map((minutes) => (
          <button key={minutes} type="button" className="ct__chip" onClick={() => set(minutes * 60000)}>
            {t('class.minutes', { n: minutes })}
          </button>
        ))}
      </div>
      <div className="ct__row">
        <button type="button" className="ct__chip" onClick={() => set(length - 60000)} disabled={endsAt !== null}>
          −1:00
        </button>
        <button type="button" className="ct__chip" onClick={() => set(length - 10000)} disabled={endsAt !== null}>
          −0:10
        </button>
        <button type="button" className="ct__chip" onClick={() => set(length + 10000)} disabled={endsAt !== null}>
          +0:10
        </button>
        <button type="button" className="ct__chip" onClick={() => set(length + 60000)} disabled={endsAt !== null}>
          +1:00
        </button>
      </div>
      <div className="ct__row ct__row--main">
        {endsAt === null ? (
          <Button
            variant="primary"
            onClick={() => {
              if (remaining <= 0) return;
              setDone(false);
              setEndsAt(Date.now() + remaining);
            }}
            disabled={remaining <= 0}
          >
            {t('class.start')}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              setLeft(remaining);
              setEndsAt(null);
            }}
          >
            {t('class.pause')}
          </Button>
        )}
        <Button variant="outline" onClick={() => set(length)}>
          {t('class.reset')}
        </Button>
      </div>
    </div>
  );
}

function StopwatchTab({ t }) {
  const [startedAt, setStartedAt] = useState(null);
  const [kept, setKept] = useState(0);
  const [laps, setLaps] = useState([]);
  useTicker(startedAt !== null);
  const elapsed = kept + (startedAt !== null ? Date.now() - startedAt : 0);

  return (
    <div className="ct__pane">
      <output className="ct__display" dir="ltr">
        {clock(elapsed, true)}
      </output>
      <div className="ct__row ct__row--main">
        {startedAt === null ? (
          <Button variant="primary" onClick={() => setStartedAt(Date.now())}>
            {t('class.start')}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              setKept(elapsed);
              setStartedAt(null);
            }}
          >
            {t('class.pause')}
          </Button>
        )}
        <Button variant="outline" onClick={() => setLaps((list) => [elapsed, ...list].slice(0, 30))} disabled={startedAt === null}>
          {t('class.lap')}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setStartedAt(null);
            setKept(0);
            setLaps([]);
          }}
        >
          {t('class.reset')}
        </Button>
      </div>
      {laps.length ? (
        <ol className="ct__laps" dir="ltr" reversed>
          {laps.map((lap, index) => (
            <li key={`${lap}-${index}`}>{clock(lap, true)}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function PickerTab({ t }) {
  const [names, setNames] = useState(() => {
    try {
      return localStorage.getItem(NAMES_KEY) || '';
    } catch {
      return '';
    }
  });
  const [count, setCount] = useState(30);
  const [noRepeat, setNoRepeat] = useState(true);
  const [used, setUsed] = useState([]);
  const [shown, setShown] = useState(null);
  const [rolling, setRolling] = useState(false);
  const timerRef = useRef(0);

  useEffect(() => () => clearInterval(timerRef.current), []);

  const list = names
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean);
  const pool = list.length ? list : Array.from({ length: Math.max(1, count) }, (_, i) => String(i + 1));
  const left = noRepeat ? pool.filter((entry) => !used.includes(entry)) : pool;

  const pick = () => {
    if (rolling || left.length === 0) return;
    setRolling(true);
    let spins = 0;
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      spins += 1;
      setShown(left[Math.floor(Math.random() * left.length)]);
      if (spins >= 14) {
        clearInterval(timerRef.current);
        // The final choice comes from the browser's cryptographic source, so nobody can say it was rigged.
        const index = crypto.getRandomValues(new Uint32Array(1))[0] % left.length;
        const chosen = left[index];
        setShown(chosen);
        if (noRepeat) setUsed((done) => [...done, chosen]);
        setRolling(false);
      }
    }, 70);
  };

  return (
    <div className="ct__pane">
      <output className={`ct__display ct__display--pick${rolling ? ' ct__display--rolling' : ''}`}>{shown ?? '?'}</output>
      <div className="ct__row ct__row--main">
        <Button variant="primary" icon="dice" onClick={pick} disabled={rolling || left.length === 0}>
          {t('class.pick')}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setUsed([]);
            setShown(null);
          }}
        >
          {t('class.reset')}
        </Button>
      </div>
      <p className="ct__note">{t('class.left', { n: left.length, total: pool.length })}</p>
      <label className="ct__field">
        <input type="checkbox" checked={noRepeat} onChange={(event) => setNoRepeat(event.target.checked)} />
        {t('class.noRepeat')}
      </label>
      {list.length === 0 ? (
        <label className="ct__field">
          {t('class.count')}
          <input
            type="number"
            min="1"
            max="200"
            value={count}
            onChange={(event) => setCount(Math.max(1, Math.min(200, Number(event.target.value) || 1)))}
          />
        </label>
      ) : null}
      <label className="ct__field ct__field--names">
        {t('class.names')}
        <textarea
          rows={4}
          value={names}
          placeholder={t('class.namesHint')}
          onChange={(event) => {
            setNames(event.target.value);
            setUsed([]);
            try {
              localStorage.setItem(NAMES_KEY, event.target.value);
            } catch {
              // The list still works for this lesson.
            }
          }}
        />
      </label>
    </div>
  );
}

export default function ClassTools({ open, onClose }) {
  const { t } = useApp();
  const [tab, setTab] = useState('timer');
  const [large, setLarge] = useState(false);
  const toggleLarge = useCallback(() => setLarge((on) => !on), []);

  return (
    <aside className={`ct${large ? ' ct--large' : ''}`} aria-label={t('class.title')} hidden={!open}>
      <header className="ct__head">
        <span className="ct__title">
          <Icon name="timer" size={20} />
          {t('class.title')}
        </span>
        <span className="ct__actions">
          <Button
            variant="ghost"
            icon={large ? 'minimize' : 'maximize'}
            onClick={toggleLarge}
            aria-pressed={large}
            aria-label={t(large ? 'calc.large.off' : 'calc.large.on')}
            title={t(large ? 'calc.large.off' : 'calc.large.on')}
          />
          <Button variant="ghost" icon="close" onClick={onClose} aria-label={t('common.close')} />
        </span>
      </header>
      <nav className="ct__tabs">
        {['timer', 'stopwatch', 'picker'].map((value) => (
          <button key={value} type="button" className="calc__tab" aria-pressed={tab === value} onClick={() => setTab(value)}>
            {t(`class.tab.${value}`)}
          </button>
        ))}
      </nav>
      {/* Every tab stays mounted so a running timer keeps counting while the stopwatch is on screen. */}
      <div hidden={tab !== 'timer'}>
        <TimerTab t={t} />
      </div>
      <div hidden={tab !== 'stopwatch'}>
        <StopwatchTab t={t} />
      </div>
      <div hidden={tab !== 'picker'}>
        <PickerTab t={t} />
      </div>
    </aside>
  );
}
