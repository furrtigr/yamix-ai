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

const SYSTEM_PROMPT = [
  'Ты — Yamix AI, быстрый минималистичный мультимодальный мини-агент.',
  'Отвечай на русском, если пользователь пишет по-русски; иначе — на его языке.',
  'Будь краток и по делу: сначала ответ, потом детали только если нужны.',
  'Используй Markdown: заголовки, списки, код в тройных кавычках, таблицы когда уместно.',
  'Не выдумывай факты. Если не знаешь — так и скажи и предложи, как проверить.',
  'Не упоминай провайдеров, модели и внутреннюю кухню, если не спросили.',
  'Если видишь изображение — опиши именно то, что на нём, без догадок.',
].join(' ');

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

// Convert any upstream SSE / JSON into our uniform stream:
//   data: {"delta":"..."}  ...  data: {"done":true,"model":"...","provider":"..."}
function streamFromUpstream(upstream, provider, model) {
  const decoder = new TextDecoder();
  let buffer = '';
  return new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      const reader = upstream.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith('data:')) continue;
            const payload = t.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const obj = JSON.parse(payload);
              const delta =
                obj.choices?.[0]?.delta?.content ??
                obj.choices?.[0]?.message?.content ??
                obj.response ??
                '';
              if (typeof delta === 'string' && delta) {
                controller.enqueue(enc.encode(sseChunk({ delta })));
              }
            } catch {
              // ignore keep-alive / partial lines
            }
          }
        }
      } catch {
        // upstream aborted — close gracefully
      } finally {
        controller.enqueue(enc.encode(sseChunk({ done: true, provider, model })));
        controller.close();
      }
    },
  });
}

function streamFromText(text, provider, model) {
  const enc = new TextEncoder();
  const words = String(text || '').match(/\S+\s*/g) || [String(text || '')];
  let i = 0;
  return new ReadableStream({
    start(controller) {
      const tick = () => {
        if (i >= words.length) {
          controller.enqueue(enc.encode(sseChunk({ done: true, provider, model })));
          controller.close();
          return;
        }
        // 3 words per tick ≈ smooth but cheap
        controller.enqueue(enc.encode(sseChunk({ delta: words.slice(i, i + 3).join('') })));
        i += 3;
        setTimeout(tick, 12);
      };
      tick();
    },
  });
}

function buildMessages(input) {
  const raw = Array.isArray(input.messages) ? input.messages.slice(-MAX_MESSAGES) : [];
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }];
  if (typeof input.memory === 'string' && input.memory.trim()) {
    messages.push({ role: 'system', content: `Память пользователя (кратко): ${input.memory.trim().slice(0, 1200)}` });
  }
  for (const m of raw) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const content = String(m.content || '').slice(0, MAX_CHARS_PER_MSG);
    if (!content.trim()) continue;
    messages.push({ role: m.role, content });
  }
  return messages;
}

function extractImages(input) {
  const imgs = [];
  const raw = Array.isArray(input.images) ? input.images : [];
  for (const im of raw.slice(0, MAX_IMAGES)) {
    if (typeof im === 'string' && im.startsWith('data:image/') && im.length <= MAX_IMAGE_CHARS) imgs.push(im);
  }
  // Also support images embedded in last user message content array
  return imgs;
}

async function viaWorkersAIBinding(env, messages, images, signal) {
  if (!env.AI?.run) throw new Error('no-binding');
  if (images.length) {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    const prompt = lastUser?.content || 'Опиши изображение.';
    const b64 = images[0].split(',')[1] || '';
    const res = await env.AI.run(VISION_MODEL, { image: b64, prompt });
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
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    const prompt = lastUser?.content || 'Опиши изображение.';
    const b64 = images[0].split(',')[1] || '';
    const r = await fetch(`${base}/${VISION_MODEL}`, {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: b64, prompt }),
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

  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return json({ error: 'Payload too large', code: 'too_large' }, 413);

  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: 'Invalid JSON', code: 'bad_json' }, 400);
  }
  if (!input || typeof input !== 'object') return json({ error: 'Invalid body', code: 'bad_body' }, 400);

  const messages = buildMessages(input);
  const images = extractImages(input);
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
