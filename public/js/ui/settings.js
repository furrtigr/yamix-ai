// Yamix AI — Settings Bottom Sheet (tabbed layout, local avatar, emoji-only input, #000-#999 tags)

import { $, el, svg, estimateTokens, formatBytes, downloadTextFile, haptic, setAnimatedVisibility, showToast } from '../utils/dom.js';
import { savingsPercent } from '../utils/media.js';
import { formatCountdown, buildGaugeSvg, getQuotaColor, formatQuotaPct } from '../usage-tracker.js';
import { askConfirm } from '../utils/dialog.js';
import { attachSheetSwipeDismiss } from './text-actions.js';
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
import { getAvailableVoices, setSpeechRate, setPreferredVoice } from '../voice.js';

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

export function createSettings({ store, usageTracker = null, onCompactChat, onAfterClear, onAfterImport, onClose }) {
  const modal = $('#settingsSheet');
  const backdrop = $('#settingsBackdrop');
  const closeBtn = $('#settingsCloseBtn');

  const tabsBar = $('#settingsTabs');
  const sheetBody = modal?.querySelector('.settings-body');
  const panelGeneral = $('#tabPanelGeneral');
  const panelLimits = $('#tabPanelLimits');
  const panelCustomize = $('#tabPanelCustomize');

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
  const ttsAutoSpeakToggle = $('#optTtsAutoSpeak');
  const ttsHandsFreeToggle = $('#optTtsHandsFree');
  const ttsRateSelect = $('#optTtsRate');
  const ttsVoiceSelect = $('#optTtsVoice');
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
    const genderNoteEl = agentGenderGroup?.closest('.customize-gender-group')?.querySelector('.customize-gender-note');
    if (genderNoteEl) {
      genderNoteEl.textContent = p.gender === 'male'
        ? (s.genderNoteMale || s.genderNote)
        : p.gender === 'female'
          ? (s.genderNoteFemale || s.genderNote)
          : s.genderNote;
    }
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

  function switchTab(tab) {
    if (tab !== 'general' && tab !== 'limits' && tab !== 'customize') return;
    setToneMenuOpen(false);
    activeTab = tab;
    if (panelGeneral) panelGeneral.hidden = tab !== 'general';
    if (panelLimits) panelLimits.hidden = tab !== 'limits';
    if (panelCustomize) panelCustomize.hidden = tab !== 'customize';
    if (sheetBody) sheetBody.scrollTop = 0;
    tabsBar?.querySelectorAll('[data-settings-tab]').forEach((btn) => {
      const active = btn.dataset.settingsTab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (tab === 'limits') renderQuota();
    if (tab === 'customize') renderPersonality();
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
      usageTracker?.refreshServerHealth?.();
      startLimitsTicker();
    } else if (wasOpen) {
      stopLimitsTicker();
      modal?.classList.remove('is-settled');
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

  let limitsTimer = null;
  let lastHeroGaugePct = null;
  function renderLimitsDashboard() {
    if (!usageTracker) return;
    const isEn = store.getPrefs().lang === 'en';
    const snap = usageTracker.getSnapshot();

    // Render hero total quota speedometer card only when percentage changes
    const totalGauge = $('#totalQuotaGauge');
    if (totalGauge && lastHeroGaugePct !== snap.totalRemainingPct) {
      lastHeroGaugePct = snap.totalRemainingPct;
      totalGauge.innerHTML = buildGaugeSvg(snap.totalRemainingPct, 74, 'hero', 'detail');
    }
    const totalVal = $('#totalQuotaValue');
    if (totalVal) {
      totalVal.textContent = `${formatQuotaPct(snap.totalRemainingPct, 'detail')}%`;
      totalVal.style.color = getQuotaColor(snap.totalRemainingPct);
    }
    const totalDetail = $('#totalQuotaDetail');
    if (totalDetail) {
      totalDetail.textContent = isEn
        ? `${snap.totalRemaining.toLocaleString('en-US')} / ${snap.totalLimit.toLocaleString('en-US')} requests left`
        : `${snap.totalRemaining.toLocaleString('ru-RU')} / ${snap.totalLimit.toLocaleString('ru-RU')} запр. осталось`;
    }
    const totalTitle = $('#totalQuotaTitle');
    if (totalTitle) totalTitle.textContent = isEn ? 'Total quota' : 'Общая квота';

    const list = $('#providerLimitsList');
    if (list) {
      list.textContent = '';
      for (const p of snap.providers) {
        const unit = isEn ? (p.unitEn || '') : (p.unitRu || '');
        const keyLabel = p.id === 'workers-ai'
          ? (p.keys ? 'binding' : 'off')
          : `${p.keys} ${isEn ? (p.keys === 1 ? 'key' : 'keys') : (p.keys === 1 ? 'ключ' : p.keys < 5 ? 'ключа' : 'ключей')}`;
        const usedText = unit
          ? `${p.remaining.toLocaleString('ru-RU')} / ${p.limit.toLocaleString('ru-RU')} ${unit}`
          : `${p.remaining.toLocaleString('ru-RU')} / ${p.limit.toLocaleString('ru-RU')}`;
        const resetStr = formatCountdown(p.resetMs, isEn);

        const barFill = el('i');
        barFill.style.width = `${p.remainingPct}%`;
        barFill.style.background = p.color;

        const pctBadge = el('span', { class: 'provider-limit-pct', text: `${formatQuotaPct(p.remainingPct, 'detail')}%` });
        pctBadge.style.color = p.color;

        const statusState = p.status === 'cooldown' ? 'cooldown' : p.status === 'off' ? 'off' : 'ok';
        const statusTitle =
          statusState === 'cooldown'
            ? (isEn ? 'Cooldown (429/503)' : 'Пауза (429/503)')
            : statusState === 'off'
              ? (isEn ? 'Disabled' : 'Выкл')
              : (isEn ? 'Online' : 'Онлайн');
        const statusDot = el('span', { class: `provider-status-dot is-${statusState}`, title: statusTitle, 'aria-label': statusTitle });

        const latencyText = p.ttftMs || p.tokPerSec
          ? `⚡ ${p.ttftMs ? `${p.ttftMs} ${isEn ? 'ms' : 'мс'}` : ''}${p.ttftMs && p.tokPerSec ? ' · ' : ''}${p.tokPerSec ? `${p.tokPerSec} ${isEn ? 'tok/s' : 'ток/с'}` : ''}`
          : '';
        const rateBase = isEn ? p.rateLabelEn : p.rateLabelRu;

        list.appendChild(
          el(
            'div',
            { class: 'settings-card provider-limit-card' },
            el(
              'div',
              { class: 'provider-limit-head' },
              el('div', { class: 'provider-limit-name' }, statusDot, el('strong', { text: p.name })),
              el('div', { class: 'provider-limit-head-right' }, pctBadge, el('span', { class: 'provider-limit-keys', text: keyLabel }))
            ),
            el('div', { class: 'provider-limit-bar' }, barFill),
            el(
              'div',
              { class: 'provider-limit-meta' },
              el('span', { text: usedText }),
              el('span', { class: 'provider-limit-reset', text: `${isEn ? 'Resets in' : 'Сброс через'} ${resetStr}` })
            ),
            el('p', {
              class: 'provider-limit-rate',
              text: latencyText ? `${rateBase} · ${latencyText}` : rateBase,
            })
          )
        );
      }
    }

    const updatedEl = $('#providerLimitsUpdated');
    if (updatedEl) {
      const now = new Date();
      updatedEl.textContent = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}:${String(now.getUTCSeconds()).padStart(2, '0')} UTC`;
    }

    const resetBtn = document.getElementById('resetUsageStatsBtn');
    if (resetBtn) resetBtn.textContent = isEn ? 'Reset' : 'Сбросить';
    const provLabel = document.getElementById('providerLimitsLabel');
    if (provLabel) provLabel.textContent = isEn ? 'Provider limits (live)' : 'Лимиты провайдеров (live)';

    // Render Router & Search mini-analytics
    const rs = snap.routerStats || {};
    const raLabel = $('#routerAnalyticsLabel');
    if (raLabel) raLabel.textContent = isEn ? 'Router & search analytics' : 'Аналитика роутера и поиска';
    const setText = (id, val) => { const n = $(id); if (n) n.textContent = String(val); };
    setText('#raOk', rs.ok || 0);
    setText('#raErr', rs.errors || 0);
    setText('#ra429', rs.rateLimits || 0);
    setText('#raTimeout', rs.timeouts || 0);
    setText('#raSearch', rs.searches || 0);
    setText('#raCache', rs.cacheHits || 0);
    setText('#raPages', rs.pagesRead || 0);
    const topEl = $('#raTopModels');
    if (topEl) {
      topEl.textContent = '';
      const rows = Object.entries(rs.models || {})
        .map(([name, info]) => ({ name, count: Number(info?.count) || 0, ttftMs: Number(info?.ttftMs) || 0 }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 4);
      if (!rows.length) {
        topEl.appendChild(el('span', { class: 'settings-meta', text: isEn ? 'No completed routes yet.' : 'Пока нет статистики ответов.' }));
      } else {
        for (const r of rows) {
          topEl.appendChild(
            el(
              'div',
              { class: 'router-model-row' },
              el('span', { class: 'router-model-name', text: r.name }),
              el('span', { class: 'router-model-meta', text: `${r.count}×${r.ttftMs > 0 ? ` · ${r.ttftMs}ms` : ''}` })
            )
          );
        }
      }
    }

    // Update current-chat context meter & compact button state
    const chat = store.getChat();
    const msgs = chat?.messages || [];
    const tokens = msgs.reduce((acc, m) => acc + estimateTokens(m.text || ''), 0);
    const softBudget = 8000;
    const pct = Math.min(100, Math.round((tokens / softBudget) * 100));
    const ctxTitle = $('#contextCardTitle');
    if (ctxTitle) ctxTitle.textContent = isEn ? 'Current chat context' : 'Контекст текущего чата';
    const ctxVal = $('#contextMeterVal');
    if (ctxVal) {
      ctxVal.textContent = isEn
        ? `${tokens.toLocaleString('en-US')} tok. · ${msgs.length} msg (${pct}%)`
        : `${tokens.toLocaleString('ru-RU')} ток. · ${msgs.length} сообщ. (${pct}%)`;
    }
    const ctxFill = $('#contextFill');
    if (ctxFill) {
      ctxFill.style.width = `${Math.max(msgs.length ? 3 : 0, pct)}%`;
      ctxFill.style.background = pct >= 80 ? '#ef4444' : pct >= 50 ? '#f59e0b' : '#22c55e';
    }
    const ctxNote = $('#contextNote');
    if (ctxNote) {
      ctxNote.textContent = isEn
        ? 'Compacting summarizes older messages while keeping the latest 2 turns.'
        : 'Сжатие заменяет старые сообщения кратким резюме, сохраняя последние 2 реплики и экономя лимит токенов.';
    }
    const compactBtn = $('#compactChatBtn');
    if (compactBtn) {
      compactBtn.disabled = msgs.length < 4;
      compactBtn.textContent = isEn ? 'Compact history' : 'Сжать историю';
    }
  }

  function startLimitsTicker() {
    stopLimitsTicker();
    renderLimitsDashboard();
    limitsTimer = setInterval(() => {
      if (!open) { stopLimitsTicker(); return; }
      if (activeTab !== 'limits') return;
      renderLimitsDashboard();
    }, 1000);
  }

  function stopLimitsTicker() {
    if (limitsTimer) {
      clearInterval(limitsTimer);
      limitsTimer = null;
    }
  }

  usageTracker?.subscribe?.(() => {
    if (open) renderLimitsDashboard();
  });

  $('#resetUsageStatsBtn')?.addEventListener('click', async () => {
    haptic(8);
    const isEn = store.getPrefs().lang === 'en';
    const ok = await askConfirm({
      title: isEn ? 'Reset statistics?' : 'Сбросить статистику?',
      message: isEn
        ? 'Counters will be reset to zero. Your chats will remain untouched.'
        : 'Счётчики будут обнулены. Все ваши переписки останутся на месте.',
      confirmText: isEn ? 'Reset' : 'Сбросить',
      cancelText: isEn ? 'Cancel' : 'Отмена',
    });
    if (ok) {
      usageTracker?.resetStats?.();
      renderLimitsDashboard();
    }
  });

  function syncUI() {
    const prefs = store.getPrefs();

    if (hapticsToggle) hapticsToggle.checked = Boolean(prefs.haptics);
    if (compressToggle) compressToggle.checked = Boolean(prefs.compressImages);
    if (scrollToggle) scrollToggle.checked = Boolean(prefs.autoScroll);
    if (enterSendToggle) enterSendToggle.checked = Boolean(prefs.enterToSend);
    if (ttsAutoSpeakToggle) ttsAutoSpeakToggle.checked = Boolean(prefs.ttsAutoSpeak);
    if (ttsHandsFreeToggle) ttsHandsFreeToggle.checked = Boolean(prefs.ttsHandsFree);
    if (ttsRateSelect) ttsRateSelect.value = String(Number(prefs.ttsRate) || 1);
    setSpeechRate(Number(prefs.ttsRate) || 1);
    setPreferredVoice(String(prefs.ttsVoiceURI || ''));
    if (ttsVoiceSelect) {
      const voices = getAvailableVoices().filter((v) => /^(ru|en)/i.test(v.lang || '')).slice(0, 24);
      const currentUri = String(prefs.ttsVoiceURI || '');
      ttsVoiceSelect.textContent = '';
      ttsVoiceSelect.appendChild(el('option', { value: '', text: prefs.lang === 'en' ? 'Auto (system)' : 'Авто (системный)' }));
      for (const v of voices) {
        const opt = el('option', { value: v.uri, text: `${v.name} (${v.lang})` });
        if (v.uri === currentUri) opt.selected = true;
        ttsVoiceSelect.appendChild(opt);
      }
      if (currentUri && !voices.some((v) => v.uri === currentUri)) ttsVoiceSelect.value = '';
    }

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
    renderLimitsDashboard();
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

  $('#compactChatBtn')?.addEventListener('click', async () => {
    const btn = $('#compactChatBtn');
    if (!btn || btn.disabled || !onCompactChat) return;
    haptic(8);
    btn.disabled = true;
    const isEn = store.getPrefs().lang === 'en';
    btn.textContent = isEn ? 'Compacting…' : 'Сжимаю…';
    try {
      await onCompactChat();
    } finally {
      renderProviderLimits();
    }
  });

  // Events: prefs & data
  hapticsToggle?.addEventListener('change', (e) => store.updatePrefs({ haptics: e.target.checked }));
  compressToggle?.addEventListener('change', (e) => store.updatePrefs({ compressImages: e.target.checked }));
  scrollToggle?.addEventListener('change', (e) => store.updatePrefs({ autoScroll: e.target.checked }));
  enterSendToggle?.addEventListener('change', (e) => store.updatePrefs({ enterToSend: e.target.checked }));
  ttsAutoSpeakToggle?.addEventListener('change', (e) => store.updatePrefs({ ttsAutoSpeak: e.target.checked }));
  ttsHandsFreeToggle?.addEventListener('change', (e) => store.updatePrefs({ ttsHandsFree: e.target.checked }));
  ttsRateSelect?.addEventListener('change', (e) => {
    const rate = Number(e.target.value) || 1;
    setSpeechRate(rate);
    store.updatePrefs({ ttsRate: rate });
  });
  ttsVoiceSelect?.addEventListener('change', (e) => {
    const uri = String(e.target.value || '');
    setPreferredVoice(uri);
    store.updatePrefs({ ttsVoiceURI: uri });
  });
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.addEventListener?.('voiceschanged', () => {
        if (open) syncUI();
      });
    } catch { /* noop */ }
  }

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
    const snap = usageTracker?.getSnapshot?.();
    const json = store.exportAll(snap ? { routerStats: snap.routerStats } : {});
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile(`yamix-backup-${date}.json`, json, 'application/json');
    showToast('Резервная копия JSON сохранена');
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
  // Settings requires a deliberate 70% downward swipe to close completely.
  attachSheetSwipeDismiss(
    modal,
    [modal?.querySelector('.sheet-handle'), modal?.querySelector('.settings-head')],
    (opts) => setOpen(false, opts),
    backdrop,
    { closeRatio: 0.7, strictRatio: true }
  );

  buildEmojiGrid();
  buildToneMenu();
  buildTraitsCard();
  renderAvatar();
  renderTag();
  renderPersonality();

  return {
    setOpen,
    openTab: (tab) => {
      switchTab(tab);
      setOpen(true);
    },
    isOpen: () => open,
    isCropperOpen: () => avatarCropper.isOpen(),
    closeCropper: () => avatarCropper.close(),
    syncUI,
  };
}
