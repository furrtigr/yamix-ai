// Yamix Tools API — 4. JSON Formatter & Validator Tool
// Supports: validate JSON, pretty-print (indent), minify (compact), syntax error diagnostics (line/column).

function locateJsonError(input, message) {
  const posMatch = String(message || '').match(/position\s+(\d+)/i);
  if (posMatch) {
    const pos = Math.min(input.length, Number(posMatch[1]));
    const before = input.slice(0, pos);
    const lines = before.split('\n');
    return {
      position: pos,
      line: lines.length,
      column: lines[lines.length - 1].length + 1,
    };
  }
  const lcMatch = String(message || '').match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lcMatch) {
    return {
      position: null,
      line: Number(lcMatch[1]),
      column: Number(lcMatch[2]),
    };
  }
  return { position: null, line: null, column: null };
}

export const jsonFormatterTool = {
  name: 'json_formatter',
  description:
    'Validate JSON syntax, locate syntax errors (line/column/position), pretty-print formatted JSON, or minify JSON into compact form.',
  version: '1.0.0',
  permissions: ['pure'],
  timeoutMs: 1000,
  parameters: {
    type: 'object',
    properties: {
      input: {
        type: 'string',
        maxLength: 50000,
        description: 'Raw JSON string to validate or format.',
      },
      mode: {
        type: 'string',
        enum: ['validate', 'pretty', 'minify'],
        description: 'Operation mode: "validate", "pretty" (default), or "minify".',
      },
      indent: {
        type: 'integer',
        minimum: 1,
        maximum: 8,
        description: 'Indentation spaces for "pretty" mode (default 2).',
      },
    },
    required: ['input'],
    additionalProperties: false,
  },
  execute(args) {
    const raw = typeof args.input === 'string' ? args.input : '';
    const mode = args.mode || 'pretty';
    const indent = Number.isInteger(args.indent) ? Math.max(1, Math.min(8, args.indent)) : 2;

    if (!raw.trim()) {
      return {
        valid: false,
        mode,
        error: 'Empty JSON input',
        line: 1,
        column: 1,
        position: 0,
        summary: 'invalid JSON (empty)',
      };
    }

    try {
      const parsed = JSON.parse(raw);
      const kind = Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed;
      const keysCount = kind === 'object' ? Object.keys(parsed).length : undefined;
      const length = Array.isArray(parsed) ? parsed.length : undefined;

      if (mode === 'validate') {
        return {
          valid: true,
          mode,
          kind,
          keysCount,
          length,
          summary: `valid JSON (${kind})`,
        };
      }

      const formatted = mode === 'minify' ? JSON.stringify(parsed) : JSON.stringify(parsed, null, indent);
      return {
        valid: true,
        mode,
        kind,
        keysCount,
        length,
        sizeBefore: raw.length,
        sizeAfter: formatted.length,
        formatted,
        summary: `valid JSON · ${mode} (${formatted.length} chars)`,
      };
    } catch (err) {
      const message = String(err?.message || err || 'SyntaxError');
      const loc = locateJsonError(raw, message);
      return {
        valid: false,
        mode,
        error: message,
        ...loc,
        summary: loc.line
          ? `invalid JSON at line ${loc.line}, col ${loc.column}`
          : 'invalid JSON syntax error',
      };
    }
  },
};
