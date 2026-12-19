// Yamix AI — /api/image Edge Gateway (Cloudflare Pages Function)
// Uses Pollinations.ai (3-key rotation) for FLUX / Z-Image models
// and falls back to Cloudflare Workers AI @cf/black-forest-labs/flux-1-schnell.

const DEFAULT_MODEL = 'black-forest-labs/flux.1.1-pro';
const ALLOWED_POLL_MODELS = [
  'black-forest-labs/flux.1.1-pro',
  'black-forest-labs/flux.1-schnell',
  'tongyi-mai/z-image-turbo',
  'black-forest-labs/flux.2-klein-4b',
];
const CF_FLUX_MODEL = '@cf/black-forest-labs/flux-1-schnell';

// Best-effort per-isolate edge rate limiter (10 image generations / 60s per IP).
const IMG_RATE_LIMIT_MAX = 15;
const IMG_RATE_LIMIT_WINDOW_MS = 60_000;
const imgIpBuckets = new Map();

function checkImageRateLimit(request) {
  const ip =
    request.headers.get('cf-connecting-ip') ||
    (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (!ip) return { ok: true };
  const now = Date.now();
  if (imgIpBuckets.size > 1000) {
    for (const [k, v] of imgIpBuckets) {
      if (now >= v.resetAt) imgIpBuckets.delete(k);
    }
  }
  let bucket = imgIpBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + IMG_RATE_LIMIT_WINDOW_MS };
    imgIpBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  const resetSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  if (bucket.count > IMG_RATE_LIMIT_MAX) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: 'Too many image requests. Please wait a minute.',
          code: 'rate_limited',
          retryAfter: resetSec,
        }),
        {
          status: 429,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            'retry-after': String(resetSec),
            'x-ratelimit-limit': String(IMG_RATE_LIMIT_MAX),
            'x-ratelimit-remaining': '0',
          },
        }
      ),
    };
  }
  return { ok: true };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function splitKeys(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function rotated(keys) {
  if (!keys.length) return [];
  const start = Math.floor(Math.random() * keys.length);
  return [...keys.slice(start), ...keys.slice(0, start)];
}

function bytesToBase64(bytes) {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function pickPollModels(requested) {
  const clean = String(requested || '').replace(/^img:/, '').trim();
  if (ALLOWED_POLL_MODELS.includes(clean)) {
    return [clean, ...ALLOWED_POLL_MODELS.filter((m) => m !== clean)];
  }
  return [...ALLOWED_POLL_MODELS];
}

export async function onRequestGet() {
  return json({
    ok: true,
    service: 'yamix-ai /api/image',
    rateLimit: { imagePerMin: IMG_RATE_LIMIT_MAX, windowSec: 60 },
    models: ALLOWED_POLL_MODELS,
    fallback: CF_FLUX_MODEL,
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const rl = checkImageRateLimit(request);
  if (!rl.ok) return rl.response;
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON', code: 'bad_json' }, 400);
  }

  const prompt = String(body?.prompt || '').trim().slice(0, 1200);
  if (!prompt) {
    return json({ error: 'Prompt is required', code: 'empty_prompt' }, 400);
  }

  const requested = String(body?.model || 'auto-image').trim();
  const forceCf = requested.includes('cf/');
  const width = Math.max(256, Math.min(1024, Number(body?.width) || 1024));
  const height = Math.max(256, Math.min(1024, Number(body?.height) || 1024));

  let lastError = null;
  const pollKeys = rotated(splitKeys(env.POLLINATIONS_API_KEYS));
  if (!forceCf && pollKeys.length) {
    const models = pickPollModels(requested === 'auto-image' ? DEFAULT_MODEL : requested);
    for (const model of models) {
      for (const key of pollKeys) {
        try {
          const url = `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=${encodeURIComponent(model)}&width=${width}&height=${height}&nologo=true`;
          const r = await fetch(url, {
            method: 'GET',
            headers: { Authorization: `Bearer ${key}` },
          });
          if (!r.ok) {
            lastError = new Error(`poll-${model}-${r.status}`);
            if (r.status === 401 || r.status === 429 || r.status === 402) continue;
            break;
          }
          const ct = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
          if (!ct.startsWith('image/')) {
            lastError = new Error(`poll-not-image-${ct}`);
            break;
          }
          const buf = new Uint8Array(await r.arrayBuffer());
          if (buf.byteLength < 1024) {
            lastError = new Error('poll-tiny-image');
            break;
          }
          const dataUrl = `data:${ct};base64,${bytesToBase64(buf)}`;
          return json({
            ok: true,
            model,
            provider: 'pollinations',
            mimeType: ct,
            size: buf.byteLength,
            width,
            height,
            dataUrl,
          });
        } catch (e) {
          lastError = e;
        }
      }
    }
  }

  // Ironclad fallback: Cloudflare Workers AI FLUX.1 Schnell
  if (env?.AI?.run) {
    try {
      const res = await env.AI.run(CF_FLUX_MODEL, { prompt, num_steps: 4 });
      const b64 = res?.image;
      if (typeof b64 === 'string' && b64.length > 200) {
        const dataUrl = b64.startsWith('data:') ? b64 : `data:image/jpeg;base64,${b64}`;
        return json({
          ok: true,
          model: CF_FLUX_MODEL,
          provider: 'workers-ai',
          mimeType: 'image/jpeg',
          size: Math.round((b64.length * 3) / 4),
          width: 1024,
          height: 1024,
          dataUrl,
        });
      }
    } catch (e) {
      lastError = e;
    }
  }

  return json(
    {
      error: 'Не удалось сгенерировать изображение. Попробуйте ещё раз.',
      code: 'image_generation_failed',
      detail: String(lastError?.message || lastError || '').slice(0, 180),
    },
    502
  );
}
