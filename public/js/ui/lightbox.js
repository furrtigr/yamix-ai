// Yamix AI — Fullscreen Attachment Lightbox (Images + Text/Code Preview)

import { $, el, formatBytes, copyToClipboard, showToast, haptic } from '../utils/dom.js';
import { savingsPercent } from '../utils/media.js';

export function createLightbox() {
  const modal = $('#lightbox');
  const titleEl = $('#lightboxTitle');
  const metaEl = $('#lightboxMeta');
  const bodyEl = $('#lightboxBody');
  const closeBtn = $('#lightboxCloseBtn');
  const actionBtn = $('#lightboxActionBtn');

  let activeAction = null;

  function close() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    bodyEl.textContent = '';
    activeAction = null;
  }

  function openImage({ url, name, size, originalSize, width, height }) {
    if (!modal) return;
    haptic(6);
    titleEl.textContent = name || 'Изображение';

    const parts = [];
    if (width && height) parts.push(`${width}×${height}`);
    if (size) {
      const pct = savingsPercent(originalSize, size);
      parts.push(
        pct > 0
          ? `${formatBytes(originalSize)} → ${formatBytes(size)} (−${pct}%)`
          : formatBytes(size)
      );
    }
    metaEl.textContent = parts.join(' · ');

    bodyEl.textContent = '';
    const img = el('img', { class: 'lightbox-img', src: url, alt: name || 'Изображение' });
    bodyEl.appendChild(img);

    actionBtn.textContent = 'Скачать';
    actionBtn.hidden = !url;
    activeAction = () => {
      const a = document.createElement('a');
      a.href = url;
      a.download = name || 'yamix-image';
      document.body.appendChild(a);
      a.click();
      a.remove();
    };

    modal.hidden = false;
  }

  function openText({ name, size, text, truncated }) {
    if (!modal) return;
    haptic(6);
    titleEl.textContent = name || 'Файл';
    metaEl.textContent = [
      formatBytes(size || 0),
      truncated ? 'Показаны первые 24 КБ' : `${(text || '').split('\n').length} стр.`,
    ].filter(Boolean).join(' · ');

    bodyEl.textContent = '';
    const pre = el('pre', { class: 'lightbox-pre' }, el('code', { text: text || '(пустой файл)' }));
    bodyEl.appendChild(pre);

    actionBtn.textContent = 'Копировать';
    actionBtn.hidden = false;
    activeAction = async () => {
      const ok = await copyToClipboard(text || '');
      showToast(ok ? 'Содержимое скопировано' : 'Не удалось скопировать');
    };

    modal.hidden = false;
  }

  closeBtn?.addEventListener('click', close);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  actionBtn?.addEventListener('click', () => activeAction?.());

  return {
    openImage,
    openText,
    close,
    isOpen: () => Boolean(modal && !modal.hidden),
  };
}
