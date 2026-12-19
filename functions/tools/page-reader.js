// Yamix Tools API — 7. Page Reader Tool (v1.90)
// Safely fetches a public HTTP/HTTPS webpage and extracts clean readable article text
// so any model can answer from the actual page content instead of short search snippets.
// Includes strict SSRF host guards, byte-capped streaming read, and zero dynamic eval.

const BLOCKED_HOST_RE = /^(localhost|.*\.local|.*\.internal|.*\.localhost|metadata\.google\.internal)$/i;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const MAX_READ_BYTES = 250_000;
const DEFAULT_MAX_CHARS = 5500;

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function isPrivateIpv4(host) {
  const m = host.match(IPV4_RE);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validatePublicUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, error: 'Invalid URL' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, error: 'Only http/https URLs are allowed' };
  }
  if (u.username || u.password) {
    return { ok: false, error: 'URLs with embedded credentials are blocked' };
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_HOST_RE.test(host) || isPrivateIpv4(host)) {
    return { ok: false, error: 'Private or local network URLs are blocked' };
  }
  if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return { ok: false, error: 'Private IPv6 URLs are blocked' };
  }
  return { ok: true, url: u.toString(), host };
}

export function extractReadableText(html, maxChars = DEFAULT_MAX_CHARS) {
  const raw = String(html || '');
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeEntities(titleMatch ? titleMatch[1] : '').replace(/\s+/g, ' ').trim().slice(0, 180);

  const descMatch =
    raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    raw.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) ||
    raw.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i);
  const description = decodeEntities(descMatch ? descMatch[1] : '').replace(/\s+/g, ' ').trim().slice(0, 320);

  // Prefer <article> or <main> when present to cut sidebar/menu noise.
  const mainMatch =
    raw.match(/<article[^>]*>([\s\S]*?)<\/article>/i) ||
    raw.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  let body = mainMatch ? mainMatch[1] : raw;

  // Strip non-content tags completely
  body = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|iframe|nav|header|footer|aside|form|button|select|textarea)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeEntities(body)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter((line) => line.length >= 2)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const limit = Math.max(300, Math.min(8000, Number(maxChars) || DEFAULT_MAX_CHARS));
  const truncated = text.length > limit;
  const content = truncated ? `${text.slice(0, limit).trim()}…` : text;

  return {
    title,
    description,
    content,
    length: content.length,
    truncated,
  };
}

async function readBoundedText(response, maxBytes = MAX_READ_BYTES) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const t = await response.text();
    return t.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let total = 0;
  let out = '';
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (total >= maxBytes) break;
    }
    out += decoder.decode();
  } finally {
    try { await reader.cancel(); } catch { /* noop */ }
  }
  return out;
}

export const pageReaderTool = {
  name: 'page_reader',
  description:
    'Fetch a public webpage (HTTP/HTTPS) and extract clean readable article text so answers reflect full content instead of snippets.',
  version: '1.0.0',
  permissions: ['network'],
  timeoutMs: 3500,
  cacheTtlMs: 180_000,
  parameters: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        minLength: 8,
        maxLength: 1000,
        description: 'Public http/https URL to read.',
      },
      maxChars: {
        type: 'integer',
        minimum: 300,
        maximum: 6000,
        description: 'Maximum extracted characters to return (default 4500).',
      },
    },
    required: ['url'],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const check = validatePublicUrl(args.url);
    if (!check.ok) throw new Error(check.error);

    const maxChars = Number.isInteger(args.maxChars) ? Math.max(300, Math.min(6000, args.maxChars)) : 4500;
    const ctrl = new AbortController();
    const parent = ctx?.signal;
    const onAbort = () => ctrl.abort(parent?.reason || 'aborted');
    if (parent) {
      if (parent.aborted) ctrl.abort(parent.reason || 'aborted');
      else parent.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => ctrl.abort('page-timeout'), 3000);

    try {
      const res = await fetch(check.url, {
        method: 'GET',
        redirect: 'follow',
        signal: ctrl.signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'User-Agent': 'Mozilla/5.0 (compatible; YamixAI-Reader/1.90; +https://yamix-ai.pages.dev)',
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${check.host}`);
      }
      const finalCheck = validatePublicUrl(res.url || check.url);
      if (!finalCheck.ok) throw new Error(`Blocked redirect: ${finalCheck.error}`);

      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/') &&
        !contentType.includes('html') &&
        !contentType.includes('xml') &&
        !contentType.includes('json')
      ) {
        throw new Error(`Unsupported content-type: ${contentType.split(';')[0]}`);
      }

      const rawText = await readBoundedText(res, MAX_READ_BYTES);
      const isPlain = contentType.includes('text/plain') || contentType.includes('application/json');
      const extracted = isPlain
        ? {
            title: finalCheck.host,
            description: '',
            content: rawText.trim().slice(0, maxChars),
            length: Math.min(rawText.trim().length, maxChars),
            truncated: rawText.trim().length > maxChars,
          }
        : extractReadableText(rawText, maxChars);

      if (!extracted.content) {
        throw new Error('No readable text found on page');
      }

      return {
        url: finalCheck.url,
        host: finalCheck.host,
        title: extracted.title || finalCheck.host,
        description: extracted.description,
        content: extracted.content,
        length: extracted.length,
        truncated: extracted.truncated,
        summary: `read ${extracted.length} chars from ${finalCheck.host}`,
      };
    } finally {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onAbort);
    }
  },
};
