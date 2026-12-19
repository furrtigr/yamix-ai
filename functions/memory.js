// Yamix AI — Hierarchical Memory (L1/L2/L3) & Structured Fact Compression
// External counterpart to Sliding Window (L1) + HCA (L2/L3) — WITHOUT blurring exact details.
// Zero extra LLM sub-requests: pure deterministic extraction preserving names, numbers,
// versions, file paths, decisions, and hard constraints from long conversations.

export const HOT_WINDOW_SIZE = 8;
export const MAX_HISTORY_READ = 120;
export const MAX_MEMORY_BLOCK_CHARS = 2200;
const EPISODE_GROUP_SIZE = 4;

const CONSTRAINT_RE = /(?:^|[\s,;(])(не\s+(?:делай|используй|добавляй|меняй|трогай|пиши|отправляй|включай|удаляй)|без\s+\S+|только\s+\S+|строго\s+\S+|максимум\s+\d+|не\s+более\s+\d+|обязательно|запрещ|нельзя|must\s+not|never\s+\S+|do\s+not\s+\S+|don't\s+\S+|strictly|at\s+most\s+\d+|only\s+use|no\s+\w+)/i;
const DECISION_RE = /(?:^|[\s,;(])(решил[аи]?|выбрал[аи]?|оставляем|убрал[аи]?|удалил[аи]?|переходим|переключились|начинаем\s+с|добавил[аи]?|внедрил[аи]?|вычеркн|остановимся\s+на|decided|chose|switched\s+to|removed|dropped|keeping|using)/i;
const FACT_RE = /(?:^|[\s,;(])(меня\s+зовут|я\s+из|мой\s+проект|называется|верси[яи]|бюджет|лимит|порт|домен|пароль|ключ|my\s+name\s+is|i\s+live\s+in|project\s+is|version\s+v?\d|limit\s+is|budget\s+is|max\s+is)/i;
const ENTITY_RE = /(?:\/api\/[a-z0-9/_-]+|[a-z0-9_-]+\.(?:js|mjs|ts|tsx|css|html|json|md|py|sql|webp|png)|v\d+\.\d+(?:\.\d+)?)/gi;
const VERSION_NUM_RE = /\b(v\d+\.\d+(?:\.\d+)?|\d[\d\s,.]*\s*(?:req\/day|запрос\w*|токен\w*|%|ms|мс|сек|мин|GB|MB|KB|B|T))\b/gi;

function normalizeLine(s, maxLen = 140) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function splitSentences(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/(?<=[.!?;\n])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 6 && s.length <= 220);
}

function pushUnique(arr, value, maxItems) {
  if (!value || arr.length >= maxItems) return;
  const key = value.toLowerCase();
  if (arr.some((x) => x.toLowerCase() === key)) return;
  arr.push(value);
}

// Extract structured L3 fact graph (constraints, decisions, facts, entities, relations)
export function extractFactGraph(olderMessages = []) {
  const constraints = [];
  const decisions = [];
  const facts = [];
  const entities = [];
  const relations = [];

  for (const msg of olderMessages) {
    if (!msg || !msg.content) continue;
    const raw = String(msg.content);
    const sentences = splitSentences(raw);

    // Entities (files, API routes, versions)
    const entMatches = raw.match(ENTITY_RE) || [];
    for (const e of entMatches) {
      pushUnique(entities, e.toLowerCase(), 18);
    }

    // Explicit relations between two entities mentioned in the same sentence
    for (const s of sentences) {
      const lower = s.toLowerCase();
      if (CONSTRAINT_RE.test(s) && msg.role === 'user') {
        pushUnique(constraints, normalizeLine(s, 120), 10);
      } else if (DECISION_RE.test(s)) {
        pushUnique(decisions, normalizeLine(s, 120), 10);
      } else if (FACT_RE.test(s) || VERSION_NUM_RE.test(s)) {
        pushUnique(facts, normalizeLine(s, 120), 12);
      }

      const pair = lower.match(ENTITY_RE) || [];
      if (pair.length >= 2 && pair[0] !== pair[1] && relations.length < 8) {
        const rel = [pair[0], msg.role === 'user' ? 'req->' : 'ref->', pair[1]];
        const sig = rel.join('|');
        if (!relations.some((r) => r.join('|') === sig)) {
          relations.push(rel);
        }
      }
    }
  }

  return {
    constraints,
    decisions,
    facts,
    entities,
    relations,
  };
}

// Compress older messages into L2 episodic digests (grouped turns)
export function buildEpisodes(olderMessages = [], groupSize = EPISODE_GROUP_SIZE) {
  const episodes = [];
  for (let i = 0; i < olderMessages.length; i += groupSize) {
    const chunk = olderMessages.slice(i, i + groupSize);
    const firstUser = chunk.find((m) => m.role === 'user');
    const lastAssistant = [...chunk].reverse().find((m) => m.role === 'assistant');
    const parts = [];
    if (firstUser) parts.push(`U: ${normalizeLine(firstUser.content, 85)}`);
    if (lastAssistant) parts.push(`A: ${normalizeLine(lastAssistant.content, 85)}`);
    if (parts.length) {
      episodes.push(`E${episodes.length + 1}: ${parts.join(' | ')}`);
    }
  }
  // Keep newest 8 episodes to bound prompt growth cleanly
  return episodes.slice(-8);
}

// Build complete L1/L2/L3 hierarchical memory payload
export function buildHierarchicalMemory(allMessages = [], {
  hotWindow = HOT_WINDOW_SIZE,
  maxChars = MAX_MEMORY_BLOCK_CHARS,
  maxCharsPerMsg = 8000,
} = {}) {
  const clean = [];
  for (const m of Array.isArray(allMessages) ? allMessages.slice(-MAX_HISTORY_READ) : []) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const text = String(m.content || '').trim();
    if (!text) continue;
    clean.push({ role: m.role, content: text.slice(0, maxCharsPerMsg) });
  }

  const safeHot = Math.max(2, Math.min(20, Math.round(Number(hotWindow) || HOT_WINDOW_SIZE)));
  if (clean.length <= safeHot) {
    return {
      memoryPrompt: '',
      hotMessages: clean,
      graph: { constraints: [], decisions: [], facts: [], entities: [], relations: [] },
      episodes: [],
      stats: {
        totalInput: clean.length,
        hotCount: clean.length,
        compressedCount: 0,
        episodesCount: 0,
        factsCount: 0,
        constraintsCount: 0,
        decisionsCount: 0,
        savedChars: 0,
      },
    };
  }

  const splitAt = clean.length - safeHot;
  const older = clean.slice(0, splitAt);
  const hotMessages = clean.slice(splitAt);
  const rawOlderChars = older.reduce((sum, m) => sum + m.content.length, 0);

  const graph = extractFactGraph(older);
  const episodes = buildEpisodes(older);

  // Serialize compactly within maxChars budget
  const compactGraph = {};
  if (graph.constraints.length) compactGraph.constraints = graph.constraints;
  if (graph.decisions.length) compactGraph.decisions = graph.decisions;
  if (graph.facts.length) compactGraph.facts = graph.facts;
  if (graph.entities.length) compactGraph.entities = graph.entities;
  if (graph.relations.length) compactGraph.relations = graph.relations;

  const sections = ['[Yamix Hierarchical Memory — L2 Episodes + L3 Structured Fact Graph]'];
  if (Object.keys(compactGraph).length) {
    sections.push(`L3_FACTS=${JSON.stringify(compactGraph)}`);
  }
  if (episodes.length) {
    sections.push(`L2_EPISODES:\n${episodes.join('\n')}`);
  }
  sections.push('Use these exact facts, constraints, and decisions from earlier in the chat without losing details.');

  let memoryPrompt = sections.join('\n');
  if (memoryPrompt.length > maxChars) {
    memoryPrompt = `${memoryPrompt.slice(0, maxChars - 1)}…`;
  }

  const savedChars = Math.max(0, rawOlderChars - memoryPrompt.length);

  return {
    memoryPrompt,
    hotMessages,
    graph,
    episodes,
    stats: {
      totalInput: clean.length,
      hotCount: hotMessages.length,
      compressedCount: older.length,
      episodesCount: episodes.length,
      factsCount: graph.facts.length,
      constraintsCount: graph.constraints.length,
      decisionsCount: graph.decisions.length,
      savedChars,
    },
  };
}
