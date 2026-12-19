// Yamix Tools API — 1. Calculator Tool (pure, ZERO eval / ZERO new Function)
// Supports:
//   • Explicit operations: add, subtract, multiply, divide, percent
//   • Safe recursive-descent arithmetic expression parser (+, -, *, /, %, ^, parentheses)

function roundClean(num) {
  if (!Number.isFinite(num)) throw new Error('Result is not a finite number');
  if (Math.abs(num) < 1e-12) return 0;
  return Number(num.toPrecision(12));
}

// Recursive-descent math expression parser (sandbox-safe, no eval / Function)
function evaluateExpression(expr) {
  const src = String(expr || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/,/g, '.')
    .replace(/\s+/g, '');

  if (!src) throw new Error('Empty expression');
  if (src.length > 200) throw new Error('Expression too long (max 200 chars)');
  if (!/^[0-9+\-*/%^().]+$/.test(src)) {
    throw new Error('Expression contains unsupported characters');
  }

  let pos = 0;
  let steps = 0;
  const maxSteps = 500;
  const tick = () => {
    if (++steps > maxSteps) throw new Error('Expression too complex');
  };

  function parseExpression() {
    tick();
    let left = parseTerm();
    while (pos < src.length && (src[pos] === '+' || src[pos] === '-')) {
      const op = src[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    tick();
    let left = parsePower();
    while (pos < src.length && (src[pos] === '*' || src[pos] === '/' || src[pos] === '%')) {
      const op = src[pos++];
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        // Modulo if followed by operand, otherwise handled in parsePrimary postfix %
        if (right === 0) throw new Error('Modulo by zero');
        left %= right;
      }
    }
    return left;
  }

  function parsePower() {
    tick();
    let base = parseUnary();
    if (pos < src.length && src[pos] === '^') {
      pos++;
      const exp = parsePower();
      if (Math.abs(exp) > 1000) throw new Error('Exponent out of safe range');
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    tick();
    if (src[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (src[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePostfix();
  }

  function parsePostfix() {
    let val = parsePrimary();
    while (pos < src.length && src[pos] === '%') {
      // Treat trailing '%' as percent (divide by 100) only when not followed by digit/open-paren
      const next = src[pos + 1];
      if (!next || ')+-*/^%'.includes(next)) {
        pos++;
        val = val / 100;
      } else {
        break;
      }
    }
    return val;
  }

  function parsePrimary() {
    tick();
    if (src[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (src[pos] !== ')') throw new Error('Missing closing parenthesis');
      pos++;
      return val;
    }
    const start = pos;
    let dots = 0;
    while (pos < src.length && ((src[pos] >= '0' && src[pos] <= '9') || src[pos] === '.')) {
      if (src[pos] === '.' && ++dots > 1) throw new Error('Invalid number format');
      pos++;
    }
    if (start === pos) throw new Error(`Unexpected token at position ${pos}`);
    const num = Number(src.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return num;
  }

  const result = parseExpression();
  if (pos < src.length) throw new Error(`Unexpected character "${src[pos]}" at position ${pos}`);
  return roundClean(result);
}

export const calculatorTool = {
  name: 'calculator',
  description:
    'Perform exact arithmetic calculations: addition, subtraction, multiplication, division, percentages, or safe math expressions.',
  version: '1.0.0',
  permissions: ['pure'],
  timeoutMs: 1000,
  parameters: {
    type: 'object',
    properties: {
      operation: {
        type: 'string',
        enum: ['add', 'subtract', 'multiply', 'divide', 'percent', 'expression'],
        description: 'Math operation to perform.',
      },
      a: {
        type: 'number',
        description: 'First number (or percentage base value for "percent").',
      },
      b: {
        type: 'number',
        description: 'Second number (or percentage value for "percent", e.g. 15% of a).',
      },
      expression: {
        type: 'string',
        maxLength: 200,
        description: 'Safe arithmetic expression when operation is "expression", e.g. "(125 * 4) + 18%".',
      },
    },
    additionalProperties: false,
  },
  execute(args) {
    if (args.expression && (!args.operation || args.operation === 'expression')) {
      const result = evaluateExpression(args.expression);
      return {
        operation: 'expression',
        expression: args.expression,
        result,
        summary: `${args.expression} = ${result}`,
      };
    }

    const op = args.operation;
    if (typeof args.a !== 'number' || typeof args.b !== 'number') {
      throw new Error('Provide either "expression" or both numeric "a", "b" and "operation"');
    }

    let result;
    let formula;
    switch (op) {
      case 'add':
        result = roundClean(args.a + args.b);
        formula = `${args.a} + ${args.b}`;
        break;
      case 'subtract':
        result = roundClean(args.a - args.b);
        formula = `${args.a} - ${args.b}`;
        break;
      case 'multiply':
        result = roundClean(args.a * args.b);
        formula = `${args.a} * ${args.b}`;
        break;
      case 'divide':
        if (args.b === 0) throw new Error('Division by zero');
        result = roundClean(args.a / args.b);
        formula = `${args.a} / ${args.b}`;
        break;
      case 'percent':
        result = roundClean((args.a * args.b) / 100);
        formula = `${args.b}% of ${args.a}`;
        break;
      default:
        throw new Error(`Unsupported operation: "${String(op)}"`);
    }

    return {
      operation: op,
      a: args.a,
      b: args.b,
      result,
      summary: `${formula} = ${result}`,
    };
  },
};

export { evaluateExpression };
