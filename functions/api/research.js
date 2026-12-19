// Yamix AI — /api/research (Advanced Orchestration Endpoint, hard cap: MAX_SUB_REQUESTS = 10)
// Supports:
//   GET  /api/research -> capabilities & budget policy
//   POST /api/research -> mode: "checklist" | "verify" | "deep-research"

import { defaultRegistry, defaultSandbox } from '../tools/index.js';
import { createRequestBudget, MAX_SUB_REQUESTS } from '../router.js';
import {
  buildResearchQueries,
  extractRequirementChecklist,
  runDeepResearch,
  verifyDraftWithSandbox,
} from '../orchestrator-advanced.js';

const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60_000;
const ipBuckets = new Map();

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
  const entry = ipBuckets.get(ip);
  if (!entry || now >= entry.resetAt) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { ok: true };
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return { ok: false, response: json({ error: 'Too many research requests', code: 'rate_limit' }, 429) };
  }
  entry.count += 1;
  return { ok: true };
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'GET') {
    return json({
      ok: true,
      service: 'yamix-ai /api/research',
      version: '1.84',
      maxSubRequests: MAX_SUB_REQUESTS,
      modes: ['checklist', 'verify', 'deep-research', 'panel', 'pipeline'],
      rateLimit: { perMin: RATE_LIMIT_MAX, windowSec: 60 },
    });
  }
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed', code: 'method' }, 405);
  }

  const rl = checkRateLimit(request);
  if (!rl.ok) return rl.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON', code: 'bad_json' }, 400);
  }
  if (!body || typeof body !== 'object') {
    return json({ error: 'Invalid body', code: 'bad_body' }, 400);
  }

  const mode = String(body.mode || 'checklist').trim();
  const budget = createRequestBudget(Math.min(MAX_SUB_REQUESTS, Number(body.maxSubRequests || MAX_SUB_REQUESTS)));

  if (mode === 'checklist') {
    const items = extractRequirementChecklist(String(body.text || body.query || ''));
    return json({ ok: true, mode, count: items.length, items, budget: budget.snapshot() });
  }

  if (mode === 'verify') {
    const draft = String(body.draft || body.text || '');
    const result = await verifyDraftWithSandbox(draft, { registry: defaultRegistry, sandbox: defaultSandbox });
    return json({ ok: true, mode, ...result, budget: budget.snapshot() });
  }

  if (mode === 'deep-research') {
    const query = String(body.query || '').trim();
    if (!query) return json({ error: 'Missing query', code: 'missing_query' }, 400);
    const queries = Array.isArray(body.queries) ? body.queries.map(String).slice(0, 4) : buildResearchQueries(query, 3);
    const result = await runDeepResearch({
      query,
      queries,
      registry: defaultRegistry,
      sandbox: defaultSandbox,
      budget,
    });
    return json({ ok: true, mode, ...result });
  }

  return json({ error: `Unsupported mode: "${mode}"`, code: 'bad_mode' }, 400);
}
