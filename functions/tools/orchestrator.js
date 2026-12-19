// Yamix Tools API — AI Orchestrator
// Bridges Yamix Chat <-> Tool Registry <-> Isolated Sandbox <-> Tool Result Processor.
// Supports:
//   1. Fast deterministic tool detection (zero extra LLM roundtrip for math, date/time, JSON, text stats)
//   2. Model-driven <tool_call>{"name":"...","arguments":{...}}</tool_call> parsing (works across ALL providers)
//   3. Sequential multi-step chaining (up to maxSteps) & parallel execution (Promise.allSettled)

const TOOL_CALL_RE = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
const ASK_USER_RE = /<ask_user>\s*([\s\S]*?)\s*<\/ask_user>/i;
const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"')\]»]+/gi;

// Parse & strictly validate <ask_user>{...}</ask_user> structured clarification card payload
// Supports 1–6 questions, 2–6 options per question, optional custom free-text response.
export function parseAskUserPayload(text) {
  const src = String(text || '');
  const match = src.match(ASK_USER_RE);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[1]);
    const list = Array.isArray(raw?.questions) ? raw.questions : Array.isArray(raw) ? raw : [];
    const questions = [];
    for (let i = 0; i < Math.min(6, list.length); i++) {
      const q = list[i];
      if (!q || typeof q !== 'object') continue;
      const question = String(q.question || q.text || '').trim().slice(0, 280);
      if (!question) continue;
      const rawOpts = Array.isArray(q.options) ? q.options : [];
      const options = [];
      for (let j = 0; j < Math.min(6, rawOpts.length); j++) {
        const o = rawOpts[j];
        if (!o || typeof o !== 'object') continue;
        const label = String(o.label || o.title || '').trim().slice(0, 120);
        if (!label) continue;
        options.push({
          id: String(o.id || `opt_${j + 1}`).trim().slice(0, 40),
          label,
          description: String(o.description || o.desc || '').trim().slice(0, 280),
        });
      }
      if (options.length < 2) continue;
      questions.push({
        id: String(q.id || `q_${i + 1}`).trim().slice(0, 40),
        question,
        allowCustomResponse: q.allowCustomResponse !== false,
        options,
      });
    }
    return questions.length ? { questions } : null;
  } catch {
    return null;
  }
}

export function stripAskUserTags(text) {
  return String(text || '').replace(/<ask_user>\s*[\s\S]*?\s*<\/ask_user>/gi, '').trim();
}

const DATE_TIME_RE = /(?:^|\s)(какой\s+сегодня\s+день|какое\s+сегодня\s+число|какая\s+сегодня\s+дата|который\s+час|сколько\s+сейчас\s+времени|текущая\s+дата|текущее\s+время|день\s+недели|сколько\s+дней\s+до|разница\s+между\s+датами|what\s+(?:is\s+the\s+)?(?:date|time|day)|current\s+(?:date|time)|days\s+(?:until|between)|day\s+of\s+(?:the\s+)?week)/i;
const TEXT_ANALYZE_RE = /(посчитай\s+(?:количество\s+)?(?:слов|символов|предложений)|сколько\s+(?:слов|символов|предложений|букв)\s+в|анализ\s+текста|word\s+count|count\s+(?:words|chars|characters|sentences)|analyze\s+(?:this\s+)?text)/i;
const JSON_TOOL_RE = /(проверь\s+json|валид\w*\s+json|отформатируй\s+json|форматируй\s+json|сожми\s+json|минифицируй\s+json|validate\s+json|format\s+json|pretty\s+json|minify\s+json)/i;
const MATH_PREFIX_RE = /(?:посчитай|вычисли|сколько\s+будет|calculate|compute|solve|=)\s*[:\-]?\s*/i;
const PERCENT_RU_RE = /(\d+(?:[.,]\d+)?)\s*%\s*(?:от|of)\s*(\d+(?:[.,]\d+)?)/i;
const PURE_MATH_RE = /^[\s0-9+\-*/%^().,×÷−]+$/;

