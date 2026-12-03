import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from '../../components/ui/Button';
import Icon from '../../components/ui/Icon';
import Segmented from '../../components/ui/Segmented';
import { useApp } from '../../app/providers/SettingsProvider';
import { CALC_ERROR_KEYS, CalcError } from '../../engines/scientific/errors';
import { calculate } from '../../engines/scientific/evaluate';
import { toAscii } from '../../engines/scientific/expression';
import { formatNumber } from '../../engines/scientific/format';
import {
  addFractions,
  decimalToFraction,
  divideFractions,
  fractionToText,
  increaseByPercent,
  decreaseByPercent,
  mixedToText,
  multiplyFractions,
  percentChange,
  percentOf,
  ratioToText,
  simplifyRatio,
  solveProportion,
  subtractFractions,
  toMixed,
  valueAtPercent,
} from '../../engines/scientific/fractions';
import { UNIT_GROUPS, conversionText } from '../../engines/scientific/units';

const HISTORY_LIMIT = 12;
const OPERATIONS = { '+': addFractions, '-': subtractFractions, '*': multiplyFractions, '/': divideFractions };
const OPERATOR_TEXT = { '+': '+', '-': '-', '*': '×', '/': '÷' };
const SLOT_LETTERS = ['a', 'b', 'c', 'd'];

// The keypad copies the machine a class already knows: the function block on top, the numeric block under
// it, and SHIFT lighting the second function printed over each key. Every key carries the exact token the
// engine parses, so the display and the sheet can never disagree about what was pressed.
// `aria` names the key for a screen reader. A bare symbol is its own name and is left untranslated.
// The keypad is arithmetic, so it never mirrors: on an Arabic screen the digits and the operators still run
// left to right, exactly as they do on the worksheet the panel is writing into.
const CALC_KEYS = [
  [
    { id: 'shift', label: 'SHIFT', aria: 'calc.key.shift', action: 'shift', tone: 'shift', span: 2 },
    { id: 'left', label: '◀', aria: 'calc.key.left', action: 'caretLeft', tone: 'nav' },
    { id: 'history', label: '▲', aria: 'calc.key.history', action: 'history', tone: 'nav' },
    { id: 'right', label: '▶', aria: 'calc.key.right', action: 'caretRight', tone: 'nav' },
  ],
  [
    { id: 'square', label: 'x²', aria: 'calc.key.square', insert: '^2', tone: 'fn', shift: { label: 'x³', aria: 'calc.key.cube', insert: '^3' } },
    { id: 'power', label: 'xʸ', aria: 'calc.key.power', insert: '^', tone: 'fn', shift: { label: 'ˣ√', aria: 'calc.key.nthRoot', insert: 'root(' } },
    { id: 'sqrt', label: '√', aria: 'calc.key.sqrt', insert: '√', tone: 'fn', shift: { label: '∛', aria: 'calc.key.cbrt', insert: '∛' } },
    { id: 'inverse', label: 'x⁻¹', aria: 'calc.key.inverse', insert: '^(-1)', tone: 'fn', shift: { label: '|x|', aria: 'calc.key.absolute', insert: 'abs(' } },
    { id: 'fact', label: 'n!', aria: 'calc.key.factorial', insert: '!', tone: 'fn', shift: { label: 'nCr', aria: 'calc.key.combination', insert: 'nCr(' } },
  ],
  [
    { id: 'log', label: 'log', aria: 'log', insert: 'log(', tone: 'fn', shift: { label: '10ˣ', aria: 'calc.key.tenPower', insert: '10^(' } },
    { id: 'ln', label: 'ln', aria: 'ln', insert: 'ln(', tone: 'fn', shift: { label: 'eˣ', aria: 'calc.key.ePower', insert: 'e^(' } },
    { id: 'tenpower', label: '10ˣ', aria: 'calc.key.tenPower', insert: '10^(', tone: 'fn', shift: { label: 'log₂', aria: 'calc.key.log2', insert: 'log2(' } },
    { id: 'epower', label: 'eˣ', aria: 'calc.key.ePower', insert: 'e^(', tone: 'fn', shift: { label: 'Rnd', aria: 'calc.key.round', insert: 'round(' } },
    { id: 'notation', label: '×10ˣ', aria: 'calc.key.notation', insert: '*10^(', tone: 'fn', shift: { label: '×10⁻ˣ', aria: 'calc.key.negPower', insert: '*10^(-' } },
  ],
  [
    { id: 'sin', label: 'sin', aria: 'sin', insert: 'sin(', tone: 'fn', shift: { label: 'sin⁻¹', aria: 'calc.key.asin', insert: 'asin(' } },
    { id: 'cos', label: 'cos', aria: 'cos', insert: 'cos(', tone: 'fn', shift: { label: 'cos⁻¹', aria: 'calc.key.acos', insert: 'acos(' } },
    { id: 'tan', label: 'tan', aria: 'tan', insert: 'tan(', tone: 'fn', shift: { label: 'tan⁻¹', aria: 'calc.key.atan', insert: 'atan(' } },
    { id: 'open', label: '(', aria: '(', insert: '(', tone: 'fn', shift: { label: ',', aria: 'calc.key.comma', insert: ',' } },
    { id: 'close', label: ')', aria: ')', insert: ')', tone: 'fn', shift: { label: '⌊x⌋', aria: 'calc.key.floor', insert: 'floor(' } },
  ],
  [
    { id: 'pi', label: 'π', aria: 'calc.key.pi', insert: 'π', tone: 'fn', shift: { label: 'τ', aria: 'calc.key.tau', insert: 'τ' } },
    { id: 'euler', label: 'e', aria: 'calc.key.euler', insert: 'e', tone: 'fn', shift: { label: 'φ', aria: 'calc.key.phi', insert: 'phi' } },
    { id: 'percent', label: '%', aria: 'calc.key.percent', insert: '%', tone: 'fn', shift: { label: 'mod', aria: 'calc.key.mod', insert: ' mod ' } },
    { id: 'negate', label: '(-)', aria: 'calc.key.negate', insert: '-', tone: 'fn', shift: { label: '°', aria: 'calc.key.degMark', insert: '°' } },
    { id: 'ans', label: 'Ans', aria: 'calc.key.ans', action: 'ans', tone: 'fn' },
  ],
  [
    { id: '7', label: '7', aria: '7', insert: '7', tone: 'num' },
    { id: '8', label: '8', aria: '8', insert: '8', tone: 'num' },
    { id: '9', label: '9', aria: '9', insert: '9', tone: 'num' },
    { id: 'del', label: 'DEL', aria: 'calc.key.back', action: 'back', tone: 'del' },
    { id: 'ac', label: 'AC', aria: 'calc.key.clear', action: 'clear', tone: 'ac' },
  ],
  [
    { id: '4', label: '4', aria: '4', insert: '4', tone: 'num' },
    { id: '5', label: '5', aria: '5', insert: '5', tone: 'num' },
    { id: '6', label: '6', aria: '6', insert: '6', tone: 'num' },
    { id: 'mul', label: '×', aria: 'calc.key.multiply', insert: '*', tone: 'op' },
    { id: 'div', label: '÷', aria: 'calc.key.divide', insert: '/', tone: 'op' },
  ],
  [
    { id: '1', label: '1', aria: '1', insert: '1', tone: 'num' },
    { id: '2', label: '2', aria: '2', insert: '2', tone: 'num' },
    { id: '3', label: '3', aria: '3', insert: '3', tone: 'num' },
    { id: 'add', label: '+', aria: '+', insert: '+', tone: 'op' },
    { id: 'sub', label: '−', aria: '−', insert: '-', tone: 'op' },
  ],
  [
    { id: '0', label: '0', aria: '0', insert: '0', tone: 'num' },
    { id: 'dot', label: '.', aria: '.', insert: '.', tone: 'num' },
    {
      id: 'store',
      label: 'M+',
      aria: 'calc.memory',
      title: 'calc.memory.tip',
      action: 'store',
      tone: 'nav',
      shift: { label: 'MR', aria: 'calc.key.memory', action: 'memory' },
    },
    { id: 'equals', label: '=', aria: 'calc.key.enter', action: 'equals', tone: 'equals', span: 2 },
  ],
];

