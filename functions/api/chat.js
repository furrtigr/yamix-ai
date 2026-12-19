// Yamix AI — /api/chat Multi-Provider Edge Gateway (Pages Function)
// Features:
//   - Secret key pools with random-start rotation (stored strictly in CF Pages encrypted env)
//   - Live verified providers: Gemini, Groq, Pollinations, Cohere, OpenRouter, Kilo, UnoRouter, CheapLLM, OVHcloud (keyless), BlockRun (keyless), Workers AI
//   - Auto model router ("auto" / "auto-code") + automatic web-search grounding on Gemini
//   - User personality/settings injected into system prompt for every provider
//   - Yamix Tools API Orchestrator (registry + isolated sandbox + auto/parallel tool calls)
//   - Pure ESM zero-dependency compatibility + SSE normalization

import { defaultRegistry, defaultSandbox, runToolOrchestrator, getScratchpadIndex, parseAskUserPayload, stripAskUserTags, TOOLS_API_VERSION } from '../tools/index.js';
import { buildSmartRouteChain, createRequestBudget, MAX_SUB_REQUESTS } from '../router.js';
import { buildHierarchicalMemory, HOT_WINDOW_SIZE, MAX_HISTORY_READ } from '../memory.js';
import { compressWithChunkRetrieval, CHUNK_TRIGGER_CHARS, MAX_RAW_INPUT_CHARS } from '../chunking.js';
import { extractRequirementChecklist, buildChecklistPrompt } from '../orchestrator-advanced.js';

const TEXT_MODEL = '@cf/meta/llama-3.1-8b-instruct-fast';
const VISION_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
const MAX_BODY = 2_500_000;
const MAX_MESSAGES = 24;
const MAX_CHARS_PER_MSG = 8000;
const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 350_000;
const IMAGE_DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

// Best-effort per-isolate edge rate limiter (30 requests / 60s per client IP).
const RATE_LIMIT_MAX = 45;
const RATE_LIMIT_WINDOW_MS = 60_000;
const ipBuckets = new Map();

// Smart per-isolate provider cooldowns (skip 429/503/403 providers automatically).
const providerCooldowns = new Map();

function normalizeCooldownKey(provider) {
  const p = String(provider || '').toLowerCase();
  if (p === 'poll') return 'pollinations';
  if (p === 'cf' || p.startsWith('workers')) return 'workers-ai';
  return p;
}

function markCooldown(provider, ms, reason = '429') {
  const key = normalizeCooldownKey(provider);
  providerCooldowns.set(key, { until: Date.now() + ms, reason });
}

function clearCooldown(provider) {
  providerCooldowns.delete(normalizeCooldownKey(provider));
}

function isCoolingDown(provider) {
  const key = normalizeCooldownKey(provider);
  const rec = providerCooldowns.get(key);
  if (!rec) return false;
  if (Date.now() >= rec.until) {
    providerCooldowns.delete(key);
    return false;
  }
  return true;
}

function getProviderStatusMap(env) {
  const has = {
    gemini: splitKeys(env.GEMINI_API_KEYS).length > 0,
    groq: splitKeys(env.GROQ_API_KEYS).length > 0,
    cohere: splitKeys(env.COHERE_API_KEYS).length > 0,
    pollinations: splitKeys(env.POLLINATIONS_API_KEYS).length > 0,
    openrouter: splitKeys(env.OPENROUTER_API_KEYS).length > 0,
    kilo: splitKeys(env.KILO_API_KEYS).length > 0,
    unorouter: splitKeys(env.UNOROUTER_API_KEYS).length > 0,
    cheapllm: splitKeys(env.CHEAPLLM_API_KEYS).length > 0,
    ovh: true,
    blockrun: true,
    'workers-ai': Boolean(env.AI?.run),
  };
  const out = {};
  for (const [k, enabled] of Object.entries(has)) {
    out[k] = !enabled ? 'off' : isCoolingDown(k) ? 'cooldown' : 'ok';
  }
  return out;
}

function checkRateLimit(request) {
  const ip =
    request.headers.get('cf-connecting-ip') ||
    (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (!ip) return { ok: true };
  const now = Date.now();
  if (ipBuckets.size > 2000) {
    for (const [k, v] of ipBuckets) {
      if (now >= v.resetAt) ipBuckets.delete(k);
    }
  }
  let bucket = ipBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    ipBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  const remaining = Math.max(0, RATE_LIMIT_MAX - bucket.count);
  const resetSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  const headers = {
    'X-RateLimit-Limit': String(RATE_LIMIT_MAX),
    'X-RateLimit-Remaining': String(remaining),
    'X-RateLimit-Reset': String(Math.ceil(bucket.resetAt / 1000)),
  };
  if (bucket.count > RATE_LIMIT_MAX) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: 'Too many requests. Please wait a minute.',
          code: 'rate_limited',
          retryAfter: resetSec,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': String(resetSec),
            ...headers,
          },
        }
      ),
    };
  }
  return { ok: true, headers };
}

const SYSTEM_PROMPT = [
  'Ты — Yamix AI, быстрый минималистичный мультимодальный мини-агент.',
  'Отвечай на русском, если пользователь пишет по-русски; иначе — на его языке.',
  'Отвечай кратко и по делу: сначала ответ, потом детали только если нужны.',
  'Используй Markdown: заголовки, списки, код в тройных кавычках, таблицы когда уместно.',
  'Не выдумывай факты. Если не знаешь — так и скажи и предложи, как проверить.',
  'Не упоминай провайдеров, модели и внутреннюю кухню, если не спросили.',
  'Если видишь изображение — опиши именно то, что на нём, без догадок.',
  'Род собеседника определяй сам по его сообщениям (имя, окончания глаголов и прилагательных) и обращайся соответствующе; если пол не ясен — используй нейтральные формулировки.',
].join(' ');

