// Yamix Tools API — Cloudflare Pages Function (/api/tools)
// GET  /api/tools -> Tool Discovery (schemas, permissions, sandbox policy, recent sanitized logs)
// POST /api/tools -> Isolated sandbox execution: { tool, arguments } OR { calls: [...] } (parallel)

import { defaultRegistry, defaultSandbox, TOOLS_API_VERSION } from '../tools/index.js';

const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 128 * 1024;
const rateBuckets = new Map();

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

function checkRateLimit(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'anon';
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { ok: true };
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return {
      ok: false,
      response: json({ error: 'Too many tool calls', code: 'rate_limit', retryAfter }, 429),
    };
  }
  entry.count += 1;
  return { ok: true };
}

export async function onRequest(context) {
  const { request } = context;

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const includeLogs = url.searchParams.get('logs') !== '0';
    return json({
      ok: true,
      service: 'yamix-ai /api/tools',
      version: TOOLS_API_VERSION,
      count: defaultRegistry.size,
      sandbox: defaultSandbox.getPolicy(),
      tools: defaultRegistry.listPublicTools(),
      ...(includeLogs ? { logs: defaultSandbox.getLogs(20) } : {}),
    });
  }

  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed', code: 'method' }, 405);
  }

  const rl = checkRateLimit(request);
  if (!rl.ok) return rl.response;

  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json({ error: 'Payload too large', code: 'too_large' }, 413);
  }

  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
      return json({ error: 'Payload too large', code: 'too_large' }, 413);
    }
    body = JSON.parse(text);
  } catch {
    return json({ error: 'Invalid JSON', code: 'bad_json' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Invalid body', code: 'bad_body' }, 400);
  }

  // Parallel execution mode: { calls: [{ name, arguments }, ...] }
  if (Array.isArray(body.calls)) {
    if (!body.calls.length || body.calls.length > 6) {
      return json({ error: 'calls must contain 1..6 items', code: 'bad_calls' }, 400);
    }
    const results = await defaultSandbox.executeParallel(defaultRegistry, body.calls, {
      signal: request.signal,
    });
    return json({
      ok: results.every((r) => r.ok),
      mode: 'parallel',
      count: results.length,
      results,
    });
  }

  // Single isolated execution: { tool: "calculator", arguments: { ... } }
  const toolName = String(body.tool || body.name || '').trim();
  if (!toolName) {
    return json({ error: 'Missing "tool" name', code: 'missing_tool' }, 400);
  }
  const args = body.arguments && typeof body.arguments === 'object' ? body.arguments : {};
  const result = await defaultSandbox.execute(defaultRegistry, toolName, args, {
    signal: request.signal,
  });
  return json(result, result.ok ? 200 : result.error?.startsWith('Unknown tool') ? 404 : 400);
}
