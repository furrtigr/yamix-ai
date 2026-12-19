// Yamix AI — Lightweight DOM, formatting, token estimate & UI helpers (zero deps)

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (v === true) {
        node.setAttribute(k, '');
      } else {
        node.setAttribute(k, String(v));
      }
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(viewBox, paths, size = 18, extra = {}) {
  const node = document.createElementNS(SVG_NS, 'svg');
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('width', String(size));
  node.setAttribute('height', String(size));
  node.setAttribute('fill', extra.fill ?? 'none');
  node.setAttribute('stroke', extra.stroke ?? 'currentColor');
  if (extra.strokeWidth !== undefined) node.setAttribute('stroke-width', String(extra.strokeWidth));
  else if ((extra.fill ?? 'none') === 'none') node.setAttribute('stroke-width', '1.8');
  node.setAttribute('stroke-linecap', 'round');
  node.setAttribute('stroke-linejoin', 'round');
  node.setAttribute('aria-hidden', 'true');
  if (extra.class) node.setAttribute('class', extra.class);
  for (const p of paths) {
    const child = document.createElementNS(SVG_NS, p.tag || 'path');
    for (const [k, v] of Object.entries(p)) {
      if (k === 'tag') continue;
      child.setAttribute(k, String(v));
    }
    node.appendChild(child);
  }
  return node;
}

export function uid(prefix = 'id') {
  if (crypto?.randomUUID) {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export function estimateTokens(text) {
  if (!text) return 0;
  const s = text.trim();
  if (!s) return 0;
  // Heuristic: Cyrillic averages ~2.4–2.8 chars/token, Latin ~3.8–4.0 chars/token
  const cyrillic = (s.match(/[а-яё]/gi) || []).length;
  const other = s.length - cyrillic;
  return Math.max(1, Math.round(cyrillic / 2.6 + other / 3.9));
}

export function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function formatRelativeDay(ts) {
  const now = new Date();
  const d = new Date(ts);
  const startNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startD = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startNow - startD) / 86400000);
  if (diffDays <= 0) return 'Сегодня';
  if (diffDays === 1) return 'Вчера';
  if (diffDays < 7) return 'На этой неделе';
  return 'Ранее';
}

export function clampText(text, max = 46) {
  const s = (text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).trimEnd()}…`;
}

let hapticsEnabled = true;
export function setHapticsEnabled(on) {
  hapticsEnabled = Boolean(on);
}

export function haptic(ms = 8) {
  if (!hapticsEnabled) return;
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore unsupported platforms
  }
}

const animatedClosures = new WeakMap();

/** Show an element immediately, or let its named CSS exit animation finish before hiding it. */
export function setAnimatedVisibility(element, visible, options = {}) {
  if (!element) return Promise.resolve(false);

  const {
    className = 'is-closing',
    duration = 300,
    animationName = '',
    hide = true,
    inertWhileClosing = true,
    closedInert = false,
    onClosed,
  } = options;

  const pending = animatedClosures.get(element);
  if (pending) {
    if (!visible && !pending.visible) return pending.promise;
    clearTimeout(pending.timer);
    element.removeEventListener('animationend', pending.onAnimationEnd);
    animatedClosures.delete(element);
    element.classList.remove(pending.className);
    element.inert = false;
    pending.resolve(false);
  }

  if (visible) {
    if (hide) element.hidden = false;
    element.classList.remove(className);
    element.inert = false;
    return Promise.resolve(true);
  }

  if (hide && element.hidden) return Promise.resolve(false);
  if (hide) element.hidden = false;

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const finishImmediately = reducedMotion || duration <= 0;
  if (finishImmediately) {
    element.classList.remove(className);
    if (hide) element.hidden = true;
    element.inert = closedInert;
    onClosed?.();
    return Promise.resolve(true);
  }

  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  const task = {
    className,
    visible: false,
    promise,
    resolve: resolvePromise,
    timer: 0,
    onAnimationEnd: null,
  };
  const finish = () => {
    if (animatedClosures.get(element) !== task) return;
    clearTimeout(task.timer);
    element.removeEventListener('animationend', task.onAnimationEnd);
    animatedClosures.delete(element);
    element.classList.remove(className);
    if (hide) element.hidden = true;
    element.inert = closedInert;
    try {
      onClosed?.();
    } finally {
      task.resolve(true);
    }
  };
  task.onAnimationEnd = (event) => {
    if (event.target !== element) return;
    if (animationName && event.animationName !== animationName) return;
    finish();
  };

  element.inert = inertWhileClosing;
  element.classList.add(className);
  animatedClosures.set(element, task);
  element.addEventListener('animationend', task.onAnimationEnd);
  // Fallback for browsers that skip animationend (e.g. interrupted rendering).
  task.timer = window.setTimeout(finish, duration + 120);
  return promise;
}

let toastTimer = null;
export function showToast(msg, duration = 2200, opts = null) {
  // v2.3.1: global confirmation toasts are disabled except explicit chat deletion.
  if (!opts?.allow) return;
  const box = $('#toast');
  if (!box) return;
  clearTimeout(toastTimer);
  box.textContent = msg;
  setAnimatedVisibility(box, true);
  box.style.animation = 'none';
  void box.offsetHeight;
  box.style.animation = '';
  toastTimer = setTimeout(() => {
    setAnimatedVisibility(box, false, { duration: 280, animationName: 'yamix-toast-exit' });
  }, duration);
}

export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function downloadTextFile(filename, content, mime = 'application/json;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function sanitizeUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}
