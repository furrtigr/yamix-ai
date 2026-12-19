// Yamix AI — Speech-to-Text gateway (Cloudflare Pages Function)
// Uses Workers AI Whisper (@cf/openai/whisper-large-v3-turbo with base64 input)
// and falls back to @cf/openai/whisper (byte array input) if needed.

const MAX_AUDIO_BYTES = 8 * 1024 * 1024; // 8 MB
const PRIMARY_MODEL = '@cf/openai/whisper-large-v3-turbo';
const FALLBACK_MODEL = '@cf/openai/whisper';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function bytesToBase64(bytes) {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function normalizeLang(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v.startsWith('ru')) return 'ru';
  if (v.startsWith('en')) return 'en';
  return undefined;
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env?.AI || typeof env.AI.run !== 'function') {
    return json({ error: 'Workers AI binding is missing', code: 'NO_AI_BINDING' }, 503);
  }

  let bytes = null;
  let language;

  try {
    const ct = (request.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('audio');
      if (!(file instanceof Blob)) {
        return json({ error: 'Audio file is required', code: 'BAD_REQUEST' }, 400);
      }
      if (file.size === 0) {
        return json({ error: 'Audio file is empty', code: 'EMPTY_AUDIO' }, 400);
      }
      if (file.size > MAX_AUDIO_BYTES) {
        return json({ error: 'Audio file is too large', code: 'TOO_LARGE' }, 413);
      }
      language = normalizeLang(form.get('language'));
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const cl = Number(request.headers.get('content-length') || 0);
      if (cl > MAX_AUDIO_BYTES) {
        return json({ error: 'Audio file is too large', code: 'TOO_LARGE' }, 413);
      }
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) {
        return json({ error: 'Audio payload is empty', code: 'EMPTY_AUDIO' }, 400);
      }
      if (buf.byteLength > MAX_AUDIO_BYTES) {
        return json({ error: 'Audio file is too large', code: 'TOO_LARGE' }, 413);
      }
      const url = new URL(request.url);
      language = normalizeLang(url.searchParams.get('language'));
      bytes = new Uint8Array(buf);
    }
  } catch {
    return json({ error: 'Invalid audio upload', code: 'BAD_REQUEST' }, 400);
  }

  const primaryInput = {
    audio: bytesToBase64(bytes),
    task: 'transcribe',
    ...(language ? { language } : {}),
  };

  try {
    const res = await env.AI.run(PRIMARY_MODEL, primaryInput);
    const text = String(res?.text || '').trim();
    return json({ text, model: PRIMARY_MODEL });
  } catch (primaryErr) {
    // Fallback to classic Whisper model with raw byte array input.
    try {
      const res = await env.AI.run(FALLBACK_MODEL, { audio: Array.from(bytes) });
      const text = String(res?.text || '').trim();
      return json({ text, model: FALLBACK_MODEL });
    } catch (fallbackErr) {
      return json(
        {
          error: 'Transcription failed',
          code: 'TRANSCRIBE_FAILED',
          detail: String(fallbackErr?.message || primaryErr?.message || '').slice(0, 180),
        },
        502
      );
    }
  }
}

export async function onRequestGet() {
  return json({ ok: true, models: [PRIMARY_MODEL, FALLBACK_MODEL] });
}
