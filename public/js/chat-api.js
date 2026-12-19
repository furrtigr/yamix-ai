// Yamix AI — Streaming client for /api/chat (SSE, abortable)

function streamError(message, status = 502, code = 'stream_error') {
  const error = new Error(message || 'Соединение с моделью прервалось');
  error.status = status;
  error.code = code;
  return error;
}

function errorText(value, fallback) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object' && typeof value.message === 'string') return value.message;
  return fallback;
}

export async function streamChat({ messages, images = [], personality = null, model = 'auto', webSearch = false, routerHints = null, signal, onDelta, onReasoning, onTools, onRoute, onAskUser }) {
  const body = { messages, images, model };
  if (webSearch) body.webSearch = true;
  if (personality && typeof personality === 'object') body.personality = personality;
  if (routerHints && typeof routerHints === 'object') body.routerHints = routerHints;
  const res = await fetch('/api/chat', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    let payload = {};
    try { payload = await res.json(); } catch { /* non-JSON error response */ }
    const error = new Error(payload?.error || `HTTP ${res.status}`);
    error.status = res.status;
    error.code = payload?.code || '';
    throw error;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let fullThinking = '';
  let toolsUsed = [];
  let routeInfo = null;
  let askUserPayload = null;
  let inThinkTag = false;
  let meta = {};
  let sawDone = false;

  const emitAnswer = (chunk) => {
    if (!chunk) return;
    full += chunk;
    onDelta?.(chunk, full);
  };
  const emitReasoning = (chunk) => {
    if (!chunk) return;
    fullThinking += chunk;
    onReasoning?.(chunk, fullThinking);
  };

  // Split inline <think>...</think> blocks out of visible text streams automatically.
  const routeDeltaWithThinkTags = (chunk) => {
    let rest = chunk;
    while (rest) {
      if (!inThinkTag) {
        const openIdx = rest.indexOf('<think>');
        if (openIdx === -1) { emitAnswer(rest); return; }
        if (openIdx > 0) emitAnswer(rest.slice(0, openIdx));
        inThinkTag = true;
        rest = rest.slice(openIdx + 7);
      } else {
        const closeIdx = rest.indexOf('</think>');
        if (closeIdx === -1) { emitReasoning(rest); return; }
        if (closeIdx > 0) emitReasoning(rest.slice(0, closeIdx));
        inThinkTag = false;
        rest = rest.slice(closeIdx + 8);
      }
    }
  };

  const handlePayload = (payload) => {
    if (!payload) return;
    if (payload === '[DONE]') {
      sawDone = true;
      return;
    }
    let obj;
    try { obj = JSON.parse(payload); } catch { return; } // keep-alive / partial lines
    if (obj.error) {
      throw streamError(errorText(obj.error, 'Ответ прерван на сервере'), obj.status || 502, obj.code || 'stream_error');
    }
    if (Array.isArray(obj.tools) && obj.tools.length) {
      toolsUsed = obj.tools;
      onTools?.(toolsUsed);
    }
    if (obj.route && typeof obj.route === 'object') {
      routeInfo = obj.route;
      onRoute?.(routeInfo);
    }
    if (obj.askUser && Array.isArray(obj.askUser.questions) && obj.askUser.questions.length) {
      askUserPayload = obj.askUser;
      onAskUser?.(askUserPayload);
    }
    if (typeof obj.reasoning === 'string' && obj.reasoning) {
      emitReasoning(obj.reasoning);
    }
    if (typeof obj.delta === 'string' && obj.delta) {
      routeDeltaWithThinkTags(obj.delta);
    }
    if (obj.done) {
      meta = obj;
      sawDone = true;
    }
  };

  const handleLine = (line) => {
    const text = line.trim();
    if (!text) return;
    if (text.startsWith('data:')) handlePayload(text.slice(5).trim());
    else if (text.startsWith('{')) handlePayload(text);
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    }
    // The final SSE event is allowed to omit its trailing newline.
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer);
  } catch (error) {
    try { await reader.cancel(); } catch { /* already closed / aborted */ }
    throw error;
  }

  if (!sawDone) {
    throw streamError('Поток завершился до подтверждения ответа');
  }
  if (!askUserPayload && /<ask_user>/i.test(full)) {
    const m = full.match(/<ask_user>\s*([\s\S]*?)\s*<\/ask_user>/i);
    if (m) {
      try {
        const parsed = JSON.parse(m[1]);
        if (parsed && Array.isArray(parsed.questions) && parsed.questions.length) {
          askUserPayload = parsed;
          full = full.replace(/<ask_user>\s*[\s\S]*?\s*<\/ask_user>/gi, '').trim();
        }
      } catch { /* ignore */ }
    }
  }
  return { ...meta, text: full, thinking: fullThinking, tools: toolsUsed, route: routeInfo, askUser: askUserPayload };
}

export async function generateImage({ prompt, model = 'auto-image', width = 1024, height = 1024, signal }) {
  const res = await fetch('/api/image', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, model, width, height }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.dataUrl) {
    const err = new Error(payload?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = payload?.code || 'image_generation_failed';
    throw err;
  }
  return payload;
}

export async function blobToDataUrl(blob, maxChars = 350000) {
  if (!blob) return null;
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  const url = `data:${blob.type || 'image/webp'};base64,${btoa(bin)}`;
  return url.length <= maxChars ? url : null;
}
