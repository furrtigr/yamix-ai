// Yamix AI — Bottom sheet for quick actions on an assistant reply ("What do you want to do with the text?")
// Live finger-tracking drag-to-dismiss swipe-down by the top handle bar & header.

import { $, el, svg, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { getStrings } from '../utils/i18n.js';

const ACTION_DEFS = [
  {
    id: 'rewrite',
    key: 'taRewrite',
    paths: [{ d: 'M4 7h12' }, { d: 'M4 12h16' }, { d: 'M4 17h10' }, { d: 'M18 17h2' }],
  },
  {
    id: 'translate',
    key: 'taTranslate',
    paths: [
      { tag: 'circle', cx: 12, cy: 12, r: 9 },
      { d: 'M3 12h18' },
      { d: 'M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18' },
    ],
  },
  {
    id: 'fix-grammar',
    key: 'taFixGrammar',
    paths: [
      { d: 'M4 19 8.5 5 13 19' },
      { d: 'M5.6 14h5.8' },
      { d: 'M18 6v12' },
      { d: 'M15.5 6h5M15.5 18h5' },
    ],
  },
  {
    id: 'outline',
    key: 'taOutline',
    paths: [
      { d: 'M9 7h11M9 12h11M9 17h11' },
      { tag: 'circle', cx: 5, cy: 7, r: 1, fill: 'currentColor', stroke: 'none' },
      { tag: 'circle', cx: 5, cy: 12, r: 1, fill: 'currentColor', stroke: 'none' },
      { tag: 'circle', cx: 5, cy: 17, r: 1, fill: 'currentColor', stroke: 'none' },
    ],
  },
  {
    id: 'shorter',
    key: 'taShorter',
    paths: [
      { d: 'M6 5v14' },
      { d: 'M19 12h-9' },
      { d: 'm13 9-3 3 3 3' },
    ],
  },
  {
    id: 'longer',
    key: 'taLonger',
    paths: [
      { d: 'M5 6v12M9 6v12M13 6v12' },
      { d: 'm17 9 3 3-3 3' },
    ],
  },
];

/**
 * Attach real-time 1:1 finger-tracking drag-to-dismiss on a bottom sheet.
 * Clears fill-mode `animation` via `.is-dragging` so inline `translate3d` tracks
 * every pixel live, fades the backdrop proportionally, snaps back smoothly if
 * released early, or continues sliding down from the finger position on dismiss.
 */
export function attachSheetSwipeDismiss(sheet, handleEls, onDismiss, backdropEl = null, opts = null) {
  if (!sheet) return;
  const closeRatio = typeof opts?.closeRatio === 'number' ? opts.closeRatio : 0.28;
  const strictRatio = Boolean(opts?.strictRatio);
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocity = 0;
  let deltaY = 0;
  let dragging = false;
  let settling = false;

  function applyProgress(dy) {
    sheet.style.transform = `translate3d(0, ${dy}px, 0)`;
    if (backdropEl) {
      const h = Math.max(sheet.offsetHeight || 360, 220);
      const progress = Math.min(1, dy / h);
      backdropEl.style.opacity = String(Math.max(0, 1 - progress));
    }
  }

  function resetStyles(didClose) {
    sheet.classList.remove('is-dragging', 'is-swipe-closing');
    // Keep `.is-settled` after snapping back so CSS entrance animations do NOT
    // replay (which looked like the Settings screen refreshing on a small tug).
    if (didClose) sheet.classList.remove('is-settled');
    else sheet.classList.add('is-settled');
    sheet.style.transform = '';
    sheet.style.transition = '';
    if (backdropEl) {
      backdropEl.style.opacity = '';
      backdropEl.style.transition = '';
      backdropEl.style.animation = '';
    }
  }

  const onStart = (e) => {
    if (settling || e.touches.length !== 1) return;
    // Do not hijack taps on header buttons (e.g. Close icon).
    if (e.target?.closest?.('button, a, input, textarea, select')) return;
    startY = e.touches[0].clientY;
    lastY = startY;
    lastTime = performance.now();
    velocity = 0;
    deltaY = 0;
    dragging = true;
    sheet.classList.add('is-dragging');
    sheet.style.transition = 'none';
    sheet.style.transform = 'translate3d(0, 0, 0)';
    if (backdropEl) {
      backdropEl.style.animation = 'none';
      backdropEl.style.transition = 'none';
    }
  };

  const onMove = (e) => {
    if (!dragging || e.touches.length !== 1) return;
    const y = e.touches[0].clientY;
    const now = performance.now();
    const dt = Math.max(1, now - lastTime);
    velocity = (y - lastY) / dt; // px/ms
    lastY = y;
    lastTime = now;

    const raw = y - startY;
    // Rubber-band tiny upward drag for tactile feel; 1:1 follow downward.
    deltaY = raw >= 0 ? raw : raw * 0.14;
    if (raw > 0) e.preventDefault();
    applyProgress(deltaY);
  };

  const onEnd = () => {
    if (!dragging) return;
    dragging = false;
    settling = true;

    const h = Math.max(sheet.offsetHeight || 360, 220);
    const shouldClose = strictRatio
      ? deltaY >= h * closeRatio
      : (deltaY > Math.min(115, h * closeRatio) || (deltaY > 36 && velocity > 0.55));

    if (shouldClose) {
      sheet.classList.add('is-swipe-closing');
      sheet.style.transition = 'transform 200ms cubic-bezier(.32, .72, 0, 1)';
      sheet.style.transform = `translate3d(0, ${Math.ceil(h + 24)}px, 0)`;
      if (backdropEl) {
        backdropEl.style.transition = 'opacity 190ms ease-out';
        backdropEl.style.opacity = '0';
      }
      setTimeout(() => {
        onDismiss?.({ immediate: true });
        resetStyles(true);
        settling = false;
      }, 210);
    } else {
      sheet.style.transition = 'transform 240ms cubic-bezier(.22, 1, .36, 1)';
      sheet.style.transform = 'translate3d(0, 0, 0)';
      if (backdropEl) {
        backdropEl.style.transition = 'opacity 220ms ease-out';
        backdropEl.style.opacity = '1';
      }
      setTimeout(() => {
        resetStyles(false);
        settling = false;
      }, 250);
    }
  };

  for (const h of handleEls.filter(Boolean)) {
    h.addEventListener('touchstart', onStart, { passive: true });
    h.addEventListener('touchmove', onMove, { passive: false });
    h.addEventListener('touchend', onEnd, { passive: true });
    h.addEventListener('touchcancel', onEnd, { passive: true });
  }
}

export function createTextActionsSheet({ store, onAction }) {
  const sheet = $('#textActionsSheet');
  const backdrop = $('#textActionsBackdrop');
  const handle = sheet?.querySelector('.sheet-handle');
  const head = sheet?.querySelector('.text-actions-head');
  const titleEl = $('#textActionsTitle');
  const listEl = $('#textActionsList');

  let open = false;
  let activeMsg = null;

  function render() {
    if (!listEl) return;
    const s = getStrings(store.getPrefs().lang);
    if (titleEl) titleEl.textContent = s.textActionsTitle;
    listEl.textContent = '';
    for (const item of ACTION_DEFS) {
      listEl.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: 'text-action-row',
            role: 'menuitem',
            onclick: () => {
              const target = activeMsg;
              haptic(6);
              close();
              if (onAction && target?.text) {
                onAction(item.id, target);
              } else {
                showToast(s.taSoonToast);
              }
            },
          },
          el('span', { class: 'text-action-label', text: s[item.key] }),
          svg('0 0 24 24', item.paths, 20)
        )
      );
    }
  }

  function openFor(msg) {
    if (!sheet) return;
    activeMsg = msg || null;
    render();
    open = true;
    haptic(6);
    setAnimatedVisibility(backdrop, true);
    setAnimatedVisibility(sheet, true);
  }

  function close({ immediate = false } = {}) {
    if (!sheet || !open) return;
    open = false;
    activeMsg = null;
    if (immediate) {
      if (backdrop) {
        backdrop.classList.remove('is-closing');
        backdrop.hidden = true;
      }
      sheet.classList.remove('is-closing');
      sheet.hidden = true;
      return;
    }
    setAnimatedVisibility(backdrop, false, { duration: 190 });
    setAnimatedVisibility(sheet, false, {
      duration: 210,
      animationName: 'yamix-sheet-exit',
    });
  }

  backdrop?.addEventListener('click', () => close());
  document.addEventListener('keydown', (e) => {
    if (open && e.key === 'Escape') close();
  });

  attachSheetSwipeDismiss(sheet, [handle, head], (opts) => close(opts), backdrop);

  return {
    openFor,
    close,
    isOpen: () => open,
    getActiveMessage: () => activeMsg,
  };
}
