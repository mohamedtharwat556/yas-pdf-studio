import { CALC_ERROR_KEYS, CalcError } from './errors.js';
import { SYMBOL_IDENTIFIERS, resolveConstant, resolveFunction } from './functions.js';

// A hand-written recursive-descent parser, not eval: the expression comes from a board keyboard and from
// text pasted off a worksheet, and it has to be readable, positionable and incapable of running code.
// It also has to keep its tree, because the graph tool compiles the same tree over a variable x — a string
// that was evaluated once and thrown away could not be plotted.

// Copied worksheet text and an Arabic keyboard bring typographic operators; all three dashes are a minus so
// a pasted `2025–2019` subtracts instead of failing on an invisible character.
const FOLD_OPERATORS = { '−': '-', '–': '-', '—': '-', '×': '*', '·': '*', '∙': '*', '∗': '*', '÷': '/' };
const OPERATOR_CHARACTERS = new Set(['+', '-', '*', '/', '^']);

function isDigit(character) {
  return character >= '0' && character <= '9';
}

function isLetter(character) {
  return (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z');
}

function fold(character) {
  return FOLD_OPERATORS[character] || character;
}

function knownName(text) {
  const lower = String(text).toLowerCase();
  return Boolean(resolveFunction(lower) || resolveConstant(lower) || lower === 'x');
}

export function tokenize(source) {
  const text = String(source == null ? '' : source);
  const tokens = [];
  let index = 0;

  while (index < text.length) {
    const character = fold(text[index]);

    if (character === ' ' || character === '\t' || character === '\n' || character === '\r') {
      index += 1;
      continue;
    }

    if (isDigit(character) || (character === '.' && isDigit(text[index + 1]))) {
      let cursor = index;
      let seenDot = false;
      while (cursor < text.length) {
        const current = text[cursor];
        if (isDigit(current)) {
          cursor += 1;
          continue;
        }
        if (current === '.' && !seenDot) {
          seenDot = true;
          cursor += 1;
          continue;
        }
        break;
      }
      // `2e5` is scientific notation, but `2e` is two times Euler's number, so the exponent is only taken
      // when digits — or a sign and digits — actually follow it.
      const exponent = /^(?:[eE][+-]?\d+)/.exec(text.slice(cursor));
      if (exponent) cursor += exponent[0].length;
      const literal = text.slice(index, cursor);
      const value = Number(literal);
      if (!Number.isFinite(value)) throw new CalcError(CALC_ERROR_KEYS.syntax, literal);
      tokens.push({ type: 'number', value, text: literal, index });
      index = cursor;
      continue;
    }

    if (SYMBOL_IDENTIFIERS[character]) {
      tokens.push({ type: 'identifier', text: SYMBOL_IDENTIFIERS[character], index });
      index += 1;
      continue;
    }

    if (isLetter(character) || character === '_') {
      let cursor = index;
      while (cursor < text.length && (isLetter(text[cursor]) || isDigit(text[cursor]) || text[cursor] === '_')) cursor += 1;
      let word = text.slice(index, cursor);
      // `log2` is one name and `sqrt9` is a name and a number, and the only way to tell them apart is to ask:
      // a run that the calculator knows keeps its digits, an unknown run hands its trailing digits back.
      if (!knownName(word)) {
        const letters = word.replace(/[0-9]+$/, '');
        if (letters && letters !== word && knownName(letters)) {
          word = letters;
          cursor = index + letters.length;
        }
      }
      tokens.push({ type: 'identifier', text: word, index });
      index = cursor;
      continue;
    }

    if (character === '(') {
      tokens.push({ type: 'open', text: '(', index });
      index += 1;
      continue;
    }
    if (character === ')') {
      tokens.push({ type: 'close', text: ')', index });
      index += 1;
      continue;
    }
    if (character === ',') {
      tokens.push({ type: 'comma', text: ',', index });
      index += 1;
      continue;
    }
    if (character === '!') {
      tokens.push({ type: 'factorial', text: '!', index });
      index += 1;
      continue;
    }
    if (character === '%') {
      tokens.push({ type: 'percent', text: '%', index });
      index += 1;
      continue;
    }
    if (character === '°' || character === '˚') {
      tokens.push({ type: 'degree', text: '°', index });
      index += 1;
      continue;
    }
    if (OPERATOR_CHARACTERS.has(character)) {
      tokens.push({ type: 'operator', text: character, index });
      index += 1;
      continue;
    }

    throw new CalcError(CALC_ERROR_KEYS.character, text[index]);
  }

  return tokens;
}

function canStartPrimary(token) {
  return Boolean(token) && (token.type === 'number' || token.type === 'identifier' || token.type === 'open');
}

function canStartOperand(token) {
  return canStartPrimary(token) || (Boolean(token) && token.type === 'operator' && (token.text === '-' || token.text === '+'));
}

function parser(tokens) {
  return { tokens, at: 0 };
}

function peek(state) {
  return state.tokens[state.at] || null;
}

function nextToken(state) {
  const token = state.tokens[state.at];
  state.at += 1;
  return token || null;
}

function expectClose(state) {
  const token = peek(state);
  if (!token || token.type !== 'close') throw new CalcError(CALC_ERROR_KEYS.parenthesis, token ? token.text : '');
  state.at += 1;
}

// The precedence ladder a worksheet expects: addition, then multiplication, then a unary sign, then a power,
// then the suffixes that hug a number. A power binds tighter than a leading minus, so -2^2 is -4 exactly as
// it is marked, and the exponent itself takes a sign so 2^-3 works.
function parsePrimary(state) {
  const token = peek(state);
  if (!token) throw new CalcError(CALC_ERROR_KEYS.empty);

  if (token.type === 'number') {
    nextToken(state);
    return { type: 'number', value: token.value };
  }

  if (token.type === 'open') {
    nextToken(state);
    const inner = parseAdditive(state);
    expectClose(state);
    return { type: 'group', value: inner };
  }

  if (token.type !== 'identifier') throw new CalcError(CALC_ERROR_KEYS.syntax, token.text);

  nextToken(state);
  const name = token.text;
  const functionKey = resolveFunction(name);
  if (functionKey) {
    const open = peek(state);
    if (open && open.type === 'open') {
      nextToken(state);
      const args = [];
      if (peek(state) && peek(state).type !== 'close') {
        args.push(parseAdditive(state));
        while (peek(state) && peek(state).type === 'comma') {
          nextToken(state);
          args.push(parseAdditive(state));
        }
      }
      if (args.length === 0) throw new CalcError(CALC_ERROR_KEYS.argument, name);
      expectClose(state);
      return { type: 'call', name: functionKey, args };
    }
    // √9 and sin 30 are written without brackets on a board and pasted off a worksheet that way, so the name
    // takes the one operand beside it rather than refusing the whole expression. A leading sign belongs to
    // that operand, because ∛-8 and sin -30 have nothing on their left for the minus to subtract from; a
    // minus that arrives after the operand has been read is still the subtraction it looks like.
    if (canStartOperand(open)) {
      return { type: 'call', name: functionKey, args: [parseUnary(state)] };
    }
    throw new CalcError(CALC_ERROR_KEYS.parenthesis, `${name}(`);
  }

  const constantKey = resolveConstant(name);
  if (constantKey) return { type: 'constant', name: constantKey };

  // Only one symbol is a placeholder, and it keeps the graph tool's `y = f(x)` from needing a second parser.
  if (name.toLowerCase() === 'x') return { type: 'variable' };

  throw new CalcError(CALC_ERROR_KEYS.unknownSymbol, name);
}

function parsePostfix(state) {
  let node = parsePrimary(state);
  for (;;) {
    const token = peek(state);
    if (!token) break;
    if (token.type === 'factorial') {
      nextToken(state);
      node = { type: 'call', name: 'fact', args: [node] };
      continue;
    }
    if (token.type === 'percent') {
      nextToken(state);
      node = { type: 'percent', value: node };
      continue;
    }
    if (token.type === 'degree') {
      nextToken(state);
      // `30°` keeps its own unit rather than borrowing the mode, so the evaluator turns it into radians here
      // and tells a trig call not to convert its argument a second time.
      node = { type: 'degrees', value: node };
      continue;
    }
    break;
  }
  return node;
}

function parsePower(state) {
  const base = parsePostfix(state);
  const token = peek(state);
  if (token && token.type === 'operator' && token.text === '^') {
    nextToken(state);
    return { type: 'power', base, exponent: parseUnary(state) };
  }
  return base;
}

function parseUnary(state) {
  const token = peek(state);
  if (token && token.type === 'operator' && (token.text === '-' || token.text === '+')) {
    nextToken(state);
    const value = parseUnary(state);
    return token.text === '-' ? { type: 'negate', value } : value;
  }
  return parsePower(state);
}

function parseMultiplicative(state) {
  let left = parseUnary(state);
  for (;;) {
    const token = peek(state);
    if (!token) break;
    let operator = null;
    if (token.type === 'operator' && (token.text === '*' || token.text === '/')) {
      nextToken(state);
      operator = token.text;
    } else if (token.type === 'identifier' && resolveFunction(token.text) === 'mod') {
      // `17 mod 5` reads the way a learner says it; `mod(17,5)` is still available as a function.
      nextToken(state);
      operator = 'mod';
    } else if (canStartPrimary(token)) {
      // 2π, 3(4+5) and (2)(3) all mean multiply, and a board keyboard has no key for the sign between them.
      operator = '*';
    } else {
      break;
    }
    const right = parseUnary(state);
    if (operator === 'mod') {
      left = { type: 'call', name: 'mod', args: [left, right] };
    } else {
      left = { type: operator === '*' ? 'multiply' : 'divide', left, right };
    }
  }
  return left;
}

function parseAdditive(state) {
  let left = parseMultiplicative(state);
  for (;;) {
    const token = peek(state);
    if (!token || token.type !== 'operator' || (token.text !== '+' && token.text !== '-')) break;
    nextToken(state);
    const right = parseMultiplicative(state);
    left = { type: token.text === '+' ? 'add' : 'subtract', left, right };
  }
  return left;
}

export function parse(source) {
  const tokens = tokenize(source);
  if (tokens.length === 0) throw new CalcError(CALC_ERROR_KEYS.empty);
  const state = parser(tokens);
  const tree = parseAdditive(state);
  const leftover = peek(state);
  if (leftover) throw new CalcError(CALC_ERROR_KEYS.syntax, leftover.text);
  return tree;
}

// A result line written onto a worksheet has to stay real, selectable text inside the PDF, and the standard
// fonts encode WinAnsi only (Phase 04). The Greek letters and the radical are the two things a teacher types
// that fall outside it, so they are spelled the way the parser's own names are spelled; ×, ÷ and ° are inside
// Latin-1 and stay exactly as written, because a sheet should read the way it was typed.
const DASH_TO_MINUS = { '−': '-', '–': '-', '—': '-' };

export function toAscii(source) {
  const text = String(source == null ? '' : source);
  let out = '';
  for (const character of text) {
    if (SYMBOL_IDENTIFIERS[character]) {
      out += SYMBOL_IDENTIFIERS[character];
      continue;
    }
    if (DASH_TO_MINUS[character]) {
      out += DASH_TO_MINUS[character];
      continue;
    }
    if (character.codePointAt(0) <= 0xff) out += character;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export default { tokenize, parse, toAscii };
