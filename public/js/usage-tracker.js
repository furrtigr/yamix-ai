// Yamix AI — Persistent Real-Time Usage & Provider Limits Tracker
// Technical guarantees:
//   1. Counters increment strictly when real operations execute.
//   2. Persisted in localStorage independently of chat IndexedDB (survives reloads).
//   3. Resetting stats NEVER deletes chats or profile data.
//   4. Client-side limits are informative guides; real quotas are enforced server-side.

const STORAGE_KEY = 'yamix_usage_stats_v1';
export const MAX_REQUEST_BYTES = 2_500_000;

export const PROVIDER_LIMITS = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    windowType: 'day',
    limitPerKey: 1500,
    rateLabelRu: '15 запр./мин · в день (00:00 UTC)',
    rateLabelEn: '15 RPM · daily (00:00 UTC)',
    defaultKeys: 7,
  },
  {
    id: 'groq',
    name: 'Groq Cloud',
    windowType: 'day',
    limitPerKey: 1000,
    rateLabelRu: '30 запр./мин · в день (00:00 UTC)',
    rateLabelEn: '30 RPM · daily (00:00 UTC)',
    defaultKeys: 5,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter :free',
    windowType: 'day',
    limitPerKey: 50,
    rateLabelRu: '20 запр./мин · 50/день на ключ',
    rateLabelEn: '20 RPM · 50/day per key',
    defaultKeys: 5,
  },
  {
    id: 'cohere',
    name: 'Cohere Trial',
    windowType: 'month',
    limitPerKey: 1000,
    rateLabelRu: '20 запр./мин · 1 000/мес на ключ',
    rateLabelEn: '20 RPM · 1,000/mo per key',
    defaultKeys: 3,
  },
  {
    id: 'unorouter',
    name: 'UnoRouter :free',
    windowType: 'minute',
    limitPerKey: 1,
    sharedAccount: true,
    rateLabelRu: '1–5 запр./мин на аккаунт',
    rateLabelEn: '1–5 RPM per account',
    defaultKeys: 3,
  },
  {
    id: 'pollinations',
    name: 'Pollinations (text + image)',
    windowType: 'minute',
    limitPerKey: 4,
    rateLabelRu: 'Окно 1 мин · текст и FLUX-фото',
    rateLabelEn: '1-min window · text & FLUX images',
    defaultKeys: 3,
  },
  {
    id: 'cheapllm',
    name: 'CheapLLM',
    windowType: 'hour',
    limitPerKey: 30,
    rateLabelRu: 'Почасовое окно (бета)',
    rateLabelEn: 'Hourly window (beta)',
    defaultKeys: 2,
  },
  {
    id: 'kilo',
    name: 'Kilo AI',
    windowType: 'day',
    limitPerKey: 100,
    rateLabelRu: 'Суточный пул (kilo-auto/free)',
    rateLabelEn: 'Daily pool (kilo-auto/free)',
    defaultKeys: 1,
  },
  {
    id: 'ovh',
    name: 'OVHcloud (без ключа)',
    windowType: 'minute',
    limitPerKey: 2,
    sharedAccount: true,
    rateLabelRu: '2 запр./мин на IP (анонимно)',
    rateLabelEn: '2 RPM per IP (anonymous)',
    defaultKeys: 1,
  },
  {
    id: 'blockrun',
    name: 'BlockRun (без ключа)',
    windowType: 'hour',
    limitPerKey: 100,
    sharedAccount: true,
    rateLabelRu: '10 запр./мин · 100/час на IP (анонимно)',
    rateLabelEn: '10 RPM · 100/hr per IP (anonymous)',
    defaultKeys: 1,
  },
  {
    id: 'workers-ai',
    name: 'CF Workers AI',
    windowType: 'day',
    limitPerKey: 10000,
    requestEquivalent: 400,
    unitRu: 'нейрон.',
    unitEn: 'neurons',
    rateLabelRu: '10 000 нейрон./день (~400 запр., резерв)',
    rateLabelEn: '10,000 neurons/day (~400 req, fallback)',
    defaultKeys: 1,
  },
];

