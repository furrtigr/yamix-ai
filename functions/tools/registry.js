// Yamix Tools API — Tool Registry
// Every tool MUST declare four properties:
//   name        — unique identifier (lowercase letters, digits, "_", "-")
//   description — clear explanation telling the AI when to use it
//   parameters  — JSON Schema (object) describing expected input arguments
//   execute     — async or sync function(args, context) => result
//
// Optional metadata for future extensibility (Permissions / Discovery / Marketplace):
//   version     — semver string (default "1.0.0")
//   permissions — string[] (e.g. ["pure"], ["time"], ["network"])
//   timeoutMs   — per-tool execution timeout override (clamped by sandbox)

const NAME_RE = /^[a-z][a-z0-9_-]{1,47}$/;

export function validateToolDefinition(tool) {
  if (!tool || typeof tool !== 'object' || Array.isArray(tool)) {
    throw new TypeError('Tool definition must be a plain object');
  }
  if (typeof tool.name !== 'string' || !NAME_RE.test(tool.name)) {
    throw new TypeError(`Invalid tool name: "${String(tool.name)}" (expected ${NAME_RE})`);
  }
  if (typeof tool.description !== 'string' || tool.description.trim().length < 5) {
    throw new TypeError(`Tool "${tool.name}" must have a non-empty description`);
  }
  if (!tool.parameters || typeof tool.parameters !== 'object' || tool.parameters.type !== 'object') {
    throw new TypeError(`Tool "${tool.name}" parameters must be a JSON Schema object with type: "object"`);
  }
  if (typeof tool.execute !== 'function') {
    throw new TypeError(`Tool "${tool.name}" must provide an execute(args, ctx) function`);
  }
  return {
    name: tool.name,
    description: tool.description.trim(),
    parameters: tool.parameters,
    execute: tool.execute,
    version: typeof tool.version === 'string' ? tool.version : '1.0.0',
    permissions: Array.isArray(tool.permissions) ? tool.permissions.filter((p) => typeof p === 'string') : ['pure'],
    timeoutMs: Number.isFinite(tool.timeoutMs) ? Math.max(100, Math.min(10000, Math.round(tool.timeoutMs))) : 4000,
    cacheTtlMs: Number.isFinite(tool.cacheTtlMs) ? Math.max(0, Math.min(600_000, Math.round(tool.cacheTtlMs))) : 0,
    enabled: tool.enabled !== false,
  };
}

export function createToolRegistry(initialTools = []) {
  const map = new Map();

  function register(tool) {
    const normalized = validateToolDefinition(tool);
    if (map.has(normalized.name)) {
      throw new Error(`Tool "${normalized.name}" is already registered`);
    }
    // Freeze metadata to prevent accidental mutation inside tool execution
    const frozen = Object.freeze({
      ...normalized,
      permissions: Object.freeze([...normalized.permissions]),
    });
    map.set(frozen.name, frozen);
    return frozen;
  }

  function registerMany(tools) {
    if (!Array.isArray(tools)) throw new TypeError('registerMany expects an array');
    return tools.map((t) => register(t));
  }

  function unregister(name) {
    return map.delete(name);
  }

  function get(name) {
    return map.get(String(name || '').trim()) || null;
  }

  function has(name) {
    return map.has(String(name || '').trim());
  }

  function setEnabled(name, enabled) {
    const existing = map.get(name);
    if (!existing) return false;
    map.set(name, Object.freeze({ ...existing, enabled: Boolean(enabled) }));
    return true;
  }

  // Tool Discovery output (safe for API / UI — never leaks execute fn)
  function listPublicTools({ includeDisabled = false } = {}) {
    const out = [];
    for (const tool of map.values()) {
      if (!includeDisabled && !tool.enabled) continue;
      out.push({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        version: tool.version,
        permissions: [...tool.permissions],
        timeoutMs: tool.timeoutMs,
        enabled: tool.enabled,
      });
    }
    return out;
  }

  // OpenAI / compatible function-calling schema format
  function toOpenAITools() {
    return listPublicTools().map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
  }

  // Compact schema block for prompt-based tool calling (works on ALL models)
  function toPromptSchema() {
    return listPublicTools()
      .map((t) => `- ${t.name}: ${t.description} | args: ${JSON.stringify(t.parameters)}`)
      .join('\n');
  }

  for (const t of initialTools) {
    register(t);
  }

  return Object.freeze({
    register,
    registerMany,
    unregister,
    get,
    has,
    setEnabled,
    listPublicTools,
    toOpenAITools,
    toPromptSchema,
    get size() {
      return map.size;
    },
  });
}