// Every dimension in the engine's table has a word a class recognises, and the words are named here rather
// than built from the id, so the translation harness can prove none of them is missing.
const DIMENSION_LABELS = {
  length: 'calc.dim.length',
  mass: 'calc.dim.mass',
  volume: 'calc.dim.volume',
  area: 'calc.dim.area',
  time: 'calc.dim.time',
};

const INITIAL_LINES = {
  fraction: '',
  decimal: '',
  ratio: '',
  proportion: '',
  part: '',
  percentOf: '',
  rise: '',
  change: '',
  units: '',
};

function number(text) {
  // An empty box is a missing number, not a zero: Number('') is 0 and that would put an unfinished sum on
  // the sheet, so blank and unparseable both answer null and the blocks refuse instead.
  const source = String(text ?? '').trim().replace(',', '.');
  if (source === '') return null;
  const value = Number(source);
  return Number.isFinite(value) ? value : null;
}

function typedFraction(numerator, denominator) {
  const top = String(numerator ?? '').trim().replace(',', '.');
  if (top === '') return '';
  const bottom = String(denominator ?? '').trim().replace(',', '.');
  return bottom === '' ? top : `${top}/${bottom}`;
}

// A line written onto the sheet is built here and nowhere else, so the preview the teacher reads is the text
// the file carries, and the exporter never has to guess how an answer was spelled.
function equation(left, right) {
  return `${toAscii(left)} = ${toAscii(right)}`;
}

// The improper fraction is the answer and the mixed number is the reading of it, because a worksheet in
// year four wants 5/3 and a worksheet in year six wants 1 2/3 and the engine is exact for both. A fraction
// under one has no mixed reading that says anything new, so 5/6 stays 5/6 rather than 5/6 (5/6).
function fractionAnswer(fraction) {
  const improper = fractionToText(fraction);
  if (fraction.denominator === 1) return improper;
  if (Math.abs(fraction.numerator) < fraction.denominator) return improper;
  return `${improper} (${mixedToText(toMixed(fraction))})`;
}

