// Yamix AI — Mobile-first history drawer with archive, search, and chat actions

import { $, el, svg, formatBytes, formatRelativeDay, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { askConfirm, askPrompt } from '../utils/dialog.js';
import { getStrings } from '../utils/i18n.js';

export function createSidebar({ store, onSelectChat, onNewChat, onSettings }) {
  const sidebar = $('#sidebar');
  const backdrop = $('#drawerBackdrop');
  const menuBtn = $('#menuBtn');
  const closeBtn = $('#closeDrawerBtn');
  const globalSearchBtn = $('#sidebarGlobalSearchBtn');
  const searchWrap = $('#sidebarSearchWrap');
  const newChatBtn = $('#newChatBtn');
  const settingsBtn = $('#sidebarSettingsBtn');
  const searchInput = $('#sidebarSearch');
  const historyBox = $('#sidebarHistory');
  const historyTitle = $('#sidebarHistoryTitle');
  const showAllBtn = $('#sidebarShowAll');
  const storageLabel = $('#sidebarStorage');

  let open = false;
  if (sidebar) sidebar.inert = true;
  let searchOpen = false;
  let searchQuery = '';

  function setSearchOpen(next) {
    searchOpen = Boolean(next);
    if (searchWrap) searchWrap.hidden = !searchOpen;
    if (globalSearchBtn) {
      globalSearchBtn.classList.toggle('is-active', searchOpen);
      globalSearchBtn.setAttribute('aria-expanded', String(searchOpen));
    }
    if (searchOpen) {
      requestAnimationFrame(() => {
        searchInput?.focus();
        searchInput?.select?.();
      });
    } else if (searchQuery) {
      searchQuery = '';
      if (searchInput) searchInput.value = '';
      renderHistory();
    }
  }
  let renamingChatId = null;
  let openMenuChatId = null;
  let showAll = false;
  let menuClosePromise = Promise.resolve();
  let renderAfterMenuClose = false;

  function closeHistoryMenu(menu) {
    if (!menu) return Promise.resolve(false);
    const trigger = menu.closest('.history-actions')?.querySelector('.history-menu-trigger');
    trigger?.classList.remove('is-open');
    trigger?.setAttribute('aria-expanded', 'false');
    if (menu.hidden) {
      if (trigger) trigger.inert = false;
      return Promise.resolve(false);
    }
    const closing = setAnimatedVisibility(menu, false, {
      duration: 150,
      animationName: 'yamix-popover-exit',
    });
    menuClosePromise = Promise.all([menuClosePromise, closing]).then(() => true);
    return closing;
  }

  function closeOpenHistoryMenu() {
    const chatId = openMenuChatId;
    openMenuChatId = null;
    if (!chatId || !historyBox) return Promise.resolve(false);
    const row = Array.from(historyBox.querySelectorAll('.history-item'))
      .find((item) => item.dataset.chatId === chatId);
    return closeHistoryMenu(row?.querySelector('.history-context-menu'));
  }

  function queueHistoryRender() {
    if (renderAfterMenuClose) return;
    renderAfterMenuClose = true;
    menuClosePromise.finally(() => {
      if (!renderAfterMenuClose) return;
      renderAfterMenuClose = false;
      renderHistory();
    });
  }

  function setOpen(next, { immediate = false } = {}) {
    const wasOpen = open;
    open = Boolean(next);
    if (wasOpen === open) {
      if (open) render();
      return;
    }
    haptic(6);
    sidebar.classList.toggle('is-open', open);
    sidebar.setAttribute('aria-hidden', String(!open));
    menuBtn.setAttribute('aria-expanded', String(open));
    if (immediate) {
      sidebar.classList.remove('is-closing');
      sidebar.inert = !open;
      backdrop.classList.remove('is-closing');
      backdrop.hidden = !open;
    } else {
      setAnimatedVisibility(sidebar, open, {
        hide: false,
        duration: 220,
        animationName: 'yamix-drawer-exit',
        closedInert: true,
      });
      setAnimatedVisibility(backdrop, open, {
        duration: 180,
        animationName: 'yamix-backdrop-exit',
        inertWhileClosing: false,
      });
    }
    if (open) render();
    else {
      renamingChatId = null;
      closeOpenHistoryMenu();
    }
  }

  function chooseChat(chat) {
    if (chat.archived) store.unarchiveChat(chat.id);
    onSelectChat?.(chat.id);
    setOpen(false);
  }

  function buildChatRow(chat, activeId) {
    if (renamingChatId === chat.id) {
      const input = el('input', {
        type: 'text',
        class: 'history-rename-input',
        value: chat.title,
        'aria-label': 'Новое название чата',
        maxlength: 100,
      });
      const commit = async () => {
        const value = input.value.trim();
        renamingChatId = null;
        if (value) {
          await store.renameChat(chat.id, value);
          showToast('Название сохранено');
        }
        renderHistory();
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          renamingChatId = null;
          renderHistory();
        }
      });
      const row = el(
        'div',
        { class: 'history-item is-editing' },
        input,
        el('button', { type: 'button', class: 'history-mini-btn is-ok', 'aria-label': 'Сохранить', text: '✓', onclick: commit })
      );
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
      return row;
    }

    const current = chat.id === activeId;
    const archived = Boolean(chat.archived);
    const menuOpen = openMenuChatId === chat.id;
    const row = el('div', {
      class: `history-item${current ? ' is-active' : ''}${archived ? ' is-archived' : ''}`,
      dataset: { chatId: chat.id },
    });
    const main = el(
      'button',
      {
        type: 'button',
        class: 'history-main',
        'aria-label': `${archived ? 'Открыть и восстановить' : 'Открыть'} чат: ${chat.title || 'Без названия'}`,
        onclick: () => chooseChat(chat),
      },
      chat.pinned && !archived
        ? svg('0 0 24 24', [{ d: 'M12 17v5' }, { d: 'M9 3h6l-1 6 3 4H7l3-4Z' }], 13, { fill: 'currentColor', stroke: 'none' })
        : null,
      el('span', { class: 'history-title', text: chat.title || 'Без названия' })
    );

    const menu = el('div', { class: 'history-context-menu', role: 'menu', 'aria-label': `Действия: ${chat.title || 'чат'}`, hidden: !menuOpen });
    const closeMenu = () => {
      openMenuChatId = null;
      return closeHistoryMenu(menu);
    };
    const renameBtn = el(
      'button',
      { type: 'button', class: 'history-context-item', role: 'menuitem', onclick: async () => {
        if (!(await closeMenu())) return;
        const s = getStrings(store.getPrefs().lang);
        askPrompt({
          title: s.dialogRenameTitle,
          text: s.dialogRenameText,
          labelText: s.dialogRenameLabel,
          value: chat.title || '',
          okLabel: s.menuRename,
          onSubmit: async (name) => {
            await store.renameChat(chat.id, name);
            showToast(s.toastRenamed);
          },
        });
      } },
      svg('0 0 24 24', [{ d: 'M12 20h9' }, { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }], 18),
      el('span', { text: getStrings(store.getPrefs().lang).menuRename })
    );
    const pinBtn = el(
      'button',
      { type: 'button', class: 'history-context-item', role: 'menuitem', onclick: async () => {
        if (!(await closeMenu())) return;
        haptic(5);
        await store.togglePinChat(chat.id);
      } },
      svg('0 0 24 24', [{ d: 'M12 17v5' }, { d: 'M9 3h6l-1 6 3 4H7l3-4Z' }], 18),
      el('span', { text: chat.pinned ? getStrings(store.getPrefs().lang).menuUnpin : getStrings(store.getPrefs().lang).menuPin })
    );
    const deleteBtn = el(
      'button',
      { type: 'button', class: 'history-context-item is-danger', role: 'menuitem', onclick: async () => {
        if (!(await closeMenu())) return;
        haptic(7);
        const s = getStrings(store.getPrefs().lang);
        askConfirm({
          title: s.dialogDeleteTitle,
          text: `«${chat.title || s.dialogUntitled}» ${s.dialogDeleteConfirmSuffix}`,
          okLabel: s.menuDelete,
          onConfirm: async () => {
            await store.deleteChat(chat.id);
            showToast(s.toastDeleted, 2200, { allow: true });
          },
        });
      } },
      svg('0 0 24 24', [
        { d: 'M4 7h16' }, { d: 'M10 11v6M14 11v6' },
        { d: 'M6 7l1 12h10l1-12' }, { d: 'M9 7V4h6v3' },
      ], 18),
      el('span', { text: getStrings(store.getPrefs().lang).menuDelete })
    );
    menu.append(renameBtn, pinBtn, deleteBtn);

    const actions = el(
      'div',
      { class: 'history-actions' },
      el(
        'button',
        {
          type: 'button',
          class: `history-menu-trigger${menuOpen ? ' is-open' : ''}`,
          'aria-label': 'Действия чата',
          'aria-haspopup': 'menu',
          'aria-expanded': String(menuOpen),
          onclick: (event) => {
            event.stopPropagation();
            haptic(4);
            if (openMenuChatId === chat.id) {
              closeMenu();
              return;
            }
            closeOpenHistoryMenu();
            openMenuChatId = chat.id;
            event.currentTarget.inert = false;
            event.currentTarget.classList.add('is-open');
            event.currentTarget.setAttribute('aria-expanded', 'true');
            setAnimatedVisibility(menu, true);
          },
        },
        svg('0 0 24 24', [
          { tag: 'circle', cx: 5, cy: 12, r: 1.5, fill: 'currentColor', stroke: 'none' },
          { tag: 'circle', cx: 12, cy: 12, r: 1.5, fill: 'currentColor', stroke: 'none' },
          { tag: 'circle', cx: 19, cy: 12, r: 1.5, fill: 'currentColor', stroke: 'none' },
        ], 20)
      ),
      menu
    );
    row.append(main, actions);
    return row;
  }

  function renderHistory() {
    if (!historyBox) return;
    const menus = Array.from(historyBox.querySelectorAll('.history-context-menu:not([hidden])'));
    if (menus.length || historyBox.querySelector('.history-context-menu.is-closing')) {
      openMenuChatId = null;
      for (const menu of menus) closeHistoryMenu(menu);
      queueHistoryRender();
      return;
    }
    if (renderAfterMenuClose) return;
    renderHistoryNow();
  }

  function makeHighlightedSnippet(text, rawQuery) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    const lower = clean.toLowerCase();
    const needle = rawQuery.toLowerCase();
    const idx = lower.indexOf(needle);
    const wrap = el('span', { class: 'history-match-snippet' });
    if (idx < 0) {
      wrap.textContent = clean.slice(0, 96);
      return wrap;
    }
    const start = Math.max(0, idx - 26);
    const end = Math.min(clean.length, idx + needle.length + 58);
    if (start > 0) wrap.appendChild(document.createTextNode('…'));
    if (idx > start) wrap.appendChild(document.createTextNode(clean.slice(start, idx)));
    wrap.appendChild(el('mark', { class: 'history-match-mark', text: clean.slice(idx, idx + needle.length) }));
    if (end > idx + needle.length) wrap.appendChild(document.createTextNode(clean.slice(idx + needle.length, end)));
    if (end < clean.length) wrap.appendChild(document.createTextNode('…'));
    return wrap;
  }

  function renderHistoryNow() {
    if (!historyBox) return;
    historyBox.textContent = '';
    const rawQuery = searchQuery.trim();
    const query = rawQuery.toLowerCase();
    const activeId = store.getActiveChatId();
    const allChats = store.getChats();
    const s = getStrings(store.getPrefs().lang);

    if (globalSearchBtn) {
      globalSearchBtn.classList.toggle('is-active', searchOpen || Boolean(query));
      globalSearchBtn.setAttribute('aria-expanded', String(searchOpen));
    }

    if (query) {
      if (historyTitle) historyTitle.textContent = s.sidebarMsgMatches;
      if (showAllBtn) showAllBtn.hidden = true;

      const msgHits = [];
      const titleHits = [];
      for (const chat of allChats) {
        if ((chat.title || '').toLowerCase().includes(query)) {
          titleHits.push(chat);
        }
        for (const message of chat.messages || []) {
          if (message.kind === 'local_status' || message.kind === 'preview' || message.isDemo) continue;
          const text = String(message.text || '');
          if (text && text.toLowerCase().includes(query)) {
            msgHits.push({ chat, message, text });
            if (msgHits.length >= 60) break;
          }
        }
        if (msgHits.length >= 60) break;
      }

      if (!titleHits.length && !msgHits.length) {
        historyBox.appendChild(el('p', { class: 'sidebar-empty', text: s.sidebarNoMatch }));
        return;
      }

      if (msgHits.length) {
        historyBox.appendChild(el('p', { class: 'sidebar-group-label', text: `${s.sidebarMsgMatches} · ${msgHits.length}` }));
        for (const hit of msgHits) {
          const role = hit.message.role === 'user' ? s.sidebarRoleUser : s.sidebarRoleAssistant;
          const btn = el(
            'button',
            {
              type: 'button',
              class: 'history-match-item',
              onclick: () => {
                haptic(5);
                onSelectChat?.(hit.chat.id, rawQuery);
                setOpen(false);
              },
            },
            el(
              'span',
              { class: 'history-match-head' },
              el('strong', { text: hit.chat.title || 'Без названия' }),
              el('span', { class: 'history-match-role', text: role })
            ),
            makeHighlightedSnippet(hit.text, rawQuery)
          );
          historyBox.appendChild(btn);
        }
      }

      if (titleHits.length) {
        historyBox.appendChild(el('p', { class: 'sidebar-group-label', text: s.sidebarRecent }));
        for (const chat of titleHits) historyBox.appendChild(buildChatRow(chat, activeId));
      }
      return;
    }

    const chats = allChats;
    if (historyTitle) historyTitle.textContent = s.sidebarRecent;
    if (showAllBtn) {
      setAnimatedVisibility(showAllBtn, chats.length > 6, {
        duration: 180,
        animationName: 'yamix-show-all-exit',
      });
      showAllBtn.setAttribute('aria-expanded', String(showAll));
      showAllBtn.querySelector('span').textContent = showAll ? s.sidebarCollapse : s.sidebarShowAll;
      showAllBtn.classList.toggle('is-expanded', showAll);
    }

    if (!chats.length) {
      historyBox.appendChild(el('p', {
        class: 'sidebar-empty',
        text: s.sidebarEmpty,
      }));
      return;
    }

    const visibleChats = showAll ? chats : chats.slice(0, 6);
    const groups = new Map();
    for (const chat of visibleChats) {
      const label = chat.pinned && !chat.archived ? s.sidebarPinned : formatRelativeDay(chat.updatedAt || chat.createdAt || Date.now());
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(chat);
    }

    for (const [label, items] of groups) {
      historyBox.appendChild(el('p', { class: 'sidebar-group-label', text: label }));
      for (const chat of items) historyBox.appendChild(buildChatRow(chat, activeId));
    }
  }

  function renderStorage() {
    if (!storageLabel) return;
    const stats = store.getStats();
    const s = getStrings(store.getPrefs().lang);
    storageLabel.textContent = stats.chats
      ? `${stats.chats} · ${formatBytes(stats.storageBytes)}`
      : `${s.sidebarLocal} · 0 Б`;
  }

  function render() {
    renderHistory();
    renderStorage();
  }

  menuBtn?.addEventListener('click', () => setOpen(!open));
  closeBtn?.addEventListener('click', () => setOpen(false));
  globalSearchBtn?.addEventListener('click', () => {
    haptic(5);
    setSearchOpen(!searchOpen);
  });
  backdrop?.addEventListener('click', () => setOpen(false));
  newChatBtn?.addEventListener('click', () => {
    haptic(7);
    onNewChat?.();
    setOpen(false);
  });
  settingsBtn?.addEventListener('click', () => {
    haptic(5);
    onSettings?.();
    setOpen(false);
  });
  searchInput?.addEventListener('input', (event) => {
    searchQuery = event.target.value;
    showAll = Boolean(searchQuery.trim());
    renderHistory();
  });
  showAllBtn?.addEventListener('click', () => {
    showAll = !showAll;
    renderHistory();
  });
  document.addEventListener('click', (event) => {
    if (openMenuChatId && !event.target.closest('.history-actions')) {
      closeOpenHistoryMenu();
    }
  });

  // Mobile-native 1:1 finger-tracking swipe drawer (edge open & swipe-left close).
  let touchStartX = 0;
  let touchStartY = 0;
  let lastX = 0;
  let lastTime = 0;
  let velocityX = 0;
  let axisLocked = null; // null | 'x' | 'y'
  let trackingSwipe = false;
  let settlingSwipe = false;
  let drawerWidth = 312;
  let currentOffsetX = -312;

  function hasBlockingOverlay() {
    const ids = ['lightbox', 'settingsSheet', 'textActionsSheet', 'modelSheet', 'avatarCropDialog', 'appDialog'];
    return ids.some((id) => {
      const node = document.getElementById(id);
      return node && !node.hidden;
    });
  }

  function applyDrawerProgress(tx) {
    currentOffsetX = tx;
    const progress = Math.max(0, Math.min(1, 1 + tx / drawerWidth));
    sidebar.style.transform = `translate3d(${tx}px, 0, 0)`;
    if (backdrop) {
      backdrop.hidden = false;
      backdrop.style.animation = 'none';
      backdrop.style.transition = 'none';
      backdrop.style.opacity = String(progress);
    }
  }

  function resetDrawerDragStyles() {
    sidebar.classList.remove('is-dragging', 'is-swipe-settling');
    sidebar.style.transform = '';
    sidebar.style.transition = '';
    if (backdrop) {
      backdrop.style.opacity = '';
      backdrop.style.transition = '';
      backdrop.style.animation = '';
    }
  }

  document.addEventListener('touchstart', (event) => {
    if (settlingSwipe || event.touches.length !== 1 || !sidebar) return;
    if (!open && hasBlockingOverlay()) return;
    if (event.target?.closest?.('pre, .md-table-wrap, input, textarea, [role="slider"]')) return;
    const touch = event.touches[0];
    if ((!open && touch.clientX <= 28) || open) {
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      lastX = touch.clientX;
      lastTime = performance.now();
      velocityX = 0;
      axisLocked = null;
      trackingSwipe = true;
      drawerWidth = Math.max(sidebar.offsetWidth || 312, 220);
      currentOffsetX = open ? 0 : -drawerWidth;
    }
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!trackingSwipe || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - touchStartX;
    const dy = touch.clientY - touchStartY;

    if (!axisLocked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        trackingSwipe = false;
        return;
      }
      // Require swipe direction matching drawer state to avoid stealing taps.
      if ((!open && dx <= 0) || (open && dx >= 0)) {
        trackingSwipe = false;
        return;
      }
      axisLocked = 'x';
      sidebar.classList.add('is-dragging');
      sidebar.inert = false;
      sidebar.style.transition = 'none';
      if (!open) render();
    }

    const now = performance.now();
    const dt = Math.max(1, now - lastTime);
    velocityX = (touch.clientX - lastX) / dt; // px/ms
    lastX = touch.clientX;
    lastTime = now;

    const base = open ? 0 : -drawerWidth;
    const clamped = Math.max(-drawerWidth, Math.min(0, base + dx));
    if (event.cancelable) event.preventDefault();
    applyDrawerProgress(clamped);
  }, { passive: false });

  function finishDrawerSwipe() {
    if (!trackingSwipe) return;
    trackingSwipe = false;
    if (axisLocked !== 'x') {
      axisLocked = null;
      return;
    }
    axisLocked = null;
    settlingSwipe = true;

    const progress = Math.max(0, Math.min(1, 1 + currentOffsetX / drawerWidth));
    const shouldOpen = open
      ? !(progress < 0.72 || velocityX < -0.45)
      : (progress > 0.28 || velocityX > 0.45);

    const targetX = shouldOpen ? 0 : -drawerWidth - 8;
    sidebar.classList.add('is-swipe-settling');
    sidebar.style.transition = 'transform 220ms cubic-bezier(.32, .72, 0, 1)';
    sidebar.style.transform = `translate3d(${targetX}px, 0, 0)`;
    if (backdrop) {
      backdrop.style.transition = 'opacity 200ms ease-out';
      backdrop.style.opacity = shouldOpen ? '1' : '0';
    }

    setTimeout(() => {
      if (shouldOpen !== open) {
        setOpen(shouldOpen, { immediate: true });
      } else {
        sidebar.inert = !shouldOpen;
        if (backdrop) backdrop.hidden = !shouldOpen;
      }
      resetDrawerDragStyles();
      settlingSwipe = false;
    }, 230);
  }

  document.addEventListener('touchend', finishDrawerSwipe, { passive: true });
  document.addEventListener('touchcancel', finishDrawerSwipe, { passive: true });

  return {
    setOpen,
    setSearchOpen,
    isOpen: () => open,
    render,
  };
}
