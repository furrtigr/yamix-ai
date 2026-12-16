// Yamix AI — Settings Bottom Sheet (Theme, UX, Local Memory, Stage-2 Router Preview, Export/Import, Storage Meter)

import { $, formatBytes, estimateTokens, downloadTextFile, haptic, showToast } from '../utils/dom.js';
import { savingsPercent } from '../utils/media.js';

export function createSettings({ store, onThemeChange, onAfterClear, onAfterImport, onClose }) {
  const modal = $('#settingsSheet');
  const backdrop = $('#settingsBackdrop');
  const closeBtn = $('#settingsCloseBtn');
  const themeBtns = Array.from(document.querySelectorAll('[data-theme-opt]'));

  const hapticsToggle = $('#optHaptics');
  const enterToggle = $('#optEnterSend');
  const compressToggle = $('#optCompress');
  const scrollToggle = $('#optAutoScroll');

  const displayNameInput = $('#displayNameInput');
  const memoryInput = $('#memoryInput');
  const memoryTokens = $('#memoryTokens');
  const statsBox = $('#settingsStats');
  const swStatus = $('#settingsSwStatus');

  const exportBtn = $('#exportBtn');
  const importBtn = $('#importBtn');
  const importInput = $('#importInput');
  const clearBtn = $('#clearAllBtn');

  let clearArmed = false;
  let clearTimer = null;

  function setOpen(open) {
    if (!modal || !backdrop) return;
    const wasOpen = !modal.hidden;
    haptic(6);
    modal.hidden = !open;
    backdrop.hidden = !open;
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
    for (const btn of themeBtns) {
      const sel = btn.dataset.themeOpt === prefs.theme;
      btn.classList.toggle('is-active', sel);
      btn.setAttribute('aria-pressed', String(sel));
    }

    if (hapticsToggle) hapticsToggle.checked = Boolean(prefs.haptics);
    if (enterToggle) enterToggle.checked = Boolean(prefs.enterToSend);
    if (compressToggle) compressToggle.checked = Boolean(prefs.compressImages);
    if (scrollToggle) scrollToggle.checked = Boolean(prefs.autoScroll);

    if (displayNameInput && document.activeElement !== displayNameInput) {
      displayNameInput.value = prefs.displayName || '';
    }
    if (memoryInput && document.activeElement !== memoryInput) {
      memoryInput.value = prefs.memory || '';
    }
    if (memoryTokens) {
      const tok = estimateTokens(prefs.memory || '');
      memoryTokens.textContent = tok ? `~${tok} ток.` : '0 ток.';
    }

    if (statsBox) {
      const s = store.getStats();
      const pct = savingsPercent(s.originalBytes, s.finalBytes);
      statsBox.textContent =
        `${s.chats} чат. · ${s.messages} сообщ. · ${formatBytes(s.storageBytes)}` +
        (pct > 0 ? ` · сжато −${pct}%` : '');
    }

    if (swStatus) {
      const online = navigator.onLine ? 'Онлайн' : 'Офлайн';
      const sw = navigator.serviceWorker?.controller ? 'кэш активен' : 'кэш готовится';
      swStatus.textContent = `${online} · ${sw}`;
    }
  }

  // Events
  closeBtn?.addEventListener('click', () => setOpen(false));
  backdrop?.addEventListener('click', () => setOpen(false));

  for (const btn of themeBtns) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.themeOpt;
      haptic(6);
      store.updatePrefs({ theme: next });
      onThemeChange?.(next);
      syncUI();
    });
  }

  hapticsToggle?.addEventListener('change', (e) => store.updatePrefs({ haptics: e.target.checked }));
  enterToggle?.addEventListener('change', (e) => store.updatePrefs({ enterToSend: e.target.checked }));
  compressToggle?.addEventListener('change', (e) => store.updatePrefs({ compressImages: e.target.checked }));
  scrollToggle?.addEventListener('change', (e) => store.updatePrefs({ autoScroll: e.target.checked }));

  displayNameInput?.addEventListener('input', () => {
    store.updatePrefs({ displayName: displayNameInput.value.trim() });
  });

  memoryInput?.addEventListener('input', () => {
    const val = memoryInput.value;
    store.updatePrefs({ memory: val });
    const tok = estimateTokens(val);
    if (memoryTokens) memoryTokens.textContent = tok ? `~${tok} ток.` : '0 ток.';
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
    isOpen: () => Boolean(modal && !modal.hidden),
    syncUI,
  };
}
