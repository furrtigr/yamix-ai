// Yamix Tools API — Isolated Tool Sandbox & Result Processor
// Enforces:
//   • Permission allowlist (pure, time, network, read)
//   • Strict JSON Schema argument validation
//   • Prototype pollution stripping (__proto__, constructor, prototype)
//   • Execution timeout via AbortController + Promise.race
//   • Output size cap and safe serialization
//   • Ring-buffer Tool Logs (metadata only, zero secrets)

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_ALLOWED_PERMISSIONS = Object.freeze(['pure', 'time', 'network']);
const DEFAULT_MAX_OUTPUT_CHARS = 8000;
const DEFAULT_MAX_TIMEOUT_MS = 5000;
const MAX_LOGS = 50;

// Deep-clone plain JSON data while stripping prototype-pollution keys and capping depth/size.
export function sanitizeValue(value, depth = 0, maxDepth = 8) {
  if (depth > maxDepth) return '[max-depth]';
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'string') return value.length > 4000 ? `${value.slice(0, 4000)}…` : value;
  if (t === 'number') return Number.isFinite(value) ? value : String(value);
  if (t === 'boolean') return value;
  if (t === 'bigint') return value.toString();
  if (t !== 'object') return undefined;

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, maxDepth));
  }
  if (value instanceof Date) return value.toISOString();

  const out = Object.create(null);
  let count = 0;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (count++ >= 64) break;
    const cleaned = sanitizeValue(value[key], depth + 1, maxDepth);
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return { ...out };
}

export function validateArgs(schema, rawArgs) {
  const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs;
  if (typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, error: 'Arguments must be a JSON object' };
  }
  const clean = sanitizeValue(args, 0, 5);
  const props = schema?.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const required = Array.isArray(schema?.required) ? schema.required : [];

  for (const key of required) {
    if (clean[key] === undefined || clean[key] === null) {
      return { ok: false, error: `Missing required argument "${key}"` };
    }
    if (typeof clean[key] === 'string' && clean[key] === '' && props[key]?.minLength > 0) {
      return { ok: false, error: `Argument "${key}" must not be empty` };
    }
  }

  for (const [key, spec] of Object.entries(props)) {
    if (clean[key] === undefined || clean[key] === null) continue;
    const val = clean[key];
    const expectedType = spec?.type;
    if (expectedType === 'string' && typeof val !== 'string') {
      return { ok: false, error: `Argument "${key}" must be a string` };
    }
    if (expectedType === 'number' && (typeof val !== 'number' || !Number.isFinite(val))) {
      return { ok: false, error: `Argument "${key}" must be a finite number` };
    }
    if (expectedType === 'integer' && (typeof val !== 'number' || !Number.isInteger(val))) {
      return { ok: false, error: `Argument "${key}" must be an integer` };
    }
    if (expectedType === 'boolean' && typeof val !== 'boolean') {
      return { ok: false, error: `Argument "${key}" must be a boolean` };
    }
    if (expectedType === 'array' && !Array.isArray(val)) {
      return { ok: false, error: `Argument "${key}" must be an array` };
    }
    if (Array.isArray(spec?.enum) && !spec.enum.includes(val)) {
      return { ok: false, error: `Argument "${key}" must be one of: ${spec.enum.join(', ')}` };
    }
    if (typeof val === 'string' && Number.isFinite(spec?.maxLength) && val.length > spec.maxLength) {
      return { ok: false, error: `Argument "${key}" exceeds max length ${spec.maxLength}` };
    }
    if (typeof val === 'number') {
      if (Number.isFinite(spec?.minimum) && val < spec.minimum) {
        return { ok: false, error: `Argument "${key}" must be >= ${spec.minimum}` };
      }
      if (Number.isFinite(spec?.maximum) && val > spec.maximum) {
        return { ok: false, error: `Argument "${key}" must be <= ${spec.maximum}` };
      }
    }
  }

  // Strip undeclared properties when additionalProperties is explicitly false
  if (schema?.additionalProperties === false) {
    for (const key of Object.keys(clean)) {
      if (!(key in props)) delete clean[key];
    }
  }

  return { ok: true, args: clean };
}

