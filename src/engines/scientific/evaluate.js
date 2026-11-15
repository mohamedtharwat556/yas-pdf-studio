import { CALC_ERROR_KEYS, CalcError } from './errors.js';
import { CONSTANTS, FUNCTIONS, TRIG_INPUT_FUNCTIONS, power } from './functions.js';
import { parse } from './expression.js';

const DEG = Math.PI / 180;

// A degree sign anywhere in an argument means the argument is already an angle measure, so the trig call that
// wraps it must not convert it with the calculator's mode as well.
function carriesDegrees(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'degrees') return true;
  if (node.value) return carriesDegrees(node.value);
  if (node.left || node.right || node.base || node.exponent) {
    return [node.left, node.right, node.base, node.exponent].some(carriesDegrees);
  }
  if (Array.isArray(node.args)) return node.args.some(carriesDegrees);
  return false;
}

// The tree is walked rather than compiled, because the graph tool replays the same tree two hundred times a
// second with a different x and still has to answer in the same language the calculator does.
export function evaluateNode(node, ctx) {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'constant':
      return CONSTANTS[node.name];
    case 'variable': {
      if (!ctx.vars || !Object.prototype.hasOwnProperty.call(ctx.vars, 'x')) {
        throw new CalcError(CALC_ERROR_KEYS.variable, 'x');
      }
      return ctx.vars.x;
    }
    case 'group':
      return evaluateNode(node.value, ctx);
    case 'negate':
      return -evaluateNode(node.value, ctx);
    case 'add': {
      const left = evaluateNode(node.left, ctx);
      // `200 + 10%` means 200 plus ten percent of 200, which is what a teacher types and a board answers;
      // the percent only borrows the left-hand side at the top of an addition or a subtraction.
      if (node.right.type === 'percent') return left + (left * evaluateNode(node.right.value, ctx)) / 100;
      return left + evaluateNode(node.right, ctx);
    }
    case 'subtract': {
      const left = evaluateNode(node.left, ctx);
      if (node.right.type === 'percent') return left - (left * evaluateNode(node.right.value, ctx)) / 100;
      return left - evaluateNode(node.right, ctx);
    }
    case 'multiply':
      return evaluateNode(node.left, ctx) * evaluateNode(node.right, ctx);
    case 'divide': {
      const divisor = evaluateNode(node.right, ctx);
      if (divisor === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero);
      return evaluateNode(node.left, ctx) / divisor;
    }
    case 'power':
      return power(evaluateNode(node.base, ctx), evaluateNode(node.exponent, ctx));
    case 'percent':
      return evaluateNode(node.value, ctx) / 100;
    case 'degrees':
      return evaluateNode(node.value, ctx) * DEG;
    case 'call': {
      const entry = FUNCTIONS[node.name];
      if (!entry) throw new CalcError(CALC_ERROR_KEYS.unknownFunction, node.name);
      // Written as 30° the angle arrives in radians, so the call answers in radians too, and a learner who
      // leaves the mode on DEG still gets 0.5 for sin(30°) rather than 0.0091.
      const inDegrees = TRIG_INPUT_FUNCTIONS.has(node.name) && node.args.some(carriesDegrees);
      const context = inDegrees ? { ...ctx, angle: 'rad' } : ctx;
      const values = node.args.map((argument) => evaluateNode(argument, context));
      const [minimum, maximum] = entry.args;
      if (values.length < minimum || values.length > maximum) throw new CalcError(CALC_ERROR_KEYS.argument, node.name);
      return entry.apply(values, context);
    }
    default:
      throw new CalcError(CALC_ERROR_KEYS.syntax, node?.type || 'unknown');
  }
}

function finish(value) {
  if (Number.isNaN(value)) throw new CalcError(CALC_ERROR_KEYS.domain);
  if (!Number.isFinite(value)) throw new CalcError(CALC_ERROR_KEYS.overflow);
  return value;
}

export function evaluateAst(ast, { angleMode = 'deg', vars = {} } = {}) {
  const context = { angle: angleMode === 'rad' ? 'rad' : 'deg', vars };
  return finish(evaluateNode(ast, context));
}

export function calculate(source, options = {}) {
  return evaluateAst(parse(source), options);
}

export default { evaluateNode, evaluateAst, calculate };
