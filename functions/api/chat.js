// Yamix AI — /api/chat Edge Gateway (Pages Function)
// Cascade (all free, $0):
//   1) Cloudflare Workers AI binding (env.AI) — fastest, private, streaming
//   2) Workers AI REST (env.CF_AI_TOKEN + env.CF_ACCOUNT_ID) — same models
//   3) Pollinations.ai OpenAI-compatible (no key, rate-limited) — fallback
// Client falls back to on-device local engine if all fail / offline.
// No secrets are ever sent to the browser. Same-origin only.

const TEXT_MODEL = '@cf/meta/llama-3.1-8b-instruct-fast';
const VISION_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
const MAX_BODY = 2_500_000; // ~2.5 MB JSON (compressed images as data URLs)
const MAX_MESSAGES = 24;
const MAX_CHARS_PER_MSG = 8000;
const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 350_000; // per image data URL (~260KB binary)
const IMAGE_DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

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
  male: 'Роль и род агента: говори о себе в мужском роде (например: «я понял», «я готов», «я проверил»).',
  female: 'Роль и род агента: говори о себе в женском роде (например: «я поняла», «я готова», «я проверила»).',
};

function clampTrait(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.min(2, Math.round(n)));
}

function cleanProfileText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxLen);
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
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function sseHeaders() {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Content-Type-Options': 'nosniff',
  };
}

function sseChunk(obj) {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

function upstreamError(obj) {
  const value = obj?.error || obj?.choices?.[0]?.error;
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 200);
  return String(value.message || value.code || 'Upstream error').slice(0, 200);
}

function upstreamDelta(obj) {
  const delta =
    obj?.choices?.[0]?.delta?.content ??
    obj?.choices?.[0]?.message?.content ??
    obj?.choices?.[0]?.text ??
    obj?.response ??
    '';
  return typeof delta === 'string' ? delta : '';
}

// Convert any upstream SSE / JSON into our uniform stream:
//   data: {"delta":"..."}  ...  data: {"done":true,"model":"...","provider":"..."}
// Errors are emitted explicitly instead of being hidden as a successful empty stream.
function streamFromUpstream(upstream, provider, model) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';
  let reader = null;
  let finished = false;
  let sawDelta = false;

  return new ReadableStream({
    async start(controller) {
      const finish = (extra = {}) => {
        if (finished) return;
        finished = true;
        controller.enqueue(encoder.encode(sseChunk({ done: true, provider, model, ...extra })));
        controller.close();
      };
      const send = (obj) => {
        if (!finished) controller.enqueue(encoder.encode(sseChunk(obj)));
      };
      const handlePayload = (payload) => {
        if (!payload || payload === '[DONE]' || finished) return;
        let obj;
        try { obj = JSON.parse(payload); } catch { return; }
        const error = upstreamError(obj);
        if (error) {
          finish({ error });
          return;
        }
        const delta = upstreamDelta(obj);
        if (delta) {
          sawDelta = true;
          send({ delta });
        }
      };
      const handleLine = (line) => {
        const text = line.trim();
        if (!text) return;
        if (text.startsWith('data:')) handlePayload(text.slice(5).trim());
        else if (text.startsWith('{')) handlePayload(text); // non-SSE JSON fallback
      };

      try {
        reader = upstream.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            handleLine(line);
            if (finished) return;
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer);
        if (finished) return;
        if (!sawDelta) finish({ error: 'Empty upstream response' });
        else finish();
      } catch {
        if (!finished) finish({ error: 'Upstream stream interrupted' });
      }
    },
    cancel(reason) {
      if (reader) reader.cancel(reason).catch(() => {});
    },
  });
}

function streamFromText(text, provider, model) {
  const value = String(text || '');
  const words = value.match(/\S+\s*/g) || [];
  const encoder = new TextEncoder();
  let index = 0;
  let timer = null;
  let cancelled = false;
  let finished = false;

  return new ReadableStream({
    start(controller) {
      const finish = (extra = {}) => {
        if (finished || cancelled) return;
        finished = true;
        controller.enqueue(encoder.encode(sseChunk({ done: true, provider, model, ...extra })));
        controller.close();
      };
      const tick = () => {
        if (cancelled || finished) return;
        if (index >= words.length) {
          finish(words.length ? {} : { error: 'Empty upstream response' });
          return;
        }
        // 3 words per tick ≈ smooth but cheap
        controller.enqueue(encoder.encode(sseChunk({ delta: words.slice(index, index + 3).join('') })));
        index += 3;
        timer = setTimeout(tick, 12);
      };
      tick();
    },
    cancel() {
      cancelled = true;
      if (timer) clearTimeout(timer);
    },
  });
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (content?.type === 'text' && typeof content.text === 'string') return content.text;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part?.type === 'text' && typeof part.text === 'string') return part.text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return content == null ? '' : String(content);
}

