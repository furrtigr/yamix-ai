// Yamix AI — Tiered Model Router (Tier 0–3 + Cascade + Hard Sub-Request Budget)
// Goal: route simple queries to fast/cheap models and save heavy/reasoning models
// for hard tasks (5–10x quota efficiency), while capping internal sub-requests at 10.

export const MAX_SUB_REQUESTS = 10;

// Tier definitions (verified live Yamix providers only)
export const TIER_CHAINS = Object.freeze({
  // Tier 0: deterministic tool already solved the core task; lightweight model just formats the reply.
  0: Object.freeze([
    'groq:qwen/qwen3.8-27b',
    'gemini:gemini-2.5-flash',
    'cheapllm:qwen4-35b-a3b',
    'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
    'kilo:kilo-auto/free',
    'cf:default',
  ]),
  // Tier 1: short everyday chat, translations, summaries, simple lookups.
  1: Object.freeze([
    'groq:qwen/qwen3.8-27b',
    'gemini:gemini-2.5-flash',
    'cheapllm:qwen4-35b-a3b',
    'unorouter:grok-4.20-non-reasoning:free',
    'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
    'kilo:kilo-auto/free',
    'ovh:DeepSeek-V4.1-Flash-1017',
    'blockrun:poolside/laguna-xs-2.1',
    'cf:default',
  ]),
  // Tier 2: code, debugging, JSON/SQL/API, medium structured tasks, tool orchestration.
  2: Object.freeze([
    'poll:openai/gpt-5.3-codex',
    'unorouter:gpt-4.1:free',
    'poll:deepseek/deepseek-v4.1-flash-1017',
    'groq:openai/gpt-oss-120b',
    'gemini:gemini-2.5-flash',
    'poll:moonshotai/kimi-k3.1-pro',
    'cheapllm:qwen4-35b-a3b',
    'groq:qwen/qwen3.8-27b',
    'ovh:DeepSeek-V4.1-Flash-1017',
    'blockrun:poolside/laguna-xs-2.1',
    'cf:default',
  ]),
  // Tier 3: complex reasoning, architecture, deep comparisons, multi-step analysis, proofs.
  3: Object.freeze([
    'groq:openai/gpt-oss-120b',
    'gemini:gemini-2.5-flash',
    'cohere:command-a-reasoning-08-2025',
    'poll:moonshotai/kimi-k3.1-pro',
    'unorouter:gpt-4.1:free',
    'poll:deepseek/deepseek-v4.1-flash-1017',
    'cohere:command-a-plus-05-2026',
    'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
    'cheapllm:qwen4-35b-a3b',
    'ovh:DeepSeek-V4.1-Flash-1017',
    'cf:default',
  ]),
});

const VISION_CHAIN = Object.freeze([
  'gemini:gemini-2.5-flash',
  'gemini:gemini-3-flash-preview',
  'poll:moonshotai/kimi-k3.1-pro',
  'cf:default',
]);

