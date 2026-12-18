// Yamix AI — Streaming client for /api/chat (SSE, abortable)

export async function streamChat({ messages, images = [], memory = '', signal, onDelta }) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, images, memory }),
  });
  if (!res.ok || !res.body) {
    let detail = '';
    try { detail = (await res.json())?.error || ''; } catch { /* ignore */ }
    throw new Error(detail || `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let meta = {};
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      try {
        const obj = JSON.parse(t.slice(5).trim());
        if (obj.delta) { full += obj.delta; onDelta?.(obj.delta, full); }
        if (obj.done) meta = obj;
      } catch { /* ignore */ }
    }
  }
  return { text: full, ...meta };
}

export async function blobToDataUrl(blob, maxChars = 350000) {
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