function buildMessages(input) {
  const raw = Array.isArray(input.messages) ? input.messages.slice(-MAX_MESSAGES) : [];
  const messages = [{ role: 'system', content: buildSystemPrompt(input.personality) }];
  for (const m of raw) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const content = contentToText(m.content).slice(0, MAX_CHARS_PER_MSG);
    if (!content.trim()) continue;
    messages.push({ role: m.role, content });
  }
  return messages;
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

async function viaWorkersAIBinding(env, messages, images, signal) {
  if (!env.AI?.run) throw new Error('no-binding');
  if (images.length) {
    // Workers AI vision tutorial: pass the chat messages and a data-URL image.
    const res = await env.AI.run(VISION_MODEL, { messages, image: images[0], stream: true });
    if (res && typeof res.getReader === 'function') {
      return { stream: streamFromUpstream(res, 'workers-ai', VISION_MODEL), provider: 'workers-ai' };
    }
    const text = res?.response || res?.choices?.[0]?.message?.content || '';
    if (!text) throw new Error('empty-vision');
    return { stream: streamFromText(text, 'workers-ai', VISION_MODEL), provider: 'workers-ai' };
  }
  const res = await env.AI.run(TEXT_MODEL, { messages, stream: true });
  // Binding with stream:true returns a ReadableStream of SSE bytes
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

async function viaPollinations(messages, images, signal) {
  // Pollinations OpenAI-compatible, anonymous tier (rate-limited). Server-side
  // fetch avoids CORS/CSP issues and keeps the browser origin strict.
  const content = [];
  const lastUserIdx = messages.map((m) => m.role).lastIndexOf('user');
  messages.forEach((m, idx) => {
    if (idx !== lastUserIdx || !images.length) {
      content.push({ role: m.role, content: m.content });
    } else {
      content.push({
        role: 'user',
        content: [{ type: 'text', text: m.content }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))],
      });
    }
  });
  const r = await fetch('https://text.pollinations.ai/openai', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'openai', messages: content }),
  });
  if (!r.ok) throw new Error(`pollinations-${r.status}`);
  const j = await r.json().catch(() => ({}));
  const text = j?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('empty-pollinations');
  return { stream: streamFromText(text, 'pollinations', 'openai') };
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

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'GET') {
    return json({
      ok: true,
      service: 'yamix-ai /api/chat',
      cascade: ['workers-ai-binding', 'workers-ai-rest', 'pollinations'],
      capabilities: {
        workersAiBinding: Boolean(env.AI?.run),
        workersAiRest: Boolean((env.CF_AI_TOKEN || env.CLOUDFLARE_API_TOKEN) && (env.CF_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID)),
      },
      models: { text: TEXT_MODEL, vision: VISION_MODEL },
    });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed', code: 'method' }, 405);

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

  let messages = buildMessages(input);
  const { images, rejected } = extractImages(input);
  if (rejected) {
    return json({ error: 'Use JPEG, PNG or WebP images within the size limit.', code: 'unsupported_image' }, 400);
  }
  if (messages.length < 2 && images.length) {
    messages = [...messages, { role: 'user', content: 'Опиши загруженное изображение.' }];
  }
  if (messages.length < 2) return json({ error: 'Empty message', code: 'empty' }, 400);

  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  request.signal?.addEventListener('abort', onAbort, { once: true });

  const attempts = [
    () => viaWorkersAIBinding(env, messages, images, ctrl.signal),
    () => viaWorkersAIRest(env, messages, images, ctrl.signal),
    () => viaPollinations(messages, images, ctrl.signal),
  ];

  let lastErr = null;
  for (const attempt of attempts) {
    try {
      const { stream } = await attempt();
      return new Response(stream, { headers: sseHeaders() });
    } catch (e) {
      lastErr = e;
      if (ctrl.signal.aborted) break;
      // try next provider
    }
  }
  return json(
    { error: 'Все провайдеры временно недоступны. Попробуйте ещё раз или используйте офлайн-команды.', code: 'all_providers_failed', detail: String(lastErr?.message || lastErr || '').slice(0, 200) },
    502
  );
}