function summarizeResult(toolName, data) {
  if (data === null || data === undefined) return `${toolName}: ok`;
  if (typeof data === 'object') {
    if (typeof data.summary === 'string' && data.summary.trim()) return data.summary.trim().slice(0, 140);
    if (data.result !== undefined) return String(data.result).slice(0, 120);
    if (data.formatted && typeof data.valid === 'boolean') return data.valid ? 'valid JSON' : 'invalid JSON';
  }
  return String(data).slice(0, 120);
}

export function createToolSandbox({
  allowedPermissions = DEFAULT_ALLOWED_PERMISSIONS,
  maxOutputChars = DEFAULT_MAX_OUTPUT_CHARS,
  maxTimeoutMs = DEFAULT_MAX_TIMEOUT_MS,
  nowFn = () => Date.now(),
} = {}) {
  const permissionSet = new Set(allowedPermissions);
  const logs = [];
  const resultCache = new Map();
  const MAX_CACHE_ENTRIES = 40;

  function cacheKeyFor(toolName, args) {
    try {
      return `${toolName}:${JSON.stringify(args)}`;
    } catch {
      return '';
    }
  }

  function getCached(key, now) {
    if (!key) return null;
    const hit = resultCache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= now) {
      resultCache.delete(key);
      return null;
    }
    return hit;
  }

  function setCached(key, payload, ttlMs, now) {
    if (!key || !(ttlMs > 0)) return;
    if (resultCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = resultCache.keys().next().value;
      if (oldest !== undefined) resultCache.delete(oldest);
    }
    resultCache.set(key, { ...payload, expiresAt: now + ttlMs });
  }

  function pushLog(entry) {
    logs.push(entry);
    if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS);
  }

  function getLogs(limit = 20) {
    const n = Math.max(1, Math.min(MAX_LOGS, Number(limit) || 20));
    return logs.slice(-n).map((e) => ({ ...e }));
  }

  function clearLogs() {
    logs.length = 0;
  }

  function getPolicy() {
    return {
      allowedPermissions: [...permissionSet],
      maxOutputChars,
      maxTimeoutMs,
      isolated: true,
      noDynamicEval: true,
    };
  }

  function checkPermissions(tool, overrideAllowed) {
    const active = overrideAllowed ? new Set(overrideAllowed) : permissionSet;
    for (const perm of tool.permissions || ['pure']) {
      if (!active.has(perm)) {
        return { ok: false, denied: perm };
      }
    }
    return { ok: true };
  }

  // Tool Result Processor + Isolated execution runner
  async function execute(registry, toolName, rawArgs = {}, options = {}) {
    const started = performance.now ? performance.now() : nowFn();
    const elapsed = () => Math.max(0, Math.round(((performance.now ? performance.now() : nowFn()) - started) * 10) / 10);

    const tool = registry.get(toolName);
    if (!tool) {
      const res = {
        ok: false,
        tool: String(toolName || ''),
        status: 'error',
        durationMs: elapsed(),
        error: `Unknown tool: "${String(toolName || '')}"`,
        summary: 'tool not found',
      };
      pushLog({ ts: nowFn(), tool: res.tool, status: 'not_found', durationMs: res.durationMs });
      return res;
    }

    if (!tool.enabled) {
      const res = {
        ok: false,
        tool: tool.name,
        status: 'error',
        durationMs: elapsed(),
        error: `Tool "${tool.name}" is disabled`,
        summary: 'disabled',
      };
      pushLog({ ts: nowFn(), tool: tool.name, status: 'disabled', durationMs: res.durationMs });
      return res;
    }

    const perm = checkPermissions(tool, options.allowedPermissions);
    if (!perm.ok) {
      const res = {
        ok: false,
        tool: tool.name,
        status: 'error',
        durationMs: elapsed(),
        error: `Permission denied: "${perm.denied}"`,
        summary: `denied (${perm.denied})`,
      };
      pushLog({ ts: nowFn(), tool: tool.name, status: 'denied', permission: perm.denied, durationMs: res.durationMs });
      return res;
    }

    const validated = validateArgs(tool.parameters, rawArgs);
    if (!validated.ok) {
      const res = {
        ok: false,
        tool: tool.name,
        status: 'error',
        durationMs: elapsed(),
        error: validated.error,
        summary: 'invalid args',
      };
      pushLog({ ts: nowFn(), tool: tool.name, status: 'bad_args', durationMs: res.durationMs, error: validated.error });
      return res;
    }

    const cacheTtlMs = Number(tool.cacheTtlMs || 0);
    const cacheKey = cacheTtlMs > 0 && !options.bypassCache ? cacheKeyFor(tool.name, validated.args) : '';
    if (cacheKey) {
      const hit = getCached(cacheKey, nowFn());
      if (hit) {
        const durationMs = elapsed();
        pushLog({ ts: nowFn(), tool: tool.name, status: 'cache_hit', durationMs, summary: hit.summary });
        return {
          ok: true,
          tool: tool.name,
          status: 'ok',
          durationMs,
          args: validated.args,
          data: hit.data,
          truncated: hit.truncated,
          summary: hit.summary,
          cached: true,
        };
      }
    }

    const timeoutMs = Math.min(maxTimeoutMs, Math.max(100, Number(options.timeoutMs || tool.timeoutMs || 4000)));
    const ctrl = new AbortController();
    const externalSignal = options.signal;
    const onExternalAbort = () => ctrl.abort(externalSignal.reason || 'aborted');
    if (externalSignal) {
      if (externalSignal.aborted) ctrl.abort(externalSignal.reason || 'aborted');
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    // Minimal frozen context exposed inside the sandbox (never exposes env secrets or global registry)
    const sandboxCtx = Object.freeze({
      signal: ctrl.signal,
      now: () => nowFn(),
      timeoutMs,
      permissions: Object.freeze([...tool.permissions]),
    });

    let timerId = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          ctrl.abort('timeout');
          reject(new Error(`Tool "${tool.name}" timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      });

      const rawResult = await Promise.race([
        Promise.resolve().then(() => tool.execute(validated.args, sandboxCtx)),
        timeoutPromise,
      ]);

      const cleaned = sanitizeValue(rawResult);
      let serialized = '';
      try {
        serialized = JSON.stringify(cleaned);
      } catch {
        serialized = String(cleaned ?? '');
      }

      const truncated = serialized.length > maxOutputChars;
      const finalData = truncated
        ? { truncated: true, preview: serialized.slice(0, maxOutputChars) }
        : cleaned;

      const durationMs = elapsed();
      const summary = summarizeResult(tool.name, finalData);
      if (cacheKey) {
        setCached(cacheKey, { data: finalData, truncated, summary }, cacheTtlMs, nowFn());
      }
      pushLog({ ts: nowFn(), tool: tool.name, status: 'ok', durationMs, truncated, summary });

      return {
        ok: true,
        tool: tool.name,
        status: 'ok',
        durationMs,
        args: validated.args,
        data: finalData,
        truncated,
        summary,
      };
    } catch (err) {
      const durationMs = elapsed();
      const errorMsg = String(err?.message || err || 'Tool execution error').slice(0, 300);
      pushLog({ ts: nowFn(), tool: tool.name, status: 'error', durationMs, error: errorMsg });
      return {
        ok: false,
        tool: tool.name,
        status: 'error',
        durationMs,
        args: validated.args,
        error: errorMsg,
        summary: errorMsg.slice(0, 90),
      };
    } finally {
      if (timerId !== null) clearTimeout(timerId);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  // Parallel execution for independent tool calls
  async function executeParallel(registry, calls = [], options = {}) {
    if (!Array.isArray(calls)) throw new TypeError('calls must be an array');
    const bounded = calls.slice(0, 6);
    const settled = await Promise.allSettled(
      bounded.map((c) => execute(registry, c?.name || c?.tool, c?.arguments || c?.args || {}, options))
    );
    return settled.map((s, idx) =>
      s.status === 'fulfilled'
        ? s.value
        : {
            ok: false,
            tool: String(bounded[idx]?.name || bounded[idx]?.tool || ''),
            status: 'error',
            durationMs: 0,
            error: String(s.reason?.message || s.reason || 'Execution rejected'),
            summary: 'rejected',
          }
    );
  }

  return Object.freeze({
    execute,
    executeParallel,
    getLogs,
    clearLogs,
    getPolicy,
  });
}
