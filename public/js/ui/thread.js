// Yamix AI — Chat thread renderer (safe Markdown, attachments, local status, TTS, message actions)

import { $, el, svg, formatBytes, formatTime, copyToClipboard, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { renderMarkdown } from '../utils/markdown.js';
import { speakText, stopSpeaking, getSpeakingId } from '../voice.js';
import { getStrings } from '../utils/i18n.js';

function makeCopySwapHandler(btn, getText, toastText) {
  let resetTimer = null;
  const copySvg = () => svg('0 0 24 24', [{ tag: 'rect', x: 9, y: 9, width: 11, height: 11, rx: 2 }, { d: 'M5 15V6a2 2 0 0 1 2-2h9' }], 14);
  const checkSvg = () => svg('0 0 24 24', [{ d: 'M20 6 9 17l-5-5' }], 14);
  return async (e) => {
    e?.stopPropagation?.();
    haptic(5);
    const ok = await copyToClipboard(getText());
    if (!ok) return;
    btn.textContent = '';
    btn.appendChild(checkSvg());
    btn.classList.add('is-copied');
    if (toastText) showToast(toastText);
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      btn.textContent = '';
      btn.appendChild(copySvg());
      btn.classList.remove('is-copied');
    }, 1500);
  };
}

function currentLogoSrc() {
  return '/assets/yamix-logo.webp';
}

function formatDurationCompact(ms, isEn) {
  const totalSec = Math.max(0, Number(ms) / 1000);
  if (!totalSec) return '';
  if (totalSec < 60) return `${totalSec.toFixed(1)}${isEn ? 's' : 'с'}`;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  if (isEn) return `${mins}m ${secs}s`;
  return `${mins}м ${secs}с`;
}

function formatRelativeAgo(ts, isEn) {
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts || 0)) / 1000));
  if (diffSec < 45) return isEn ? 'just now' : 'только что';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return isEn ? `${mins} min ago` : `${mins} мин назад`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return isEn ? `${hrs}h ago` : `${hrs} ч назад`;
  const days = Math.floor(hrs / 24);
  return isEn ? `${days}d ago` : `${days} дн назад`;
}

function formatFootTime(ts, durationMs, isEn) {
  const dur = formatDurationCompact(durationMs, isEn);
  const ago = ts ? formatRelativeAgo(ts, isEn) : '';
  if (dur && ago) return `${dur} | ${ago}`;
  return dur || ago;
}