export default function ScientificPanel({ open, onClose, tab, setTab, viewport, onInsert }) {
  const { t, settings, update } = useApp();
  const digits = Math.min(12, Math.max(4, Number(settings.calcDigits) || 10));
  const angleMode = settings.calcAngleMode === 'rad' ? 'rad' : 'deg';
  const show = useCallback((value) => formatNumber(value, { digits, grouping: false }), [digits]);

  const [state, setState] = useState(() => ({
    expression: '',
    lines: { ...INITIAL_LINES },
    errors: { ...INITIAL_LINES },
    history: [],
    memory: null,
    ans: null,
    leftN: '',
    leftD: '',
    rightN: '',
    rightD: '',
    operation: '+',
    decimal: '',
    ratioA: '',
    ratioB: '',
    slots: ['', '', '', ''],
    partOf: '',
    partWhole: '',
    pctValue: '',
    pctOf: '',
    riseValue: '',
    risePercent: '',
    changeFrom: '',
    changeTo: '',
    unitDimension: UNIT_GROUPS[0].id,
    unitValue: '',
    unitFrom: UNIT_GROUPS[0].units[2].id,
    unitTo: UNIT_GROUPS[0].units[0].id,
  }));

  // One patch for every field. Clearing a block's answer with the input that produced it is what keeps a
  // stale "2/4 = 1/2" from sitting under a box the teacher has already emptied.
  const patch = useCallback((next, block) => {
    setState((current) => {
      if (!block) return { ...current, ...next };
      return {
        ...current,
        ...next,
        lines: { ...current.lines, [block]: '' },
        errors: { ...current.errors, [block]: '' },
      };
    });
  }, []);

  const inputRef = useRef(null);

  // The panel floats over the sheet so the teacher can park it beside the sum they are working on instead
  // of losing a strip of the page to it. The position is remembered between sessions so a board set up for
  // one lesson stays put for the next.
  const [panelPos, setPanelPos] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('yas.calc.position'));
      if (stored && typeof stored.x === 'number' && typeof stored.y === 'number') return stored;
    } catch {
      // A corrupt value falls through to the CSS default and is overwritten on the first drag.
    }
    return null;
  });
  // Large display turns the panel into the class's calculator: the screen fills most of the board so the
  // back row can read it, the keys grow to match, and everything that is not a key moves to a column at
  // the side instead of hanging under the keypad where it has to be scrolled to.
  const [large, setLarge] = useState(() => {
    try {
      return localStorage.getItem('yas.calc.large') === '1';
    } catch {
      return false;
    }
  });
  const toggleLarge = useCallback(() => {
    setLarge((current) => {
      const next = !current;
      try {
        localStorage.setItem('yas.calc.large', next ? '1' : '0');
      } catch {
        // Unavailable storage only means the choice is not remembered next time.
      }
      return next;
    });
  }, []);
  useEffect(() => {
    if (!open || !large) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') toggleLarge();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, large, toggleLarge]);
  const panelPosRef = useRef(panelPos);
  useEffect(() => {
    panelPosRef.current = panelPos;
  }, [panelPos]);
  const dragRef = useRef(null);

  const onHeaderPointerDown = useCallback((event) => {
    // Buttons inside the header (the close control) keep their own clicks; only the title bar drags.
    if (event.target.closest('button')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.currentTarget.closest('.calc--large')) return;
    const header = event.currentTarget;
    const panel = header.closest('.calc');
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: rect.left,
      origY: rect.top,
    };
    try {
      header.setPointerCapture(event.pointerId);
    } catch {
      // Capture is a convenience; the move handler still tracks the pointer id without it.
    }
  }, []);

  const onHeaderPointerMove = useCallback((event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    // Keep at least a sliver of the title bar on screen so the panel can always be grabbed again.
    const maxX = Math.max(0, window.innerWidth - 140);
    const maxY = Math.max(0, window.innerHeight - 64);
    const x = Math.max(0, Math.min(maxX, drag.origX + (event.clientX - drag.startX)));
    const y = Math.max(0, Math.min(maxY, drag.origY + (event.clientY - drag.startY)));
    setPanelPos({ x, y });
  }, []);

  const onHeaderPointerUp = useCallback((event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore: the pointer may already be released by the browser.
    }
    try {
      if (panelPosRef.current) localStorage.setItem('yas.calc.position', JSON.stringify(panelPosRef.current));
    } catch {
      // Storage can be unavailable (private mode); the in-memory position still applies this session.
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, tab]);

  const fail = useCallback((error) => (error instanceof CalcError ? error.key : CALC_ERROR_KEYS.syntax), []);

  const insert = useCallback(
    (line) => {
      const text = String(line || '').trim();
      if (text) onInsert?.(text);
    },
    [onInsert],
  );

  // Every block answers the same three ways: a line on the screen, a refusal the panel can say, and the same
  // line pushed into the page's ink. Each block keeps its own line and its own error so one empty box does
  // not put its complaint inside somebody else's answer.
  const run = useCallback(
    (block, compute) => {
      try {
        const line = compute();
        setState((current) => ({
          ...current,
          lines: { ...current.lines, [block]: line || '' },
          errors: { ...current.errors, [block]: '' },
        }));
        return line || null;
      } catch (error) {
        setState((current) => ({
          ...current,
          lines: { ...current.lines, [block]: '' },
          errors: { ...current.errors, [block]: fail(error) },
        }));
        return null;
      }
    },
    [fail],
  );

  // ---------------------------------------------------------------- calculator

  const evaluate = useCallback(
    (source) => {
      const text = String(source || '').trim();
      if (!text) {
        setState((current) => ({ ...current, lines: { ...current.lines, calc: '' }, errors: { ...current.errors, calc: '' } }));
        return null;
      }
      try {
        const value = calculate(text, { angleMode });
        const line = show(value);
        setState((current) => ({
          ...current,
          lines: { ...current.lines, calc: line },
          errors: { ...current.errors, calc: '' },
          ans: value,
          history: [{ expression: text, answer: line }, ...current.history.filter((row) => row.expression !== text)].slice(
            0,
            HISTORY_LIMIT,
          ),
        }));
        return value;
      } catch (error) {
        setState((current) => ({
          ...current,
          lines: { ...current.lines, calc: '' },
          errors: { ...current.errors, calc: fail(error) },
        }));
        return null;
      }
    },
    [angleMode, fail, show],
  );

  // A key writes where the caret is, the way the machine it copies does, so a mistyped digit is repaired by
  // moving back to it instead of starting the whole sum again. The caret lives in a ref because the pane is
  // written to far more often than it is re-rendered, and an out-of-range value is clamped on the way in.
  const caretRef = useRef(0);
  const historyRef = useRef(-1);
  const [shift, setShift] = useState(false);

  const placeCaret = useCallback((at) => {
    caretRef.current = at;
    requestAnimationFrame(() => {
      const field = inputRef.current;
      if (!field || !field.isConnected) return;
      field.focus({ preventScroll: true });
      const inside = Math.max(0, Math.min(at, field.value.length));
      try {
        field.setSelectionRange(inside, inside);
      } catch {
        // A field that is not focusable yet keeps the caret in the ref and gets it on the next press.
      }
    });
  }, []);

  // The machine's rule after "=": a digit or a function starts a new sum, an operator carries on from the
  // answer. Without it the next sum is glued to the end of the last one and the teacher has to clear first.
  const justAnswered = state.lines.calc !== '' && !state.errors.calc && state.ans !== null;
  const append = useCallback(
    (piece) => {
      if (justAnswered) {
        const carry = /^(\s*mod\s|[+\-*/^!%]|\*10\^)/.test(piece);
        const fresh = carry ? show(state.ans) + piece : piece;
        historyRef.current = -1;
        setState((current) => ({
          ...current,
          expression: fresh,
          lines: { ...current.lines, calc: '' },
          errors: { ...current.errors, calc: '' },
        }));
        placeCaret(fresh.length);
        return;
      }
      const at = Math.max(0, Math.min(caretRef.current, state.expression.length));
      historyRef.current = -1;
      setState((current) => ({
        ...current,
        expression: current.expression.slice(0, at) + piece + current.expression.slice(at),
        lines: { ...current.lines, calc: '' },
        errors: { ...current.errors, calc: '' },
      }));
      placeCaret(at + piece.length);
    },
    [justAnswered, placeCaret, show, state.ans, state.expression],
  );

  const pressKey = useCallback(
    (key) => {
      const active = shift && key.shift ? { ...key, ...key.shift } : key;
      // SHIFT is held for exactly one key, as it is on the machine, so a second function never leaks into the
      // next sum the way a sticky modifier would.
      const release = () => {
        if (shift) setShift(false);
      };

      if (active.action === 'shift') {
        setShift((on) => !on);
        return;
      }
      if (active.action === 'back') {
        const at = Math.max(0, Math.min(caretRef.current, state.expression.length));
        if (at === 0) return release();
        historyRef.current = -1;
        setState((current) => ({
          ...current,
          expression: current.expression.slice(0, at - 1) + current.expression.slice(at),
          lines: { ...current.lines, calc: '' },
          errors: { ...current.errors, calc: '' },
        }));
        placeCaret(at - 1);
        return release();
      }
      if (active.action === 'clear') {
        historyRef.current = -1;
        setState((current) => ({
          ...current,
          expression: '',
          lines: { ...current.lines, calc: '' },
          errors: { ...current.errors, calc: '' },
        }));
        placeCaret(0);
        return release();
      }
      if (active.action === 'caretLeft' || active.action === 'caretRight') {
        const step = active.action === 'caretLeft' ? -1 : 1;
        placeCaret(Math.max(0, Math.min(caretRef.current + step, state.expression.length)));
        return release();
      }
      // The up arrow walks the history the way the machine's replay pad does: newest entry first, wrapping.
      if (active.action === 'history') {
        if (state.history.length === 0) return release();
        historyRef.current = (historyRef.current + 1) % state.history.length;
        const row = state.history[historyRef.current];
        setState((current) => ({
          ...current,
          expression: row.expression,
          lines: { ...current.lines, calc: '' },
          errors: { ...current.errors, calc: '' },
        }));
        placeCaret(row.expression.length);
        return release();
      }
      if (active.action === 'ans') {
        if (state.ans === null) return release();
        append(show(state.ans));
        return release();
      }
      if (active.action === 'memory') {
        if (state.memory === null) return release();
        append(show(state.memory));
        return release();
      }
      // M+ keeps whatever answer is on the display, which is the number the teacher would have written down.
      if (active.action === 'store') {
        patch({ memory: state.lines.calc === '' ? null : number(state.lines.calc) });
        return release();
      }
      if (active.action === 'equals') {
        historyRef.current = -1;
        evaluate(state.expression);
        return release();
      }
      append(active.insert);
      return release();
    },
    [append, evaluate, patch, placeCaret, shift, show, state.ans, state.expression, state.history, state.lines.calc, state.memory],
  );

  const submit = useCallback(() => evaluate(state.expression), [evaluate, state.expression]);

  // A key reads its own symbol aloud, and only the ones that are not words of their own ask the dictionary.
  // A dotted name is a translation key; a lone digit or bracket is its own name.
  const keyName = (key) => (/^[a-z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(key.aria) ? t(key.aria) : key.aria);

  const calculatorBody = (
    <div className="calc__layout">
      <div className="calc__machine">
        <div className="lcd" dir="ltr">
          <div className="lcd__status">
            <span className={`lcd__flag${shift ? ' lcd__flag--on' : ''}`}>S</span>
            <span className="lcd__flag lcd__flag--on">{angleMode === 'deg' ? 'D' : 'R'}</span>
            <span className={`lcd__flag${state.memory === null ? '' : ' lcd__flag--on'}`}>M</span>
            {state.history[0] ? (
              <span className="lcd__last">
                {state.history[0].expression} = {state.history[0].answer}
              </span>
            ) : null}
          </div>
          <input
            ref={inputRef}
            className="lcd__input"
            value={state.expression}
            onChange={(event) => {
              caretRef.current = event.target.selectionStart ?? event.target.value.length;
              historyRef.current = -1;
              return setState((current) => ({
                ...current,
                expression: event.target.value,
                lines: { ...current.lines, calc: '' },
                errors: { ...current.errors, calc: '' },
              }));
            }}
            // Typing, clicking and the arrow keys all move the caret without a key of ours being pressed, so the
            // ref is kept in step with the field rather than guessed at from the length of the sum.
            onSelect={(event) => {
              caretRef.current = event.target.selectionStart ?? caretRef.current;
            }}
            onKeyDown={(event) => {
              // Typing on a keyboard after "=" follows the same rule as the keys on screen.
              if (justAnswered && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                append(event.key === 'x' ? '*' : event.key);
                return;
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                historyRef.current = -1;
                submit();
              }
            }}
            placeholder={t('calc.input.placeholder')}
            aria-label={t('calc.input.label')}
            spellCheck={false}
          />
          <p className={`lcd__answer${state.errors.calc ? ' lcd__answer--error' : ''}`} aria-live="polite">
            {state.errors.calc ? t(state.errors.calc) : state.lines.calc || t('calc.answer.empty')}
          </p>
        </div>

        <div className={`keypad${shift ? ' keypad--shift' : ''}`} dir="ltr">
          {CALC_KEYS.flat().map((key) => (
            <button
              key={key.id}
              type="button"
              className="keypad__key"
              data-tone={key.tone}
              style={key.span ? { gridColumn: `span ${key.span}` } : undefined}
              aria-pressed={key.action === 'shift' ? shift : undefined}
              title={key.title ? t(key.title) : undefined}
              aria-label={shift && key.shift ? t(key.shift.aria) : keyName(key)}
              // A key answers the moment it is touched. On a board a click only arrives if the finger
              // lifts without moving, so a slightly shaky press was lost and the keys felt heavy.
              onPointerDown={(event) => {
                if (event.pointerType === 'mouse' && event.button !== 0) return;
                event.preventDefault();
                pressKey(key);
              }}
              // Keyboard activation (Enter, Space) still arrives as a click with no pointer behind it.
              onClick={(event) => {
                if (event.detail === 0) pressKey(key);
              }}
            >
              <span className="keypad__legend" aria-hidden="true">
                {key.shift ? key.shift.label : ''}
              </span>
              <span className="keypad__label">{key.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="calc__side">
      <div className="calc__row">
        <Segmented
          options={[
            { value: 'deg', label: t('calc.mode.deg') },
            { value: 'rad', label: t('calc.mode.rad') },
          ]}
          value={angleMode}
          onChange={(next) => update('calcAngleMode', next)}
          ariaLabel={t('calc.mode.label')}
        />
        <label className="calc__field">
          <span>{t('calc.digits')}</span>
          <select value={String(digits)} onChange={(event) => update('calcDigits', Number(event.target.value))}>
            {[4, 6, 8, 10, 12].map((count) => (
              <option key={count} value={String(count)}>
                {count}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="calc__row calc__row--actions">
        <Button variant="outline" onClick={submit} disabled={!state.expression}>
          {t('calc.run')}
        </Button>
        <Button
          variant="primary"
          icon="textTool"
          disabled={!state.lines.calc}
          onClick={() => insert(equation(state.expression, state.lines.calc))}
        >
          {t('calc.put')}
        </Button>
      </div>

      {state.history.length > 0 ? (
        <ul className="calc__history" dir="ltr">
          {state.history.map((row) => (
            <li key={`${row.expression}=${row.answer}`}>
              <button
                type="button"
                onClick={() => {
                  historyRef.current = -1;
                  patch({ expression: row.expression }, 'calc');
                  placeCaret(row.expression.length);
                }}
              >
                <span>{row.expression}</span>
                <b>{row.answer}</b>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      </div>
    </div>
  );

  // ---------------------------------------------------------------- fractions, ratios, proportions, percent

  const computeFraction = () =>
    run('fraction', () => {
      const left = { numerator: state.leftN, denominator: state.leftD };
      const right = { numerator: state.rightN, denominator: state.rightD };
      const value = OPERATIONS[state.operation](left, right);
      return equation(
        `${typedFraction(state.leftN, state.leftD)} ${OPERATOR_TEXT[state.operation]} ${typedFraction(state.rightN, state.rightD)}`,
        fractionAnswer(value),
      );
    });

  const computeDecimal = () =>
    run('decimal', () => {
      const value = number(state.decimal);
      if (value === null) throw new CalcError(CALC_ERROR_KEYS.argument, state.decimal);
      const fraction = decimalToFraction(value);
      if (!fraction) throw new CalcError(CALC_ERROR_KEYS.domain, state.decimal);
      return equation(show(value), fractionAnswer(fraction));
    });

  const computeRatio = () =>
    run('ratio', () => {
      const first = number(state.ratioA);
      const second = number(state.ratioB);
      if (first === null || second === null) throw new CalcError(CALC_ERROR_KEYS.argument, t('calc.ratio.title'));
      return equation(`${show(first)} : ${show(second)}`, ratioToText(simplifyRatio(first, second)));
    });

  const computeProportion = () =>
    run('proportion', () => {
      const values = state.slots.map(number);
      const blanks = values.map((value, index) => (value === null ? index : -1)).filter((index) => index >= 0);
      if (blanks.length !== 1) throw new CalcError(CALC_ERROR_KEYS.argument, t('calc.proportion.needOne'));
      const missing = blanks[0];
      const given = values.filter((value, index) => index !== missing);
      const value = solveProportion(given, missing);
      // The three given terms and the letter x stand in the proportion exactly as the worksheet writes it, so
      // the line on the page can be checked by hand: a/b = c/d is the sum and x = 3/2 is the answer.
      const terms = values.map((term, index) => (index === missing ? 'x' : show(term)));
      return `${terms[0]}/${terms[1]} = ${terms[2]}/${terms[3]}, x = ${fractionAnswer(value)}`;
    });

  const computePart = () =>
    run('part', () => {
      const part = number(state.partOf);
      const whole = number(state.partWhole);
      if (part === null || whole === null) throw new CalcError(CALC_ERROR_KEYS.argument, t('calc.percent.part'));
      return equation(`${show(part)} / ${show(whole)}`, `${show(percentOf(part, whole))}%`);
    });

  const computePercentOf = () =>
    run('percentOf', () => {
      const percent = number(state.pctValue);
      const value = number(state.pctOf);
      if (percent === null || value === null) throw new CalcError(CALC_ERROR_KEYS.argument, t('calc.percent.rate'));
      return equation(`${show(percent)}% of ${show(value)}`, show(valueAtPercent(percent, value)));
    });

  const computeRise = () =>
    run('rise', () => {
      const value = number(state.riseValue);
      const percent = number(state.risePercent);
      if (value === null || percent === null) throw new CalcError(CALC_ERROR_KEYS.argument, t('calc.percent.value'));
      // One box answers both directions: a negative percentage is the fall the teacher meant, so a board gets
      // a single line for "increase by" and "decrease by" rather than two half-filled rows.
      const next = percent < 0 ? decreaseByPercent(value, -percent) : increaseByPercent(value, percent);
      return equation(`${show(value)} ${percent < 0 ? '-' : '+'} ${show(Math.abs(percent))}%`, show(next));
    });

  const computeChange = () =>
    run('change', () => {
      const from = number(state.changeFrom);
      const to = number(state.changeTo);
      if (from === null || to === null) throw new CalcError(CALC_ERROR_KEYS.argument, t('calc.percent.from'));
      const change = percentChange(from, to);
      return equation(`${show(from)} -> ${show(to)}`, `${change >= 0 ? '+' : ''}${show(change)}%`);
    });

  // A block's preview and its "put on page" are the same call: the line the teacher reads is the line the
  // page gets, and a block that was never run still writes its answer the moment the button is pressed.
  const controls = (block, compute) => ({
    text: state.lines[block],
    errorKey: state.errors[block],
    onRun: compute,
    onPut: () => {
      const line = state.lines[block] || compute();
      if (line) insert(line);
    },
  });

  const fractionBody = (
    <>
      <Block title={t('calc.fractions.title')}>
        <div className="calc__fracs" dir="ltr">
          <FractionInput
            values={state}
            keys={['leftN', 'leftD']}
            label={t('calc.fractions.first')}
            onChange={(key, value) => patch({ [key]: value }, 'fraction')}
          />
          <select
            className="calc__operator"
            value={state.operation}
            onChange={(event) => patch({ operation: event.target.value }, 'fraction')}
            aria-label={t('calc.fractions.operator')}
          >
            {Object.keys(OPERATIONS).map((symbol) => (
              <option key={symbol} value={symbol}>
                {OPERATOR_TEXT[symbol]}
              </option>
            ))}
          </select>
          <FractionInput
            values={state}
            keys={['rightN', 'rightD']}
            label={t('calc.fractions.second')}
            onChange={(key, value) => patch({ [key]: value }, 'fraction')}
          />
        </div>
        <ResultLine {...controls('fraction', computeFraction)} />
      </Block>

      <Block title={t('calc.decimal.title')}>
        <NumberInput value={state.decimal} onChange={(value) => patch({ decimal: value }, 'decimal')} label={t('calc.decimal.value')} />
        <ResultLine {...controls('decimal', computeDecimal)} />
      </Block>

      <Block title={t('calc.ratio.title')}>
        <div className="calc__row" dir="ltr">
          <NumberInput value={state.ratioA} onChange={(value) => patch({ ratioA: value }, 'ratio')} label={t('calc.ratio.first')} />
          <span className="calc__op">:</span>
          <NumberInput value={state.ratioB} onChange={(value) => patch({ ratioB: value }, 'ratio')} label={t('calc.ratio.second')} />
        </div>
        <ResultLine {...controls('ratio', computeRatio)} />
      </Block>

      <Block title={t('calc.proportion.title')}>
        <p className="calc__note">{t('calc.proportion.hint')}</p>
        <div className="calc__slots" dir="ltr">
          {state.slots.map((slot, index) => (
            <label key={SLOT_LETTERS[index]} className="calc__slot">
              <span>{SLOT_LETTERS[index]}</span>
              <input
                value={slot}
                onChange={(event) =>
                  patch({ slots: state.slots.map((current, at) => (at === index ? event.target.value : current)) }, 'proportion')
                }
                inputMode="decimal"
                aria-label={`${t('calc.proportion.slot')} ${SLOT_LETTERS[index]}`}
              />
            </label>
          ))}
        </div>
        <ResultLine {...controls('proportion', computeProportion)} />
      </Block>

      <Block title={t('calc.percent.title')}>
        <div className="calc__row" dir="ltr">
          <NumberInput value={state.partOf} onChange={(value) => patch({ partOf: value }, 'part')} label={t('calc.percent.part')} />
          <span className="calc__op">/</span>
          <NumberInput value={state.partWhole} onChange={(value) => patch({ partWhole: value }, 'part')} label={t('calc.percent.whole')} />
          <span className="calc__op">=</span>
          <span className="calc__static">%</span>
        </div>
        <ResultLine {...controls('part', computePart)} />

        <div className="calc__row" dir="ltr">
          <NumberInput value={state.pctValue} onChange={(value) => patch({ pctValue: value }, 'percentOf')} label={t('calc.percent.rate')} />
          <span className="calc__op">% of</span>
          <NumberInput value={state.pctOf} onChange={(value) => patch({ pctOf: value }, 'percentOf')} label={t('calc.percent.total')} />
        </div>
        <ResultLine {...controls('percentOf', computePercentOf)} />

        <div className="calc__row" dir="ltr">
          <NumberInput value={state.riseValue} onChange={(value) => patch({ riseValue: value }, 'rise')} label={t('calc.percent.value')} />
          <span className="calc__op">+/- %</span>
          <NumberInput value={state.risePercent} onChange={(value) => patch({ risePercent: value }, 'rise')} label={t('calc.percent.rate')} />
        </div>
        <ResultLine {...controls('rise', computeRise)} />

        <div className="calc__row" dir="ltr">
          <NumberInput value={state.changeFrom} onChange={(value) => patch({ changeFrom: value }, 'change')} label={t('calc.percent.from')} />
          <span className="calc__op">{'→'}</span>
          <NumberInput value={state.changeTo} onChange={(value) => patch({ changeTo: value }, 'change')} label={t('calc.percent.to')} />
        </div>
        <ResultLine {...controls('change', computeChange)} />
      </Block>
    </>
  );

  // ---------------------------------------------------------------- units

  const dimension = useMemo(() => UNIT_GROUPS.find((group) => group.id === state.unitDimension) || UNIT_GROUPS[0], [state.unitDimension]);

  const computeUnits = () =>
    run('units', () => {
      const value = number(state.unitValue);
      if (value === null) throw new CalcError(CALC_ERROR_KEYS.argument, state.unitValue);
      // conversionText is the engine's own sentence, ASCII end to end, so the line that exports as selectable
      // text is the same line the teacher just read on the panel.
      return conversionText(value, state.unitFrom, state.unitTo, { digits });
    });

  const unitsBody = (
    <>
      <div className="calc__dims">
        <Segmented
          options={UNIT_GROUPS.map((group) => ({ value: group.id, label: t(DIMENSION_LABELS[group.id] || 'calc.dim.label') }))}
          value={state.unitDimension}
          onChange={(next) => {
            const group = UNIT_GROUPS.find((item) => item.id === next) || UNIT_GROUPS[0];
            patch({ unitDimension: group.id, unitFrom: group.units[2]?.id || group.units[0].id, unitTo: group.units[0].id }, 'units');
          }}
          ariaLabel={t('calc.dim.label')}
        />
      </div>
      <div className="calc__row" dir="ltr">
        <NumberInput value={state.unitValue} onChange={(value) => patch({ unitValue: value }, 'units')} label={t('calc.units.value')} wide />
        <select value={state.unitFrom} onChange={(event) => patch({ unitFrom: event.target.value }, 'units')} aria-label={t('calc.units.from')}>
          {dimension.units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.symbol}
            </option>
          ))}
        </select>
        <Button
          variant="ghost"
          icon="fit"
          onClick={() => patch({ unitFrom: state.unitTo, unitTo: state.unitFrom }, 'units')}
          aria-label={t('calc.units.swap')}
          title={t('calc.units.swap')}
        />
        <select value={state.unitTo} onChange={(event) => patch({ unitTo: event.target.value }, 'units')} aria-label={t('calc.units.to')}>
          {dimension.units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.symbol}
            </option>
          ))}
        </select>
      </div>
      <ResultLine {...controls('units', computeUnits)} />
    </>
  );

  if (!open) return null;

  const panelStyle = panelPos
    ? { left: `${panelPos.x}px`, top: `${panelPos.y}px`, right: 'auto' }
    : undefined;

  return (
    <aside className={`calc${large ? ' calc--large' : ''}`} aria-label={t('calc.title')} style={large ? undefined : panelStyle}>
      <header
        className="calc__head"
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        onPointerCancel={onHeaderPointerUp}
      >
        <span className="calc__title">
          <Icon name="calculator" size={20} />
          {t('calc.title')}
        </span>
        <span className="calc__head-actions">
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
      <nav className="calc__tabs" aria-label={t('calc.tabs')}>
        {[
          ['calc', t('calc.tab.calc')],
          ['fraction', t('calc.tab.fraction')],
          ['units', t('calc.tab.units')],
        ].map(([value, label]) => (
          <button key={value} type="button" className="calc__tab" aria-pressed={tab === value} onClick={() => setTab(value)}>
            {label}
          </button>
        ))}
      </nav>
      <div className="calc__body">{tab === 'calc' ? calculatorBody : tab === 'fraction' ? fractionBody : unitsBody}</div>
      <p className="calc__page">{t(viewport ? 'calc.page.hint' : 'calc.page.none', { page: viewport?.pageNumber ?? '' })}</p>
    </aside>
  );
}

function Block({ title, children }) {
  return (
    <fieldset className="calc__block">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}

function NumberInput({ value, onChange, label, wide }) {
  return (
    <input
      className={`calc__number${wide ? ' calc__number--wide' : ''}`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      inputMode="decimal"
      placeholder="0"
      aria-label={label}
    />
  );
}

// The two boxes are stacked with a rule between them because that is the shape a fraction has on the page the
// panel writes into, and a teacher reading a board recognises the pair before reading the numbers.
function FractionInput({ values, keys, label, onChange }) {
  const { t } = useApp();
  return (
    <span className="calc__frac" role="group" aria-label={label}>
      <input
        className="calc__frac-box"
        value={values[keys[0]]}
        onChange={(event) => onChange(keys[0], event.target.value)}
        inputMode="decimal"
        placeholder="0"
        aria-label={t('calc.fractions.numerator')}
      />
      <span className="calc__frac-rule" aria-hidden="true" />
      <input
        className="calc__frac-box"
        value={values[keys[1]]}
        onChange={(event) => onChange(keys[1], event.target.value)}
        inputMode="decimal"
        placeholder="0"
        aria-label={t('calc.fractions.denominator')}
      />
    </span>
  );
}

function ResultLine({ text, errorKey, onRun, onPut }) {
  const { t } = useApp();
  return (
    <div className="calc__result">
      <output className={`calc__output${errorKey ? ' calc__output--error' : ''}`} dir="ltr">
        {errorKey ? t(errorKey) : text || t('calc.answer.empty')}
      </output>
      <Button variant="outline" onClick={onRun}>
        {t('calc.run')}
      </Button>
      <Button variant="primary" icon="textTool" onClick={onPut}>
        {t('calc.put')}
      </Button>
    </div>
  );
}
