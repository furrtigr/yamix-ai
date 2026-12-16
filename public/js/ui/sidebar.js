// Yamix AI — Slide-out History Drawer with Edge Swipe, Search, Date Groups, Pin/Rename/Delete & Agents

import { $, el, svg, formatBytes, formatRelativeDay, haptic, showToast } from '../utils/dom.js';
import { AGENTS } from '../store.js';

export function createSidebar({ store, onSelectChat, onNewChat, onOpenSettings, onToggleTheme }) {
  const sidebar = $('#sidebar');
  const backdrop = $('#drawerBackdrop');
  const menuBtn = $('#menuBtn');
  const closeBtn = $('#closeDrawerBtn');
  const newChatBtn = $('#newChatBtn');
  const searchInput = $('#sidebarSearch');
  const agentsBox = $('#sidebarAgents');
  const historyBox = $('#sidebarHistory');
  const storageLabel = $('#sidebarStorage');
  const settingsBtn = $('#sidebarSettingsBtn');
  const themeBtn = $('#sidebarThemeBtn');
  const brandLogo = $('#sidebarLogo');

  let open = false;
  let searchQuery = '';
  let renamingChatId = null;
  let confirmDeleteId = null;

  function setOpen(next) {
    open = Boolean(next);
    haptic(6);
    sidebar.classList.toggle('is-open', open);
    sidebar.setAttribute('aria-hidden', String(!open));
    menuBtn.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
    if (open) {
      render();
    } else {
      renamingChatId = null;
      confirmDeleteId = null;
    }
  }

  function renderAgents() {
    if (!agentsBox) return;
    agentsBox.textContent = '';
    const active = store.getPrefs().agent;
    for (const a of AGENTS) {
      const btn = el('button', {
        type: 'button',
        class: `agent-chip${a.id === active ? ' is-active' : ''}`,
        title: a.hint,
        text: a.label,
        onclick: () => {
          haptic(5);
          store.updatePrefs({ agent: a.id });
          showToast(a.id === 'default' ? 'Режим: Общий' : `Режим: ${a.badge} — ${a.hint}`);
          renderAgents();
        },
      });
      agentsBox.appendChild(btn);
    }
  }

  function buildChatRow(chat, activeId) {
    const isCurrent = chat.id === activeId;
    const isRenaming = renamingChatId === chat.id;
    const isConfirmingDel = confirmDeleteId === chat.id;

    if (isRenaming) {
      const inp = el('input', {
        type: 'text',
        class: 'history-rename-input',
        value: chat.title,
        'aria-label': 'Новое название чата',
        maxlength: 60,
      });
      const commit = async () => {
        const val = inp.value.trim();
        renamingChatId = null;
        if (val) await store.renameChat(chat.id, val);
        renderHistory();
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          renamingChatId = null;
          renderHistory();
        }
      });
      const row = el(
        'div',
        { class: 'history-item is-editing' },
        inp,
        el('button', { type: 'button', class: 'history-mini-btn is-ok', 'aria-label': 'Сохранить', text: '✓', onclick: commit })
      );
      requestAnimationFrame(() => {
        inp.focus();
        inp.select();
      });
      return row;
    }

    const msgCount = chat.messages?.length || 0;
    const row = el(
      'div',
      { class: `history-item${isCurrent ? ' is-active' : ''}` },
      el(
        'button',
        {
          type: 'button',
          class: 'history-main',
          onclick: () => {
            onSelectChat?.(chat.id);
            setOpen(false);
          },
        },
        chat.pinned
          ? svg('0 0 24 24', [{ d: 'M12 17v5' }, { d: 'M9 3h6l-1 6 3 4H7l3-4Z' }], 13, { fill: 'currentColor', stroke: 'none' })
          : null,
        el('span', { class: 'history-title', text: chat.title || 'Без названия' }),
        el('span', { class: 'history-count', text: msgCount ? String(msgCount) : '' })
      ),
      el(
        'div',
        { class: 'history-actions' },
        el(
          'button',
          {
            type: 'button',
            class: `history-mini-btn${chat.pinned ? ' is-pinned' : ''}`,
            'aria-label': chat.pinned ? 'Открепить' : 'Закрепить',
            title: chat.pinned ? 'Открепить' : 'Закрепить',
            onclick: async (e) => {
              e.stopPropagation();
              haptic(5);
              await store.togglePinChat(chat.id);
            },
          },
          svg('0 0 24 24', [{ d: 'M12 17v5' }, { d: 'M9 3h6l-1 6 3 4H7l3-4Z' }], 13)
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'history-mini-btn',
            'aria-label': 'Переименовать',
            title: 'Переименовать',
            onclick: (e) => {
              e.stopPropagation();
              haptic(5);
              renamingChatId = chat.id;
              confirmDeleteId = null;
              renderHistory();
            },
          },
          svg('0 0 24 24', [{ d: 'M12 20h9' }, { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }], 13)
        ),
        el(
          'button',
          {
            type: 'button',
            class: `history-mini-btn${isConfirmingDel ? ' is-danger' : ''}`,
            'aria-label': isConfirmingDel ? 'Подтвердить удаление' : 'Удалить чат',
            title: isConfirmingDel ? 'Нажмите ещё раз для удаления' : 'Удалить',
            onclick: async (e) => {
              e.stopPropagation();
              if (!isConfirmingDel) {
                haptic(6);
                confirmDeleteId = chat.id;
                renderHistory();
                setTimeout(() => {
                  if (confirmDeleteId === chat.id) {
                    confirmDeleteId = null;
                    renderHistory();
                  }
                }, 3200);
                return;
              }
              haptic(10);
              confirmDeleteId = null;
              await store.deleteChat(chat.id);
              showToast('Чат удалён');
            },
          },
          isConfirmingDel
            ? el('span', { text: '?' })
            : svg('0 0 24 24', [{ d: 'M4 7h16' }, { d: 'M10 11v6M14 11v6' }, { d: 'M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12' }], 13)
        )
      )
    );
    return row;
  }

  function renderHistory() {
    historyBox.textContent = '';
    const q = searchQuery.trim().toLowerCase();
    const activeId = store.getActiveChatId();
    const chats = store.getChats().filter((c) => {
      if (!q) return true;
      if ((c.title || '').toLowerCase().includes(q)) return true;
      return (c.messages || []).some((m) => (m.text || '').toLowerCase().includes(q));
    });

    if (!chats.length) {
      historyBox.appendChild(
        el('p', {
          class: 'sidebar-empty',
          text: q
            ? 'Ничего не найдено по запросу.'
            : 'История пуста. Напишите сообщение или запустите демо-ответ — чаты сохраняются на устройстве.',
        })
      );
      return;
    }

    const groups = new Map();
    for (const c of chats) {
      const label = c.pinned ? 'Закреплённые' : formatRelativeDay(c.updatedAt || c.createdAt || Date.now());
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(c);
    }

    for (const [label, items] of groups) {
      historyBox.appendChild(el('p', { class: 'sidebar-group-label', text: label }));
      for (const c of items) {
        historyBox.appendChild(buildChatRow(c, activeId));
      }
    }
  }

  function renderStorage() {
    if (!storageLabel) return;
    const stats = store.getStats();
    storageLabel.textContent = stats.chats
      ? `${stats.chats} чат. · ${formatBytes(stats.storageBytes)}`
      : 'Локально · 0 Б';
  }

  function updateLogo() {
    if (brandLogo) {
      brandLogo.src = document.documentElement.dataset.theme === 'light'
        ? '/assets/yamix-logo-dark.webp'
        : '/assets/yamix-logo.webp';
    }
  }

  function render() {
    renderAgents();
    renderHistory();
    renderStorage();
    updateLogo();
  }

  // Events
  menuBtn?.addEventListener('click', () => setOpen(!open));
  closeBtn?.addEventListener('click', () => setOpen(false));
  backdrop?.addEventListener('click', () => setOpen(false));
  newChatBtn?.addEventListener('click', () => {
    onNewChat?.();
    setOpen(false);
  });
  searchInput?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderHistory();
  });
  settingsBtn?.addEventListener('click', () => {
    setOpen(false);
    onOpenSettings?.();
  });
  themeBtn?.addEventListener('click', () => {
    haptic(6);
    onToggleTheme?.();
    updateLogo();
  });

  // Mobile-native edge swipe gesture to open / close sidebar
  let touchStartX = 0;
  let touchStartY = 0;
  let trackingSwipe = false;

  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    // Open swipe starts from left 26px edge; close swipe anywhere when open
    if ((!open && t.clientX <= 26) || open) {
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      trackingSwipe = true;
    }
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (!trackingSwipe || !e.changedTouches.length) return;
    trackingSwipe = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX;
    const dy = Math.abs(t.clientY - touchStartY);
    if (dy > 56) return;
    if (!open && dx > 64) setOpen(true);
    else if (open && dx < -64) setOpen(false);
  }, { passive: true });

  return {
    setOpen,
    isOpen: () => open,
    render,
    updateLogo,
  };
}
