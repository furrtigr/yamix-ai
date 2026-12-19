// Yamix Tools API — 3. Text Analyzer Tool
// Counts words, characters, sentences, lines, paragraphs, and detects empty text.

export const textAnalyzerTool = {
  name: 'text_analyzer',
  description:
    'Analyze a text string: count words, characters (with and without spaces), sentences, lines, paragraphs, and detect whether it is empty.',
  version: '1.0.0',
  permissions: ['pure'],
  timeoutMs: 1000,
  parameters: {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        maxLength: 50000,
        description: 'Text to analyze.',
      },
    },
    required: ['text'],
    additionalProperties: false,
  },
  execute(args) {
    const raw = typeof args.text === 'string' ? args.text : '';
    const trimmed = raw.trim();
    const isEmpty = trimmed.length === 0;

    if (isEmpty) {
      return {
        isEmpty: true,
        words: 0,
        chars: raw.length,
        charsNoSpaces: 0,
        sentences: 0,
        lines: raw ? raw.split(/\r?\n/).length : 0,
        paragraphs: 0,
        summary: 'empty text (0 words)',
      };
    }

    const words = trimmed.split(/[\s\u00A0]+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
    const chars = raw.length;
    const charsNoSpaces = raw.replace(/\s+/g, '').length;
    const sentences = trimmed
      .split(/[.!?…]+(?:\s|$)/)
      .map((s) => s.trim())
      .filter(Boolean).length || 1;
    const lines = raw.split(/\r?\n/).length;
    const paragraphs = trimmed.split(/\r?\n\s*\r?\n/).filter((p) => p.trim()).length || 1;

    return {
      isEmpty: false,
      words,
      chars,
      charsNoSpaces,
      sentences,
      lines,
      paragraphs,
      summary: `${words} words, ${chars} chars, ${sentences} sentences`,
    };
  },
};