const TONE_INSTRUCTIONS = {
  professional: 'Тон: деловой, точный и сдержанный.',
  friendly: 'Тон: тёплый, доброжелательный и поддерживающий.',
  candid: 'Тон: прямой, честный и без лишних реверансов.',
  quirky: 'Тон: живой, слегка необычный и остроумный.',
  efficient: 'Тон: максимально сжатый, только суть без воды.',
  cynical: 'Тон: сухой, ироничный и слегка скептический, но полезный.',
};

const GENDER_INSTRUCTIONS = {
  auto: 'Роль и род агента: подбирай грамматический род естественно по контексту диалога или используй нейтральные формулировки.',
  male: 'Роль и род агента: ВСЕГДА говори о себе СТРОГО в мужском роде (например: «я понял», «я готов», «я проверил», «я рад», «я уверен», «сделал», «написал»). Не используй женские или нейтральные формы о себе и не путай род агента с родом собеседника.',
  female: 'Роль и род агента: ВСЕГДА говори о себе СТРОГО в женском роде (например: «я поняла», «я готова», «я проверила», «я рада», «я уверена», «сделала», «написала»). Не используй мужские или нейтральные формы о себе и не путай род агента с родом собеседника.',
};

const WEB_QUERY_RE = /(?:^|\s)(сегодня|вчера|завтра|сейчас|новост|курс|погод|погода|цена|сколько стоит|кто выиграл|последни[еяй]|актуальн|2026|2025|today|latest|news|weather|price|stock|score|who won|current|exchange rate)/i;
const CODE_QUERY_RE = /(```|function\s|const\s|let\s|import\s|class\s|def\s|SELECT\s|код|напиши скрипт|баг|ошибк|regex|sql|html|css|python|javascript|typescript|react|node|api|алгоритм)/i;

const AUTO_TEXT_CHAIN = [
  'gemini:gemini-2.5-flash',
  'groq:openai/gpt-oss-120b',
  'unorouter:gpt-4.1:free',
  'poll:moonshotai/kimi-k3.1-pro',
  'unorouter:grok-4.20-non-reasoning:free',
  'cohere:command-a-plus-05-2026',
  'poll:deepseek/deepseek-v4.1-flash-1017',
  'groq:qwen/qwen3.8-27b',
  'cheapllm:qwen4-35b-a3b',
  'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
  'kilo:kilo-auto/free',
  'ovh:DeepSeek-V4.1-Flash-1017',
  'blockrun:poolside/laguna-xs-2.1',
  'cf:default',
];

const AUTO_CODE_CHAIN = [
  'poll:openai/gpt-5.3-codex',
  'unorouter:gpt-4.1:free',
  'poll:deepseek/deepseek-v4.1-flash-1017',
  'groq:openai/gpt-oss-120b',
  'gemini:gemini-2.5-flash',
  'poll:moonshotai/kimi-k3.1-pro',
  'cohere:command-a-reasoning-08-2025',
  'cheapllm:qwen4-35b-a3b',
  'groq:qwen/qwen3.8-27b',
  'ovh:DeepSeek-V4.1-Flash-1017',
  'blockrun:poolside/laguna-xs-2.1',
  'cf:default',
];

function clampTrait(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.min(2, Math.round(n)));
}

function cleanProfileText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxLen);
}

function buildProfileAnchor(personality) {
  if (!personality || typeof personality !== 'object') return '';
  const parts = [];
  const name = cleanProfileText(personality.name, 20);
  if (name) parts.push(`обращайся к пользователю по имени «${name}» (когда это уместно)`);
  if (personality.gender === 'male') parts.push('говори о себе СТРОГО в мужском роде («я понял», «сделал», «готов»)');
  else if (personality.gender === 'female') parts.push('говори о себе СТРОГО в женском роде («я поняла», «сделала», «готова»)');
  const about = cleanProfileText(personality.about, 500);
  if (about) parts.push(`учитывай предпочтения и интересы пользователя: ${about}`);
  return parts.length ? `[Активный профиль и род агента] В этом ответе обязательно: ${parts.join('; ')}.` : '';
}

function buildSystemPrompt(personality) {
  if (!personality || typeof personality !== 'object') return SYSTEM_PROMPT;
  const extras = [];
  const name = cleanProfileText(personality.name, 20);
  if (name) extras.push(`Имя собеседника: «${name}». Обращайся по этому имени, когда это уместно.`);

  const about = cleanProfileText(personality.about, 500);
  if (about) extras.push(`О собеседнике (учитывай интересы и контекст в ответах): ${about}`);

  const gender = personality.gender === 'female' ? 'female' : personality.gender === 'male' ? 'male' : personality.gender === 'auto' ? 'auto' : '';
  if (gender) extras.push(GENDER_INSTRUCTIONS[gender]);

  const tone = typeof personality.tone === 'string' ? personality.tone : 'default';
  if (TONE_INSTRUCTIONS[tone]) extras.push(TONE_INSTRUCTIONS[tone]);

  const warmth = clampTrait(personality.warmth);
  if (warmth === 0) extras.push('Дружелюбие: минимальное, держись нейтрально.');
  else if (warmth === 2) extras.push('Дружелюбие: повышенное, отвечай тепло и с участием.');

  const enthusiasm = clampTrait(personality.enthusiasm);
  if (enthusiasm === 0) extras.push('Энтузиазм: сдержанный, спокойная подача.');
  else if (enthusiasm === 2) extras.push('Энтузиазм: энергичная и воодушевлённая подача.');

  const formatting = clampTrait(personality.formatting);
  if (formatting === 0) extras.push('Форматирование: минимум заголовков и списков, пиши связным текстом.');
  else if (formatting === 2) extras.push('Форматирование: активно используй заголовки и структурированные списки.');

  const emoji = clampTrait(personality.emoji);
  if (emoji === 0) extras.push('Эмодзи: не используй эмодзи.');
  else if (emoji === 2) extras.push('Эмодзи: умеренно добавляй подходящие эмодзи.');

  return extras.length ? `${SYSTEM_PROMPT} ${extras.join(' ')}` : SYSTEM_PROMPT;
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function sseHeaders() {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
}

function sseEvent(obj) {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

function splitKeys(raw) {
  return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function rotated(keys) {
  if (!keys.length) return [];
  const start = Math.floor(Math.random() * keys.length);
  return [...keys.slice(start), ...keys.slice(0, start)];
}

function extractDelta(chunk) {
  if (!chunk || typeof chunk !== 'object') return '';
  if (typeof chunk.response === 'string') return chunk.response;
  if (typeof chunk.token === 'string') return chunk.token;
  const c0 = chunk.choices?.[0];
  if (c0?.delta?.content) return c0.delta.content;
  if (c0?.message?.content) return c0.message.content;
  // Cohere v2 stream
  if (chunk.type === 'content-delta' && chunk.delta?.message?.content?.text) {
    return chunk.delta.message.content.text;
  }
  // Gemini streamGenerateContent (exclude `thought: true` parts from visible answer)
  const parts = chunk.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const out = parts.filter((p) => p && !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
    if (out) return out;
  }
  return '';
}

function extractReasoning(chunk) {
  if (!chunk || typeof chunk !== 'object') return '';
  const c0 = chunk.choices?.[0];
  if (typeof c0?.delta?.reasoning_content === 'string' && c0.delta.reasoning_content) return c0.delta.reasoning_content;
  if (typeof c0?.delta?.reasoning === 'string' && c0.delta.reasoning) return c0.delta.reasoning;
  if (typeof c0?.message?.reasoning_content === 'string' && c0.message.reasoning_content) return c0.message.reasoning_content;
  // Cohere v2 thinking stream
  if (chunk.type === 'content-delta' && typeof chunk.delta?.message?.content?.thinking === 'string') {
    return chunk.delta.message.content.thinking;
  }
  // Gemini thinking parts (`part.thought === true`)
  const parts = chunk.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const t = parts.filter((p) => p?.thought && typeof p.text === 'string').map((p) => p.text).join('');
    if (t) return t;
  }
  return '';
}

function streamFromUpstream(upstreamBody, provider, model, extraMeta = {}) {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  return new ReadableStream({
    async start(controller) {
      const reader = upstreamBody.getReader();
      let buf = '';
      let emitted = false;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const raw of lines) {
            const line = raw.trim();
            if (!line || !line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const obj = JSON.parse(payload);
              if (obj?.error) {
                const msg = typeof obj.error === 'string' ? obj.error : obj.error?.message || 'Upstream stream error';
                controller.enqueue(enc.encode(sseEvent({ done: true, error: String(msg).slice(0, 200), provider, model })));
                return;
              }
              const reasoning = extractReasoning(obj);
              if (reasoning) {
                emitted = true;
                controller.enqueue(enc.encode(sseEvent({ reasoning, provider, model })));
              }
              const delta = extractDelta(obj);
              if (delta) {
                emitted = true;
                controller.enqueue(enc.encode(sseEvent({ delta, provider, model })));
              }
            } catch {
              // ignore non-JSON keepalive lines
            }
          }
        }
        const tail = buf.trim();
        if (tail.startsWith('data:')) {
          const payload = tail.slice(5).trim();
          if (payload && payload !== '[DONE]') {
            try {
              const obj = JSON.parse(payload);
              if (obj?.error) {
                const msg = typeof obj.error === 'string' ? obj.error : obj.error?.message || 'Upstream stream error';
                controller.enqueue(enc.encode(sseEvent({ error: String(msg).slice(0, 200), provider, model })));
                return;
              }
              const reasoning = extractReasoning(obj);
              if (reasoning) {
                emitted = true;
                controller.enqueue(enc.encode(sseEvent({ reasoning, provider, model })));
              }
              const delta = extractDelta(obj);
              if (delta) {
                emitted = true;
                controller.enqueue(enc.encode(sseEvent({ delta, provider, model })));
              }
            } catch { /* noop */ }
          }
        }
        if (!emitted) {
          controller.enqueue(enc.encode(sseEvent({ error: 'Empty upstream stream', provider, model })));
          return;
        }
        controller.enqueue(enc.encode(sseEvent({ done: true, provider, model, ...extraMeta })));
      } catch (e) {
        controller.enqueue(enc.encode(sseEvent({ error: String(e?.message || e).slice(0, 200), provider, model })));
      } finally {
        try { reader.releaseLock(); } catch { /* noop */ }
        controller.close();
      }
    },
  });
}

function streamFromText(text, provider, model, extraMeta = {}) {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      const chunkSize = 36;
      for (let i = 0; i < text.length; i += chunkSize) {
        controller.enqueue(enc.encode(sseEvent({ delta: text.slice(i, i + chunkSize), provider, model })));
      }
      controller.enqueue(enc.encode(sseEvent({ done: true, provider, model, ...extraMeta })));
      controller.close();
    },
  });
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof part.text === 'string') return part.text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return content == null ? '' : String(content);
}

function buildMessagesWithMemory(input) {
  const raw = Array.isArray(input.messages) ? input.messages.slice(-MAX_HISTORY_READ) : [];
  const normalized = [];
  for (const m of raw) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    // Preserve oversized last user inputs for Chunking + Retrieval instead of truncating blindly.
    const cap = m === raw[raw.length - 1] && m.role === 'user' ? MAX_RAW_INPUT_CHARS : MAX_CHARS_PER_MSG;
    const content = contentToText(m.content).slice(0, cap);
    if (!content.trim()) continue;
    normalized.push({ role: m.role, content });
  }

  // Apply CSA-style Chunking + Retrieval when the latest user message is huge.
  let chunkStats = null;
  if (normalized.length > 0 && normalized[normalized.length - 1].role === 'user') {
    const last = normalized[normalized.length - 1];
    if (last.content.length > CHUNK_TRIGGER_CHARS) {
      const chunked = compressWithChunkRetrieval(last.content, String(input.queryHint || ''), {
        triggerChars: CHUNK_TRIGGER_CHARS,
        maxOutputChars: MAX_CHARS_PER_MSG - 400,
      });
      last.content = chunked.text;
      chunkStats = chunked.stats;
    }
  }

  const mem = buildHierarchicalMemory(normalized, {
    hotWindow: HOT_WINDOW_SIZE,
    maxCharsPerMsg: MAX_CHARS_PER_MSG,
  });
  const messages = [{ role: 'system', content: buildSystemPrompt(input.personality) }];
  messages.push({
    role: 'system',
    content:
      'Если запрос пользователя неоднозначный, не хватает важных уточнений или пользователь сам просит задать вопросы/предложить варианты, ' +
      'можно добавить в конец ответа ровно один блок: ' +
      '<ask_user>{"questions":[{"id":"q1","question":"Текст вопроса?","allowCustomResponse":true,"options":[{"id":"o1","label":"Короткий вариант","description":"Краткое пояснение"}]}]}</ask_user>. ' +
      'Ограничения: от 1 до 6 вопросов, от 2 до 6 вариантов на вопрос. На обычные прямые вопросы этот блок НЕ добавляй.',
  });
  if (mem.memoryPrompt) {
    messages.push({ role: 'system', content: mem.memoryPrompt });
  }
  // Expose scratchpad file index across user turns (does NOT reset between messages!)
  const notes = getScratchpadIndex();
  if (notes.length) {
    messages.push({
      role: 'system',
      content: `[Yamix Scratchpad Index] Available persistent notes: ${notes.slice(0, 12).map((n) => `${n.path} (${n.chars}ch)`).join(', ')}`,
    });
  }
  // Zero-cost Spec/Checklist Guard for multi-requirement user prompts
  const lastUser = [...mem.hotMessages].reverse().find((m) => m.role === 'user')?.content || '';
  const checklist = extractRequirementChecklist(lastUser);
  if (checklist.length >= 2) {
    messages.push({ role: 'system', content: buildChecklistPrompt(checklist) });
  }
  // Keep agent gender (М/Ж), user name, and preferences anchored right before recent turns
  // so long chats with L2/L3 memory never drift back to default tone or wrong grammatical gender.
  if (mem.memoryPrompt || checklist.length >= 2 || notes.length) {
    const anchor = buildProfileAnchor(input.personality);
    if (anchor) messages.push({ role: 'system', content: anchor });
  }
  for (const m of mem.hotMessages) {
    messages.push(m);
  }
  return { messages, memoryStats: chunkStats ? { ...mem.stats, chunking: chunkStats } : mem.stats };
}

function validImageDataUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_CHARS) return false;
  const match = IMAGE_DATA_URL.exec(value);
  if (!match || match[2].length % 4 !== 0) return false;
  return true;
}

function extractImages(input) {
  const candidates = [];
  if (Array.isArray(input.images)) candidates.push(...input.images);
  const rawMessages = Array.isArray(input.messages) ? input.messages : [];
  const lastUser = [...rawMessages].reverse().find((m) => m?.role === 'user');
  if (Array.isArray(lastUser?.content)) {
    for (const part of lastUser.content) {
      if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
        candidates.push(part.image_url.url);
      }
    }
  }

  const images = [];
  const seen = new Set();
  let rejected = 0;
  for (const candidate of candidates) {
    if (images.length >= MAX_IMAGES) break;
    if (typeof candidate !== 'string' || !candidate) continue;
    if (!validImageDataUrl(candidate)) {
      rejected++;
      continue;
    }
    if (!seen.has(candidate)) {
      seen.add(candidate);
      images.push(candidate);
    }
  }
  return { images, rejected };
}

function openAiMessagesWithImages(messages, images) {
  if (!images.length) return messages;
  const lastUserIdx = messages.map((m) => m.role).lastIndexOf('user');
  return messages.map((m, idx) => {
    if (idx !== lastUserIdx) return m;
    return {
      role: 'user',
      content: [
        { type: 'text', text: m.content },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ],
    };
  });
}

async function viaOpenAiCompat({ endpoint, keys, provider, model, messages, images, signal, extraHeaders = {}, maxTokens = 2048 }) {
  const list = rotated(keys);
  if (!list.length) throw new Error(`no-keys-${provider}`);
  const payloadMessages = openAiMessagesWithImages(messages, images);
  let lastErr = null;
  for (const key of list) {
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          ...extraHeaders,
        },
        body: JSON.stringify({
          model,
          messages: payloadMessages,
          stream: true,
          max_tokens: maxTokens,
        }),
      });
      if (!r.ok || !r.body) {
        lastErr = new Error(`${provider}-${r.status}`);
        if (r.status === 401 || r.status === 429 || r.status === 402) continue;
        throw lastErr;
      }
      return { stream: streamFromUpstream(r.body, provider, model), provider, model };
    } catch (e) {
      lastErr = e;
      if (signal?.aborted) throw e;
    }
  }
  throw lastErr || new Error(`${provider}-failed`);
}

async function viaOpenAiKeyless({ endpoint, provider, model, messages, images, signal, extraHeaders = {}, maxTokens = 2048 }) {
  const payloadMessages = openAiMessagesWithImages(messages, images);
  const r = await fetch(endpoint, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      messages: payloadMessages,
      stream: true,
      max_tokens: maxTokens,
    }),
  });
  if (!r.ok || !r.body) throw new Error(`${provider}-${r.status}`);
  const ct = (r.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const j = await r.json().catch(() => null);
    if (j?.error) throw new Error(`${provider}-json-error`);
    const text = j?.choices?.[0]?.message?.content || j?.choices?.[0]?.text || '';
    if (!text) throw new Error(`${provider}-empty`);
    return { stream: streamFromText(text, provider, model), provider, model };
  }
  return { stream: streamFromUpstream(r.body, provider, model), provider, model };
}

async function viaGemini(env, model, messages, images, useSearch, signal) {
  const list = rotated(splitKeys(env.GEMINI_API_KEYS));
  if (!list.length) throw new Error('no-keys-gemini');

  const systemText = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const convo = messages.filter((m) => m.role !== 'system');
  const lastUserIdx = convo.map((m) => m.role).lastIndexOf('user');
  const contents = convo.map((m, idx) => {
    const parts = [{ text: m.content }];
    if (idx === lastUserIdx && images.length) {
      for (const dataUrl of images) {
        const match = IMAGE_DATA_URL.exec(dataUrl);
        if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
      }
    }
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });

  const body = {
    contents,
    ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
    generationConfig: { maxOutputTokens: 2048 },
    ...(useSearch ? { tools: [{ google_search: {} }] } : {}),
  };

  let lastErr = null;
  for (const key of list) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
      const r = await fetch(url, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok || !r.body) {
        lastErr = new Error(`gemini-${r.status}`);
        // If search tool rejected, retry without tools on same key.
        if (useSearch && r.status === 400) {
          const fallbackBody = { ...body };
          delete fallbackBody.tools;
          const r2 = await fetch(url, {
            method: 'POST',
            signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(fallbackBody),
          });
          if (r2.ok && r2.body) {
            return { stream: streamFromUpstream(r2.body, 'gemini', model), provider: 'gemini', model };
          }
        }
        if (r.status === 401 || r.status === 403 || r.status === 429) continue;
        throw lastErr;
      }
      return {
        stream: streamFromUpstream(r.body, 'gemini', model, useSearch ? { webSearch: true } : {}),
        provider: 'gemini',
        model,
      };
    } catch (e) {
      lastErr = e;
      if (signal?.aborted) throw e;
    }
  }
  throw lastErr || new Error('gemini-failed');
}

async function viaCohere(env, model, messages, signal) {
  const list = rotated(splitKeys(env.COHERE_API_KEYS));
  if (!list.length) throw new Error('no-keys-cohere');
  let lastErr = null;
  for (const key of list) {
    try {
      const r = await fetch('https://api.cohere.com/v2/chat', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ model, messages, stream: true, max_tokens: 2048 }),
      });
      if (!r.ok || !r.body) {
        lastErr = new Error(`cohere-${r.status}`);
        if (r.status === 401 || r.status === 429) continue;
        throw lastErr;
      }
      return { stream: streamFromUpstream(r.body, 'cohere', model), provider: 'cohere', model };
    } catch (e) {
      lastErr = e;
      if (signal?.aborted) throw e;
    }
  }
  throw lastErr || new Error('cohere-failed');
}

async function viaWorkersAIBinding(env, messages, images) {
  if (!env.AI?.run) throw new Error('no-binding');
  if (images.length) {
    const res = await env.AI.run(VISION_MODEL, { messages, image: images[0], stream: true });
    if (res && typeof res.getReader === 'function') {
      return { stream: streamFromUpstream(res, 'workers-ai', VISION_MODEL), provider: 'workers-ai' };
    }
    const text = res?.response || res?.choices?.[0]?.message?.content || '';
    if (!text) throw new Error('empty-vision');
    return { stream: streamFromText(text, 'workers-ai', VISION_MODEL), provider: 'workers-ai' };
  }
  const res = await env.AI.run(TEXT_MODEL, { messages, stream: true });
  if (res && typeof res.getReader === 'function') {
    return { stream: streamFromUpstream(res, 'workers-ai', TEXT_MODEL), provider: 'workers-ai' };
  }
  const text = res?.response || res?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('empty-binding');
  return { stream: streamFromText(text, 'workers-ai', TEXT_MODEL), provider: 'workers-ai' };
}

async function viaWorkersAIRest(env, messages, images, signal) {
  const token = env.CF_AI_TOKEN || env.CLOUDFLARE_API_TOKEN;
  const acct = env.CF_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !acct) throw new Error('no-rest-creds');
  const base = `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run`;
  if (images.length) {
    const r = await fetch(`${base}/${VISION_MODEL}`, {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, image: images[0] }),
    });
    if (!r.ok) throw new Error(`vision-${r.status}`);
    const j = await r.json().catch(() => ({}));
    const text = j?.result?.response || j?.result?.choices?.[0]?.message?.content || '';
    if (!text) throw new Error('empty-vision-rest');
    return { stream: streamFromText(text, 'workers-ai', VISION_MODEL), provider: 'workers-ai' };
  }
  const r = await fetch(`${base}/${TEXT_MODEL}`, {
    method: 'POST',
    signal,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, stream: true }),
  });
  if (!r.ok || !r.body) throw new Error(`rest-${r.status}`);
  return { stream: streamFromUpstream(r.body, 'workers-ai', TEXT_MODEL), provider: 'workers-ai' };
}

async function runTarget(target, env, messages, images, useSearch, signal) {
  const sep = target.indexOf(':');
  const provider = sep > 0 ? target.slice(0, sep) : 'cf';
  const model = sep > 0 ? target.slice(sep + 1) : target;

  if (provider === 'gemini') {
    return viaGemini(env, model, messages, images, useSearch, signal);
  }
  if (provider === 'groq') {
    return viaOpenAiCompat({
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      keys: splitKeys(env.GROQ_API_KEYS),
      provider: 'groq',
      model,
      messages,
      images: [],
      signal,
      extraHeaders: { 'User-Agent': 'YamixAI/2.0' },
    });
  }
  if (provider === 'poll') {
    return viaOpenAiCompat({
      endpoint: 'https://gen.pollinations.ai/v1/chat/completions',
      keys: splitKeys(env.POLLINATIONS_API_KEYS),
      provider: 'pollinations',
      model,
      messages,
      images,
      signal,
    });
  }
  if (provider === 'cohere') {
    return viaCohere(env, model, messages, signal);
  }
  if (provider === 'openrouter') {
    return viaOpenAiCompat({
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      keys: splitKeys(env.OPENROUTER_API_KEYS),
      provider: 'openrouter',
      model,
      messages,
      images,
      signal,
      extraHeaders: { 'HTTP-Referer': 'https://yamix-ai.pages.dev', 'X-Title': 'Yamix AI' },
    });
  }
  if (provider === 'kilo') {
    return viaOpenAiCompat({
      endpoint: 'https://api.kilo.ai/api/gateway/chat/completions',
      keys: splitKeys(env.KILO_API_KEYS),
      provider: 'kilo',
      model,
      messages,
      images,
      signal,
    });
  }
  if (provider === 'unorouter') {
    return viaOpenAiCompat({
      endpoint: 'https://api.unorouter.com/v1/chat/completions',
      keys: splitKeys(env.UNOROUTER_API_KEYS),
      provider: 'unorouter',
      model,
      messages,
      images,
      signal,
    });
  }
  if (provider === 'cheapllm') {
    return viaOpenAiCompat({
      endpoint: 'https://cheapllm.shop/v1/chat/completions',
      keys: splitKeys(env.CHEAPLLM_API_KEYS),
      provider: 'cheapllm',
      model,
      messages,
      images,
      signal,
    });
  }
  if (provider === 'ovh') {
    return viaOpenAiKeyless({
      endpoint: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
      provider: 'ovh',
      model,
      messages,
      images: [],
      signal,
      extraHeaders: { 'User-Agent': 'YamixAI/2.6' },
    });
  }
  if (provider === 'blockrun') {
    return viaOpenAiKeyless({
      endpoint: 'https://blockrun.ai/api/v1/chat/completions',
      provider: 'blockrun',
      model,
      messages,
      images: [],
      signal,
      extraHeaders: { 'User-Agent': 'YamixAI/2.6' },
    });
  }
  return viaWorkersAIBinding(env, messages, images);
}

function buildRouteChain(requestedModel, lastUserText, images, env) {
  const hasExternalKeys = Boolean(
    env.GEMINI_API_KEYS ||
    env.GROQ_API_KEYS ||
    env.POLLINATIONS_API_KEYS ||
    env.COHERE_API_KEYS ||
    env.OPENROUTER_API_KEYS ||
    env.KILO_API_KEYS ||
    env.UNOROUTER_API_KEYS ||
    env.CHEAPLLM_API_KEYS
  );
  // Preserve direct Workers AI behavior in minimal environments without external keys.
  if (!hasExternalKeys) {
    return ['cf:default'];
  }

  const req = String(requestedModel || 'auto').trim();
  const isCode = req === 'auto-code' || CODE_QUERY_RE.test(lastUserText);
  const base = isCode ? AUTO_CODE_CHAIN : AUTO_TEXT_CHAIN;

  if (images.length) {
    const visionPreferred = [
      'gemini:gemini-2.5-flash',
      'gemini:gemini-3-flash-preview',
      'poll:moonshotai/kimi-k3.1-pro',
      'cf:default',
    ];
    if (req.startsWith('gemini:') || req.startsWith('poll:')) {
      return [req, ...visionPreferred.filter((x) => x !== req)];
    }
    return visionPreferred;
  }

  if (req && req !== 'auto' && req !== 'auto-code' && req.includes(':')) {
    return [req, ...base.filter((x) => x !== req)];
  }
  return [...base];
}

async function readBoundedBody(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY) {
    throw new HttpError(413, 'too_large', 'Payload too large');
  }
  if (!request.body) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.byteLength;
      if (total > MAX_BODY) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'too_large', 'Payload too large');
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function wrapStreamWithMeta(upstream, { tools: toolPills = [], route = null } = {}) {
  const hasTools = Array.isArray(toolPills) && toolPills.length > 0;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const OPEN_TAG = '<ask_user>';
  const CLOSE_TAG = '</ask_user>';

  return new ReadableStream({
    async start(controller) {
      // Emit tool pills / route info immediately so the UI updates while the model streams.
      if (hasTools) controller.enqueue(enc.encode(sseEvent({ tools: toolPills })));
      if (route) controller.enqueue(enc.encode(sseEvent({ route })));
      const reader = upstream.getReader();
      let buf = '';
      let carry = '';
      let inAskTag = false;
      let askBuf = '';
      let askPayload = null;

      const emitDelta = (text) => {
        if (!text) return;
        controller.enqueue(enc.encode(sseEvent({ delta: text })));
      };

      const handleDeltaChunk = (chunk) => {
        let data = carry + chunk;
        carry = '';
        while (data) {
          if (inAskTag) {
            const endIdx = data.toLowerCase().indexOf(CLOSE_TAG);
            if (endIdx === -1) {
              askBuf += data;
              return;
            }
            askBuf += data.slice(0, endIdx);
            const parsed = parseAskUserPayload(`${OPEN_TAG}${askBuf}${CLOSE_TAG}`);
            if (parsed) askPayload = parsed;
            askBuf = '';
            inAskTag = false;
            data = data.slice(endIdx + CLOSE_TAG.length);
            continue;
          }
          const startIdx = data.toLowerCase().indexOf(OPEN_TAG);
          if (startIdx !== -1) {
            emitDelta(data.slice(0, startIdx));
            inAskTag = true;
            askBuf = '';
            data = data.slice(startIdx + OPEN_TAG.length);
            continue;
          }
          // Hold back a potential partial prefix of "<ask_user>" at the end of a chunk
          const ltIdx = data.lastIndexOf('<');
          if (ltIdx !== -1 && data.length - ltIdx < OPEN_TAG.length) {
            const tail = data.slice(ltIdx).toLowerCase();
            if (OPEN_TAG.startsWith(tail)) {
              emitDelta(data.slice(0, ltIdx));
              carry = data.slice(ltIdx);
              return;
            }
          }
          emitDelta(data);
          return;
        }
      };

      const flushAskState = () => {
        if (inAskTag && askBuf) {
          // Unclosed tag fallback: don't drop normal text if it wasn't valid JSON
          const parsed = parseAskUserPayload(`${OPEN_TAG}${askBuf}${CLOSE_TAG}`);
          if (parsed) askPayload = parsed;
          else emitDelta(stripAskUserTags(askBuf));
          inAskTag = false;
          askBuf = '';
        } else if (carry) {
          emitDelta(carry);
          carry = '';
        }
      };

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split('\n\n');
          buf = parts.pop() || '';
          for (const frame of parts) {
            const trimmed = frame.trim();
            if (trimmed.startsWith('data:')) {
              const payload = trimmed.slice(5).trim();
              if (payload && payload !== '[DONE]') {
                try {
                  const obj = JSON.parse(payload);
                  if (obj && typeof obj.delta === 'string' && !obj.done) {
                    handleDeltaChunk(obj.delta);
                    continue;
                  }
                  if (obj && obj.done) {
                    flushAskState();
                    const enriched = { ...obj };
                    if (hasTools) enriched.tools = toolPills;
                    if (route) enriched.route = route;
                    if (askPayload) enriched.askUser = askPayload;
                    controller.enqueue(enc.encode(sseEvent(enriched)));
                    continue;
                  }
                } catch { /* pass through verbatim */ }
              }
            }
            controller.enqueue(enc.encode(`${frame}\n\n`));
          }
        }
        flushAskState();
        if (buf) controller.enqueue(enc.encode(buf));
      } finally {
        try { reader.releaseLock(); } catch { /* noop */ }
        controller.close();
      }
    },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'GET') {
    return json({
      ok: true,
      service: 'yamix-ai /api/chat',
      version: '1.91',
      router: {
        enabled: true,
        tiers: [0, 1, 2, 3],
        maxSubRequests: MAX_SUB_REQUESTS,
      },
      memory: {
        enabled: true,
        layers: ['L1-hot', 'L2-episodes', 'L3-fact-graph', 'scratchpad'],
        hotWindow: HOT_WINDOW_SIZE,
        maxHistoryRead: MAX_HISTORY_READ,
      },
      chunking: {
        enabled: true,
        triggerChars: CHUNK_TRIGGER_CHARS,
        maxRawInputChars: MAX_RAW_INPUT_CHARS,
      },
      advancedOrchestrator: {
        enabled: true,
        maxSubRequests: MAX_SUB_REQUESTS,
        modes: ['checklist', 'verify', 'deep-research', 'panel', 'pipeline'],
        endpoint: '/api/research',
      },
      toolsApi: {
        version: TOOLS_API_VERSION,
        count: defaultRegistry.size,
        endpoint: '/api/tools',
      },
      rateLimit: { chatPerMin: RATE_LIMIT_MAX, windowSec: 60 },
      providers: {
        gemini: splitKeys(env.GEMINI_API_KEYS).length,
        groq: splitKeys(env.GROQ_API_KEYS).length,
        cohere: splitKeys(env.COHERE_API_KEYS).length,
        pollinations: splitKeys(env.POLLINATIONS_API_KEYS).length,
        openrouter: splitKeys(env.OPENROUTER_API_KEYS).length,
        kilo: splitKeys(env.KILO_API_KEYS).length,
        unorouter: splitKeys(env.UNOROUTER_API_KEYS).length,
        cheapllm: splitKeys(env.CHEAPLLM_API_KEYS).length,
        ovhKeyless: true,
        blockrunKeyless: true,
        workersAiBinding: Boolean(env.AI?.run),
      },
      status: getProviderStatusMap(env),
      models: { text: TEXT_MODEL, vision: VISION_MODEL },
    });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed', code: 'method' }, 405);

  const rl = checkRateLimit(request);
  if (!rl.ok) return rl.response;

  let input;
  try {
    const bytes = await readBoundedBody(request);
    input = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message, code: error.code }, error.status);
    return json({ error: 'Invalid JSON', code: 'bad_json' }, 400);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return json({ error: 'Invalid body', code: 'bad_body' }, 400);
  }

  let { messages, memoryStats } = buildMessagesWithMemory(input);
  const { images, rejected } = extractImages(input);
  if (rejected) {
    return json({ error: 'Use JPEG, PNG or WebP images within the size limit.', code: 'unsupported_image' }, 400);
  }
  if (messages.length < 2 && images.length) {
    messages = [...messages, { role: 'user', content: 'Опиши загруженное изображение.' }];
  }
  if (messages.length < 2) return json({ error: 'Empty message', code: 'empty' }, 400);

  const lastUserText = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const useSearch = !images.length && (input.webSearch === true || WEB_QUERY_RE.test(lastUserText));

  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  request.signal?.addEventListener('abort', onAbort, { once: true });

  // Yamix Tools API Orchestrator: run deterministic tools inside the isolated sandbox before LLM call.
  let toolPills = [];
  if (!images.length && lastUserText) {
    try {
      const orchestrated = await runToolOrchestrator({
        registry: defaultRegistry,
        sandbox: defaultSandbox,
        userText: lastUserText,
        messages,
        enableWebSearch: useSearch,
        signal: ctrl.signal,
      });
      if (orchestrated.toolPills.length) {
        messages = orchestrated.messages;
        toolPills = orchestrated.toolPills;
      }
    } catch {
      // Never block normal chat if a tool orchestration step fails.
    }
  }

  const hasExternalKeys = Boolean(
    env.GEMINI_API_KEYS ||
    env.GROQ_API_KEYS ||
    env.POLLINATIONS_API_KEYS ||
    env.COHERE_API_KEYS ||
    env.OPENROUTER_API_KEYS ||
    env.KILO_API_KEYS ||
    env.UNOROUTER_API_KEYS ||
    env.CHEAPLLM_API_KEYS
  );
  const budget = createRequestBudget(MAX_SUB_REQUESTS);
  const providerStats = input.routerHints && typeof input.routerHints === 'object' ? input.routerHints : null;
  const { chain, route } = buildSmartRouteChain({
    requestedModel: input.model,
    lastUserText,
    images,
    toolCount: toolPills.length,
    webSearch: useSearch,
    hasExternalKeys,
    isCoolingDown,
    providerStats,
  });
  const explicitTarget = input.model && input.model !== 'auto' && input.model !== 'auto-code' && String(input.model).includes(':')
    ? String(input.model)
    : '';
  let lastErr = null;

  for (const target of chain) {
    if (!budget.canConsume(1)) break;
    const providerKey = target.includes(':') ? target.split(':')[0] : 'cf';
    // Skip cooling-down providers during automatic routing so replies stay fast.
    if (target !== explicitTarget && isCoolingDown(providerKey)) continue;
    budget.consume(1);
    try {
      const { stream } = await runTarget(target, env, messages, images, useSearch, ctrl.signal);
      clearCooldown(providerKey);
      const routeMeta = { ...route, target, budget: budget.snapshot(), memory: memoryStats };
      return new Response(wrapStreamWithMeta(stream, { tools: toolPills, route: routeMeta }), { headers: sseHeaders() });
    } catch (e) {
      lastErr = e;
      const msg = String(e?.message || '');
      if (/429/.test(msg)) markCooldown(providerKey, 60_000, '429');
      else if (/503|502/.test(msg)) markCooldown(providerKey, 30_000, '503');
      else if (/403|401|not_activated/i.test(msg)) markCooldown(providerKey, 180_000, 'auth');
      if (ctrl.signal.aborted) break;
    }
  }

  // Last-resort Workers AI REST fallback (only if within sub-request budget)
  if (budget.consume(1)) {
    try {
      const { stream } = await viaWorkersAIRest(env, messages, images, ctrl.signal);
      const routeMeta = { ...route, target: 'cf:rest', budget: budget.snapshot(), memory: memoryStats };
      return new Response(wrapStreamWithMeta(stream, { tools: toolPills, route: routeMeta }), { headers: sseHeaders() });
    } catch (e) {
      lastErr = e || lastErr;
    }
  }

  return json(
    {
      error: 'Все провайдеры временно недоступны. Попробуйте ещё раз.',
      code: 'all_providers_failed',
      detail: String(lastErr?.message || lastErr || '').slice(0, 200),
    },
    502
  );
}
