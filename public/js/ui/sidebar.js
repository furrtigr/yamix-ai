// Yamix AI — Mobile-first history drawer with archive, search, and chat actions

import { $, el, svg, formatBytes, formatRelativeDay, haptic, showToast } from '../utils/dom.js';
import { askPrompt } from '../utils/dialog.js';

export function createSidebar({ store, onSelectChat, onNewChat }) {
  const sidebar = $('#sidebar');
  const backdrop = $('#drawerBackdrop');
  const menuBtn = $('#menuBtn');
  const closeBtn = $('#closeDrawerBtn');
  const newChatBtn = $('#newChatBtn');
  const searchInput = $('#sidebarSearch');
  const historyBox = $('#sidebarHistory');
  const historyTitle = $('#sidebarHistoryTitle');
  const showAllBtn = $('#sidebarShowAll');
  const archiveBtn = $('#sidebarArchiveBtn');
  const archiveCount = $('#sidebarArchiveCount');
  const connectorsBtn = $('#sidebarConnectorsBtn');
  const storageLabel = $('#sidebarStorage');

  let open = false;
  let searchQuery = '';
  let renamingChatId = null;
  let openMenuChatId = null;
  let archiveView = false;
  let showAll = false;

  function setOpen(next) {
    open = Boolean(next);
    haptic(6);
    sidebar.classList.toggle('is-open', open);
    sidebar.setAttribute('aria-hidden', String(!open));
    menuBtn.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
    if (open) render();
    else {
      renamingChatId = null;
      openMenuChatId = null;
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
    const row = el('div', { class: `history-item${current ? ' is-active' : ''}${archived ? ' is-archived' : ''}` });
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
      el('span', { class: 'history-title', text: chat.title || 'Без названия' }),
      el('span', { class: 'history-count', text: chat.messages?.length ? String(chat.messages.length) : '' })
    );

    const menu = el('div', { class: 'history-context-menu', role: 'menu', 'aria-label': `Действия: ${chat.title || 'чат'}`, hidden: !menuOpen });
    const closeMenu = () => { openMenuChatId = null; };
    const renameBtn = el(
      'button',
      { type: 'button', class: 'history-context-item', role: 'menuitem', onclick: () => {
        closeMenu();
        askPrompt({
          title: 'Переименовать чат',
          text: 'Название должно содержать от 1 до 100 символов.',
          labelText: 'Название чата',
          value: chat.title || '',
          okLabel: 'Переименовать',
          onSubmit: async (name) => {
            await store.renameChat(chat.id, name);
            showToast('Название сохранено');
          },
        });
      } },
      svg('0 0 24 24', [{ d: 'M12 20h9' }, { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }], 18),
      el('span', { text: 'Переименовать' })
    );
    const pinBtn = el(
      'button',
      { type: 'button', class: 'history-context-item', role: 'menuitem', onclick: async () => {
        closeMenu();
        haptic(5);
        await store.togglePinChat(chat.id);
      } },
      svg('0 0 24 24', [{ d: 'M12 17v5' }, { d: 'M9 3h6l-1 6 3 4H7l3-4Z' }], 18),
      el('span', { text: chat.pinned ? 'Открепить' : 'Закрепить' })
    );
    const archiveBtnItem = el(
      'button',
      { type: 'button', class: 'history-context-item is-danger', role: 'menuitem', onclick: async () => {
        closeMenu();
        haptic(7);
        if (archived) {
          await store.unarchiveChat(chat.id);
          showToast('Чат возвращён в недавние');
        } else {
          await store.archiveChat(chat.id);
          showToast('Чат перемещён в архив');
        }
      } },
      svg('0 0 24 24', [{ d: 'M4 7h16v4H4z' }, { d: 'M6 11v8h12v-8M10 15h4' }], 18),
      el('span', { text: archived ? 'Вернуть из архива' : 'В архив' })
    );
    menu.append(renameBtn, pinBtn, archiveBtnItem);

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
            openMenuChatId = menuOpen ? null : chat.id;
            renderHistory();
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
    historyBox.textContent = '';
    const query = searchQuery.trim().toLowerCase();
    const activeId = store.getActiveChatId();
    const allChats = store.getChats().filter((chat) => Boolean(chat.archived) === archiveView);
    const chats = allChats.filter((chat) => {
      if (!query) return true;
      if ((chat.title || '').toLowerCase().includes(query)) return true;
      return (chat.messages || []).some((message) => (message.text || '').toLowerCase().includes(query));
    });

    if (historyTitle) historyTitle.textContent = archiveView ? 'Архив' : 'Недавние';
    if (archiveBtn) {
      archiveBtn.setAttribute('aria-pressed', String(archiveView));
      archiveBtn.querySelector('span')?.replaceChildren(document.createTextNode(archiveView ? 'Недавние' : 'Архив'));
    }
    if (showAllBtn) {
      showAllBtn.hidden = Boolean(query) || chats.length <= 6;
      showAllBtn.setAttribute('aria-expanded', String(showAll));
      showAllBtn.querySelector('span').textContent = showAll ? 'Свернуть' : 'Показать все';
      showAllBtn.classList.toggle('is-expanded', showAll);
    }

    if (!chats.length) {
      historyBox.appendChild(el('p', {
        class: 'sidebar-empty',
        text: query
          ? 'Ничего не найдено по запросу.'
          : archiveView ? 'В архиве пока пусто.' : 'История пуста. Напишите сообщение — чаты сохранятся на устройстве.',
      }));
      return;
    }

    const visibleChats = query || showAll ? chats : chats.slice(0, 6);
    const groups = new Map();
    for (const chat of visibleChats) {
      const label = !archiveView && chat.pinned ? 'Закреплённые' : formatRelativeDay(chat.updatedAt || chat.createdAt || Date.now());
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
    storageLabel.textContent = stats.chats
      ? `${stats.chats} чат. · ${formatBytes(stats.storageBytes)}`
      : 'Локально · 0 Б';
    const archived = store.getChats().filter((chat) => chat.archived).length;
    if (archiveCount) {
      archiveCount.textContent = String(archived);
      archiveCount.hidden = archived === 0;
    }
  }

  function render() {
    renderHistory();
    renderStorage();
  }

  menuBtn?.addEventListener('click', () => setOpen(!open));
  closeBtn?.addEventListener('click', () => setOpen(false));
  backdrop?.addEventListener('click', () => setOpen(false));
  newChatBtn?.addEventListener('click', () => {
    haptic(7);
    onNewChat?.();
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
  archiveBtn?.addEventListener('click', () => {
    archiveView = !archiveView;
    showAll = false;
    openMenuChatId = null;
    haptic(5);
    render();
  });
  connectorsBtn?.addEventListener('click', () => {
    haptic(4);
    showToast('Подключения появятся в одном из следующих обновлений');
  });
  document.addEventListener('click', (event) => {
    if (openMenuChatId && !event.target.closest('.history-actions')) {
      openMenuChatId = null;
      renderHistory();
    }
  });

  // Mobile-native edge swipe gesture to open / close sidebar.
  let touchStartX = 0;
  let touchStartY = 0;
  let trackingSwipe = false;
  document.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    if ((!open && touch.clientX <= 26) || open) {
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      trackingSwipe = true;
    }
  }, { passive: true });
  document.addEventListener('touchend', (event) => {
    if (!trackingSwipe || !event.changedTouches.length) return;
    trackingSwipe = false;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - touchStartX;
    if (Math.abs(touch.clientY - touchStartY) > 56) return;
    if (!open && dx > 64) setOpen(true);
    else if (open && dx < -64) setOpen(false);
  }, { passive: true });

  return {
    setOpen,
    isOpen: () => open,
    render,
  };
}
