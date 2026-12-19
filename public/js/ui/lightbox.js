// Yamix AI — Fullscreen Attachment Viewer (Gallery, PDF, Audio, Code/Text, Binary Download)

import { $, el, svg, formatBytes, copyToClipboard, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { savingsPercent } from '../utils/media.js';
import { getStrings } from '../utils/i18n.js';

function triggerDownload(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name || 'yamix-file';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function isPdfItem(item) {
  const mime = String(item?.mimeType || '').toLowerCase();
  const name = String(item?.name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

export function createLightbox() {
  const modal = $('#lightbox');
  const titleEl = $('#lightboxTitle');
  const metaEl = $('#lightboxMeta');
  const bodyEl = $('#lightboxBody');
  const closeBtn = $('#lightboxCloseBtn');
  const copyBtn = $('#lightboxCopyBtn');
  const actionBtn = $('#lightboxActionBtn');
  const navEl = $('#lightboxNav');
  const prevBtn = $('#lightboxPrevBtn');
  const nextBtn = $('#lightboxNextBtn');
  const counterEl = $('#lightboxCounter');

  let items = [];
  let index = 0;
  let activeCopy = null;
  let activeDownload = null;
  let open = false;
  let returnFocus = null;
  let tempUrls = [];

  function releaseTempUrls() {
    for (const u of tempUrls) {
      try { URL.revokeObjectURL(u); } catch { /* noop */ }
    }
    tempUrls = [];
  }

  function reveal() {
    if (!open) returnFocus = document.activeElement;
    open = true;
    setAnimatedVisibility(modal, true);
    requestAnimationFrame(() => { if (open) closeBtn?.focus(); });
  }

  function close() {
    if (!modal || !open) return;
    open = false;
    activeCopy = null;
    activeDownload = null;
    items = [];
    index = 0;
    setAnimatedVisibility(modal, false, {
      duration: 240,
      animationName: 'yamix-lightbox-exit',
      onClosed: () => {
        bodyEl.textContent = '';
        releaseTempUrls();
        const target = returnFocus;
        returnFocus = null;
        if (target?.isConnected && !target.closest('[hidden]')) target.focus({ preventScroll: true });
      },
    });
  }

  function resolveUrl(item) {
    if (item.url) return item.url;
    if (item.blob instanceof Blob) {
      const url = URL.createObjectURL(item.blob);
      tempUrls.push(url);
      return url;
    }
    return '';
  }

  function renderNav() {
    const multi = items.length > 1;
    if (navEl) navEl.hidden = !multi;
    if (counterEl) counterEl.textContent = `${index + 1} / ${items.length}`;
    if (prevBtn) prevBtn.disabled = index <= 0;
    if (nextBtn) nextBtn.disabled = index >= items.length - 1;
  }

  function renderItem() {
    const item = items[index];
    if (!item || !modal) return;
    activeCopy = null;
    activeDownload = null;
    copyBtn.hidden = true;
    actionBtn.hidden = true;
    bodyEl.textContent = '';

    const s = getStrings(document.documentElement.lang);
    const url = resolveUrl(item);
    titleEl.textContent = item.name || s.lbFile;
    closeBtn?.setAttribute('aria-label', s.lbCloseAria);
    prevBtn?.setAttribute('aria-label', s.lbPrevAria);
    nextBtn?.setAttribute('aria-label', s.lbNextAria);

    if (item.kind === 'image' && url) {
      const parts = [];
      if (item.width && item.height) parts.push(`${item.width}×${item.height}`);
      if (item.size) {
        const pct = savingsPercent(item.originalSize, item.size);
        parts.push(
          pct > 0
            ? `${formatBytes(item.originalSize)} → ${formatBytes(item.size)} (−${pct}%)`
            : formatBytes(item.size)
        );
      }
      metaEl.textContent = parts.join(' · ');

      const img = el('img', {
        class: 'lightbox-img',
        src: url,
        alt: item.name || s.lbImage,
      });
      bodyEl.appendChild(img);

      actionBtn.textContent = s.actionDownload;
      actionBtn.hidden = false;
      activeDownload = () => triggerDownload(url, item.name || 'yamix-image');
    } else if (item.kind === 'audio' && url) {
      metaEl.textContent = [item.mimeType || 'audio', formatBytes(item.size || 0)].filter(Boolean).join(' · ');
      const wrap = el(
        'div',
        { class: 'lightbox-file-card' },
        svg('0 0 24 24', [
          { d: 'M11 5 6 9H3v6h3l5 4z' },
          { d: 'M15.5 8.5a5 5 0 0 1 0 7' },
        ], 36),
        el('strong', { text: item.name || s.lbAudio }),
        el('audio', { controls: true, preload: 'metadata', src: url, class: 'lightbox-audio' })
      );
      bodyEl.appendChild(wrap);
      actionBtn.textContent = s.actionDownload;
      actionBtn.hidden = false;
      activeDownload = () => triggerDownload(url, item.name || 'yamix-audio');
    } else if (isPdfItem(item) && url) {
      metaEl.textContent = ['PDF', formatBytes(item.size || 0)].filter(Boolean).join(' · ');
      const frame = el('iframe', { class: 'lightbox-pdf', src: url, title: item.name || 'PDF' });
      bodyEl.appendChild(frame);
      actionBtn.textContent = s.actionDownload;
      actionBtn.hidden = false;
      activeDownload = () => triggerDownload(url, item.name || 'document.pdf');
    } else if (item.textSnippet !== null && item.textSnippet !== undefined) {
      const text = String(item.textSnippet || '');
      const lines = text.split('\n');
      metaEl.textContent = [
        formatBytes(item.size || 0),
        item.truncated ? s.lightboxFirst24 : `${lines.length} ${s.codeLinesUnit}`,
      ].filter(Boolean).join(' · ');

      const codeBox = el('div', { class: 'lightbox-code-lines' });
      lines.forEach((line, i) => {
        codeBox.appendChild(
          el(
            'div',
            { class: 'lightbox-code-line' },
            el('span', { class: 'lightbox-ln', text: String(i + 1) }),
            el('span', { class: 'lightbox-lc', text: line || ' ' })
          )
        );
      });
      bodyEl.appendChild(el('pre', { class: 'lightbox-pre is-numbered' }, codeBox));

      copyBtn.textContent = s.lbCopy;
      copyBtn.hidden = false;
      activeCopy = async () => {
        const ok = await copyToClipboard(text);
        showToast(ok ? s.lbCopied : s.codeCopyFailed);
      };
      if (url) {
        actionBtn.textContent = s.actionDownload;
        actionBtn.hidden = false;
        activeDownload = () => triggerDownload(url, item.name || 'yamix-file.txt');
      }
    } else {
      metaEl.textContent = [item.mimeType || s.lbFile, formatBytes(item.size || 0)].filter(Boolean).join(' · ');
      const card = el(
        'div',
        { class: 'lightbox-file-card' },
        svg('0 0 24 24', [
          { d: 'M14 3.5H7.5A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V8.5z' },
          { d: 'M14 3.5V8.5H19' },
        ], 40),
        el('strong', { text: item.name || s.lbFile }),
        el('span', { text: `${item.mimeType || 'application/octet-stream'} · ${formatBytes(item.size || 0)}` }),
        !url ? el('small', { text: s.lightboxNoPreview }) : null
      );
      bodyEl.appendChild(card);
      if (url) {
        actionBtn.textContent = s.actionDownload;
        actionBtn.hidden = false;
        activeDownload = () => triggerDownload(url, item.name || 'yamix-file');
      }
    }

    renderNav();
  }

  function step(delta) {
    if (!open || items.length < 2) return;
    const next = Math.max(0, Math.min(items.length - 1, index + delta));
    if (next === index) return;
    haptic(4);
    index = next;
    renderItem();
  }

  function openGallery(list, startIndex = 0) {
    if (!modal || !Array.isArray(list) || !list.length) return;
    haptic(6);
    releaseTempUrls();
    items = list.slice();
    index = Math.max(0, Math.min(items.length - 1, startIndex));
    renderItem();
    reveal();
  }

  function openImage(item) {
    openGallery([{ ...item, kind: 'image' }], 0);
  }

  function openText(item) {
    openGallery([{ ...item, kind: 'file', textSnippet: item.text ?? item.textSnippet ?? '' }], 0);
  }

  closeBtn?.addEventListener('click', close);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  copyBtn?.addEventListener('click', () => activeCopy?.());
  actionBtn?.addEventListener('click', () => activeDownload?.());
  prevBtn?.addEventListener('click', () => step(-1));
  nextBtn?.addEventListener('click', () => step(1));

  // Keyboard navigation inside gallery
  window.addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  });

  // Swipe left/right between attachments
  let swipeX = 0;
  let swipeY = 0;
  let tracking = false;
  bodyEl?.addEventListener('touchstart', (e) => {
    if (!open || items.length < 2 || e.touches.length !== 1) return;
    swipeX = e.touches[0].clientX;
    swipeY = e.touches[0].clientY;
    tracking = true;
  }, { passive: true });
  bodyEl?.addEventListener('touchend', (e) => {
    if (!tracking || !e.changedTouches.length) return;
    tracking = false;
    const dx = e.changedTouches[0].clientX - swipeX;
    const dy = e.changedTouches[0].clientY - swipeY;
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      step(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  return {
    openGallery,
    openImage,
    openText,
    close,
    isOpen: () => open,
  };
}