// Smooth HSL/RGB color interpolation:
// 100% green (#22c55e) -> 50% yellow (#eab308) -> 25% orange (#f97316) -> <=5% red (#ef4444)
export function getQuotaColor(remainingPct) {
  const p = Math.max(0, Math.min(100, Number(remainingPct) || 0));
  const stops = [
    [5, [239, 68, 68]],
    [25, [249, 115, 22]],
    [50, [234, 179, 8]],
    [100, [34, 197, 94]],
  ];
  if (p <= stops[0][0]) return '#ef4444';
  if (p >= stops[stops.length - 1][0]) return '#22c55e';
  for (let i = 0; i < stops.length - 1; i++) {
    const [x0, c0] = stops[i];
    const [x1, c1] = stops[i + 1];
    if (p >= x0 && p <= x1) {
      const t = (p - x0) / (x1 - x0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return '#22c55e';
}

// Exact remaining percentage formatting (floored so even 1 request visibly drops below 100):
//   - 'detail'  (Limits tab):      99.99, 32.88, 00.60, 100.00
//   - 'compact' (composer gauge):  99.9, 50.5, 0.6, 100
export function formatQuotaPct(pct, mode = 'detail') {
  const raw = Math.max(0, Math.min(100, Number(pct) || 0));
  if (mode === 'compact') {
    if (raw >= 100) return '100';
    const floored = Math.floor(raw * 10 + 1e-9) / 10;
    return floored.toFixed(1);
  }
  if (raw >= 100) return '100.00';
  const floored = Math.floor(raw * 100 + 1e-9) / 100;
  const fixed = floored.toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  return `${intPart.padStart(2, '0')}.${decPart}`;
}

export function buildGaugeSvg(remainingPct, size = 34, uid = 'qg', labelMode = 'compact') {
  const p = Math.max(0, Math.min(100, Number(remainingPct) || 0));
  const color = getQuotaColor(p);
  const label = formatQuotaPct(p, labelMode);
  const fontSize =
    label.length >= 6 ? 8.3 : label.length === 5 ? 9.1 : label.length === 4 ? 9.8 : 11.2;
  const gradId = `qgTrack-${String(uid).replace(/[^a-zA-Z0-9_-]/g, '') || 'qg'}`;
  // 220-degree speedometer arc centered at (24, 26), radius 16
  const cx = 24;
  const cy = 26;
  const r = 16.5;
  const startDeg = 160;
  const sweepDeg = 220;
  const polar = (deg) => {
    const rad = (deg * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  };
  const arcPath = (endDeg) => {
    const [x1, y1] = polar(startDeg);
    const [x2, y2] = polar(endDeg);
    const large = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };
  const trackD = arcPath(startDeg + sweepDeg);
  const valDeg = startDeg + (sweepDeg * p) / 100;
  const valD = p > 0 ? arcPath(Math.min(startDeg + sweepDeg, Math.max(startDeg + 1, valDeg))) : '';
  const height = Math.round((size * 38) / 48);

  return (
    `<svg class="quota-gauge-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 38" width="${size}" height="${height}" aria-hidden="true">` +
    `<defs>` +
    `<linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="rgba(255,255,255,0.20)"/>` +
    `<stop offset="100%" stop-color="rgba(255,255,255,0.06)"/>` +
    `</linearGradient>` +
    `</defs>` +
    `<path d="${trackD}" fill="none" stroke="rgba(0,0,0,0.45)" stroke-width="6.5" stroke-linecap="round"/>` +
    `<path d="${trackD}" fill="none" stroke="url(#${gradId})" stroke-width="4.4" stroke-linecap="round"/>` +
    (valD ? `<path d="${valD}" fill="none" stroke="${color}" stroke-width="4.4" stroke-linecap="round" style="transition:all 260ms ease"/>` : '') +
    `<text x="24" y="29" text-anchor="middle" fill="${color}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="${fontSize}" font-weight="700">${label}</text>` +
    `</svg>`
  );
}

function getWindowKey(windowType, now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const h = String(now.getUTCHours()).padStart(2, '0');
  const min = String(now.getUTCMinutes()).padStart(2, '0');
  if (windowType === 'minute') return `${y}-${m}-${d}T${h}:${min}`;
  if (windowType === 'hour') return `${y}-${m}-${d}T${h}`;
  if (windowType === 'month') return `${y}-${m}`;
  return `${y}-${m}-${d}`;
}

export function getMsUntilReset(windowType, now = new Date()) {
  const t = now.getTime();
  let next;
  if (windowType === 'minute') {
    next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes() + 1, 0, 0);
  } else if (windowType === 'hour') {
    next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours() + 1, 0, 0, 0);
  } else if (windowType === 'month') {
    next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0);
  } else {
    next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  }
  return Math.max(0, next - t);
}

export function formatCountdown(ms, isEn = false) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (days > 0) return isEn ? `${days}d ${hours}h` : `${days} дн. ${hours} ч`;
  if (hours > 0) return isEn ? `${hours}h ${pad(mins)}m` : `${hours} ч ${pad(mins)} мин`;
  if (mins > 0) return `${pad(mins)}:${pad(secs)}`;
  return `00:${pad(secs)}`;
}

