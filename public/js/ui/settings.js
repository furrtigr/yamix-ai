// Yamix AI — Settings Bottom Sheet (tabbed layout, local profile avatar, limits, export/import)

import { $, el, svg, formatBytes, downloadTextFile, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { savingsPercent } from '../utils/media.js';

const AVATAR_KEY = 'yamix_avatar_v1';
const AVATAR_MAX_CHARS = 120_000;
const PRESET_EMOJIS = [
  '🐯', '🐱', '🦊', '🐻', '🐼', '🐺', '🚀', '⚡',
  '🔥', '🌙', '✨', '🧠', '🎧', '😎', '🎨', '💎',
];

function loadAvatar() {
  try {
    const raw = localStorage.getItem(AVATAR_KEY);
    if (!raw) return { kind: 'empty', value: '' };
    const parsed = JSON.parse(raw);
    if (parsed?.kind === 'emoji' && typeof parsed.value === 'string' && parsed.value.trim()) {
      return { kind: 'emoji', value: parsed.value.trim().slice(0, 8) };
    }
    if (
      parsed?.kind === 'image' &&
      typeof parsed.value === 'string' &&
      /^data:image\/(?:webp|jpeg|png);base64,/.test(parsed.value) &&
      parsed.value.length <= AVATAR_MAX_CHARS
    ) {
      return { kind: 'image', value: parsed.value };
    }
    return { kind: 'empty', value: '' };
  } catch {
    return { kind: 'empty', value: '' };
  }
}

function saveAvatar(avatar) {
  try {
    if (!avatar || avatar.kind === 'empty' || !avatar.value) {
      localStorage.removeItem(AVATAR_KEY);
    } else {
      localStorage.setItem(AVATAR_KEY, JSON.stringify(avatar));
    }
    return true;
  } catch {
    return false;
  }
}

function firstGrapheme(text) {
  const clean = String(text || '').trim();
  if (!clean) return '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter('ru', { granularity: 'grapheme' });
    const first = seg.segment(clean)[Symbol.iterator]().next();
    return first?.value?.segment || '';
  }
  return Array.from(clean)[0] || '';
}

async function compressAvatarFile(file, size = 160) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  let source = null;
  let revokeUrl = null;
  try {
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(file);
    } else {
      revokeUrl = URL.createObjectURL(file);
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image load failed'));
        img.src = revokeUrl;
      });
    }
    const w = source.width || source.naturalWidth || size;
    const h = source.height || source.naturalHeight || size;
    const side = Math.min(w, h);
    const sx = Math.max(0, (w - side) / 2);
    const sy = Math.max(0, (h - side) / 2);
    ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  } finally {
    if (source && typeof source.close === 'function') source.close();
    if (revokeUrl) URL.revokeObjectURL(revokeUrl);
  }

  let dataUrl = canvas.toDataURL('image/webp', 0.82);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.84);
  }
  if (dataUrl.length > AVATAR_MAX_CHARS) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.65);
  }
  if (dataUrl.length > AVATAR_MAX_CHARS) {
    throw new Error('Фото слишком большое для локального профиля');
  }
  return dataUrl;
}

