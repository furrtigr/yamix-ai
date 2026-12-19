// Yamix AI — Safe, Zero-Dep In-Chat Word Search (DOM TextNode highlighter, zero innerHTML)

import { $, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { getStrings } from '../utils/i18n.js';

const SKIP_SELECTOR = '.msg-actions, .code-copy-btn, .msg-time, .msg-head-badge, script, style, button';

export function createChatSearch({ getHasMessages, onEnsureChatView }) {
  const bar = $('#chatSearchBar');
  const input = $('#chatSearchInput');
  const countEl = $('#chatSearchCount');
  const prevBtn = $('#chatSearchPrev');
  const nextBtn = $('#chatSearchNext');
  const closeBtn = $('#chatSearchClose');
  const triggerBtn = null; // header search button removed in v1.5.9
  const thread = $('#thread');

  let open = false;
  let openToken = 0;
  let hits = [];
  let activeIdx = -1;

  function clearHighlights() {
    if (!thread) return;
    const marks = thread.querySelectorAll('mark.chat-hit');
    const touchedParents = new Set();
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      touchedParents.add(parent);
      parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    }
    for (const p of touchedParents) p.normalize();
    hits = [];
    activeIdx = -1;
    if (countEl) countEl.textContent = '';
  }

  function updateCount() {
    if (!countEl) return;
    const q = input.value.trim();
    if (!q) {
      countEl.textContent = '';
      return;
    }
    countEl.textContent = hits.length ? `${activeIdx + 1}/${hits.length}` : '0';
  }

  function focusHit(idx) {
    if (!hits.length) {
      updateCount();
      return;
    }
    for (const h of hits) h.classList.remove('is-current');
    activeIdx = ((idx % hits.length) + hits.length) % hits.length;
    const target = hits[activeIdx];
    target.classList.add('is-current');

    // Auto-expand collapsed message details containing the search hit
    let p = target.parentElement;
    while (p && p !== thread) {
      if (p.tagName === 'DETAILS' && !p.open) p.open = true;
      p = p.parentElement;
    }

    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    updateCount();
  }

  function runSearch() {
    clearHighlights();
    const raw = input.value.trim();
    if (!raw || !thread || thread.hidden) {
      updateCount();
      return;
    }

    const needle = raw.toLowerCase();
    const walker = document.createTreeWalker(thread, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.toLowerCase().includes(needle)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });

    const nodes = [];
    let current;
    while ((current = walker.nextNode())) nodes.push(current);

    for (const textNode of nodes) {
      const text = textNode.nodeValue;
      const lower = text.toLowerCase();
      let start = 0;
      let idx = lower.indexOf(needle, start);
      if (idx === -1) continue;

      const frag = document.createDocumentFragment();
      while (idx !== -1) {
        if (idx > start) {
          frag.appendChild(document.createTextNode(text.slice(start, idx)));
        }
        const mark = document.createElement('mark');
        mark.className = 'chat-hit';
        mark.textContent = text.slice(idx, idx + raw.length);
        frag.appendChild(mark);
        hits.push(mark);

        start = idx + raw.length;
        idx = lower.indexOf(needle, start);
      }
      if (start < text.length) {
        frag.appendChild(document.createTextNode(text.slice(start)));
      }
      textNode.parentNode.replaceChild(frag, textNode);
    }

    if (hits.length) {
      focusHit(0);
    } else {
      updateCount();
    }
  }

  function setOpen(next) {
    const wasOpen = open;
    open = Boolean(next);
    if (!bar || wasOpen === open) return;
    const token = ++openToken;
    setAnimatedVisibility(bar, open, {
      duration: 240,
      animationName: 'yamix-search-exit',
    });
    triggerBtn?.setAttribute('aria-expanded', String(open));
    if (open) {
      onEnsureChatView?.();
      const s = getStrings(document.documentElement.lang);
      if (!getHasMessages?.()) {
        input.placeholder = s.searchEmptyPlaceholder;
      } else {
        input.placeholder = s.searchPlaceholder;
      }
      requestAnimationFrame(() => {
        if (open && token === openToken) input.focus();
      });
      if (input.value.trim()) runSearch();
    } else {
      if (document.activeElement === input) input.blur();
      input.value = '';
      clearHighlights();
    }
  }

  triggerBtn?.addEventListener('click', () => {
    haptic(6);
    if (!getHasMessages?.() && !open) {
      showToast(getStrings(document.documentElement.lang).searchEmptyToast);
    }
    setOpen(!open);
  });

  closeBtn?.addEventListener('click', () => {
    haptic(5);
    setOpen(false);
  });

  input?.addEventListener('input', runSearch);
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (hits.length) focusHit(activeIdx + (e.shiftKey ? -1 : 1));
      else runSearch();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  });

  prevBtn?.addEventListener('click', () => {
    haptic(5);
    focusHit(activeIdx - 1);
  });

  nextBtn?.addEventListener('click', () => {
    haptic(5);
    focusHit(activeIdx + 1);
  });

  return {
    setOpen,
    openWithQuery: (q) => {
      const value = String(q || '').trim();
      if (!value) return;
      setOpen(true);
      input.value = value;
      runSearch();
    },
    isOpen: () => open,
    refresh: () => {
      if (open && input.value.trim()) runSearch();
      else clearHighlights();
    },
    reset: () => {
      clearHighlights();
      if (open) setOpen(false);
    },
  };
}
