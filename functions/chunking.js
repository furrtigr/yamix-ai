// Yamix AI — Chunking + Retrieval (Map-Reduce external counterpart to DeepSeek CSA)
// Splits oversized inputs/documents/logs into overlapping chunks, ranks them via fast
// zero-token BM25-like scoring against the user's question, and keeps top-k relevant chunks.

export const DEFAULT_CHUNK_SIZE = 1400;
export const DEFAULT_CHUNK_OVERLAP = 180;
export const CHUNK_TRIGGER_CHARS = 4500;
export const MAX_RAW_INPUT_CHARS = 60_000;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'have', 'has', 'had', 'not', 'but', 'you', 'your', 'can', 'will', 'what', 'how', 'why', 'when', 'where',
  'это', 'как', 'что', 'для', 'или', 'при', 'без', 'под', 'над', 'про', 'все', 'ещё', 'уже', 'так', 'вот', 'где', 'кто', 'чем', 'тем', 'его', 'она', 'они', 'мой', 'моя', 'наш', 'ваш', 'есть', 'нет', 'быть', 'если', 'тоже',
]);

function tokenize(text) {
  const words = String(text || '')
    .toLowerCase()
    .match(/[\p{L}\p{N}_.-]{3,}/gu);
  if (!words) return [];
  return words.filter((w) => !STOP_WORDS.has(w));
}

export function splitIntoChunks(text, { chunkSize = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_CHUNK_OVERLAP } = {}) {
  const raw = String(text || '');
  if (!raw.trim()) return [];
  const size = Math.max(300, Math.min(4000, Math.round(Number(chunkSize) || DEFAULT_CHUNK_SIZE)));
  const ov = Math.max(0, Math.min(Math.floor(size / 2), Math.round(Number(overlap) || DEFAULT_CHUNK_OVERLAP)));

  if (raw.length <= size) {
    return [{ index: 0, start: 0, end: raw.length, text: raw }];
  }

  const chunks = [];
  let start = 0;
  let index = 0;
  while (start < raw.length && chunks.length < 80) {
    let end = Math.min(raw.length, start + size);
    // Prefer snapping to a paragraph/newline boundary near the end
    if (end < raw.length) {
      const windowStart = Math.max(start + Math.floor(size * 0.65), end - 260);
      const slice = raw.slice(windowStart, end);
      const paraBreak = slice.lastIndexOf('\n\n');
      const lineBreak = slice.lastIndexOf('\n');
      if (paraBreak !== -1) end = windowStart + paraBreak + 2;
      else if (lineBreak !== -1) end = windowStart + lineBreak + 1;
    }
    const piece = raw.slice(start, end);
    chunks.push({ index: index++, start, end, text: piece });
    if (end >= raw.length) break;
    start = Math.max(start + 1, end - ov);
  }
  return chunks;
}

// Fast zero-token BM25-like relevance scorer (CSA lightning-indexer analog)
export function scoreChunks(chunks, queryText) {
  if (!chunks.length) return [];
  const qTokens = tokenize(queryText);
  const qUnique = [...new Set(qTokens)];
  const avgLen = chunks.reduce((s, c) => s + Math.max(1, c.text.length), 0) / chunks.length;

  // Document frequency for IDF weighting
  const df = new Map();
  const tokenized = chunks.map((c) => {
    const toks = tokenize(c.text);
    const unique = new Set(toks);
    for (const t of unique) df.set(t, (df.get(t) || 0) + 1);
    return toks;
  });

  const N = chunks.length;
  const k1 = 1.2;
  const b = 0.75;

  return chunks.map((chunk, i) => {
    const toks = tokenized[i];
    const counts = new Map();
    for (const t of toks) counts.set(t, (counts.get(t) || 0) + 1);
    const dl = Math.max(1, chunk.text.length);

    let score = 0;
    for (const qt of qUnique) {
      const tf = counts.get(qt) || 0;
      if (!tf) continue;
      const nq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      const norm = tf * (k1 + 1) / (tf + k1 * (1 - b + b * (dl / avgLen)));
      score += idf * norm;
    }

    // Light bonus for headings / key error lines / numbers inside logs
    if (/(^|\n)(#{1,3}\s|error|exception|fail|важно|итог|conclusion)/i.test(chunk.text)) {
      score += 0.25;
    }

    return { ...chunk, score: Math.round(score * 1000) / 1000 };
  });
}

// Extract top-k relevant chunks fitting within maxOutputChars while keeping original order.
export function compressWithChunkRetrieval(text, queryText = '', {
  triggerChars = CHUNK_TRIGGER_CHARS,
  maxOutputChars = 7600,
  chunkSize = DEFAULT_CHUNK_SIZE,
  overlap = DEFAULT_CHUNK_OVERLAP,
  topK = 4,
} = {}) {
  const raw = String(text || '');
  if (raw.length <= triggerChars) {
    return {
      text: raw,
      chunked: false,
      stats: { totalChunks: 1, selectedChunks: 1, rawChars: raw.length, outputChars: raw.length },
    };
  }

  const bounded = raw.slice(0, MAX_RAW_INPUT_CHARS);
  const chunks = splitIntoChunks(bounded, { chunkSize, overlap });
  // Use the head of the message as query hint when no explicit query is supplied
  const hint = queryText && queryText.trim().length >= 4
    ? queryText
    : `${bounded.slice(0, 400)} ${bounded.slice(-400)}`;
  const scored = scoreChunks(chunks, hint);

  // Pick top-k by relevance score (always include chunk #0 for context intro and last chunk for trailing question)
  const pickedSet = new Set([0, chunks.length - 1]);
  const byScore = [...scored].sort((a, b) => b.score - a.score || a.index - b.index);
  for (const c of byScore) {
    if (pickedSet.size >= Math.max(2, topK)) break;
    pickedSet.add(c.index);
  }

  const ordered = [...pickedSet].sort((a, b) => a - b).map((idx) => scored[idx]);
  let used = 0;
  const parts = [];
  for (const c of ordered) {
    const header = `[Chunk ${c.index + 1}/${chunks.length} · score=${c.score}]\n`;
    const budget = maxOutputChars - used - header.length - 40;
    if (budget <= 120) break;
    const body = c.text.length > budget ? `${c.text.slice(0, budget)}…` : c.text;
    const block = `${header}${body}`;
    parts.push(block);
    used += block.length + 6;
  }

  const finalText =
    `[Yamix Chunking+Retrieval: selected ${parts.length}/${chunks.length} relevant chunks from ${raw.length} chars]\n\n` +
    parts.join('\n\n---\n\n');

  return {
    text: finalText.slice(0, maxOutputChars),
    chunked: true,
    stats: {
      totalChunks: chunks.length,
      selectedChunks: parts.length,
      rawChars: raw.length,
      outputChars: Math.min(finalText.length, maxOutputChars),
    },
  };
}