export function createSettings({ store, onAfterClear, onAfterImport, onClose }) {
  const modal = $('#settingsSheet');
  const backdrop = $('#settingsBackdrop');
  const closeBtn = $('#settingsCloseBtn');

  const navWrap = $('#settingsNavWrap');
  const tabsBar = $('#settingsTabs');
  const comingSoonTip = $('#settingsComingSoon');
  const panelGeneral = $('#tabPanelGeneral');
  const panelLimits = $('#tabPanelLimits');

  const avatarBtn = $('#profileAvatarBtn');
  const avatarPreview = $('#profileAvatarPreview');
  const profileMenuBtn = $('#profileMenuBtn');
  const profileActions = $('#profileActions');
  const avatarPhotoBtn = $('#avatarPhotoBtn');
  const avatarEmojiBtn = $('#avatarEmojiBtn');
  const avatarClearBtn = $('#avatarClearBtn');
  const avatarInput = $('#avatarInput');
  const emojiPanel = $('#avatarEmojiPanel');
  const emojiGrid = $('#avatarEmojiGrid');
  const emojiInput = $('#avatarEmojiInput');
  const emojiApplyBtn = $('#avatarEmojiApplyBtn');

  const hapticsToggle = $('#optHaptics');
  const compressToggle = $('#optCompress');
  const scrollToggle = $('#optAutoScroll');

  const displayNameInput = $('#displayNameInput');
  const statsBox = $('#settingsStats');

  const exportBtn = $('#exportBtn');
  const importBtn = $('#importBtn');
  const importInput = $('#importInput');
  const clearBtn = $('#clearAllBtn');

  let clearArmed = false;
  let clearTimer = null;
  let soonTimer = 0;
  let open = false;
  let activeTab = 'general';
  let avatar = loadAvatar();
  let avatarMenuOpen = false;
  let emojiPanelOpen = false;

  function hideSoonTip() {
    window.clearTimeout(soonTimer);
    if (!comingSoonTip || comingSoonTip.hidden) return;
    setAnimatedVisibility(comingSoonTip, false, {
      duration: 110,
      animationName: 'yamix-popover-exit',
    });
  }

  function showSoonTip(anchorBtn) {
    if (!comingSoonTip || !navWrap || !anchorBtn) return;
    window.clearTimeout(soonTimer);
    haptic(5);
    const wrapRect = navWrap.getBoundingClientRect();
    const btnRect = anchorBtn.getBoundingClientRect();
      setAnimatedVisibility(comingSoonTip, true);
    const tipWidth = comingSoonTip.offsetWidth || 136;
    const center = btnRect.left - wrapRect.left + btnRect.width / 2;
    const minLeft = 12;
    const maxLeft = Math.max(minLeft, wrapRect.width - tipWidth - 12);
    const left = Math.min(maxLeft, Math.max(minLeft, center - tipWidth / 2));
    const arrowOffset = Math.min(tipWidth - 20, Math.max(18, center - left));

    comingSoonTip.style.left = `${Math.round(left)}px`;
    comingSoonTip.style.setProperty('--tip-arrow-left', `${Math.round(arrowOffset)}px`);
    soonTimer = window.setTimeout(hideSoonTip, 2000);
  }

  function switchTab(tab) {
    if (tab !== 'general' && tab !== 'limits') return;
    hideSoonTip();
    activeTab = tab;
    const isGeneral = tab === 'general';
    if (panelGeneral) panelGeneral.hidden = !isGeneral;
    if (panelLimits) panelLimits.hidden = isGeneral;
    tabsBar?.querySelectorAll('[data-settings-tab]').forEach((btn) => {
      const active = btn.dataset.settingsTab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (!isGeneral) renderQuota();
  }

  function renderAvatar() {
    if (!avatarPreview) return;
    avatarPreview.textContent = '';
    avatarPreview.classList.toggle('is-empty', avatar.kind === 'empty');
    avatarPreview.classList.toggle('is-emoji', avatar.kind === 'emoji');
    avatarPreview.classList.toggle('is-image', avatar.kind === 'image');

    if (avatar.kind === 'image' && avatar.value) {
      avatarPreview.appendChild(el('img', { src: avatar.value, alt: 'Аватар профиля' }));
    } else if (avatar.kind === 'emoji' && avatar.value) {
      avatarPreview.textContent = avatar.value;
    } else {
      avatarPreview.appendChild(
        svg('0 0 24 24', [
          { tag: 'circle', cx: 12, cy: 8.5, r: 3.4 },
          { d: 'M5.5 19.2a6.8 6.8 0 0 1 13 0' },
        ], 22)
      );
    }
    if (avatarClearBtn) avatarClearBtn.hidden = avatar.kind === 'empty';
  }

  function setAvatarMenuOpen(next) {
    avatarMenuOpen = Boolean(next);
    if (!avatarMenuOpen) emojiPanelOpen = false;
    if (profileActions) profileActions.hidden = !avatarMenuOpen;
    if (emojiPanel) emojiPanel.hidden = !avatarMenuOpen || !emojiPanelOpen;
    avatarBtn?.setAttribute('aria-expanded', String(avatarMenuOpen));
    profileMenuBtn?.setAttribute('aria-expanded', String(avatarMenuOpen));
  }

  function applyAvatar(next, toastText) {
    avatar = next;
    if (!saveAvatar(avatar)) {
      showToast('Не удалось сохранить аватар локально');
      return;
    }
    renderAvatar();
    if (toastText) showToast(toastText);
  }

  function buildEmojiGrid() {
    if (!emojiGrid || emojiGrid.childElementCount) return;
    for (const emoji of PRESET_EMOJIS) {
      const btn = el('button', {
        type: 'button',
        class: 'avatar-emoji-choice',
        text: emoji,
        'aria-label': `Выбрать эмодзи ${emoji}`,
        onclick: () => {
          haptic(6);
          applyAvatar({ kind: 'emoji', value: emoji }, 'Аватар обновлён');
          setAvatarMenuOpen(false);
        },
      });
      emojiGrid.appendChild(btn);
    }
  }

  function setOpen(next) {
    if (!modal || !backdrop) return;
    const wasOpen = open;
    open = Boolean(next);
    if (wasOpen === open) {
      if (open) syncUI();
      return;
    }
    haptic(6);
    hideSoonTip();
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
    if (open) {
      switchTab(activeTab);
      syncUI();
    } else if (wasOpen) {
      setAvatarMenuOpen(false);
      onClose?.();
    }
  }

  function renderQuota() {
    const meter = $('#quotaMeter');
    const fill = $('#quotaFill');
    const text = $('#quotaText');
    if (!meter || !fill || !text) return;

    if (!store.isStorageReady()) {
      meter.hidden = false;
      meter.classList.add('is-warn');
      fill.style.width = '100%';
      fill.classList.add('is-high');
      text.textContent = 'Локальное хранилище недоступно — история может не пережить перезагрузку.';
      return;
    }

    store.getQuota().then((q) => {
      if (!q || !q.quota) {
        meter.hidden = true;
        return;
      }
      meter.hidden = false;
      meter.classList.remove('is-warn');
      fill.style.width = `${Math.max(2, q.percent)}%`;
      fill.classList.toggle('is-high', q.percent >= 80);
      text.textContent =
        `${formatBytes(q.usage)} из ${formatBytes(q.quota)} (${q.percent}%) · ` +
        (q.persisted ? 'защищено от автоочистки' : 'может быть очищено браузером при нехватке места');
    }).catch(() => {
      meter.hidden = true;
    });
  }

  function syncUI() {
    const prefs = store.getPrefs();

    if (hapticsToggle) hapticsToggle.checked = Boolean(prefs.haptics);
    if (compressToggle) compressToggle.checked = Boolean(prefs.compressImages);
    if (scrollToggle) scrollToggle.checked = Boolean(prefs.autoScroll);

    if (displayNameInput && document.activeElement !== displayNameInput) {
      displayNameInput.value = prefs.displayName || '';
    }

    renderAvatar();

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

    renderQuota();
  }

  // Events: sheet & tabs
  closeBtn?.addEventListener('click', () => setOpen(false));
  backdrop?.addEventListener('click', () => setOpen(false));

  tabsBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('.settings-tab');
    if (!btn) return;
    if (btn.dataset.settingsSoon === 'true') {
      showSoonTip(btn);
      return;
    }
    const target = btn.dataset.settingsTab;
    if (target) {
      haptic(5);
      switchTab(target);
    }
  });
  tabsBar?.addEventListener('scroll', hideSoonTip, { passive: true });
  modal?.addEventListener('pointerdown', (e) => {
    if (comingSoonTip?.hidden) return;
    if (comingSoonTip.contains(e.target) || e.target.closest('[data-settings-soon="true"]')) return;
    hideSoonTip();
  });

  // Events: local profile avatar
  const toggleAvatarMenu = () => {
    haptic(5);
    setAvatarMenuOpen(!avatarMenuOpen);
  };
  avatarBtn?.addEventListener('click', toggleAvatarMenu);
  profileMenuBtn?.addEventListener('click', toggleAvatarMenu);

  avatarPhotoBtn?.addEventListener('click', () => {
    haptic(5);
    if (!avatarInput) return;
    avatarInput.value = '';
    avatarInput.click();
  });

  avatarInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (!file.type?.startsWith('image/')) {
        showToast('Выберите изображение');
        return;
      }
      const dataUrl = await compressAvatarFile(file, 160);
      applyAvatar({ kind: 'image', value: dataUrl }, 'Фото профиля обновлено');
      setAvatarMenuOpen(false);
    } catch (err) {
      showToast(err?.message || 'Не удалось загрузить фото');
    }
  });

  avatarEmojiBtn?.addEventListener('click', () => {
    haptic(5);
    buildEmojiGrid();
    emojiPanelOpen = !emojiPanelOpen;
    if (emojiPanel) emojiPanel.hidden = !emojiPanelOpen;
    if (emojiPanelOpen) emojiInput?.focus();
  });

  const applyCustomEmoji = () => {
    const glyph = firstGrapheme(emojiInput?.value);
    if (!glyph) {
      showToast('Введите эмодзи');
      return;
    }
    if (emojiInput) emojiInput.value = '';
    haptic(6);
    applyAvatar({ kind: 'emoji', value: glyph }, 'Аватар обновлён');
    setAvatarMenuOpen(false);
  };
  emojiApplyBtn?.addEventListener('click', applyCustomEmoji);
  emojiInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCustomEmoji();
    }
  });

  avatarClearBtn?.addEventListener('click', () => {
    haptic(6);
    applyAvatar({ kind: 'empty', value: '' }, 'Аватар сброшен');
    setAvatarMenuOpen(false);
  });

  // Events: prefs & data
  hapticsToggle?.addEventListener('change', (e) => store.updatePrefs({ haptics: e.target.checked }));
  compressToggle?.addEventListener('change', (e) => store.updatePrefs({ compressImages: e.target.checked }));
  scrollToggle?.addEventListener('change', (e) => store.updatePrefs({ autoScroll: e.target.checked }));

  displayNameInput?.addEventListener('input', () => {
    store.updatePrefs({ displayName: displayNameInput.value.trim() });
  });

  exportBtn?.addEventListener('click', () => {
    haptic(6);
    const json = store.exportAll();
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile(`yamix-archive-${date}.yamix`, json);
    showToast('Архив .yamix сохранён');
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
      showToast(err?.message || 'Ошибка чтения файла .yamix');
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

  buildEmojiGrid();
  renderAvatar();

  return {
    setOpen,
    isOpen: () => open,
    syncUI,
  };
}
