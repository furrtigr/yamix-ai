// Yamix AI — Settings Bottom Sheet (preferences, local notes, export/import, storage meter)

import { $, formatBytes, downloadTextFile, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { savingsPercent } from '../utils/media.js';

export function createSettings({ store, onAfterClear, onAfterImport, onClose }) {
  const modal = $('#settingsSheet');
  const backdrop = $('#settingsBackdrop');
  const closeBtn = $('#settingsCloseBtn');

  const hapticsToggle = $('#optHaptics');
  const compressToggle = $('#optCompress');
  const scrollToggle = $('#optAutoScroll');

  const displayNameInput = $('#displayNameInput');
  const memoryInput = $('#memoryInput');
  const statsBox = $('#settingsStats');

  const exportBtn = $('#exportBtn');
  const importBtn = $('#importBtn');
  const importInput = $('#importInput');
  const clearBtn = $('#clearAllBtn');

  let clearArmed = false;
  let clearTimer = null;
  let open = false;

  function setOpen(next) {
    if (!modal || !backdrop) return;
    const wasOpen = open;
    open = Boolean(next);
    if (wasOpen === open) {
      if (open) syncUI();
      return;
    }
    haptic(6);
    setAnimatedVisibility(modal, open, {
      duration: 280,
      animationName: 'yamix-sheet-exit',
    });
    setAnimatedVisibility(backdrop, open, {
      duration: 180,
      animationName: 'yamix-backdrop-exit',
      inertWhileClosing: false,
    });
    clearArmed = false;
    clearTimeout(clearTimer);
    if (clearBtn) {
      clearBtn.textContent = 'Очистить чаты';
      clearBtn.classList.remove('is-armed');
    }
    if (open) syncUI();
    else if (wasOpen) onClose?.();
  }

  function syncUI() {
    const prefs = store.getPrefs();

    if (hapticsToggle) hapticsToggle.checked = Boolean(prefs.haptics);
    if (compressToggle) compressToggle.checked = Boolean(prefs.compressImages);
    if (scrollToggle) scrollToggle.checked = Boolean(prefs.autoScroll);

    if (displayNameInput && document.activeElement !== displayNameInput) {
      displayNameInput.value = prefs.displayName || '';
    }
    if (memoryInput && document.activeElement !== memoryInput) {
      memoryInput.value = prefs.memory || '';
    }

    const usage = store.getStats();
    $('#usageChats')?.replaceChildren(document.createTextNode(String(usage.chats)));
    $('#usageMessages')?.replaceChildren(document.createTextNode(String(usage.messages)));
    $('#usageStorage')?.replaceChildren(document.createTextNode(formatBytes(usage.storageBytes)));
    $('#usageSaved')?.replaceChildren(document.createTextNode(formatBytes(usage.savedBytes)));

    if (statsBox) {
      const s = usage;
      const pct = savingsPercent(s.originalBytes, s.finalBytes);
      statsBox.textContent =
        `${s.chats} ч. · ${s.messages} сообщ. · ${formatBytes(s.storageBytes)}` +
        (pct > 0 ? ` · −${pct}%` : '');
    }

  }

  // Events
  closeBtn?.addEventListener('click', () => setOpen(false));
  backdrop?.addEventListener('click', () => setOpen(false));

  hapticsToggle?.addEventListener('change', (e) => store.updatePrefs({ haptics: e.target.checked }));
  compressToggle?.addEventListener('change', (e) => store.updatePrefs({ compressImages: e.target.checked }));
  scrollToggle?.addEventListener('change', (e) => store.updatePrefs({ autoScroll: e.target.checked }));

  displayNameInput?.addEventListener('input', () => {
    store.updatePrefs({ displayName: displayNameInput.value.trim() });
  });

  memoryInput?.addEventListener('input', () => {
    store.updatePrefs({ memory: memoryInput.value });
  });

  exportBtn?.addEventListener('click', () => {
    haptic(6);
    const json = store.exportAll();
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile(`yamix-backup-${date}.json`, json);
    showToast('Резервная копия сохранена');
  });

  importBtn?.addEventListener('click', () => {
    importInput.value = '';
    importInput.click();
  });

  importInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const count = await store.importAll(text);
      showToast(`Импортировано чатов: ${count}`);
      syncUI();
      onAfterImport?.();
    } catch (err) {
      showToast(err?.message || 'Ошибка чтения файла');
    }
  });

  clearBtn?.addEventListener('click', async () => {
    if (!clearArmed) {
      clearArmed = true;
      haptic(8);
      clearBtn.textContent = 'Точно удалить всё?';
      clearBtn.classList.add('is-armed');
      clearTimer = setTimeout(() => {
        clearArmed = false;
        clearBtn.textContent = 'Очистить чаты';
        clearBtn.classList.remove('is-armed');
      }, 3500);
      return;
    }
    clearArmed = false;
    clearTimeout(clearTimer);
    clearBtn.textContent = 'Очистить чаты';
    clearBtn.classList.remove('is-armed');
    haptic(12);
    await store.clearAllChats();
    syncUI();
    showToast('Локальная история очищена');
    onAfterClear?.();
  });

  return {
    setOpen,
    isOpen: () => open,
    syncUI,
  };
}
