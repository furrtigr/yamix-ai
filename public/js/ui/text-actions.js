// Yamix AI — Bottom sheet for quick actions on an assistant reply ("What do you want to do with the text?")
// Swipe down by the top handle bar to dismiss. Ready to wire to model endpoints later.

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

/** Attach smooth drag-to-dismiss swipe-down on a bottom sheet's handle & header area. */
export function attachSheetSwipeDismiss(sheet, handleEls, onDismiss) {
  if (!sheet) return;
  let startY = 0;
  let deltaY = 0;
  let dragging = false;

  const onStart = (e) => {
    if (e.touches.length !== 1) return;
    startY = e.touches[0].clientY;
    deltaY = 0;
    dragging = true;
    sheet.style.transition = 'none';
  };
  const onMove = (e) => {
    if (!dragging || e.touches.length !== 1) return;
    const raw = e.touches[0].clientY - startY;
    deltaY = Math.max(0, raw);
    if (deltaY > 0) {
      e.preventDefault();
      sheet.style.transform = `translate3d(0, ${deltaY}px, 0)`;
    }
  };
  const onEnd = () => {
    if (!dragging) return;
    dragging = false;
    sheet.style.transition = 'transform 190ms cubic-bezier(.22, 1, .36, 1)';
    if (deltaY > 82) {
      sheet.style.transform = '';
      onDismiss?.();
    } else {
      sheet.style.transform = '';
    }
    setTimeout(() => { sheet.style.transition = ''; }, 210);
  };

  for (const h of handleEls.filter(Boolean)) {
    h.addEventListener('touchstart', onStart, { passive: true });
    h.addEventListener('touchmove', onMove, { passive: false });
    h.addEventListener('touchend', onEnd, { passive: true });
    h.addEventListener('touchcancel', onEnd, { passive: true });
  }
}

export function createTextActionsSheet({ store }) {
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
              haptic(5);
              showToast(s.taSoonToast);
              close();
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

  function close() {
    if (!sheet || !open) return;
    open = false;
    activeMsg = null;
    setAnimatedVisibility(backdrop, false, { duration: 190 });
    setAnimatedVisibility(sheet, false, {
      duration: 210,
      animationName: 'yamix-sheet-exit',
    });
  }

  backdrop?.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (open && e.key === 'Escape') close();
  });

  attachSheetSwipeDismiss(sheet, [handle, head], close);

  return {
    openFor,
    close,
    isOpen: () => open,
    getActiveMessage: () => activeMsg,
  };
}
