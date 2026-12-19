// Yamix Tools API — Isolated Browser Sandbox (iframe without allow-same-origin)
// Executes untrusted JS expressions / small tool snippets inside an opaque-origin iframe:
//   sandbox="allow-scripts"  (NO allow-same-origin, NO forms, NO popups, NO top-navigation)
// The sandboxed code CANNOT access Yamix cookies, localStorage, IndexedDB, DOM, or API keys.

const DEFAULT_TIMEOUT_MS = 2500;

function buildSandboxSrcdoc(nonce) {
  // Minimal isolated runner communicating strictly via postMessage + nonce check.
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval';"></head><body><script>
(function(){
  const NONCE = ${JSON.stringify(nonce)};
  const send = (payload) => parent.postMessage({ source: 'yamix-sandbox', nonce: NONCE, ...payload }, '*');
  window.addEventListener('message', async (ev) => {
    const msg = ev.data;
    if (!msg || msg.source !== 'yamix-host' || msg.nonce !== NONCE || msg.type !== 'run') return;
    const logs = [];
    const safeConsole = {
      log: (...a) => logs.length < 30 && logs.push(a.map(String).join(' ').slice(0, 400)),
      warn: (...a) => logs.length < 30 && logs.push('[warn] ' + a.map(String).join(' ').slice(0, 400)),
      error: (...a) => logs.length < 30 && logs.push('[error] ' + a.map(String).join(' ').slice(0, 400)),
    };
    try {
      const fn = new Function('input', 'console', '"use strict"; return (async () => {' + String(msg.code || '') + '})();');
      const value = await fn(msg.input, safeConsole);
      let safeValue = value;
      try { safeValue = JSON.parse(JSON.stringify(value)); } catch { safeValue = String(value); }
      send({ ok: true, id: msg.id, value: safeValue, logs });
    } catch (err) {
      send({ ok: false, id: msg.id, error: String(err && err.message || err).slice(0, 300), logs });
    }
  });
  send({ type: 'ready' });
})();
</script></body></html>`;
}

export async function runInIsolatedSandbox(code, input = null, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof document === 'undefined') {
    throw new Error('Browser sandbox requires a DOM environment');
  }
  const source = String(code || '');
  if (!source.trim()) return { ok: false, error: 'Empty sandbox code', logs: [] };
  if (source.length > 16000) return { ok: false, error: 'Sandbox code exceeds 16KB limit', logs: [] };

  const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const id = `run-${Math.random().toString(36).slice(2, 9)}`;
  const iframe = document.createElement('iframe');
  // Strictest useful isolation: scripts only, opaque origin, zero network via CSP default-src 'none'
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
  iframe.srcdoc = buildSandboxSrcdoc(nonce);

  const clampedTimeout = Math.max(200, Math.min(8000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));

  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      try { iframe.remove(); } catch { /* noop */ }
      resolve(payload);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: `Sandbox timed out after ${clampedTimeout}ms`, logs: [] });
    }, clampedTimeout);

    const onMessage = (ev) => {
      if (ev.source !== iframe.contentWindow) return;
      const msg = ev.data;
      if (!msg || msg.source !== 'yamix-sandbox' || msg.nonce !== nonce) return;
      if (msg.type === 'ready') {
        iframe.contentWindow?.postMessage({ source: 'yamix-host', nonce, type: 'run', id, code: source, input }, '*');
        return;
      }
      if (msg.id === id) {
        finish({
          ok: Boolean(msg.ok),
          value: msg.value,
          error: msg.error || '',
          logs: Array.isArray(msg.logs) ? msg.logs : [],
        });
      }
    };

    window.addEventListener('message', onMessage);
    document.body.appendChild(iframe);
  });
}

// Helper for fetching tool discovery metadata from /api/tools
export async function fetchAvailableTools() {
  const res = await fetch('/api/tools', { method: 'GET', headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Helper for executing one or more tools via /api/tools isolated backend sandbox
export async function invokeTool(tool, args = {}) {
  const res = await fetch('/api/tools', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool, arguments: args }),
  });
  return res.json();
}