function emptyState() {
  return {
    messages: 0,
    imageUploads: 0,
    fileUploads: 0,
    toolCalls: 0,
    lastRequestBytes: 0,
    providers: {},
    latency: {},
    routerStats: {
      ok: 0,
      errors: 0,
      rateLimits: 0,
      timeouts: 0,
      searches: 0,
      cacheHits: 0,
      pagesRead: 0,
      models: {},
    },
    updatedAt: Date.now(),
  };
}

function normalizeRouterStats(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ok: Math.max(0, Number(src.ok) || 0),
    errors: Math.max(0, Number(src.errors) || 0),
    rateLimits: Math.max(0, Number(src.rateLimits) || 0),
    timeouts: Math.max(0, Number(src.timeouts) || 0),
    searches: Math.max(0, Number(src.searches) || 0),
    cacheHits: Math.max(0, Number(src.cacheHits) || 0),
    pagesRead: Math.max(0, Number(src.pagesRead) || 0),
    models: src.models && typeof src.models === 'object' ? src.models : {},
  };
}

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw);
    return {
      messages: Math.max(0, Number(parsed.messages) || 0),
      imageUploads: Math.max(0, Number(parsed.imageUploads) || 0),
      fileUploads: Math.max(0, Number(parsed.fileUploads) || 0),
      toolCalls: Math.max(0, Number(parsed.toolCalls) || 0),
      lastRequestBytes: Math.max(0, Number(parsed.lastRequestBytes) || 0),
      providers: parsed.providers && typeof parsed.providers === 'object' ? parsed.providers : {},
      latency: parsed.latency && typeof parsed.latency === 'object' ? parsed.latency : {},
      routerStats: normalizeRouterStats(parsed.routerStats),
      updatedAt: Number(parsed.updatedAt) || Date.now(),
    };
  } catch {
    return emptyState();
  }
}

