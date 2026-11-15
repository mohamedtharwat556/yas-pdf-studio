// Every failure a teacher can cause from the keypad has to reach the screen as a sentence, not a stack
// trace, so the engine throws a key and the interface translates it. The key lives here because the parser,
// the function table and the unit table all raise the same family of answers.
export const CALC_ERROR_KEYS = {
  empty: 'calc.error.empty',
  character: 'calc.error.character',
  syntax: 'calc.error.syntax',
  parenthesis: 'calc.error.parenthesis',
  unknownSymbol: 'calc.error.unknownSymbol',
  unknownFunction: 'calc.error.unknownFunction',
  argument: 'calc.error.argument',
  divideByZero: 'calc.error.divideByZero',
  domain: 'calc.error.domain',
  overflow: 'calc.error.overflow',
  unknownUnit: 'calc.error.unknownUnit',
  unitDimension: 'calc.error.unitDimension',
  variable: 'calc.error.variable',
};

export class CalcError extends Error {
  constructor(key, detail = '') {
    super(detail ? `${key} ${detail}` : key);
    this.name = 'CalcError';
    this.key = key;
    this.detail = String(detail || '');
  }
}

// The panel catches anything at all, so an unexpected throw still shows a line instead of killing the tab.
export function asCalcError(error) {
  if (error instanceof CalcError) return error;
  const failure = new CalcError(CALC_ERROR_KEYS.syntax, error?.message || '');
  failure.cause = error;
  return failure;
}

export default { CALC_ERROR_KEYS, CalcError, asCalcError };