const CODE_RE = /(```|function\s|const\s|let\s|import\s|class\s|def\s|SELECT\s|код|напиши\s+скрипт|баг|ошибк|regex|sql|html|css|python|javascript|typescript|react|node|api|алгоритм|рефактор|дебаг|debug|stacktrace)/i;
const HARD_REASONING_RE = /(архитектур|сравни|проанализир|докажи|объясни\s+подробно|исследуй|уязвим|оптимизир|стратег|дорожн\w*\s+карт|спроектируй|обоснуй|плюсы\s+и\s+минусы|разбери\s+детально|почему\s+не\s+работает|compare|architect|analy[sz]e\s+in\s+depth|prove|trade[- ]?offs?|security\s+audit|design\s+a\s+system|step[- ]by[- ]step\s+plan|deep\s+dive|benchmark)/i;
const SIMPLE_CHAT_RE = /^(привет|здравствуй|хай|доброе\s+утро|добрый\s+день|добрый\s+вечер|спасибо|благодарю|ок|понял|ясно|как\s+дела|кто\s+ты|что\s+ты\s+умеешь|hi|hello|hey|thanks|thank\s+you|ok|okay|bye|пока)[!?.…\s]*$/i;
const TRANSLATE_RE = /(переведи|перевод|translate|перефразируй|сократи|резюмируй|summarize|tldr)/i;

function normalizeProvider(target) {
  const raw = String(target || '').split(':')[0].toLowerCase();
  if (raw === 'poll') return 'pollinations';
  if (raw === 'cf' || raw.startsWith('workers')) return 'workers-ai';
  return raw;
}

// Hard per-request budget guard: never allow more than MAX_SUB_REQUESTS (default 10).
export function createRequestBudget(max = MAX_SUB_REQUESTS) {
  const limit = Math.max(1, Math.min(MAX_SUB_REQUESTS, Math.round(Number(max) || MAX_SUB_REQUESTS)));
  let used = 0;

  return {
    get max() { return limit; },
    get used() { return used; },
    get remaining() { return Math.max(0, limit - used); },
    canConsume(n = 1) { return used + n <= limit; },
    consume(n = 1) {
      const step = Math.max(1, Math.round(Number(n) || 1));
      if (used + step > limit) return false;
      used += step;
      return true;
    },
    snapshot() {
      return { used, max: limit, remaining: Math.max(0, limit - used) };
    },
  };
}

// Zero-token heuristic complexity classifier (Tier 0–3).
export function classifyTask(userText, { requestedModel = 'auto', images = [], toolCount = 0, webSearch = false } = {}) {
  const text = String(userText || '').trim();
  const req = String(requestedModel || 'auto').trim();

  if (images && images.length > 0) {
    return { tier: 2, label: 'vision', reason: 'image_input', isCode: false, escalateTo: 3 };
  }
  if (req === 'auto-code') {
    return { tier: 2, label: 'code', reason: 'explicit_auto_code', isCode: true, escalateTo: 3 };
  }
  if (SIMPLE_CHAT_RE.test(text)) {
    return { tier: 1, label: 'fast', reason: 'simple_greeting', isCode: false, escalateTo: 2 };
  }

  const hasCode = CODE_RE.test(text);
  const hasHard = HARD_REASONING_RE.test(text);
  const questionMarks = (text.match(/\?/g) || []).length;
  const lineCount = text.split('\n').length;

  // Tier 0: deterministic tool already produced the exact answer (simple math/date/json/text stats)
  if (toolCount > 0 && !hasCode && !hasHard && text.length <= 260) {
    return { tier: 0, label: 'tool-format', reason: 'solved_by_tool', isCode: false, escalateTo: 1 };
  }

  // Tier 3: complex multi-part reasoning, architecture, deep comparisons, very long prompts
  if (
    hasHard ||
    text.length >= 700 ||
    questionMarks >= 3 ||
    (hasCode && lineCount >= 18) ||
    (webSearch && text.length >= 220)
  ) {
    return {
      tier: 3,
      label: 'flagship',
      reason: hasHard ? 'hard_reasoning' : text.length >= 700 ? 'long_prompt' : questionMarks >= 3 ? 'multi_question' : 'complex_code',
      isCode: hasCode,
      escalateTo: null,
    };
  }

  // Tier 2: code, debugging, web-grounded answers, or medium-length technical prompts
  if (hasCode || webSearch || text.length >= 220 || lineCount >= 6) {
    return {
      tier: 2,
      label: hasCode ? 'code' : 'balanced',
      reason: hasCode ? 'code_task' : webSearch ? 'web_search' : 'medium_complexity',
      isCode: hasCode,
      escalateTo: 3,
    };
  }

  // Tier 1: short general queries, translations, summaries
  return {
    tier: 1,
    label: 'fast',
    reason: TRANSLATE_RE.test(text) ? 'translate_or_summary' : 'short_query',
    isCode: false,
    escalateTo: 2,
  };
}

// Reorder candidate chain using live cooldowns & optional quota/latency hints from usage-tracker.js.
export function rankRouteCandidates(candidates, { isCoolingDown, providerStats } = {}) {
  const stats = providerStats && typeof providerStats === 'object' ? providerStats : null;
  const scored = candidates.map((target, idx) => {
    const provider = normalizeProvider(target);
    const cool = typeof isCoolingDown === 'function' && isCoolingDown(provider);
    const st = stats?.[provider];
    const remainingPct = Number.isFinite(st?.remainingPct) ? st.remainingPct : null;
    const lowQuota = remainingPct !== null && remainingPct < 10;
    const emptyQuota = remainingPct !== null && remainingPct <= 0;
    const ttftMs = Number.isFinite(st?.ttftMs) ? st.ttftMs : null;
    const verySlow = ttftMs !== null && ttftMs > 5000;
    const slow = ttftMs !== null && ttftMs > 2500;

    // Lower bucket = higher priority.
    // 0: healthy & fast (<2.5s); 1: moderate/slow (2.5–5s); 2: low quota (<10%) or very slow (>5s); 3: cooling down or 0% quota.
    const bucket = cool || emptyQuota ? 3 : lowQuota || verySlow ? 2 : slow ? 1 : 0;
    const speedKey = ttftMs !== null && ttftMs > 0 ? Math.round(ttftMs / 500) : 4;
    return { target, idx, bucket, speedKey };
  });

  scored.sort((a, b) => a.bucket - b.bucket || a.speedKey - b.speedKey || a.idx - b.idx);
  return scored.map((s) => s.target);
}

// Build final ordered target list + routing metadata.
export function buildSmartRouteChain({
  requestedModel = 'auto',
  lastUserText = '',
  images = [],
  toolCount = 0,
  webSearch = false,
  hasExternalKeys = true,
  isCoolingDown,
  providerStats,
} = {}) {
  if (!hasExternalKeys) {
    return {
      chain: ['cf:default'],
      route: { tier: 1, label: 'workers-ai', reason: 'no_external_keys', maxSubRequests: MAX_SUB_REQUESTS, manual: false },
    };
  }

  const req = String(requestedModel || 'auto').trim();
  const classification = classifyTask(lastUserText, { requestedModel: req, images, toolCount, webSearch });

  if (images.length) {
    const base = req.startsWith('gemini:') || req.startsWith('poll:')
      ? [req, ...VISION_CHAIN.filter((x) => x !== req)]
      : [...VISION_CHAIN];
    return {
      chain: base,
      route: {
        tier: classification.tier,
        label: classification.label,
        reason: classification.reason,
        maxSubRequests: MAX_SUB_REQUESTS,
        manual: Boolean(req.includes(':')),
      },
    };
  }

  const baseTierChain = [...(TIER_CHAINS[classification.tier] || TIER_CHAINS[1])];
  const ranked = rankRouteCandidates(baseTierChain, { isCoolingDown, providerStats });

  // Respect explicit manual model choice as #1 candidate, keeping ranked tier chain as fallback.
  if (req && req !== 'auto' && req !== 'auto-code' && req.includes(':')) {
    return {
      chain: [req, ...ranked.filter((x) => x !== req)],
      route: {
        tier: classification.tier,
        label: 'manual',
        reason: 'explicit_model',
        maxSubRequests: MAX_SUB_REQUESTS,
        manual: true,
      },
    };
  }

  return {
    chain: ranked,
    route: {
      tier: classification.tier,
      label: classification.label,
      reason: classification.reason,
      escalateTo: classification.escalateTo,
      maxSubRequests: MAX_SUB_REQUESTS,
      manual: false,
    },
  };
}

// Cascade helper: decide whether a lower-tier response should escalate one tier up.
export function shouldEscalateResponse(text, tier, budget) {
  if (!budget || !budget.canConsume(1)) return false;
  if (tier !== 1 && tier !== 2) return false;
  const trimmed = String(text || '').trim();
  if (!trimmed) return true;
  if (tier === 1 && trimmed.length < 18 && /(?:не\s+знаю|не\s+могу|затрудняюсь|i\s+don'?t\s+know|cannot\s+answer)/i.test(trimmed)) {
    return true;
  }
  return false;
}