function writeState(state) {
  state.updatedAt = Date.now();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function normalizeProviderId(provider) {
  const p = String(provider || '').toLowerCase();
  if (p === 'poll') return 'pollinations';
  if (p === 'cf' || p.startsWith('workers')) return 'workers-ai';
  return p;
}

export function createUsageTracker() {
  let state = readState();
  let liveKeyCounts = null;
  let liveStatus = null;
  let listeners = new Set();

  function emit() {
    for (const fn of listeners) {
      try { fn(getSnapshot()); } catch { /* noop */ }
    }
  }

  function recordChat({ provider, model = '', requestBytes = 0, usedWebSearch = false, ttftMs = 0, tokPerSec = 0 }) {
    state.messages += 1;
    if (!state.routerStats) state.routerStats = normalizeRouterStats(null);
    state.routerStats.ok += 1;
    const modelKey = String(model || provider || '').slice(0, 80);
    if (modelKey) {
      const m = state.routerStats.models[modelKey] || { count: 0, ttftMs: 0 };
      const prevN = m.count || 0;
      const nextTtft = ttftMs > 0
        ? (prevN > 0 && m.ttftMs > 0 ? Math.round(m.ttftMs * 0.65 + ttftMs * 0.35) : Math.round(ttftMs))
        : m.ttftMs;
      state.routerStats.models[modelKey] = { count: prevN + 1, ttftMs: nextTtft };
    }
    if (requestBytes > 0) state.lastRequestBytes = Math.round(requestBytes);
    if (usedWebSearch) state.toolCalls += 1;
    const pid = normalizeProviderId(provider);
    const meta = PROVIDER_LIMITS.find((x) => x.id === pid);
    if (meta) {
      const wk = getWindowKey(meta.windowType);
      const cur = state.providers[pid];
      const count = cur && cur.windowKey === wk ? (Number(cur.count) || 0) : 0;
      const step = pid === 'workers-ai' ? 25 : 1;
      state.providers[pid] = { windowKey: wk, count: count + step, lastUsedAt: Date.now() };
      if (ttftMs > 0 || tokPerSec > 0) {
        const prev = state.latency[pid] || { ttftMs: 0, tokPerSec: 0, samples: 0 };
        const n = prev.samples || 0;
        const ema = (oldV, newV) => (newV > 0 ? (n > 0 && oldV > 0 ? Math.round((oldV * 0.65 + newV * 0.35) * 10) / 10 : Math.round(newV * 10) / 10) : oldV);
        state.latency[pid] = {
          ttftMs: Math.round(ema(prev.ttftMs, ttftMs)),
          tokPerSec: ema(prev.tokPerSec, tokPerSec),
          samples: n + 1,
        };
      }
    }
    writeState(state);
    emit();
  }

  function recordImageUpload(count = 1) {
    if (count <= 0) return;
    state.imageUploads += count;
    writeState(state);
    emit();
  }

  function recordFileUpload(count = 1) {
    if (count <= 0) return;
    state.fileUploads += count;
    writeState(state);
    emit();
  }

  function recordToolCall({ provider = '', kind = '' } = {}) {
    state.toolCalls += 1;
    if (provider) {
      const pid = normalizeProviderId(provider);
      const meta = PROVIDER_LIMITS.find((x) => x.id === pid);
      if (meta) {
        const wk = getWindowKey(meta.windowType);
        const cur = state.providers[pid];
        const count = cur && cur.windowKey === wk ? (Number(cur.count) || 0) : 0;
        const step = pid === 'workers-ai' && kind === 'image' ? 45 : 1;
        state.providers[pid] = { windowKey: wk, count: count + step, lastUsedAt: Date.now() };
      }
    }
    writeState(state);
    emit();
  }

  function recordRouterEvent({ kind = 'error' } = {}) {
    if (!state.routerStats) state.routerStats = normalizeRouterStats(null);
    if (kind === '429' || kind === 'rateLimit') state.routerStats.rateLimits += 1;
    else if (kind === 'timeout') state.routerStats.timeouts += 1;
    else state.routerStats.errors += 1;
    writeState(state);
    emit();
  }

  function recordSearchStats({ searches = 0, cacheHits = 0, pagesRead = 0 } = {}) {
    if (!state.routerStats) state.routerStats = normalizeRouterStats(null);
    state.routerStats.searches += Math.max(0, Number(searches) || 0);
    state.routerStats.cacheHits += Math.max(0, Number(cacheHits) || 0);
    state.routerStats.pagesRead += Math.max(0, Number(pagesRead) || 0);
    writeState(state);
    emit();
  }

  function resetStats() {
    state = emptyState();
    writeState(state);
    emit();
  }

  async function refreshServerHealth() {
    try {
      const r = await fetch('/api/chat', { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      if (data?.providers && typeof data.providers === 'object') {
        liveKeyCounts = data.providers;
      }
      if (data?.status && typeof data.status === 'object') {
        liveStatus = data.status;
      }
      if (data?.providers || data?.status) emit();
    } catch {
      // Offline or unreachable — keep cached defaults.
    }
  }

  function getSnapshot(now = new Date()) {
    const providers = PROVIDER_LIMITS.map((meta) => {
      const wk = getWindowKey(meta.windowType, now);
      const rec = state.providers[meta.id];
      const used = rec && rec.windowKey === wk ? (Number(rec.count) || 0) : 0;
      const serverCount =
        meta.id === 'workers-ai'
          ? (liveKeyCounts?.workersAiBinding === false ? 0 : 1)
          : meta.id === 'ovh'
            ? (liveKeyCounts?.ovhKeyless === false ? 0 : 1)
            : meta.id === 'blockrun'
              ? (liveKeyCounts?.blockrunKeyless === false ? 0 : 1)
              : (typeof liveKeyCounts?.[meta.id] === 'number' ? liveKeyCounts[meta.id] : meta.defaultKeys);
      const effectiveKeys = meta.sharedAccount ? 1 : Math.max(1, serverCount);
      const limit = meta.limitPerKey * effectiveKeys;
      const resetMs = getMsUntilReset(meta.windowType, now);
      const pct = Math.min(100, limit > 0 ? (used / limit) * 100 : 0);
      const remaining = Math.max(0, limit - used);
      const remainingPct =
        limit <= 0 ? 0 : remaining >= limit ? 100 : Math.max(0, Math.floor((remaining / limit) * 10000 + 1e-9) / 100);
      const reqTotal = meta.requestEquivalent ? meta.requestEquivalent * effectiveKeys : limit;
      const reqUsed = meta.requestEquivalent ? Math.min(reqTotal, Math.round(used / 25)) : Math.min(reqTotal, used);
      return {
        ...meta,
        keys: serverCount,
        used,
        limit,
        remaining,
        resetMs,
        pct,
        remainingPct,
        color: getQuotaColor(remainingPct),
        reqTotal,
        reqUsed,
        status: liveStatus?.[meta.id] || (serverCount > 0 ? 'ok' : 'off'),
        ttftMs: state.latency?.[meta.id]?.ttftMs || null,
        tokPerSec: state.latency?.[meta.id]?.tokPerSec || null,
      };
    });

    const totalLimit = providers.reduce((s, p) => s + p.reqTotal, 0);
    const totalUsed = providers.reduce((s, p) => s + p.reqUsed, 0);
    const totalRemaining = Math.max(0, totalLimit - totalUsed);
    const totalRemainingPct =
      totalLimit <= 0
        ? 100
        : totalRemaining >= totalLimit
          ? 100
          : Math.max(0, Math.floor((totalRemaining / totalLimit) * 10000 + 1e-9) / 100);

    return {
      messages: state.messages,
      imageUploads: state.imageUploads,
      fileUploads: state.fileUploads,
      toolCalls: state.toolCalls,
      lastRequestBytes: state.lastRequestBytes,
      maxRequestBytes: MAX_REQUEST_BYTES,
      totalLimit,
      totalUsed,
      totalRemaining,
      totalRemainingPct,
      totalColor: getQuotaColor(totalRemainingPct),
      routerStats: normalizeRouterStats(state.routerStats),
      providers,
    };
  }

  function getModelRemainingPct(modelId) {
    if (!modelId || modelId === 'auto' || modelId === 'auto-code' || modelId === 'auto-image') {
      return getSnapshot().totalRemainingPct;
    }
    const raw = String(modelId);
    let pid = 'pollinations';
    if (raw.startsWith('img:cf/')) pid = 'workers-ai';
    else if (raw.startsWith('img:')) pid = 'pollinations';
    else if (raw.includes(':')) pid = normalizeProviderId(raw.split(':')[0]);
    const found = getSnapshot().providers.find((p) => p.id === pid);
    return found ? found.remainingPct : 100;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    recordChat,
    recordImageUpload,
    recordFileUpload,
    recordToolCall,
    recordRouterEvent,
    recordSearchStats,
    resetStats,
    refreshServerHealth,
    getSnapshot,
    getModelRemainingPct,
    subscribe,
  };
}
