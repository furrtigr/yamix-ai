// Yamix AI — Settings Bottom Sheet (tabbed layout, local avatar, emoji-only input, #000-#999 tags)

import { $, el, svg, formatBytes, downloadTextFile, haptic, setAnimatedVisibility, showToast, uid } from '../utils/dom.js';
import { savingsPercent } from '../utils/media.js';
import { attachSheetSwipeDismiss } from './text-actions.js';
import { askConfirm, askPrompt } from '../utils/dialog.js';
import { MEMORY_MAX_CHARS, normalizeMemory } from '../store.js';
import {
  DEV_TAG,
  extractSingleEmoji,
  formatTag,
  getTagChangeStatus,
  isValidNumericTag,
  normalizeNumericTag,
  stripNonEmoji,
} from '../utils/profile.js';
import {
  DEFAULT_PERSONALITY,
  TONE_OPTIONS,
  TRAIT_SLIDERS,
  getToneLabel,
  isDefaultPersonality,
  normalizePersonality,
} from '../utils/personality.js';
import { getStrings, normalizeLang } from '../utils/i18n.js';
import { createAvatarCropper } from './avatar-cropper.js';

const AVATAR_KEY = 'yamix_avatar_v1';
const TAG_KEY = 'yamix_tag_v1';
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
    if (parsed?.kind === 'emoji' && typeof parsed.value === 'string') {
      const emoji = extractSingleEmoji(parsed.value);
      if (emoji) return { kind: 'emoji', value: emoji };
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

function loadTagState() {
  try {
    const raw = localStorage.getItem(TAG_KEY);
    if (!raw) return { tag: '', updatedAt: 0 };
    const parsed = JSON.parse(raw);
    if (parsed?.tag === DEV_TAG) {
      return { tag: DEV_TAG, updatedAt: Number(parsed.updatedAt) || 0 };
    }
    if (isValidNumericTag(parsed?.tag)) {
      return { tag: parsed.tag, updatedAt: Number(parsed.updatedAt) || 0 };
    }
    return { tag: '', updatedAt: 0 };
  } catch {
    return { tag: '', updatedAt: 0 };
  }
}

function saveTagState(state) {
  try {
    if (!state?.tag) localStorage.removeItem(TAG_KEY);
    else localStorage.setItem(TAG_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function maybeClaimDevTagFromUrl() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('settag') !== DEV_TAG) return null;
    const state = { tag: DEV_TAG, updatedAt: Date.now() };
    saveTagState(state);
    url.searchParams.delete('settag');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    return state;
  } catch {
    return null;
  }
}

export function createSettings({ store, onAfterClear, onAfterImport, onClose }) {
  const modal = $('#settingsSheet');
  const backdrop = $('#settingsBackdrop');
  const closeBtn = $('#settingsCloseBtn');

  const tabsBar = $('#settingsTabs');
  const sheetBody = modal?.querySelector('.settings-body');
  const panelGeneral = $('#tabPanelGeneral');
  const panelLimits = $('#tabPanelLimits');
  const panelCustomize = $('#tabPanelCustomize');
  const panelMemory = $('#tabPanelMemory');

  const memOverview = $('#memoryOverview');
  const memEditor = $('#memoryEditor');
  const memEnabledToggle = $('#optMemoryEnabled');
  const memSensitiveToggle = $('#optMemorySensitive');
  const memEnabledMoreBtn = $('#memEnabledMoreBtn');
  const memEnabledMore = $('#memEnabledMore');
  const memSensitiveMoreBtn = $('#memSensitiveMoreBtn');
  const memSensitiveMore = $('#memSensitiveMore');
  const memManageBtn = $('#memManageBtn');
  const memBackBtn = $('#memBackBtn');
  const memCharsMeta = $('#memCharsMeta');
  const memAddForm = $('#memAddForm');
  const memAddInput = $('#memAddInput');
  const memItemsList = $('#memItemsList');
  const memClearAllBtn = $('#memClearAllBtn');

  const toneWrap = $('#customizeToneWrap');
  const toneTriggerBtn = $('#toneTriggerBtn');
  const toneValueText = $('#toneValueText');
  const toneMenu = $('#toneMenu');
  const agentGenderGroup = $('#agentGenderGroup');
  const traitsCard = $('#traitsCard');
  const personalityResetBtn = $('#personalityResetBtn');

  const avatarBtn = $('#profileAvatarBtn');
  const avatarPreview = $('#profileAvatarPreview');
  const profileTagBtn = $('#profileTagBtn');
  const profileTagText = $('#profileTagText');
  const profileMenuBtn = $('#profileMenuBtn');
  const profileActions = $('#profileActions');
  const avatarPhotoBtn = $('#avatarPhotoBtn');
  const avatarEmojiBtn = $('#avatarEmojiBtn');
  const avatarTagBtn = $('#avatarTagBtn');
  const avatarClearBtn = $('#avatarClearBtn');
  const avatarInput = $('#avatarInput');
  const emojiPanel = $('#avatarEmojiPanel');
  const emojiGrid = $('#avatarEmojiGrid');
  const emojiInput = $('#avatarEmojiInput');
  const emojiApplyBtn = $('#avatarEmojiApplyBtn');

  const tagPanel = $('#profileTagPanel');
  const tagInput = $('#profileTagInput');
  const tagSaveBtn = $('#profileTagSaveBtn');
  const tagHint = $('#profileTagHint');

  const hapticsToggle = $('#optHaptics');
  const compressToggle = $('#optCompress');
  const scrollToggle = $('#optAutoScroll');
  const enterSendToggle = $('#optEnterToSend');
  const appLangGroup = $('#appLangGroup');

  const displayNameInput = $('#displayNameInput');
  const userAboutInput = $('#userAboutInput');
  const userAboutCount = $('#userAboutCount');
  const userAboutClearBtn = $('#userAboutClearBtn');
  const statsBox = $('#settingsStats');

  const exportBtn = $('#exportBtn');
  const importBtn = $('#importBtn');
  const importInput = $('#importInput');
  const clearBtn = $('#clearAllBtn');

  let clearArmed = false;
  let clearTimer = null;
  let open = false;
  let activeTab = 'general';
  let avatar = loadAvatar();
  let tagState = maybeClaimDevTagFromUrl() || loadTagState();
  let activeSubPanel = null; // null | 'emoji' | 'tag'
  let profileMenuOpen = false;
  let toneMenuOpen = false;
  const traitControls = new Map();

  function getPersonality() {
    return normalizePersonality(store.getPrefs().personality);
  }

  function updatePersonality(patch) {
    const next = normalizePersonality({ ...getPersonality(), ...patch });
    store.updatePrefs({ personality: next });
    renderPersonality();
  }

  function setToneMenuOpen(next) {
    toneMenuOpen = Boolean(next);
    if (toneMenu) toneMenu.hidden = !toneMenuOpen;
    toneTriggerBtn?.setAttribute('aria-expanded', String(toneMenuOpen));
    toneTriggerBtn?.classList.toggle('is-open', toneMenuOpen);
  }

  function buildToneMenu() {
    if (!toneMenu || toneMenu.childElementCount) return;
    for (const option of TONE_OPTIONS) {
      const item = el(
        'button',
        {
          type: 'button',
          class: 'customize-tone-option',
          role: 'option',
          dataset: { toneId: option.id },
          'aria-selected': 'false',
          onclick: () => {
            haptic(6);
            updatePersonality({ tone: option.id });
            setToneMenuOpen(false);
          },
        },
        el('span', { text: option.label }),
        svg('0 0 24 24', [{ d: 'm5 12.5 4.5 4.5L19 7.5' }], 18, { class: 'customize-tone-check' })
      );
      toneMenu.appendChild(item);
    }
  }

  function buildTraitsCard() {
    if (!traitsCard || traitsCard.childElementCount) return;
    for (const trait of TRAIT_SLIDERS) {
      const input = el('input', {
        type: 'range',
        min: '0',
        max: '2',
        step: '1',
        value: '1',
        class: 'pill-slider-input',
        'aria-label': trait.label,
      });
      const slider = el(
        'div',
        { class: 'pill-slider', dataset: { value: '1' } },
        el('span', { class: 'pill-slider-fill', 'aria-hidden': 'true' }),
        el('span', { class: 'pill-slider-dot is-left', 'aria-hidden': 'true' }),
        el('span', { class: 'pill-slider-dot is-center', 'aria-hidden': 'true' }),
        el('span', { class: 'pill-slider-dot is-right', 'aria-hidden': 'true' }),
        el('span', { class: 'pill-slider-thumb', 'aria-hidden': 'true' }),
        input
      );
      input.addEventListener('input', () => {
        const val = Number(input.value);
        if (slider.dataset.value !== String(val)) haptic(5);
        updatePersonality({ [trait.key]: val });
      });
      const row = el(
        'div',
        { class: 'customize-trait-row' },
        el('span', { class: 'customize-row-label', text: trait.label }),
        slider
      );
      traitControls.set(trait.key, { slider, input });
      traitsCard.appendChild(row);
    }
  }

  function renderPersonality() {
    const p = getPersonality();
    const s = getStrings(store.getPrefs().lang);
    if (toneValueText) toneValueText.textContent = s.tones[p.tone] || getToneLabel(p.tone);
    toneMenu?.querySelectorAll('.customize-tone-option').forEach((btn) => {
      const selected = btn.dataset.toneId === p.tone;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-selected', String(selected));
      const labelEl = btn.querySelector('span');
      if (labelEl) labelEl.textContent = s.tones[btn.dataset.toneId] || labelEl.textContent;
    });
    agentGenderGroup?.querySelectorAll('[data-agent-gender]').forEach((btn) => {
      const active = btn.dataset.agentGender === p.gender;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    });
    for (const trait of TRAIT_SLIDERS) {
      const ctrl = traitControls.get(trait.key);
      if (!ctrl) continue;
      const val = String(p[trait.key]);
      ctrl.slider.dataset.value = val;
      if (ctrl.input.value !== val) ctrl.input.value = val;
      const rowLabel = ctrl.slider.closest('.customize-trait-row')?.querySelector('.customize-row-label');
      if (rowLabel) rowLabel.textContent = s.traits[trait.key] || trait.label;
    }
    if (personalityResetBtn) {
      personalityResetBtn.hidden = isDefaultPersonality(p);
    }
  }

  function renderLanguage() {
    const lang = normalizeLang(store.getPrefs().lang);
    appLangGroup?.querySelectorAll('[data-app-lang]').forEach((btn) => {
      const active = btn.dataset.appLang === lang;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    });
  }

  function getMemory() {
    return normalizeMemory(store.getPrefs().memory);
  }

  function usedMemoryChars(mem) {
    return mem.items.reduce((sum, item) => sum + item.text.length, 0);
  }

  function renderMemory() {
    const s = getStrings(store.getPrefs().lang);
    const mem = getMemory();
    if (memEnabledToggle) memEnabledToggle.checked = Boolean(mem.enabled);
    if (memSensitiveToggle) memSensitiveToggle.checked = Boolean(mem.sensitive);
    const used = usedMemoryChars(mem);
    if (memCharsMeta) memCharsMeta.textContent = `${used} / ${MEMORY_MAX_CHARS}`;
    if (memClearAllBtn) memClearAllBtn.hidden = mem.items.length === 0;
    if (!memItemsList) return;
    memItemsList.textContent = '';
    if (!mem.items.length) {
      memItemsList.appendChild(el('p', { class: 'memory-empty', text: s.memEmpty }));
      return;
    }
    for (const item of mem.items) {
      memItemsList.appendChild(
        el(
          'div',
          { class: 'settings-card memory-item-card' },
          el('span', { class: 'memory-item-text', text: item.text }),
          el(
            'div',
            { class: 'memory-item-actions' },
            el(
              'button',
              {
                type: 'button',
                class: 'msg-action-btn',
                'aria-label': s.memEditPromptTitle,
                title: s.memEditPromptTitle,
                onclick: () => {
                  haptic(4);
                  askPrompt({
                    title: s.memEditPromptTitle,
                    labelText: s.memEditPromptLabel,
                    value: item.text,
                    okLabel: s.saveBtn,
                    onSubmit: (nextText) => {
                      const clean = String(nextText || '').trim().replace(/\s+/g, ' ').slice(0, 160);
                      if (!clean) return;
                      const cur = getMemory();
                      const others = usedMemoryChars(cur) - item.text.length;
                      if (others + clean.length > MEMORY_MAX_CHARS) {
                        showToast(s.memLimitToast);
                        return;
                      }
                      cur.items = cur.items.map((x) => (x.id === item.id ? { ...x, text: clean, ts: Date.now() } : x));
                      store.updatePrefs({ memory: cur });
                      showToast(s.memSavedToast);
                    },
                  });
                },
              },
              svg('0 0 24 24', [{ d: 'M12 20h9' }, { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }], 14)
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'msg-action-btn is-danger-icon',
                'aria-label': s.menuDelete,
                title: s.menuDelete,
                onclick: () => {
                  haptic(5);
                  const cur = getMemory();
                  cur.items = cur.items.filter((x) => x.id !== item.id);
                  store.updatePrefs({ memory: cur });
                },
              },
              svg('0 0 24 24', [{ d: 'M4 7h16' }, { d: 'M10 11v6M14 11v6' }, { d: 'M6 7l1 12h10l1-12' }, { d: 'M9 7V4h6v3' }], 14)
            )
          )
        )
      );
    }
  }

  function setMemoryEditorOpen(next) {
    const showEditor = Boolean(next);
    if (memOverview) memOverview.hidden = showEditor;
    if (memEditor) memEditor.hidden = !showEditor;
    if (sheetBody) sheetBody.scrollTop = 0;
    if (showEditor) renderMemory();
  }

  function switchTab(tab) {
    if (tab !== 'general' && tab !== 'limits' && tab !== 'customize' && tab !== 'memory') return;
    setToneMenuOpen(false);
    activeTab = tab;
    if (panelGeneral) panelGeneral.hidden = tab !== 'general';
    if (panelLimits) panelLimits.hidden = tab !== 'limits';
    if (panelCustomize) panelCustomize.hidden = tab !== 'customize';
    if (panelMemory) panelMemory.hidden = tab !== 'memory';
    if (sheetBody) sheetBody.scrollTop = 0;
    tabsBar?.querySelectorAll('[data-settings-tab]').forEach((btn) => {
      const active = btn.dataset.settingsTab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (tab === 'limits') renderQuota();
    if (tab === 'customize') renderPersonality();
    if (tab === 'memory') {
      setMemoryEditorOpen(false);
      renderMemory();
    }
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

  function renderTag() {
    const isDev = tagState.tag === DEV_TAG;
    const cooldown = getTagChangeStatus(tagState);
    if (profileTagText) profileTagText.textContent = formatTag(tagState.tag);
    profileTagBtn?.classList.toggle('is-dev', isDev);
    profileTagBtn?.classList.toggle('is-empty', !tagState.tag);

    if (tagInput) {
      tagInput.disabled = !cooldown.allowed;
      if (document.activeElement !== tagInput) {
        tagInput.value = isDev ? '' : tagState.tag;
      }
    }
    if (tagSaveBtn) {
      tagSaveBtn.disabled = !cooldown.allowed;
    }
    if (tagHint) {
      tagHint.classList.toggle('is-cooldown', !cooldown.allowed);
      if (isDev && !cooldown.allowed) {
        tagHint.textContent = `Тег #Dev закреплён. ${cooldown.label}.`;
      } else if (!cooldown.allowed) {
        tagHint.textContent = `Менять тег можно 1 раз в неделю. ${cooldown.label}.`;
      } else if (isDev) {
        tagHint.textContent = 'Тег #Dev активен. Для смены введите 3 цифры (000–999).';
      } else {
        tagHint.textContent = 'Только 3 цифры (000–999). Смена — 1 раз в неделю.';
      }
    }
  }

  function setProfilePanel(nextOpen, subPanel = null) {
    profileMenuOpen = Boolean(nextOpen);
    activeSubPanel = profileMenuOpen ? subPanel : null;
    if (profileActions) profileActions.hidden = !profileMenuOpen;
    if (emojiPanel) emojiPanel.hidden = !profileMenuOpen || activeSubPanel !== 'emoji';
    if (tagPanel) tagPanel.hidden = !profileMenuOpen || activeSubPanel !== 'tag';
    avatarBtn?.setAttribute('aria-expanded', String(profileMenuOpen));
    profileMenuBtn?.setAttribute('aria-expanded', String(profileMenuOpen));
    profileTagBtn?.setAttribute('aria-expanded', String(profileMenuOpen && activeSubPanel === 'tag'));
    if (profileMenuOpen && activeSubPanel === 'tag') renderTag();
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
          setProfilePanel(false);
        },
      });
      emojiGrid.appendChild(btn);
    }
  }

  function setOpen(next, { immediate = false } = {}) {
    if (!modal || !backdrop) return;
    const wasOpen = open;
    open = Boolean(next);
    if (wasOpen === open) {
      if (open) syncUI();
      return;
    }
    haptic(6);
    if (!open && immediate) {
      modal.classList.remove('is-closing');
      modal.hidden = true;
      backdrop.classList.remove('is-closing');
      backdrop.hidden = true;
    } else {
      setAnimatedVisibility(modal, open, {
        duration: 280,
        animationName: 'yamix-sheet-exit',
      });
      setAnimatedVisibility(backdrop, open, {
        duration: 180,
        animationName: 'yamix-backdrop-exit',
        inertWhileClosing: false,
      });
    }
    clearArmed = false;
    clearTimeout(clearTimer);
    if (clearBtn) {
      clearBtn.textContent = getStrings(store.getPrefs().lang).clearChatsBtn;
      clearBtn.classList.remove('is-armed');
    }
    if (open) {
      switchTab(activeTab);
      syncUI();
    } else if (wasOpen) {
      setProfilePanel(false);
      setToneMenuOpen(false);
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
    if (enterSendToggle) enterSendToggle.checked = Boolean(prefs.enterToSend);

    if (displayNameInput && document.activeElement !== displayNameInput) {
      displayNameInput.value = prefs.displayName || '';
    }
    const aboutVal = typeof prefs.about === 'string' ? prefs.about : '';
    if (userAboutInput && document.activeElement !== userAboutInput) {
      userAboutInput.value = aboutVal;
    }
    if (userAboutCount) {
      userAboutCount.textContent = `${aboutVal.length} / 500`;
    }
    if (userAboutClearBtn) {
      userAboutClearBtn.hidden = !aboutVal.length;
    }

    renderAvatar();
    renderTag();
    renderLanguage();
    renderPersonality();
    renderMemory();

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
    const target = btn.dataset.settingsTab;
    if (target) {
      haptic(5);
      switchTab(target);
    }
  });

  // Events: customize tone dropdown & reset
  toneTriggerBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    haptic(5);
    setToneMenuOpen(!toneMenuOpen);
  });
  agentGenderGroup?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-agent-gender]');
    if (!btn) return;
    haptic(6);
    updatePersonality({ gender: btn.dataset.agentGender });
  });
  appLangGroup?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-app-lang]');
    if (!btn) return;
    const lang = normalizeLang(btn.dataset.appLang);
    haptic(6);
    store.updatePrefs({ lang });
    renderLanguage();
    renderPersonality();
  });
  modal?.addEventListener('pointerdown', (e) => {
    if (toneMenuOpen && toneWrap && !toneWrap.contains(e.target)) {
      setToneMenuOpen(false);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toneMenuOpen) {
      e.stopPropagation();
      setToneMenuOpen(false);
    }
  });
  personalityResetBtn?.addEventListener('click', () => {
    haptic(6);
    store.updatePrefs({ personality: { ...DEFAULT_PERSONALITY } });
    renderPersonality();
    showToast('Настройки характера сброшены');
  });

  // Events: local profile avatar & tags
  const toggleProfileMenu = () => {
    haptic(5);
    setProfilePanel(!profileMenuOpen, null);
  };
  avatarBtn?.addEventListener('click', toggleProfileMenu);
  profileMenuBtn?.addEventListener('click', toggleProfileMenu);

  profileTagBtn?.addEventListener('click', () => {
    haptic(5);
    const shouldClose = profileMenuOpen && activeSubPanel === 'tag';
    setProfilePanel(!shouldClose, 'tag');
    if (!shouldClose && tagInput && !tagInput.disabled) tagInput.focus();
  });

  avatarPhotoBtn?.addEventListener('click', () => {
    haptic(5);
    if (!avatarInput) return;
    avatarInput.value = '';
    avatarInput.click();
  });

  const avatarCropper = createAvatarCropper({
    getLang: () => store.getPrefs().lang,
    onSave: (dataUrl) => {
      applyAvatar({ kind: 'image', value: dataUrl }, 'Фото профиля обновлено');
      setProfilePanel(false);
    },
  });

  avatarInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (!file.type?.startsWith('image/')) {
        showToast('Выберите изображение');
        return;
      }
      await avatarCropper.openFile(file);
    } catch (err) {
      showToast(err?.message || 'Не удалось загрузить фото');
    }
  });

  avatarEmojiBtn?.addEventListener('click', () => {
    haptic(5);
    buildEmojiGrid();
    const openEmoji = activeSubPanel !== 'emoji' || !profileMenuOpen;
    setProfilePanel(openEmoji, openEmoji ? 'emoji' : null);
    if (openEmoji) emojiInput?.focus();
  });

  emojiInput?.addEventListener('input', () => {
    const cleaned = stripNonEmoji(emojiInput.value);
    const single = extractSingleEmoji(cleaned);
    if (emojiInput.value !== single) {
      emojiInput.value = single;
    }
  });

  const applyCustomEmoji = () => {
    const glyph = extractSingleEmoji(emojiInput?.value);
    if (!glyph) {
      showToast('Можно ввести только эмодзи');
      return;
    }
    if (emojiInput) emojiInput.value = '';
    haptic(6);
    applyAvatar({ kind: 'emoji', value: glyph }, 'Аватар обновлён');
    setProfilePanel(false);
  };
  emojiApplyBtn?.addEventListener('click', applyCustomEmoji);
  emojiInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCustomEmoji();
    }
  });

  avatarTagBtn?.addEventListener('click', () => {
    haptic(5);
    const openTag = activeSubPanel !== 'tag' || !profileMenuOpen;
    setProfilePanel(openTag, openTag ? 'tag' : null);
    if (openTag && tagInput && !tagInput.disabled) tagInput.focus();
  });

  tagInput?.addEventListener('input', () => {
    const cleaned = normalizeNumericTag(tagInput.value);
    if (tagInput.value !== cleaned) tagInput.value = cleaned;
  });

  const applyTag = () => {
    const cooldown = getTagChangeStatus(tagState);
    if (!cooldown.allowed) {
      showToast(cooldown.label);
      return;
    }
    const digits = normalizeNumericTag(tagInput?.value);
    if (!isValidNumericTag(digits)) {
      showToast('Введите ровно 3 цифры (например, 007)');
      return;
    }
    if (digits === tagState.tag) {
      showToast(`Тег #${digits} уже выбран`);
      return;
    }
    const next = { tag: digits, updatedAt: Date.now() };
    if (!saveTagState(next)) {
      showToast('Не удалось сохранить тег');
      return;
    }
    tagState = next;
    renderTag();
    haptic(7);
    showToast(`Тег обновлён: #${digits}`);
    setProfilePanel(false);
  };
  tagSaveBtn?.addEventListener('click', applyTag);
  tagInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyTag();
    }
  });

  avatarClearBtn?.addEventListener('click', () => {
    haptic(6);
    applyAvatar({ kind: 'empty', value: '' }, 'Аватар сброшен');
    setProfilePanel(false);
  });

  // Events: prefs & data
  hapticsToggle?.addEventListener('change', (e) => store.updatePrefs({ haptics: e.target.checked }));
  compressToggle?.addEventListener('change', (e) => store.updatePrefs({ compressImages: e.target.checked }));
  scrollToggle?.addEventListener('change', (e) => store.updatePrefs({ autoScroll: e.target.checked }));
  enterSendToggle?.addEventListener('change', (e) => store.updatePrefs({ enterToSend: e.target.checked }));

  // Events: Memory tab
  function wireMoreToggle(btn, box) {
    btn?.addEventListener('click', () => {
      if (!box) return;
      const s = getStrings(store.getPrefs().lang);
      const nextOpen = box.hidden;
      box.hidden = !nextOpen;
      btn.setAttribute('aria-expanded', String(nextOpen));
      btn.textContent = nextOpen ? s.memLessBtn : s.memMoreBtn;
    });
  }
  wireMoreToggle(memEnabledMoreBtn, memEnabledMore);
  wireMoreToggle(memSensitiveMoreBtn, memSensitiveMore);

  memEnabledToggle?.addEventListener('change', (e) => {
    const cur = getMemory();
    cur.enabled = Boolean(e.target.checked);
    store.updatePrefs({ memory: cur });
  });
  memSensitiveToggle?.addEventListener('change', (e) => {
    const cur = getMemory();
    cur.sensitive = Boolean(e.target.checked);
    store.updatePrefs({ memory: cur });
  });
  memManageBtn?.addEventListener('click', () => {
    haptic(5);
    setMemoryEditorOpen(true);
  });
  memBackBtn?.addEventListener('click', () => {
    haptic(4);
    setMemoryEditorOpen(false);
  });
  memAddForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const s = getStrings(store.getPrefs().lang);
    const clean = String(memAddInput?.value || '').trim().replace(/\s+/g, ' ').slice(0, 160);
    if (!clean) return;
    const cur = getMemory();
    if (usedMemoryChars(cur) + clean.length > MEMORY_MAX_CHARS || cur.items.length >= 25) {
      showToast(s.memLimitToast);
      return;
    }
    cur.items.unshift({ id: uid('mem'), text: clean, ts: Date.now() });
    if (memAddInput) memAddInput.value = '';
    haptic(6);
    store.updatePrefs({ memory: cur });
    showToast(s.memSavedToast);
  });
  memClearAllBtn?.addEventListener('click', () => {
    const s = getStrings(store.getPrefs().lang);
    haptic(7);
    askConfirm({
      title: s.memClearConfirmTitle,
      text: s.memClearConfirmText,
      okLabel: s.memClearAllBtn,
      onConfirm: () => {
        const cur = getMemory();
        cur.items = [];
        store.updatePrefs({ memory: cur });
        showToast(s.memClearedToast);
      },
    });
  });

  displayNameInput?.addEventListener('input', () => {
    store.updatePrefs({ displayName: displayNameInput.value.replace(/^\s+/, '').slice(0, 20) });
  });

  userAboutInput?.addEventListener('input', () => {
    const val = userAboutInput.value.slice(0, 500);
    if (userAboutCount) userAboutCount.textContent = `${val.length} / 500`;
    if (userAboutClearBtn) userAboutClearBtn.hidden = !val.length;
    store.updatePrefs({ about: val });
  });

  userAboutClearBtn?.addEventListener('click', () => {
    haptic(4);
    if (userAboutInput) userAboutInput.value = '';
    if (userAboutCount) userAboutCount.textContent = '0 / 500';
    if (userAboutClearBtn) userAboutClearBtn.hidden = true;
    store.updatePrefs({ about: '' });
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
    clearBtn.textContent = getStrings(store.getPrefs().lang).clearChatsBtn;
    clearBtn.classList.remove('is-armed');
    haptic(12);
    await store.clearAllChats();
    syncUI();
    showToast(getStrings(store.getPrefs().lang).chatsCleared);
    onAfterClear?.();
  });

  // Live 1:1 finger-tracking drag-to-dismiss by top handle bar or header.
  attachSheetSwipeDismiss(
    modal,
    [modal?.querySelector('.sheet-handle'), modal?.querySelector('.settings-head')],
    (opts) => setOpen(false, opts),
    backdrop
  );

  buildEmojiGrid();
  buildToneMenu();
  buildTraitsCard();
  renderAvatar();
  renderTag();
  renderPersonality();

  return {
    setOpen,
    isOpen: () => open,
    isCropperOpen: () => avatarCropper.isOpen(),
    closeCropper: () => avatarCropper.close(),
    syncUI,
  };
}