function extractJsonSnippet(text) {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  const start = text.search(/[{[]/);
  if (start === -1) return '';
  const endObj = text.lastIndexOf('}');
  const endArr = text.lastIndexOf(']');
  const end = Math.max(endObj, endArr);
  if (end <= start) return '';
  return text.slice(start, end + 1).trim();
}

function extractQuotedText(text) {
  const fence = text.match(/```(?:text|txt)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1];
  const colonIdx = text.indexOf(':');
  if (colonIdx !== -1 && colonIdx < text.length - 1) {
    return text.slice(colonIdx + 1).trim().replace(/^["«']|["»']$/g, '');
  }
  const q = text.match(/["«]([^"»]{2,})["»]/);
  return q ? q[1] : '';
}

function extractArithmeticExpr(text) {
  const cleaned = text
    .replace(MATH_PREFIX_RE, '')
    .replace(/[?？=]+$/g, '')
    .trim();
  if (!cleaned || cleaned.length > 160) return '';
  // Must contain at least one digit and one arithmetic operator
  if (!/\d/.test(cleaned) || !/[+\-*/^×÷−%]/.test(cleaned)) return '';
  if (PURE_MATH_RE.test(cleaned)) return cleaned;
  // Also allow inline expression directly after a trigger phrase, e.g. "сколько будет (25 + 5) * 3?"
  const inline = text.match(/(?:посчитай|вычисли|сколько\s+будет|calculate|compute)\s*[:\-]?\s*([0-9+\-*/%^().,×÷−\s]{3,120})/i);
  if (inline) {
    const candidate = inline[1].trim();
    if (/\d/.test(candidate) && /[+\-*/^×÷−%]/.test(candidate)) return candidate;
  }
  return '';
}

function extractDateDiffArgs(text) {
  const dates = [...text.matchAll(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\b/g)].map((m) => m[1]);
  if (dates.length >= 2) return { action: 'diff', fromDate: dates[0], toDate: dates[1] };
  if (dates.length === 1) return { action: 'diff', toDate: dates[0] };
  return null;
}

function extractTimezoneHint(text) {
  if (/нью[- ]?йорк|new york|\best\b|\bedt\b/i.test(text)) return 'America/New_York';
  if (/лондон|london|\bgmt\b|\bbst\b/i.test(text)) return 'Europe/London';
  if (/москв|moscow|\bmsk\b/i.test(text)) return 'Europe/Moscow';
  if (/токио|tokyo|\bjst\b/i.test(text)) return 'Asia/Tokyo';
  if (/\butc\b/i.test(text)) return 'UTC';
  return 'Europe/Minsk';
}

function extractUrls(text, max = 2) {
  const matches = String(text || '').match(URL_IN_TEXT_RE) || [];
  const out = [];
  const seen = new Set();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)]+$/, '');
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const u = new URL(cleaned);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      seen.add(u.toString());
      out.push(u.toString());
      if (out.length >= max) break;
    } catch {
      // ignore invalid URL
    }
  }
  return out;
}

// 1. Decide deterministically which tools should run immediately for this user message.
export function planAutoToolCalls(userText, registry, { enableWebSearch = false } = {}) {
  const text = String(userText || '').trim();
  if (!text) return [];
  const calls = [];

  if (registry.has('calculator')) {
    const pct = text.match(PERCENT_RU_RE);
    if (pct) {
      const b = Number(pct[1].replace(',', '.'));
      const a = Number(pct[2].replace(',', '.'));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        calls.push({ name: 'calculator', arguments: { operation: 'percent', a, b } });
      }
    } else {
      const expr = extractArithmeticExpr(text);
      if (expr) {
        calls.push({ name: 'calculator', arguments: { operation: 'expression', expression: expr } });
      }
    }
  }

  if (registry.has('datetime') && DATE_TIME_RE.test(text)) {
    const diffArgs = extractDateDiffArgs(text);
    const timezone = extractTimezoneHint(text);
    if (diffArgs) {
      calls.push({ name: 'datetime', arguments: { ...diffArgs, timezone } });
    } else {
      calls.push({ name: 'datetime', arguments: { action: 'now', timezone } });
    }
  }

  if (registry.has('json_formatter') && JSON_TOOL_RE.test(text)) {
    const snippet = extractJsonSnippet(text);
    if (snippet) {
      const mode = /сожми|минифиц|minify/i.test(text)
        ? 'minify'
        : /проверь|валид|validate/i.test(text)
          ? 'validate'
          : 'pretty';
      calls.push({ name: 'json_formatter', arguments: { input: snippet, mode } });
    }
  }

  if (registry.has('text_analyzer') && TEXT_ANALYZE_RE.test(text)) {
    const sample = extractQuotedText(text);
    if (sample !== '') {
      calls.push({ name: 'text_analyzer', arguments: { text: sample } });
    }
  }

  // Auto-read explicit URLs pasted by the user (up to 2 pages in parallel)
  if (registry.has('page_reader')) {
    const explicitUrls = extractUrls(text, 2);
    for (const url of explicitUrls) {
      calls.push({ name: 'page_reader', arguments: { url, maxChars: 4200 } });
    }
  }

  // Automatically attach live web_search only when the query asks for current/searchable facts
  // and no deterministic local tool (datetime/calculator/etc.) or explicit URL already handled it.
  if (enableWebSearch && registry.has('web_search') && !calls.length) {
    calls.push({ name: 'web_search', arguments: { query: text.slice(0, 180), maxResults: 5 } });
  }

  return calls;
}

// 2. Parse <tool_call>{...}</tool_call> tags emitted by any LLM provider.
export function parseModelToolCalls(text) {
  const src = String(text || '');
  const calls = [];
  TOOL_CALL_RE.lastIndex = 0;
  let match;
  while ((match = TOOL_CALL_RE.exec(src)) !== null && calls.length < 6) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && typeof parsed === 'object' && typeof parsed.name === 'string') {
        calls.push({
          name: parsed.name.trim(),
          arguments: parsed.arguments && typeof parsed.arguments === 'object' ? parsed.arguments : {},
        });
      }
    } catch {
      // ignore malformed tool_call payload
    }
  }
  return calls;
}

export function stripToolCallTags(text) {
  return String(text || '').replace(TOOL_CALL_RE, '').trim();
}

// 3. Build UI-ready structured activity entries (compatible with thread.js v1.86 Activity Stream).
export function toToolPills(results = []) {
  return results.map((r) => {
    const labelParts = [];
    if (r.summary) labelParts.push(r.summary);
    if (Number.isFinite(r.durationMs)) labelParts.push(`${r.durationMs}ms`);
    let detail = '';
    try {
      detail = JSON.stringify(r.ok ? r.data : { error: r.error }, null, 2).slice(0, 1200);
    } catch {
      detail = String(r.error || r.summary || '');
    }

    const name = r.tool;
    const args = r.args && typeof r.args === 'object' ? r.args : {};
    const data = r.data && typeof r.data === 'object' ? r.data : {};

    let kind = 'command';
    if (name === 'web_search') kind = 'search';
    else if (name === 'page_reader') kind = 'read';
    else if (name === 'scratchpad' && (args.action === 'read' || args.action === 'list' || args.action === 'search')) kind = 'read';
    else if (name === 'scratchpad' && (args.action === 'write' || args.action === 'delete')) kind = 'edit';
    else if (name === 'calculator') kind = 'calc';
    else if (name === 'datetime') kind = 'time';
    else if (name === 'json_formatter') kind = 'json';
    else if (name === 'text_analyzer') kind = 'text';

    let commandStr = '';
    try {
      const compactArgs = JSON.stringify(args);
      commandStr = `$ ${name}(${compactArgs.length > 260 ? `${compactArgs.slice(0, 260)}…` : compactArgs})`;
    } catch {
      commandStr = `$ ${name}()`;
    }

    const entry = {
      name,
      kind,
      status: r.ok ? 'ok' : 'error',
      label: labelParts.join(' · ') || (r.ok ? 'ok' : 'error'),
      durationMs: r.durationMs,
      summary: r.summary || '',
      command: commandStr,
      stdout: r.ok ? detail : '',
      stderr: r.ok ? '' : String(r.error || detail || 'Error').slice(0, 1200),
      detail,
      ...(r.cached ? { cached: true } : {}),
    };

    if (kind === 'search') {
      entry.query = String(args.query || data.query || r.summary || '').slice(0, 120);
      if (Array.isArray(data.results)) {
        entry.sources = data.results.slice(0, 6).map((s) => ({
          title: String(s.title || s.url || '').slice(0, 120),
          url: String(s.url || ''),
          snippet: String(s.snippet || '').slice(0, 220),
        })).filter((s) => s.url);
      }
    }
    if (kind === 'read' || kind === 'edit') {
      if (name === 'page_reader') {
        entry.path = String(data.title || data.host || args.url || 'webpage').slice(0, 90);
        entry.action = 'read_url';
        if (data.url || args.url) entry.url = String(data.url || args.url);
      } else {
        entry.path = String(args.path || data.path || (args.action === 'search' ? args.query || 'scratchpad' : 'scratchpad'));
        entry.action = String(args.action || '');
        if (kind === 'edit' && args.action === 'write' && args.content !== undefined) {
          entry.content = String(args.content).slice(0, 4000);
        }
      }
    }
    if (kind === 'calc' && data.result !== undefined) {
      entry.result = data.result;
    }
    if (kind === 'json' && typeof data.valid === 'boolean') {
      entry.valid = data.valid;
    }
    return entry;
  });
}

// 4. Format verified tool results into a compact system message for the AI Response Generator.
export function formatToolResultsForModel(results = []) {
  if (!results.length) return '';
  const lines = results.map((r) => {
    const payload = r.ok ? JSON.stringify(r.data) : JSON.stringify({ error: r.error });
    return `Tool "${r.tool}" (${r.ok ? 'OK' : 'ERROR'}, ${r.durationMs}ms): ${payload}`;
  });
  return (
    'Yamix Tools API — проверенные результаты изолированного выполнения инструментов.\n' +
    'Используй эти точные данные в итоговом ответе (не пересчитывай и не выдумывай дату/время/числа заново):\n' +
    lines.join('\n')
  );
}

// 5. High-level orchestrator:
//    • runs auto-planned tools in parallel inside the sandbox
//    • optionally supports multi-step model-driven <tool_call> loops (up to maxSteps)
export async function runToolOrchestrator({
  registry,
  sandbox,
  userText,
  messages = [],
  enableWebSearch = false,
  signal,
  allowedPermissions,
}) {
  const calls = planAutoToolCalls(userText, registry, { enableWebSearch });
  if (!calls.length) {
    return { results: [], toolPills: [], messages };
  }

  const results = await sandbox.executeParallel(registry, calls, {
    signal,
    allowedPermissions,
  });

  // Auto-read top 2 real web_search result URLs so the model answers from full article text, not just snippets.
  if (registry.has('page_reader')) {
    const searchRes = results.find((r) => r.ok && r.tool === 'web_search' && Array.isArray(r.data?.results));
    if (searchRes) {
      const seenHosts = new Set();
      const followUpUrls = [];
      for (const item of searchRes.data.results) {
        const u = String(item?.url || '');
        if (!u || u.includes('duckduckgo.com/c/')) continue;
        try {
          const parsed = new URL(u);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
          const host = parsed.hostname.toLowerCase();
          if (seenHosts.has(host)) continue;
          seenHosts.add(host);
          followUpUrls.push(u);
          if (followUpUrls.length >= 2) break;
        } catch {
          // skip invalid
        }
      }
      if (followUpUrls.length) {
        const pageResults = await sandbox.executeParallel(
          registry,
          followUpUrls.map((url) => ({ name: 'page_reader', arguments: { url, maxChars: 2400 } })),
          { signal, allowedPermissions, timeoutMs: 2600 }
        );
        for (const pr of pageResults) {
          if (pr.ok) results.push(pr);
        }
      }
    }
  }

  const contextMsg = formatToolResultsForModel(results);
  const nextMessages = contextMsg
    ? [
        ...messages.slice(0, 1),
        { role: 'system', content: contextMsg },
        ...messages.slice(1),
      ]
    : messages;

  return {
    results,
    toolPills: toToolPills(results),
    messages: nextMessages,
  };
}

// Sequential + parallel loop helper for model-driven multi-step agents (used by tests & API callers).
export async function runAgentToolLoop({
  registry,
  sandbox,
  initialMessages,
  callModel,
  maxSteps = 4,
  signal,
}) {
  const conversation = [...initialMessages];
  const allResults = [];

  for (let step = 0; step < Math.max(1, Math.min(6, maxSteps)); step++) {
    const reply = await callModel(conversation, step);
    const toolCalls = parseModelToolCalls(reply);
    if (!toolCalls.length) {
      return {
        text: stripToolCallTags(reply),
        steps: step + 1,
        results: allResults,
        toolPills: toToolPills(allResults),
      };
    }

    const stepResults = await sandbox.executeParallel(registry, toolCalls, { signal });
    allResults.push(...stepResults);

    conversation.push({ role: 'assistant', content: reply });
    conversation.push({ role: 'system', content: formatToolResultsForModel(stepResults) });
  }

  const finalReply = await callModel(conversation, maxSteps);
  return {
    text: stripToolCallTags(finalReply),
    steps: maxSteps,
    results: allResults,
    toolPills: toToolPills(allResults),
  };
}