export function createThread({ store, lightbox, onOpenTextActions, onDeleteMessage, onRetry, onContinue, onAskUserSubmit, onAskUserSkip }) {
  const scrollWrap = $('#chatView');
  const hero = $('#hero');
  const thread = $('#thread');
  const scrollBtn = $('#scrollBottomBtn');

  let activeSpeakBtn = null;
  let revealedUserWrap = null;
  let revealTimer = null;
  let userScrolledUp = false;

  function hideRevealedUserActions() {
    clearTimeout(revealTimer);
    revealTimer = null;
    if (revealedUserWrap) {
      revealedUserWrap.classList.remove('is-revealed');
      revealedUserWrap = null;
    }
  }

  function revealUserActions(wrap) {
    if (!wrap) return;
    clearTimeout(revealTimer);
    if (revealedUserWrap && revealedUserWrap !== wrap) {
      revealedUserWrap.classList.remove('is-revealed');
    }
    revealedUserWrap = wrap;
    wrap.classList.add('is-revealed');
    revealTimer = setTimeout(hideRevealedUserActions, 4000);
  }

  function syncScrollBtn() {
    if (!scrollBtn || thread.hidden || thread.classList.contains('is-closing')) {
      setAnimatedVisibility(scrollBtn, false, {
        duration: 200,
        animationName: 'yamix-float-exit',
      });
      return;
    }
    const dist = scrollWrap.scrollHeight - scrollWrap.scrollTop - scrollWrap.clientHeight;
    userScrolledUp = dist >= 120;
    setAnimatedVisibility(scrollBtn, dist >= 160, {
      duration: 200,
      animationName: 'yamix-float-exit',
    });
  }

  function scrollToBottom(smooth = true) {
    if (smooth && (!store.getPrefs().autoScroll || userScrolledUp)) {
      syncScrollBtn();
      return;
    }
    userScrolledUp = false;
    scrollWrap.scrollTo({
      top: scrollWrap.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
  }

  function forceScrollBottom() {
    userScrolledUp = false;
    scrollWrap.scrollTo({ top: scrollWrap.scrollHeight, behavior: 'smooth' });
  }

  scrollWrap?.addEventListener('scroll', syncScrollBtn, { passive: true });
  // Mobile comfort: dismiss keyboard smoothly when scrolling the message feed.
  let feedTouchY = 0;
  scrollWrap?.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) feedTouchY = e.touches[0].clientY;
  }, { passive: true });
  scrollWrap?.addEventListener('touchmove', (e) => {
    if (e.touches.length !== 1) return;
    const dy = Math.abs(e.touches[0].clientY - feedTouchY);
    if (dy > 18 && document.activeElement?.id === 'promptInput') {
      document.activeElement.blur();
    }
  }, { passive: true });
  scrollBtn?.addEventListener('click', () => {
    haptic(6);
    forceScrollBottom();
  });

  function updateLogos() {
    const src = currentLogoSrc();
    for (const img of thread.querySelectorAll('.msg-head-logo')) {
      img.src = src;
    }
  }

  async function buildAttachmentView(att, gallery, idx) {
    const openAt = () => lightbox.openGallery(gallery, idx);
    if (att.kind === 'image') {
      const url = att.blobId ? await store.getBlobUrl(att.blobId) : att.url;
      if (!url) {
        return el('button', { type: 'button', class: 'msg-file-tag is-clickable', text: att.name || 'image', onclick: openAt });
      }
      const thumb = el('img', {
        class: 'msg-media-chip-thumb',
        src: url,
        alt: att.name || '',
        loading: 'lazy',
      });
      return el(
        'button',
        {
          type: 'button',
          class: 'msg-media-chip',
          title: att.name || 'Изображение',
          onclick: openAt,
        },
        thumb,
        el('span', { class: 'msg-media-chip-name', text: att.name || 'image' })
      );
    }

    if (att.kind === 'audio') {
      const url = att.blobId ? await store.getBlobUrl(att.blobId) : att.url;
      if (url) {
        return el(
          'div',
          { class: 'msg-audio-wrap' },
          el('audio', { controls: true, preload: 'metadata', src: url })
        );
      }
    }

    return el(
      'button',
      {
        type: 'button',
        class: 'msg-file-tag is-clickable',
        title: att.name || 'Файл',
        onclick: openAt,
      },
      svg('0 0 24 24', [
        { d: 'M14 3.5H7.5A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V8.5z' },
        { d: 'M14 3.5V8.5H19' },
      ], 14),
      el('span', { text: att.name || formatBytes(att.size) })
    );
  }

  async function renderUserMessage(msg) {
    let media = null;
    if (msg.attachments?.length) {
      media = el('div', { class: 'msg-media msg-media-above' });
      const gallery = await Promise.all(
        msg.attachments.map(async (att) => ({
          kind: att.kind,
          url: att.blobId ? await store.getBlobUrl(att.blobId) : att.url,
          name: att.name,
          mimeType: att.mimeType,
          size: att.size,
          originalSize: att.originalSize,
          width: att.width,
          height: att.height,
          textSnippet: att.textSnippet,
          truncated: att.truncated,
        }))
      );
      for (let i = 0; i < msg.attachments.length; i++) {
        media.appendChild(await buildAttachmentView(msg.attachments[i], gallery, i));
      }
    }

    const bubble = msg.text
      ? el('div', { class: 'msg-user-bubble' }, el('div', { class: 'msg-user-text', text: msg.text }))
      : null;

    const wrap = el('article', { class: 'msg msg-user-wrap', dataset: { id: msg.id } });

    const s = getStrings(store.getPrefs().lang);
    const userCopyBtn = msg.text
      ? el(
          'button',
          {
            type: 'button',
            class: 'msg-action-btn',
            'aria-label': s.actionCopy,
            title: s.actionCopy,
          },
          svg('0 0 24 24', [{ tag: 'rect', x: 9, y: 9, width: 11, height: 11, rx: 2 }, { d: 'M5 15V6a2 2 0 0 1 2-2h9' }], 14)
        )
      : null;
    if (userCopyBtn) {
      const swap = makeCopySwapHandler(userCopyBtn, () => msg.text, s.toastCopied);
      userCopyBtn.addEventListener('click', (e) => {
        revealUserActions(wrap);
        swap(e);
      });
    }
    const actions = el('div', { class: 'msg-actions msg-actions-user' }, userCopyBtn);

    if (bubble) {
      bubble.addEventListener('click', () => {
        if (window.getSelection?.()?.toString()) return;
        if (revealedUserWrap === wrap && wrap.classList.contains('is-revealed')) {
          hideRevealedUserActions();
        } else {
          haptic(4);
          revealUserActions(wrap);
        }
      });
    }

    if (media) wrap.appendChild(media);
    if (bubble) wrap.appendChild(bubble);
    wrap.appendChild(actions);
    return wrap;
  }

  function formatThoughtLabel(ms) {
    const secs = Math.max(1, Math.round(Number(ms || 0) / 1000));
    if (secs >= 60) {
      const mins = Math.round(secs / 60);
      return `Thought for ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
    }
    return `Thought for ${secs} ${secs === 1 ? 'second' : 'seconds'}`;
  }

  function brainIconSvg() {
    return svg(
      '0 0 24 24',
      [
        { d: 'M9.5 4a2.5 2.5 0 0 0-2.45 2.02A2.5 2.5 0 0 0 5 8.5c0 .58.2 1.12.53 1.54A2.5 2.5 0 0 0 5 11.5c0 .62.22 1.18.6 1.62A2.5 2.5 0 0 0 5 14.75a2.5 2.5 0 0 0 2.05 2.46A2.5 2.5 0 0 0 9.5 19.5c1.1 0 2-.71 2.34-1.7L12 17.5V5.7A2.5 2.5 0 0 0 9.5 4Z' },
        { d: 'M14.5 4a2.5 2.5 0 0 1 2.45 2.02A2.5 2.5 0 0 1 19 8.5c0 .58-.2 1.12-.53 1.54.33.42.53.92.53 1.46 0 .62-.22 1.18-.6 1.62.38.44.6 1 .6 1.63a2.5 2.5 0 0 1-2.05 2.46A2.5 2.5 0 0 1 14.5 19.5c-1.1 0-2-.71-2.34-1.7L12 17.5V5.7A2.5 2.5 0 0 1 14.5 4Z' },
        { d: 'M12 11.5c1.1 0 1.8-.4 2.2-1' },
        { d: 'M12 13.5c-1.1 0-1.8-.4-2.2-1' },
      ],
      16,
      'trace-icon-brain'
    );
  }

  function chevronIconSvg() {
    return svg(
      '0 0 24 24',
      [{ d: 'm6 9 6 6 6-6' }],
      16,
      'trace-icon-chevron'
    );
  }

  function buildThinkingBody(thinkingText) {
    const body = el('div', { class: 'trace-body' });
    const raw = String(thinkingText || '').trim();
    if (!raw) return body;
    const blocks = raw.split(/\n{2,}/);
    const firstLine = blocks[0].trim();
    if (blocks.length > 1 && firstLine.length <= 96 && !firstLine.includes('. ')) {
      body.appendChild(el('div', { class: 'trace-title', text: firstLine }));
      body.appendChild(el('div', { class: 'trace-text', text: blocks.slice(1).join('\n\n') }));
    } else {
      body.appendChild(el('div', { class: 'trace-text', text: raw }));
    }
    return body;
  }

  function renderThinkingBlock(thinkingText, { active = false, thinkingMs = 0 } = {}) {
    const hasText = Boolean(String(thinkingText || '').trim());
    if (!active && !hasText) return null;

    // Active thinking with no streamed reasoning text yet: pure shimmering header.
    if (active && !hasText) {
      return el(
        'div',
        { class: 'trace-box is-thinking is-empty', role: 'status', 'aria-live': 'polite' },
        el(
          'div',
          { class: 'trace-summary' },
          brainIconSvg(),
          el('span', { class: 'trace-label trace-shimmer', text: 'Thinking...' })
        )
      );
    }

    // Completed (auto-collapsed) OR active with live reasoning text (expanded).
    const labelText = active ? 'Thinking...' : formatThoughtLabel(thinkingMs);
    const details = el(
      'details',
      { class: `trace-box${active ? ' is-thinking' : ''}`, open: active },
      el(
        'summary',
        { class: 'trace-summary' },
        brainIconSvg(),
        chevronIconSvg(),
        el('span', { class: `trace-label${active ? ' trace-shimmer' : ''}`, text: labelText })
      ),
      buildThinkingBody(thinkingText)
    );
    return details;
  }

  function activityIcon(kind) {
    if (kind === 'globe') {
      return svg('0 0 24 24', [
        { tag: 'circle', cx: 12, cy: 12, r: 9 },
        { d: 'M3.5 12h17M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18' },
      ], 16, 'act-icon');
    }
    if (kind === 'eye') {
      return svg('0 0 24 24', [
        { d: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z' },
        { tag: 'circle', cx: 12, cy: 12, r: 2.5 },
      ], 16, 'act-icon');
    }
    if (kind === 'list') {
      return svg('0 0 24 24', [
        { d: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01' },
      ], 16, 'act-icon');
    }
    if (kind === 'terminal') {
      return svg('0 0 24 24', [
        { d: 'm5 8 5 4-5 4M12 16h7' },
      ], 16, 'act-icon');
    }
    if (kind === 'calc') {
      return svg('0 0 24 24', [
        { tag: 'rect', x: 5, y: 3, width: 14, height: 18, rx: 2 },
        { d: 'M9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01' },
      ], 15, 'act-icon');
    }
    if (kind === 'clock') {
      return svg('0 0 24 24', [
        { tag: 'circle', cx: 12, cy: 12, r: 9 },
        { d: 'M12 7v5l3 2' },
      ], 15, 'act-icon');
    }
    if (kind === 'braces') {
      return svg('0 0 24 24', [
        { d: 'M8 4c-2 0-3 1-3 3v3c0 1-1 2-2 2 1 0 2 1 2 2v3c0 2 1 3 3 3M16 4c2 0 3 1 3 3v3c0 1 1 2 2 2-1 0-2 1-2 2v3c0 2-1 3-3 3' },
      ], 15, 'act-icon');
    }
    if (kind === 'layers') {
      return svg('0 0 24 24', [
        { d: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5' },
      ], 15, 'act-icon');
    }
    if (kind === 'code') {
      return svg('0 0 24 24', [
        { d: 'm8 7-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14' },
      ], 16, 'act-file-icon');
    }
    if (kind === 'html') {
      return svg('0 0 24 24', [
        { tag: 'rect', x: 3, y: 4, width: 18, height: 15, rx: 2 },
        { d: 'M3 9h18M12 13l4 3-2 1-1 2-1-6Z' },
      ], 16, 'act-file-icon');
    }
    return svg('0 0 24 24', [
      { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z' },
      { d: 'M14 3v5h5M9 13h6M9 17h4' },
    ], 16, 'act-file-icon');
  }

  function chevronRightSvg() {
    return svg('0 0 24 24', [{ d: 'm9 6 6 6-6 6' }], 14, 'act-chev');
  }

  function extInfo(filename) {
    const clean = String(filename || '').trim();
    const parts = clean.split('.');
    const ext = parts.length > 1 ? parts.pop().toUpperCase().slice(0, 5) : 'FILE';
    let icon = 'doc';
    if (['JS', 'MJS', 'TS', 'TSX', 'JSX', 'PY', 'SH', 'GO', 'RS', 'SQL'].includes(ext)) icon = 'code';
    else if (['HTML', 'HTM', 'SVG'].includes(ext)) icon = 'html';
    else if (ext === 'JSON') icon = 'braces';
    return { ext, icon };
  }

  function renderToolsRow(tools = [], msg = null) {
    const safeTools = Array.isArray(tools) ? tools : [];
    const memStats = msg?.route?.memory;
    const hasMemoryRow = Boolean(memStats && memStats.compressedCount > 0);
    if (!safeTools.length && !hasMemoryRow) return null;

    const wrap = el('div', { class: 'act-stream' });

    const searches = [];
    const reads = [];
    const edits = [];
    const commands = [];
    const others = [];

    for (const t of safeTools) {
      const kind = t.kind || (
        t.name === 'web_search' ? 'search'
          : t.name === 'calculator' ? 'calc'
            : t.name === 'datetime' ? 'time'
              : t.name === 'json_formatter' ? 'json'
                : t.name === 'text_analyzer' ? 'text'
                  : 'command'
      );
      if (kind === 'search') searches.push(t);
      else if (kind === 'read') reads.push(t);
      else if (kind === 'edit') edits.push(t);
      else if (kind === 'command') commands.push(t);
      else others.push({ ...t, kind });
    }

    // Screenshots 1 & 2: Web search row with globe + chevron + numbered blue citations
    for (const sItem of searches) {
      const query = sItem.query || sItem.label || 'web search';
      const sources = Array.isArray(sItem.sources) ? sItem.sources : [];
      const row = el(
        'details',
        { class: 'act-group act-search' },
        el(
          'summary',
          { class: 'act-summary act-search-summary' },
          activityIcon('globe'),
          el('span', { class: 'act-search-label', text: `Searched for "${query}"` }),
          svg('0 0 24 24', [{ d: 'm6 9 6 6 6-6' }], 16, 'act-search-chev')
        ),
        el(
          'div',
          { class: 'act-search-list' },
          ...(sources.length
            ? sources.map((src, i) =>
                el(
                  'a',
                  {
                    class: 'act-cite-item',
                    href: src.url,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                  },
                  el(
                    'div',
                    { class: 'act-cite-top' },
                    el('span', { class: 'act-cite-num', text: String(i + 1) }),
                    el('span', { class: 'act-cite-title', text: src.title || src.url })
                  ),
                  el('span', { class: 'act-cite-url', text: src.url })
                )
              )
            : [el('div', { class: 'act-detail-text', text: sItem.detail || sItem.label || 'No citation links returned.' })])
        )
      );
      wrap.appendChild(row);
    }

    // Screenshot 3: Explored N reads (eye icon + Read <file>)
    if (reads.length) {
      const group = el(
        'details',
        { class: 'act-group' },
        el(
          'summary',
          { class: 'act-summary' },
          chevronRightSvg(),
          activityIcon('eye'),
          el('span', { class: 'act-title', text: 'Explored' }),
          el('span', { class: 'act-count', text: `${reads.length} ${reads.length === 1 ? 'read' : 'reads'}` })
        ),
        el(
          'div',
          { class: 'act-body' },
          ...reads.map((r) =>
            el(
              'div',
              { class: 'act-read-row' },
              el('span', { class: 'act-verb', text: 'Read' }),
              el('span', { class: 'act-muted-name', text: r.path || r.label || r.name })
            )
          )
        )
      );
      wrap.appendChild(group);
    }

    // Screenshot 4: Edited files N (list icon + nested Edit [path] xN chips)
    if (edits.length) {
      const grouped = new Map();
      for (const ed of edits) {
        const key = ed.path || ed.name || 'note.md';
        grouped.set(key, (grouped.get(key) || 0) + 1);
      }
      const group = el(
        'details',
        { class: 'act-group' },
        el(
          'summary',
          { class: 'act-summary' },
          chevronRightSvg(),
          activityIcon('list'),
          el('span', { class: 'act-title', text: 'Edited files' }),
          el('span', { class: 'act-count', text: String(grouped.size) })
        ),
        el(
          'div',
          { class: 'act-body' },
          ...[...grouped.entries()].map(([path, cnt]) =>
            el(
              'div',
              { class: 'act-edit-row' },
              chevronRightSvg(),
              el('span', { class: 'act-verb', text: 'Edit' }),
              el('span', { class: 'act-path-chip', text: path }),
              cnt > 1 ? el('span', { class: 'act-repeat', text: `×${cnt}` }) : null
            )
          )
        )
      );
      wrap.appendChild(group);
    }

    // Screenshot 4 (v1.91) + Screenshot 6 (v1.86): Running commands / Isolated Sandbox (COMMAND + STDOUT/STDERR)
    if (commands.length) {
      const anyRunning = commands.some((c) => c.status === 'running');
      const copyTermIcon = () => svg('0 0 24 24', [
        { tag: 'rect', x: 9, y: 9, width: 11, height: 11, rx: 2 },
        { d: 'M5 15V6a2 2 0 0 1 2-2h9' },
      ], 14);
      const buildTermBox = (label, text, isErr = false) => {
        if (!text) return null;
        return el(
          'div',
          { class: `act-term-box${isErr ? ' is-error' : ''}` },
          el(
            'div',
            { class: 'act-term-head' },
            el('span', { class: 'act-term-label', text: label }),
            el(
              'button',
              {
                type: 'button',
                class: 'act-term-copy',
                'aria-label': `Copy ${label}`,
                onclick: async () => {
                  haptic(4);
                  const ok = await copyToClipboard(text);
                  if (ok) showToast(`${label} copied`);
                },
              },
              copyTermIcon()
            )
          ),
          el('pre', { class: 'act-term-body', text })
        );
      };

      const group = el(
        'details',
        { class: `act-group${anyRunning ? ' is-running' : ''}`, open: anyRunning },
        el(
          'summary',
          { class: 'act-summary' },
          chevronRightSvg(),
          activityIcon('terminal'),
          el('span', { class: `act-title${anyRunning ? ' trace-shimmer' : ''}`, text: anyRunning ? 'Running commands' : 'Ran commands' }),
          el('span', { class: 'act-count', text: String(commands.length) })
        ),
        el(
          'div',
          { class: 'act-body' },
          ...commands.map((c) => {
            const running = c.status === 'running';
            const cmdText = c.command || `$ ${c.name || 'sandbox'}()`;
            const outText = c.stdout || (c.status === 'ok' ? (c.detail || c.summary || '') : '');
            const errText = c.stderr || (c.status === 'error' ? (c.detail || c.summary || 'Error') : '');
            const hasBoxes = !running && (cmdText || outText || errText);
            return el(
              'details',
              { class: 'act-cmd-detail', open: running || commands.length === 1 },
              el(
                'summary',
                { class: 'act-cmd-row' },
                chevronRightSvg(),
                el('span', { class: running ? 'act-cmd-label trace-shimmer' : 'act-cmd-label', text: running ? 'Running Sandbox' : (c.name || 'Sandbox') }),
                !running && c.summary ? el('span', { class: 'act-path-chip', text: c.summary }) : null
              ),
              hasBoxes
                ? el(
                    'div',
                    { class: 'act-term-stack' },
                    buildTermBox('COMMAND', cmdText, false),
                    errText ? buildTermBox('STDERR', errText, true) : buildTermBox('STDOUT', outText, false)
                  )
                : null
            );
          })
        )
      );
      wrap.appendChild(group);
    }

    // Bonus matching cards for built-in Yamix Tools API (calc, time, json, text)
    for (const o of others) {
      const iconName = o.kind === 'calc' ? 'calc' : o.kind === 'time' ? 'clock' : o.kind === 'json' ? 'braces' : 'doc';
      const titleText = o.kind === 'calc' ? 'Calculated' : o.kind === 'time' ? 'Checked time' : o.kind === 'json' ? 'Checked JSON' : 'Analyzed text';
      const badgeText = o.kind === 'json' && typeof o.valid === 'boolean'
        ? (o.valid ? 'VALID' : 'ERROR')
        : (Number.isFinite(o.durationMs) ? `${o.durationMs}ms` : '');

      const box = el(
        'details',
        { class: 'act-group' },
        el(
          'summary',
          { class: 'act-summary' },
          chevronRightSvg(),
          activityIcon(iconName),
          el('span', { class: 'act-title', text: titleText }),
          el('span', { class: 'act-path-chip', text: o.summary || o.label || o.name }),
          badgeText ? el('span', { class: `act-mini-badge${o.valid === false || o.status === 'error' ? ' is-error' : ''}`, text: badgeText }) : null
        ),
        o.detail ? el('div', { class: 'act-detail-text', text: o.detail }) : null
      );
      wrap.appendChild(box);
    }

    // Bonus subtle L2/L3 memory indicator when hierarchical memory compressed older turns
    if (hasMemoryRow) {
      wrap.appendChild(
        el(
          'div',
          { class: 'act-mem-row' },
          activityIcon('layers'),
          el('span', { class: 'act-title', text: 'Memory' }),
          el('span', { class: 'act-count', text: `L2/L3 · ${memStats.compressedCount} compressed · ${memStats.factsCount || 0} facts` })
        )
      );
    }

    return wrap;
  }

  // Screenshot 5: Rounded dark file artifact cards below the answer (README.md [MD], sw.js [JS], index.html [HTML])
  function collectArtifactFiles(msg) {
    const map = new Map();
    const add = (path, content = '') => {
      const clean = String(path || '').trim();
      if (!clean) return;
      const name = clean.split('/').pop() || clean;
      if (!map.has(name)) map.set(name, { name, path: clean, content: String(content || '') });
    };
    if (Array.isArray(msg?.artifacts)) {
      for (const a of msg.artifacts) add(a.path || a.name, a.content || '');
    }
    if (Array.isArray(msg?.tools)) {
      for (const t of msg.tools) {
        if ((t.kind === 'edit' || t.name === 'scratchpad') && t.action === 'write' && t.path) {
          add(t.path, t.content || '');
        }
      }
    }
    // Auto-detect fenced code blocks with an explicit filename header (e.g. ```js // file: sw.js)
    const text = String(msg?.text || '');
    const re = /```[a-z0-9_-]*[ \t]+(?:\/\/|#|--|\/\*)\s*(?:file|path):\s*([^\n*]+)\n([\s\S]*?)```/gi;
    let m;
    while ((m = re.exec(text)) !== null && map.size < 8) {
      add(m[1].trim(), m[2]);
    }
    return [...map.values()];
  }

  function renderArtifactCards(msg) {
    const files = collectArtifactFiles(msg);
    if (!files.length) return null;
    const list = el('div', { class: 'act-files' });
    for (const f of files) {
      const { ext, icon } = extInfo(f.name);
      const card = el(
        'button',
        {
          type: 'button',
          class: 'act-file-card',
          onclick: () => {
            haptic(5);
            if (f.content) {
              lightbox?.openText?.({ name: f.name, text: f.content, size: f.content.length });
            } else {
              copyToClipboard(f.path || f.name).catch(() => {});
              showToast(f.name, 1600, { allow: true });
            }
          },
        },
        activityIcon(icon),
        el('span', { class: 'act-file-name', text: f.name }),
        el('span', { class: 'act-file-ext', text: ext })
      );
      list.appendChild(card);
    }
    return list;
  }

  function renderAskUserCard(msg) {
    const payload = msg?.askUser;
    const questions = Array.isArray(payload?.questions) ? payload.questions.slice(0, 6) : [];
    if (!questions.length) return null;

    const isEn = store.getPrefs().lang === 'en';
    const saved = msg.askUserAnswers;
    if (saved) {
      if (saved.skipped) {
        return el(
          'div',
          { class: 'ask-done-card' },
          el('span', { class: 'ask-done-badge', text: isEn ? 'Skipped' : 'Пропущено' }),
          el('span', { class: 'ask-done-text', text: isEn ? 'Questions skipped' : 'Уточняющие вопросы пропущены' })
        );
      }
      const list = Array.isArray(saved.answers) ? saved.answers : [];
      return el(
        'div',
        { class: 'ask-done-card is-answered' },
        ...list.map((a, idx) =>
          el(
            'div',
            { class: 'ask-done-row' },
            el('span', { class: 'ask-done-q', text: `${idx + 1}. ${a.question}` }),
            el('span', { class: 'ask-done-a', text: a.customText || a.optionLabel || '—' })
          )
        )
      );
    }

    const wrap = el('div', { class: 'ask-card', role: 'group', 'aria-label': isEn ? 'Clarifying questions' : 'Уточняющие вопросы' });
    let step = 0;
    const selections = questions.map(() => ({ optionId: null, optionLabel: '', customText: '' }));

    const pencilSvg = () => svg('0 0 24 24', [
      { d: 'M12 20h9' },
      { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' },
    ], 15);
    const checkSvg = () => svg('0 0 24 24', [{ d: 'M20 6 9 17l-5-5' }], 13);

    function renderStep() {
      wrap.textContent = '';
      const q = questions[step];
      const cur = selections[step];
      const isLast = step === questions.length - 1;
      const canAdvance = Boolean(cur.optionId || cur.customText.trim());

      const skipBtn = el('button', {
        type: 'button',
        class: 'ask-skip-btn',
        text: isEn ? 'Skip' : 'Skip',
        onclick: () => {
          haptic(5);
          onAskUserSkip?.(msg);
        },
      });

      const head = el(
        'div',
        { class: 'ask-head' },
        el(
          'div',
          { class: 'ask-q-wrap' },
          questions.length > 1 ? el('span', { class: 'ask-step-pill', text: `${step + 1} / ${questions.length}` }) : null,
          el('h4', { class: 'ask-question', text: q.question })
        ),
        skipBtn
      );
      wrap.appendChild(head);

      const optsWrap = el('div', { class: 'ask-options' });
      const opts = Array.isArray(q.options) ? q.options.slice(0, 6) : [];
      const submitBtn = el('button', {
        type: 'button',
        class: `ask-submit-btn${canAdvance ? ' is-ready' : ''}`,
        disabled: !canAdvance,
        text: isLast ? 'Submit' : (isEn ? 'Next' : 'Далее'),
        onclick: () => {
          if (!cur.optionId && !cur.customText.trim()) return;
          haptic(8);
          if (!isLast) {
            step += 1;
            renderStep();
            return;
          }
          const answers = questions.map((item, idx) => ({
            questionId: item.id,
            question: item.question,
            optionId: selections[idx].optionId,
            optionLabel: selections[idx].optionLabel,
            customText: selections[idx].customText.trim(),
          }));
          onAskUserSubmit?.(msg, answers);
        },
      });

      const syncSubmit = () => {
        const ready = Boolean(cur.optionId || cur.customText.trim());
        submitBtn.disabled = !ready;
        submitBtn.classList.toggle('is-ready', ready);
      };

      const radioNodes = [];
      const rowNodes = [];
      opts.forEach((opt, idx) => {
        const selected = cur.optionId === opt.id;
        const radio = el('span', { class: `ask-radio${selected ? ' is-selected' : ''}`, 'aria-hidden': 'true' }, selected ? checkSvg() : null);
        radioNodes.push(radio);
        const row = el(
          'button',
          {
            type: 'button',
            class: `ask-option${selected ? ' is-selected' : ''}`,
            onclick: () => {
              haptic(5);
              cur.optionId = opt.id;
              cur.optionLabel = opt.label;
              rowNodes.forEach((n, j) => {
                const on = j === idx;
                n.classList.toggle('is-selected', on);
                radioNodes[j].classList.toggle('is-selected', on);
                radioNodes[j].textContent = '';
                if (on) radioNodes[j].appendChild(checkSvg());
              });
              syncSubmit();
            },
          },
          radio,
          el(
            'div',
            { class: 'ask-opt-text' },
            el('div', { class: 'ask-opt-label', text: opt.label }),
            opt.description ? el('div', { class: 'ask-opt-desc', text: opt.description }) : null
          )
        );
        rowNodes.push(row);
        optsWrap.appendChild(row);
      });
      wrap.appendChild(optsWrap);

      const footer = el('div', { class: 'ask-footer' });
      if (q.allowCustomResponse !== false) {
        const input = el('input', {
          type: 'text',
          class: 'ask-custom-input',
          placeholder: isEn ? 'Revise options or write your own...' : 'Revise options or write your own...',
          value: cur.customText,
          oninput: (e) => {
            cur.customText = e.target.value;
            syncSubmit();
          },
          onkeydown: (e) => {
            if (e.key === 'Enter' && !submitBtn.disabled) {
              e.preventDefault();
              submitBtn.click();
            }
          },
        });
        footer.append(el('span', { class: 'ask-pencil', 'aria-hidden': 'true' }, pencilSvg()), input);
      } else {
        footer.appendChild(el('span', { class: 'ask-footer-spacer' }));
      }
      footer.appendChild(submitBtn);
      wrap.appendChild(footer);
    }

    renderStep();
    return wrap;
  }

  function renderLocalStatus(msg) {
    const meta = msg.meta || {};
    const legacyDemo = Boolean(msg.isDemo);
    const pills = [];
    if (meta.estTokens) pills.push(`Оценка ввода · ~${meta.estTokens} ток.`);
    if (meta.savedBytes >= 1024) pills.push(`сжато −${formatBytes(meta.savedBytes)}`);

    const card = el(
      'div',
      { class: 'local-status-card' },
      el('p', {
        class: 'local-status-text',
        text: legacyDemo
          ? 'Старый демо-текст скрыт: он не был сгенерирован AI-моделью.'
          : 'Сообщение сохранено только на этом устройстве. AI-модель не подключена — текст не отправлялся в сеть.',
      }),
      pills.length
        ? el(
            'div',
            { class: 'local-status-meta' },
            pills.map((p) => el('span', { class: 'local-status-meta-pill', text: p }))
          )
        : null
    );

    return el(
      'article',
      { class: 'msg msg-assistant', dataset: { id: msg.id } },
      el(
        'div',
        { class: 'msg-assistant-head' },
        el('span', { class: 'msg-head-name', text: 'Yamix' }),
        el('span', { class: 'msg-head-badge', text: legacyDemo ? 'Скрыто' : 'Локально' })
      ),
      card
    );
  }

  function renderAssistantRich(msg) {
    const s = getStrings(store.getPrefs().lang);
    const speakBtn = el(
      'button',
      {
        type: 'button',
        class: `msg-action-btn${getSpeakingId() === msg.id ? ' is-active' : ''}`,
        'aria-label': s.actionSpeak,
        title: s.actionSpeak,
        onclick: () => {
          haptic(5);
          if (activeSpeakBtn && activeSpeakBtn !== speakBtn) {
            activeSpeakBtn.classList.remove('is-active');
          }
          const started = speakText(msg.id, msg.text || '', () => {
            speakBtn.classList.remove('is-active');
            if (activeSpeakBtn === speakBtn) activeSpeakBtn = null;
          });
          speakBtn.classList.toggle('is-active', started);
          activeSpeakBtn = started ? speakBtn : null;
        },
      },
      svg('0 0 24 24', [
        { d: 'M11 5 6 9H3v6h3l5 4z' },
        { d: 'M15.5 8.5a5 5 0 0 1 0 7' },
        { d: 'M18.5 5.5a9 9 0 0 1 0 13' },
      ], 14)
    );

    const textEmpty = !String(msg.text || '').trim();
    const isError = Boolean(msg.meta?.error) && !textEmpty;
    const showThinkingActive = Boolean(msg.isThinking) && textEmpty;

    // Waiting for the first token: white pulsing dot when thinking, quiet 3 dots otherwise.
    const body = textEmpty
      ? showThinkingActive
        ? el('div', { class: 'trace-pulse-dot', role: 'status', 'aria-label': 'Thinking' })
        : el(
            'div',
            { class: 'msg-pending', role: 'status', 'aria-label': 'Yamix печатает ответ' },
            el('span'),
            el('span'),
            el('span')
          )
      : (() => {
          const box = el('div', { class: 'msg-md' });
          box.appendChild(renderMarkdown(msg.text || ''));
          return box;
        })();

    const metaParts = [];
    if (msg.tokens) metaParts.push(`~${msg.tokens} ток.`);

    const isEn = store.getPrefs().lang === 'en';
    const footTimeText = formatFootTime(msg.ts, msg.durationMs, isEn);

    const headTail = isError
      ? el('span', { class: 'msg-head-badge is-error', text: 'Ошибка' })
      : metaParts.length
        ? el('span', { class: 'msg-head-meta', text: metaParts.join(' · ') })
        : null;

    // One-tap retry straight from the failed message (01.5 — повтор).
    const retryBtn =
      isError && onRetry
        ? el(
            'button',
            {
              type: 'button',
              class: 'msg-retry-btn',
              onclick: () => {
                haptic(6);
                onRetry(msg.id);
              },
            },
            svg(
              '0 0 24 24',
              [
                { tag: 'polyline', points: '23 4 23 10 17 10' },
                { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' },
              ],
              13
            ),
            el('span', { text: 'Повторить' })
          )
        : null;

    const genImages = Array.isArray(msg.generatedImages) ? msg.generatedImages : [];
    const genMedia = genImages.length
      ? el(
          'div',
          { class: 'msg-gen-images' },
          genImages.map((imgItem, idx) =>
            el(
              'button',
              {
                type: 'button',
                class: 'msg-gen-img-btn',
                'aria-label': imgItem.name || 'Generated image',
                onclick: () => {
                  haptic(5);
                  lightbox?.openGallery(
                    genImages.map((g) => ({
                      kind: 'image',
                      url: g.url,
                      name: g.name || 'yamix-image.jpg',
                      size: g.size || 0,
                      width: g.width || 1024,
                      height: g.height || 1024,
                    })),
                    idx
                  );
                },
              },
              el('img', { src: imgItem.url, alt: imgItem.name || 'Generated image', class: 'msg-gen-img' })
            )
          )
        )
      : null;

    const article = el(
      'article',
      { class: `msg msg-assistant${isError ? ' is-error' : ''}`, dataset: { id: msg.id } },
      el(
        'div',
        { class: 'msg-assistant-head' },
        el('span', { class: 'msg-head-name', text: msg.modelLabel || 'Yamix' }),
        headTail
      ),
      renderThinkingBlock(msg.thinking, { active: showThinkingActive, thinkingMs: msg.thinkingMs }),
      renderToolsRow(msg.tools, msg),
      genMedia,
      body,
      textEmpty ? null : renderArtifactCards(msg),
      renderAskUserCard(msg),
      textEmpty
        ? null
        : el(
        'div',
        { class: 'msg-actions' },
        retryBtn,
        el(
          'button',
          {
            type: 'button',
            class: 'msg-action-btn msg-copy-btn',
            'aria-label': s.actionCopy,
            title: s.actionCopy,
          },
          svg('0 0 24 24', [{ tag: 'rect', x: 9, y: 9, width: 11, height: 11, rx: 2 }, { d: 'M5 15V6a2 2 0 0 1 2-2h9' }], 14)
        ),
        speakBtn,
        el(
          'button',
          {
            type: 'button',
            class: 'msg-action-btn',
            'aria-haspopup': 'dialog',
            'aria-label': s.textActionsTitle,
            title: s.textActionsTitle,
            onclick: () => {
              haptic(5);
              onOpenTextActions?.(msg);
            },
          },
          svg('0 0 24 24', [{ d: 'M12 20h9' }, { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }], 14)
        ),
        !isError && onContinue && (msg.text || '').length >= 600
          ? el(
              'button',
              {
                type: 'button',
                class: 'msg-action-btn msg-continue-btn',
                'aria-label': store.getPrefs().lang === 'en' ? 'Continue' : 'Продолжить',
                title: store.getPrefs().lang === 'en' ? 'Continue' : 'Продолжить',
                onclick: () => {
                  haptic(6);
                  onContinue(msg);
                },
              },
              el('span', { text: store.getPrefs().lang === 'en' ? 'Continue' : 'Продолжить' })
            )
          : null,
        footTimeText
          ? el('span', {
              class: 'msg-foot-time',
              dataset: { ts: String(msg.ts || ''), dur: String(msg.durationMs || '') },
              text: footTimeText,
            })
          : null
      )
    );
    const asstCopyBtn = article.querySelector('.msg-copy-btn');
    if (asstCopyBtn) {
      asstCopyBtn.addEventListener('click', makeCopySwapHandler(asstCopyBtn, () => msg.text || '', s.toastMdCopied));
    }

    return article;
  }

  let renderToken = 0;

  // Keep relative timestamps ("3 мин назад") fresh without re-rendering messages.
  setInterval(() => {
    if (document.visibilityState !== 'visible' || thread.hidden) return;
    const isEn = store.getPrefs().lang === 'en';
    for (const node of thread.querySelectorAll('.msg-foot-time')) {
      const ts = Number(node.dataset.ts || 0);
      const dur = Number(node.dataset.dur || 0);
      const next = formatFootTime(ts, dur, isEn);
      if (node.textContent !== next) node.textContent = next;
    }
  }, 30_000);

  async function renderChat(chat) {
    const token = ++renderToken;
    stopSpeaking();
    activeSpeakBtn = null;

    if (!chat || !chat.messages?.length) {
      if (thread.hidden) {
        thread.textContent = '';
      } else {
        setAnimatedVisibility(thread, false, {
          duration: 260,
          animationName: 'yamix-thread-exit',
          onClosed: () => { thread.textContent = ''; },
        });
      }
      setAnimatedVisibility(hero, true);
      syncScrollBtn();
      return;
    }

    setAnimatedVisibility(hero, false, {
      duration: 300,
      animationName: 'yamix-hero-exit',
    });
    setAnimatedVisibility(thread, true);

    const nodes = [];
    for (const msg of chat.messages) {
      if (token !== renderToken) return;
      if (msg.role === 'user') {
        nodes.push(await renderUserMessage(msg));
      } else if (msg.kind === 'local_status' || msg.kind === 'preview' || msg.isDemo) {
        nodes.push(renderLocalStatus(msg));
      } else {
        nodes.push(renderAssistantRich(msg));
      }
    }

    if (token !== renderToken) return;
    thread.textContent = '';
    for (const n of nodes) thread.appendChild(n);
    scrollToBottom(false);
    syncScrollBtn();
  }

  function highlightMessageByQuery(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q || !thread) return;
    const match = Array.from(thread.querySelectorAll('.msg')).find((node) =>
      (node.textContent || '').toLowerCase().includes(q)
    );
    if (!match) return;
    match.scrollIntoView({ behavior: 'smooth', block: 'center' });
    match.classList.remove('is-search-flash');
    void match.offsetWidth;
    match.classList.add('is-search-flash');
    setTimeout(() => match.classList.remove('is-search-flash'), 1700);
  }

  return {
    renderChat,
    scrollToBottom,
    updateLogos,
    highlightMessageByQuery,
  };
}
