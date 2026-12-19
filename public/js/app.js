// Yamix AI — Thin Orchestrator (UI v2.0.0)
// UI build marker: MUST equal the CACHE_NAME in /sw.js. Verified by CI.
window.__YAMIX_UI__ = 'yamix-ui-v1.91';

import { $, uid, estimateTokens, formatBytes, haptic, setAnimatedVisibility, showToast } from './utils/dom.js';
import { getStrings, normalizeLang } from './utils/i18n.js';
import { createStore } from './store.js';
import { askConfirm, askPrompt } from './utils/dialog.js';
import { createVoiceController, speakText, stopSpeaking, onSpeechState, toggleSpeechPause, cycleSpeechRate, getSpeechRate, setSpeechRate, setPreferredVoice } from './voice.js';
import { createLightbox } from './ui/lightbox.js';
import { createTextActionsSheet } from './ui/text-actions.js';
import { createModelPicker } from './ui/model-picker.js';
import { createComposer } from './ui/composer.js';
import { createThread } from './ui/thread.js';
import { createChatSearch } from './ui/search.js';
import { createSidebar } from './ui/sidebar.js';
import { createSettings } from './ui/settings.js';
import { findModelById, isImageModel, isImagePrompt } from './models.js';
import { createUsageTracker, buildGaugeSvg, getQuotaColor, formatQuotaPct } from './usage-tracker.js';
import { tryLocal } from './local-engine.js';
import { streamChat, generateImage, blobToDataUrl } from './chat-api.js';

const usageTracker = createUsageTracker();

// Display the version of the JavaScript that actually booted, not just the HTML shell.
const versionBadge = document.getElementById('appVersion');
if (versionBadge) versionBadge.textContent = window.__YAMIX_UI__.replace(/^yamix-ui-v/, '');

const els = {
  app: $('#app'),
  chatView: $('#chatView'),
  hero: $('#hero'),
  heroLogo: $('#heroLogo'),
  greetingText: $('#greetingText'),
  themeMeta: document.querySelector('meta[name="theme-color"]'),
  schemeMeta: document.querySelector('meta[name="color-scheme"]'),

  // Minimal Voice Waveform Bar + Error Card
  voiceBar: $('#voiceBar'),
  voiceWave: $('#voiceWave'),
  voiceStopBtn: $('#voiceStopBtn'),
  voiceErrorCard: $('#voiceErrorCard'),
  voiceErrorText: $('#voiceErrorText'),
  voiceErrorCloseBtn: $('#voiceErrorCloseBtn'),

  chatTitleBtn: $('#chatTitleBtn'),
  chatTitleText: $('#chatTitleText'),
  chatMenu: $('#chatMenu'),
};

const store = createStore();
const lightbox = createLightbox();

let activeView = 'chat';
let lastGreeting = '';
let lastDisplayName = '';
let lastLang = '';
let chatMenuOpen = false;

// ---------------------------------------------------------------------------
// Theme: graphite is the single supported theme.
// ---------------------------------------------------------------------------
function applyTheme() {
  document.documentElement.dataset.theme = 'graphite';
  if (els.themeMeta) els.themeMeta.setAttribute('content', '#0b0b0b');
  if (els.schemeMeta) els.schemeMeta.setAttribute('content', 'dark');
  if (els.heroLogo) els.heroLogo.src = '/assets/yamix-logo.webp';
  thread?.updateLogos();
}

// ---------------------------------------------------------------------------
// Time-aware greetings + return visits (no random choices)
// ---------------------------------------------------------------------------
const VISIT_STORAGE_KEY = 'yamix_last_visit_v1';
const RETURN_AFTER_MS = 15 * 60 * 1000;
let lastVisitAt = 0;
try {
  lastVisitAt = Number(localStorage.getItem(VISIT_STORAGE_KEY)) || 0;
} catch {
  // Private browsing / disabled storage: time greetings still work.
}
let returningVisit = Boolean(lastVisitAt && Date.now() - lastVisitAt >= RETURN_AFTER_MS);

function applyLanguage() {
  const lang = normalizeLang(store.getPrefs().lang);
  const s = getStrings(lang);
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((node) => {
    const key = node.dataset.i18n;
    if (typeof s[key] === 'string') node.textContent = s[key];
  });
  const promptInput = $('#promptInput');
  if (promptInput) promptInput.placeholder = s.promptPlaceholder;
  const sidebarSearch = $('#sidebarSearch');
  if (sidebarSearch) sidebarSearch.placeholder = s.sidebarSearch;
  const sidebarTitle = $('#sidebarHistoryTitle');
  if (sidebarTitle) sidebarTitle.textContent = s.sidebarRecent;
  const displayNameInput = $('#displayNameInput');
  if (displayNameInput) displayNameInput.placeholder = s.fullNamePlaceholder;
  const userAboutInput = $('#userAboutInput');
  if (userAboutInput) {
    userAboutInput.placeholder = s.aboutPlaceholder;
    userAboutInput.setAttribute('aria-label', s.labelAbout);
  }
  const emojiInput = $('#avatarEmojiInput');
  if (emojiInput) emojiInput.placeholder = s.emojiPlaceholder;
  const emojiApplyBtn = $('#avatarEmojiApplyBtn');
  if (emojiApplyBtn) emojiApplyBtn.textContent = s.okBtn;
  const tagSaveBtn = $('#profileTagSaveBtn');
  if (tagSaveBtn) tagSaveBtn.textContent = s.saveBtn;
}

function getTimeGreeting() {
  const s = getStrings(store.getPrefs().lang).greetings;
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return { text: s.morning[0], followUp: s.morning[1] };
  if (hour >= 12 && hour < 18) return { text: s.afternoon[0], followUp: s.afternoon[1] };
  if (hour >= 18 && hour < 23) return { text: s.evening[0], followUp: s.evening[1] };
  return { text: s.night[0], followUp: s.night[1] };
}

function getGreetingPool() {
  const s = getStrings(store.getPrefs().lang).greetings;
  const { text: timeBase, followUp } = getTimeGreeting();
  const name = (store.getPrefs().displayName || '').trim();
  const timeGreeting = name ? `${timeBase}, ${name}` : timeBase;
  const returnGreeting = name ? `${s.returnBack}, ${name}` : s.returnBack;
  const pool = returningVisit ? [returnGreeting, timeGreeting] : [timeGreeting];
  pool.push(followUp, ...s.extras);
  return pool;
}

function pickGreeting(next = false) {
  const pool = getGreetingPool();
  if (!next) {
    // A returning visitor sees the return greeting first; everyone else sees
    // the greeting for their current local time.
    lastGreeting = pool[0];
    return lastGreeting;
  }

  // Clicking the hero cycles through relevant phrases in a predictable order.
  const currentIndex = pool.indexOf(lastGreeting);
  const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % pool.length;
  lastGreeting = pool[nextIndex];
  return lastGreeting;
}

function persistVisit() {
  lastVisitAt = Date.now();
  try {
    localStorage.setItem(VISIT_STORAGE_KEY, String(lastVisitAt));
  } catch {
    // Ignore storage quota / private mode.
  }
}

function handleGreetingVisibility() {
  if (document.visibilityState === 'hidden') {
    persistVisit();
    return;
  }
  if (document.visibilityState !== 'visible') return;

  const awayFor = lastVisitAt ? Date.now() - lastVisitAt : 0;
  if (awayFor >= RETURN_AFTER_MS) {
    returningVisit = true;
    if (!store.getChat()?.messages?.length) setGreeting(pickGreeting(false), true);
  }
  lastVisitAt = Date.now();
}

function setGreeting(text, animate = false) {
  if (!animate) {
    els.greetingText.textContent = text;
    return;
  }
  els.greetingText.classList.add('is-swapping');
  setTimeout(() => {
    els.greetingText.textContent = text;
    els.greetingText.classList.remove('is-swapping');
  }, 190);
}

function syncHeaderAndHero() {
  const chat = store.getChat();
  const hasThread = Boolean(chat && chat.messages?.length);

  if (els.chatTitleBtn) {
    const showTitle = activeView === 'chat' && hasThread;
    setAnimatedVisibility(els.chatTitleBtn, showTitle, {
      duration: 190,
      animationName: 'yamix-title-exit',
    });
    if (els.chatTitleText) els.chatTitleText.textContent = hasThread ? chat.title || 'Новый чат' : '';
    if (!showTitle) setChatMenu(false);
  }
}

// ---------------------------------------------------------------------------
// Chat header menu: title tap -> Rename / Delete
// ---------------------------------------------------------------------------
function setChatMenu(next) {
  if (!els.chatMenu || !els.chatTitleBtn) return;
  chatMenuOpen = Boolean(next);
  setAnimatedVisibility(els.chatMenu, chatMenuOpen, {
    duration: 150,
    animationName: 'yamix-chat-menu-exit',
  });
  els.chatTitleBtn.setAttribute('aria-expanded', String(chatMenuOpen));
}

els.chatTitleBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  haptic(5);
  setChatMenu(!chatMenuOpen);
});

document.addEventListener('click', (e) => {
  if (els.chatMenu && chatMenuOpen && !e.target.closest('#chatTitleWrap')) setChatMenu(false);
});

els.chatMenu?.addEventListener('click', (e) => {
  const action = e.target.closest('[data-chat-action]')?.dataset.chatAction;
  if (!action) return;
  setChatMenu(false);
  haptic(6);
  const chat = store.getChat();
  if (!chat) return;

  if (action === 'rename') {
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
  } else if (action === 'delete') {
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
  }
});

// ---------------------------------------------------------------------------
// Usage counters are displayed inside the Settings sheet.
function renderUsage() {
  const stats = store.getStats();
  $('#usageChats')?.replaceChildren(document.createTextNode(String(stats.chats)));
  $('#usageMessages')?.replaceChildren(document.createTextNode(String(stats.messages)));
  $('#usageStorage')?.replaceChildren(document.createTextNode(formatBytes(stats.storageBytes)));
  $('#usageSaved')?.replaceChildren(document.createTextNode(formatBytes(stats.savedBytes)));
}

// Navigation Views (Chat <-> Settings)
// ---------------------------------------------------------------------------
function syncSectionLinks(activeSection = activeView) {
  const sidebarSettings = $('#sidebarSettingsBtn');
  if (sidebarSettings) {
    if (activeSection === 'settings') sidebarSettings.setAttribute('aria-current', 'page');
    else sidebarSettings.removeAttribute('aria-current');
  }
}

function openSettingsSheet() {
  composer.closePopovers();
  syncSectionLinks('settings');
  settings.setOpen(true);
}

function switchTab(tab) {
  if (!['chat', 'settings'].includes(tab)) return;
  if (tab === 'settings') {
    haptic(6);
    if (settings.isOpen()) {
      settings.setOpen(false);
    } else {
      openSettingsSheet();
    }
    return;
  }
  if (settings.isOpen()) settings.setOpen(false);
  if (activeView === tab) {
    syncSectionLinks(tab);
    return;
  }
  activeView = tab;
  els.app.dataset.view = tab;
  haptic(6);
  composer.closePopovers();
  stopSpeaking();

  const isChat = tab === 'chat';
  setAnimatedVisibility(els.chatView, isChat, {
    duration: 280,
    animationName: 'yamix-view-exit',
  });
  els.chatView.classList.toggle('is-active', isChat);
  if (!isChat && chatSearch?.isOpen()) chatSearch.setOpen(false);

  syncSectionLinks(tab);
  syncHeaderAndHero();
}

// ---------------------------------------------------------------------------
// Local-first chat: deterministic commands stay on-device; everything else
// uses the same-origin streaming edge gateway with bounded sequential retries.
// ---------------------------------------------------------------------------
let generationController = null;
let generationChatId = null;

function stopGeneration() {
  if (!generationController) return;
  generationController.abort();
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

function describeFailure(err) {
  const s = getStrings(store.getPrefs().lang);
  if (err?.code === 'unsupported_image') return s.errImageType;
  if (err?.code === 'too_large') return s.errTooLarge;
  const raw = String(err?.message || err || '').slice(0, 200).trim();
  if (/[А-Яа-яЁё]/.test(raw) && store.getPrefs().lang === 'ru') return raw;
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(raw)) return s.errNetwork;
  if (/^HTTP 429$/.test(raw)) return s.errRateLimit;
  if (/^HTTP 5\d\d$/.test(raw)) return s.errUnavailable;
  if (/^HTTP 4\d\d$/.test(raw)) return s.errRejected;
  return s.errGeneric;
}

async function transcribeAudioBlob(blob, mimeType) {
  const form = new FormData();
  const ext = (mimeType || '').includes('mp4') ? 'm4a' : (mimeType || '').includes('ogg') ? 'ogg' : 'webm';
  form.append('audio', blob, `voice.${ext}`);
  // Automatic listener language: let Whisper detect spoken language.
  const res = await fetch('/api/transcribe', { method: 'POST', body: form });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  usageTracker.recordToolCall({ provider: 'workers-ai', kind: 'stt' });
  return String(data?.text || '').trim();
}

// Shared generation path for a fresh send and for "Повторить" after a failure.
async function generateForUser(chat, userMsg, storedAttachments) {
  const current = store.getChat(chat.id);
  let savedBytes = 0;
  for (const att of storedAttachments) {
    savedBytes += Math.max(0, (att.originalSize || 0) - (att.size || 0));
  }

  // Cheap, deterministic tasks never leave the device.
  const localAnswer = tryLocal(userMsg.text);
  const assistantMsg = {
    id: uid('msg'), role: 'assistant', text: localAnswer || '', tokens: 0,
    ts: Date.now(), modelLabel: 'Yamix', durationMs: 0,
    meta: { savedBytes, local: Boolean(localAnswer) },
  };
  await store.addMessage(chat.id, assistantMsg);
  generationChatId = chat.id;
  if (localAnswer) {
    assistantMsg.durationMs = Math.max(1, Date.now() - userMsg.ts);
    assistantMsg.tokens = estimateTokens(localAnswer);
    await store.updateMessage(chat.id, assistantMsg.id, assistantMsg);
    await thread.renderChat(store.getChat(chat.id));
    thread.scrollToBottom(true);
    return;
  }

  const selectedModel = store.getPrefs().selectedModel || 'auto';
  const modelMeta = findModelById(selectedModel);
  const isReasoningModel = /reason|think|\br1\b|\bo1\b|\bo3\b|gpt-oss|deepseek-v4|kimi-k3|qwen3\.8|qwen4/i.test(selectedModel);
  if (isReasoningModel) {
    assistantMsg.isThinking = true;
    assistantMsg.thinking = '';
    assistantMsg.thinkingMs = 0;
  }
  const controller = new AbortController();
  generationController = controller;
  composer.setGenerating(true);
  // Show shimmering brain "Thinking..." for reasoning models, quiet dots otherwise.
  await thread.renderChat(store.getChat(chat.id));
  thread.scrollToBottom(true);
  const startedAt = Date.now();
  let thinkingStartedAt = isReasoningModel ? startedAt : 0;
  let lastPaint = 0;
  let firstTokenAt = 0;
  let finalMeta = null;
  try {
    // Dedicated Image Generation route: explicit image model OR global Max router detecting an image request.
    const wantsImage =
      (isImageModel(selectedModel) || (selectedModel === 'auto' && !storedAttachments.length && isImagePrompt(userMsg.text))) &&
      Boolean((userMsg.text || '').trim());
    if (wantsImage) {
      const imgRes = await generateImage({
        prompt: (userMsg.text || '').trim(),
        model: isImageModel(selectedModel) ? selectedModel : 'auto-image',
        signal: controller.signal,
      });
      assistantMsg.text = '';
      assistantMsg.generatedImages = [
        {
          url: imgRes.dataUrl,
          name: `${imgRes.model || 'yamix'}.jpg`,
          width: imgRes.width || 1024,
          height: imgRes.height || 1024,
        },
      ];
      assistantMsg.modelLabel = imgRes.model || modelMeta.name;
      assistantMsg.durationMs = Date.now() - startedAt;
      assistantMsg.provider = imgRes.provider || '';
      usageTracker.recordToolCall({ provider: imgRes.provider || 'pollinations', kind: 'image' });
      setOfflinePillVisible(false);
      assistantMsg.pending = false;
      assistantMsg.error = false;
      await store.updateMessage(chat.id, assistantMsg.id, {
        text: '',
        generatedImages: assistantMsg.generatedImages,
        modelLabel: assistantMsg.modelLabel,
        durationMs: assistantMsg.durationMs,
        provider: assistantMsg.provider,
        pending: false,
        error: false,
      });
      return;
    }

    const prior = current.messages
      .filter((m) => m.id !== userMsg.id && (m.role === 'user' || m.role === 'assistant'))
      .slice(-80)
      .map((m, idx, arr) => {
        const isRecent = idx >= arr.length - 8;
        let content = m.text || '';
        const snipCap = isRecent ? 5000 : 800;
        for (const a of m.attachments || []) {
          if (a.textSnippet) content += `\n\n[Файл ${a.name}: ${a.textSnippet.slice(0, snipCap)}]`;
          else if (a.kind === 'audio') content += `\n\n[Аудиозапись ${a.name}: текст не распознан]`;
        }
        return { role: m.role, content };
      });
    let userContent = userMsg.text || '';
    for (const a of storedAttachments) {
      if (a.kind === 'file') {
        userContent += `\n\n[Вложение: ${a.name}]${a.textSnippet ? `\n${a.textSnippet.slice(0, 5000)}` : ' (содержимое этого формата не извлечено)'}`;
      } else if (a.kind === 'audio') {
        userContent += `\n\n[Аудиозапись: ${a.name}. Распознавание аудио пока недоступно, содержание не передано.]`;
      }
    }
    const messages = [...prior, { role: 'user', content: userContent || (storedAttachments.some((a) => a.kind === 'image') ? 'Опиши загруженное изображение.' : 'Проанализируй вложение.') }];
    const images = [];
    for (const a of storedAttachments.filter((x) => x.kind === 'image').slice(0, 1)) {
      if (!a.blobId) continue;
      const url = await store.getBlobUrl(a.blobId);
      if (!url) continue;
      const blob = await fetch(url).then((r) => r.blob());
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl) images.push(dataUrl);
    }

    let answer = '';
    let succeeded = false;
    let lastError = null;
    for (let attempt = 0; attempt <= 2; attempt++) {
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      answer = '';
      try {
        const routerHints = (() => {
          try {
            const snap = usageTracker.getSnapshot();
            const map = {};
            for (const p of snap.providers || []) {
              const remainingPct = p.reqTotal > 0 ? Math.max(0, Math.round(((p.reqTotal - p.reqUsed) / p.reqTotal) * 1000) / 10) : 100;
              map[p.id] = { remainingPct, ttftMs: p.latency?.ttftMs || 0 };
            }
            return map;
          } catch {
            return null;
          }
        })();
        finalMeta = await streamChat({
          messages,
          images,
          model: selectedModel,
          routerHints,
          personality: {
            ...store.getPrefs().personality,
            name: (store.getPrefs().displayName || '').trim(),
            about: (store.getPrefs().about || '').trim(),
          },
          signal: controller.signal,
          onRoute: (route) => {
            assistantMsg.route = route;
          },
          onTools: (tools) => {
            assistantMsg.tools = tools;
            store.updateMessage(chat.id, assistantMsg.id, { tools });
            if (store.getActiveChatId() === chat.id) thread.renderChat(store.getChat(chat.id));
          },
          onReasoning: (_rDelta, fullReasoning) => {
            if (!thinkingStartedAt) thinkingStartedAt = Date.now();
            assistantMsg.isThinking = true;
            assistantMsg.thinking = fullReasoning;
            const now = Date.now();
            if (now - lastPaint >= 90) {
              lastPaint = now;
              assistantMsg.thinkingMs = now - thinkingStartedAt;
              store.updateMessage(chat.id, assistantMsg.id, {
                isThinking: true,
                thinking: fullReasoning,
                thinkingMs: assistantMsg.thinkingMs,
              });
              if (store.getActiveChatId() === chat.id) thread.renderChat(store.getChat(chat.id));
            }
          },
          onDelta: (_delta, full) => {
            if (!firstTokenAt && _delta) {
              firstTokenAt = Date.now();
              if (assistantMsg.isThinking) {
                assistantMsg.isThinking = false;
                if (thinkingStartedAt) assistantMsg.thinkingMs = firstTokenAt - thinkingStartedAt;
              }
            }
            answer = full;
            const now = Date.now();
            if (now - lastPaint >= 90) {
              lastPaint = now;
              assistantMsg.text = answer;
              assistantMsg.durationMs = now - startedAt;
              store.updateMessage(chat.id, assistantMsg.id, {
                text: answer,
                durationMs: assistantMsg.durationMs,
                isThinking: false,
                thinking: assistantMsg.thinking || '',
                thinkingMs: assistantMsg.thinkingMs || 0,
              });
              if (store.getActiveChatId() === chat.id) thread.renderChat(store.getChat(chat.id));
            }
          },
        });
        answer = finalMeta.text || answer;
        succeeded = true;
        break;
      } catch (err) {
        lastError = err;
        if (controller.signal.aborted || err?.name === 'AbortError') throw err;
        const status = Number(err?.status || 0);
        const retryable = !status || status === 408 || status === 429 || status >= 500;
        if (attempt >= 2 || !retryable) break;
        await wait(attempt === 0 ? 350 : 900, controller.signal);
      }
    }

    assistantMsg.isThinking = false;
    if (finalMeta?.thinking && !assistantMsg.thinking) {
      assistantMsg.thinking = finalMeta.thinking;
    }
    if (assistantMsg.thinking && !assistantMsg.thinkingMs && thinkingStartedAt) {
      assistantMsg.thinkingMs = Math.max(1000, Date.now() - thinkingStartedAt);
    }
    if (succeeded && (answer.trim() || finalMeta?.askUser)) {
      assistantMsg.text = answer.trim();
      if (finalMeta?.askUser) assistantMsg.askUser = finalMeta.askUser;
      assistantMsg.tokens = estimateTokens(assistantMsg.text);
      assistantMsg.durationMs = Date.now() - startedAt;
      assistantMsg.provider = finalMeta?.provider || '';
      assistantMsg.modelLabel = finalMeta?.model || modelMeta.name;
      const mergedTools = Array.isArray(finalMeta?.tools) ? [...finalMeta.tools] : [];
      if (finalMeta?.webSearch && !mergedTools.some((t) => t.name === 'web_search')) {
        mergedTools.push({
          name: 'web_search',
          status: 'ok',
          label: store.getPrefs().lang === 'en' ? 'Web search' : 'Поиск в сети',
        });
      }
      if (mergedTools.length) assistantMsg.tools = mergedTools;
      const approxReqBytes =
        new TextEncoder().encode(JSON.stringify(messages)).byteLength +
        images.reduce((acc, s) => acc + s.length, 0);
      const ttftMs = firstTokenAt > startedAt ? firstTokenAt - startedAt : 0;
      const genSec = firstTokenAt ? Math.max(0.25, (Date.now() - firstTokenAt) / 1000) : Math.max(0.25, assistantMsg.durationMs / 1000);
      const tokPerSec = assistantMsg.tokens > 0 ? Math.round((assistantMsg.tokens / genSec) * 10) / 10 : 0;
      if (ttftMs) assistantMsg.ttftMs = ttftMs;
      if (tokPerSec) assistantMsg.tokPerSec = tokPerSec;
      usageTracker.recordChat({
        provider: finalMeta?.provider || 'gemini',
        model: finalMeta?.model || modelMeta.name,
        requestBytes: approxReqBytes,
        usedWebSearch: Boolean(finalMeta?.webSearch),
        ttftMs,
        tokPerSec,
      });
      const searches = mergedTools.filter((t) => t.name === 'web_search').length;
      const pagesRead = mergedTools.filter((t) => t.name === 'page_reader' && t.status === 'ok').length;
      const cacheHits = mergedTools.filter((t) => t.cached).length;
      if (searches || pagesRead || cacheHits) {
        usageTracker.recordSearchStats({ searches, pagesRead, cacheHits });
      }
      setOfflinePillVisible(false);

      // Auto-speak reply if enabled in Settings (plus hands-free voice loop when turn started via mic)
      const pNow = store.getPrefs();
      if (pNow.ttsAutoSpeak && assistantMsg.text.trim()) {
        setSpeechRate(Number(pNow.ttsRate) || 1);
        setPreferredVoice(String(pNow.ttsVoiceURI || ''));
        const restartMic = Boolean(pNow.ttsHandsFree && window.__yamixLastVoiceTurn);
        window.__yamixLastVoiceTurn = false;
        speakText(assistantMsg.id, assistantMsg.text, () => {
          if (restartMic && !generationController && typeof voice?.start === 'function') {
            try { voice.start(); } catch { /* noop */ }
          }
        });
      } else {
        window.__yamixLastVoiceTurn = false;
      }
    } else if (answer.trim()) {
      assistantMsg.text = `${answer.trim()}\n\n${getStrings(store.getPrefs().lang).streamInterrupted}`;
      assistantMsg.tokens = estimateTokens(assistantMsg.text);
      assistantMsg.meta.error = true;
      usageTracker.recordRouterEvent({ kind: 'timeout' });
    } else {
      assistantMsg.text = describeFailure(lastError);
      assistantMsg.tokens = estimateTokens(assistantMsg.text);
      assistantMsg.meta.error = true;
      const errTxt = String(lastError?.message || lastError || '');
      const kind = /429|rate|лимит/i.test(errTxt) ? '429' : /timeout|тайм|abort/i.test(errTxt) ? 'timeout' : 'error';
      usageTracker.recordRouterEvent({ kind });
    }
    await store.updateMessage(chat.id, assistantMsg.id, assistantMsg);
  } catch (err) {
    if (err?.name !== 'AbortError') {
      assistantMsg.text = describeFailure(err);
      assistantMsg.tokens = estimateTokens(assistantMsg.text);
      assistantMsg.meta.error = true;
      const errTxt = String(err?.message || err || '');
      const kind = /429|rate|лимит/i.test(errTxt) ? '429' : /timeout|тайм/i.test(errTxt) ? 'timeout' : 'error';
      usageTracker.recordRouterEvent({ kind });
      await store.updateMessage(chat.id, assistantMsg.id, assistantMsg);
    } else if (assistantMsg.text.trim()) {
      assistantMsg.text = `${assistantMsg.text}\n\n${getStrings(store.getPrefs().lang).streamStopped}`;
      await store.updateMessage(chat.id, assistantMsg.id, assistantMsg);
    } else {
      await store.deleteMessageFrom(chat.id, assistantMsg.id);
    }
  } finally {
    if (generationController === controller) generationController = null;
    if (generationChatId === chat.id) generationChatId = null;
    composer.setGenerating(false);
    if (store.getActiveChatId() === chat.id) {
      await thread.renderChat(store.getChat(chat.id));
      thread.scrollToBottom(true);
    }
    chatSearch.refresh();
  }
}

// Save the user's message locally, then run the shared generation path.
async function handleSend({ text, attachments }) {
  haptic(10);
  const s = getStrings(store.getPrefs().lang);
  const chat = await store.ensureActiveChat(text || attachments[0]?.name || s.newChatTitle);
  composer.setDraftContext(chat.id); // a real chat now owns the draft context
  let mediaTokens = 0;
  const storedAttachments = [];
  for (const att of attachments) {
    const blobId = att.blob ? uid('blob') : null;
    if (blobId) await store.putBlob(blobId, att.blob);
    mediaTokens += att.kind === 'image' ? 260 : att.textSnippet ? Math.min(2500, estimateTokens(att.textSnippet)) : 80;
    storedAttachments.push({
      id: att.id, kind: att.kind, blobId, name: att.name, mimeType: att.mimeType,
      size: att.size, originalSize: att.originalSize, width: att.width, height: att.height,
      compressed: att.compressed, textSnippet: att.textSnippet, truncated: att.truncated,
    });
  }

  if (storedAttachments.some((a) => a.kind === 'audio')) {
    showToast(getStrings(store.getPrefs().lang).audioSavedToast);
  }
  const imgCount = storedAttachments.filter((a) => a.kind === 'image').length;
  const fileCount = storedAttachments.filter((a) => a.kind === 'file').length;
  if (imgCount) usageTracker.recordImageUpload(imgCount);
  if (fileCount) usageTracker.recordFileUpload(fileCount);

  const userMsg = {
    id: uid('msg'), role: 'user', text,
    tokens: estimateTokens(text) + mediaTokens,
    attachments: storedAttachments, ts: Date.now(),
  };
  await store.addMessage(chat.id, userMsg);
  await thread.renderChat(store.getChat(chat.id));
  chatSearch.refresh();
  thread.scrollToBottom(true);
  syncHeaderAndHero();

  await generateForUser(chat, userMsg, storedAttachments);
}

// "Повторить" on a failed assistant message: drop it and regenerate from history.
async function retryFailed(msgId) {
  if (generationController) return;
  const chat = store.getChat();
  if (!chat) return;
  const msgs = chat.messages || [];
  const idx = msgs.findIndex((m) => m.id === msgId);
  if (idx < 0 || msgs[idx].role !== 'assistant') return;
  let uIdx = idx - 1;
  while (uIdx >= 0 && msgs[uIdx].role !== 'user') uIdx--;
  if (uIdx < 0) return;
  const userMsg = msgs[uIdx];
  haptic(8);
  await store.deleteMessageFrom(chat.id, msgId);
  await thread.renderChat(store.getChat(chat.id));
  chatSearch.refresh();
  await generateForUser(chat, userMsg, userMsg.attachments || []);
}

async function startNewChat() {
  stopGeneration();
  stopSpeaking();
  chatSearch.reset();
  store.setActiveChat(null);
  composer.clearAttachments(true);
  composer.setDraftContext(null); // keeps any global draft, restores it
  await thread.renderChat(null);
  switchTab('chat');
  syncHeaderAndHero();
}

// ---------------------------------------------------------------------------
// Wire Modules
// ---------------------------------------------------------------------------
const chatSearch = createChatSearch({
  getHasMessages: () => Boolean(store.getChat()?.messages?.length),
  onEnsureChatView: () => {
    if (activeView !== 'chat') switchTab('chat');
  },
});

const settings = createSettings({
  store,
  usageTracker,
  onClose: () => syncSectionLinks(activeView),
  onCompactChat: async () => {
    const chat = store.getChat();
    if (!chat || (chat.messages || []).length < 4 || generationController) return;
    const isEn = store.getPrefs().lang === 'en';
    const older = chat.messages.slice(0, -2);
    const tail = chat.messages.slice(-2);
    const transcript = older
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${(m.text || '').slice(0, 1200)}`)
      .join('\n\n')
      .slice(0, 14000);
    const prompt = isEn
      ? `Summarize this earlier chat history concisely in bullet points so we can continue without losing facts, decisions, or code context:\n\n${transcript}`
      : `Сожми эту прошлую переписку в краткое структурированное резюме (факты, решения, контекст кода), чтобы продолжить диалог без потери смысла:\n\n${transcript}`;
    let summary = '';
    try {
      const ctrl = new AbortController();
      await streamChat({
        messages: [{ role: 'user', content: prompt }],
        model: 'auto',
        personality: {
          ...store.getPrefs().personality,
          name: (store.getPrefs().displayName || '').trim(),
          about: (store.getPrefs().about || '').trim(),
        },
        signal: ctrl.signal,
        onDelta: (chunk) => { summary += chunk; },
      });
    } catch {
      return;
    }
    const clean = summary.trim();
    if (!clean) return;
    const summaryMsg = {
      id: uid('msg'),
      role: 'assistant',
      text: `**${isEn ? 'Earlier context summary' : 'Сводка предыдущего контекста'}**\n\n${clean}`,
      ts: Date.now(),
      tokens: estimateTokens(clean),
      modelLabel: 'compact',
    };
    await store.replaceMessages(chat.id, [summaryMsg, ...tail]);
    await thread.renderChat(store.getChat(chat.id));
    chatSearch.refresh();
    syncHeaderAndHero();
  },
  onAfterClear: () => startNewChat(),
  onAfterImport: async () => {
    sidebar.render();
    const chats = store.getChats();
    if (chats[0]) {
      store.setActiveChat(chats[0].id);
      composer.setDraftContext(chats[0].id);
      await thread.renderChat(chats[0]);
      chatSearch.reset();
      syncHeaderAndHero();
    }
  },
});

const TEXT_ACTION_PROMPTS = {
  rewrite: (isEn) => (isEn ? 'Rewrite your previous message more clearly and naturally.' : 'Перепиши свой предыдущий ответ яснее и естественнее.'),
  translate: (isEn) => (isEn ? 'Translate your previous message into Russian.' : 'Переведи свой предыдущий ответ на английский язык.'),
  spelling: (isEn) => (isEn ? 'Proofread your previous message and fix any grammar or spelling errors.' : 'Исправь орфографию и пунктуацию в своём предыдущем ответе.'),
  outline: (isEn) => (isEn ? 'Turn your previous message into a concise structured outline.' : 'Составь краткий структурированный план по своему предыдущему ответу.'),
  shorter: (isEn) => (isEn ? 'Make your previous message noticeably shorter while keeping the key facts.' : 'Сделай свой предыдущий ответ заметно короче, сохранив главное.'),
  longer: (isEn) => (isEn ? 'Expand your previous message with more useful detail and examples.' : 'Сделай свой предыдущий ответ подробнее, добавь полезные детали и примеры.'),
};

const modelPicker = createModelPicker({
  store,
  usageTracker,
  onSelect: () => renderComposerGauge(),
});

const quotaGaugeBtn = $('#quotaGaugeBtn');
let lastComposerGaugePct = null;
function renderComposerGauge() {
  if (!quotaGaugeBtn) return;
  const selectedId = store.getPrefs().selectedModel || 'auto';
  const pct = usageTracker.getModelRemainingPct(selectedId);
  if (lastComposerGaugePct !== pct) {
    lastComposerGaugePct = pct;
    quotaGaugeBtn.innerHTML = buildGaugeSvg(pct, 36, 'composer', 'compact');
    const color = getQuotaColor(pct);
    quotaGaugeBtn.setAttribute('aria-label', `Остаток квоты ${formatQuotaPct(pct, 'compact')}%`);
    quotaGaugeBtn.style.setProperty('--gauge-color', color);
  }
}
quotaGaugeBtn?.addEventListener('click', () => {
  haptic(6);
  settings.openTab('limits');
});
usageTracker.subscribe(() => renderComposerGauge());
renderComposerGauge();
usageTracker.refreshServerHealth();

const textActionsSheet = createTextActionsSheet({
  store,
  onAction: (actionId, target) => {
    if (actionId === 'rewrite' && target?.text) {
      composer.setValue(target.text, true);
      const inputEl = document.getElementById('promptInput');
      if (inputEl && typeof inputEl.setSelectionRange === 'function') {
        const end = inputEl.value.length;
        inputEl.setSelectionRange(end, end);
      }
      return;
    }
    const fn = TEXT_ACTION_PROMPTS[actionId];
    if (!fn) return;
    const isEn = store.getPrefs().lang === 'en';
    handleSend({ text: fn(isEn), attachments: [] });
  },
});

const thread = createThread({
  store,
  lightbox,
  onOpenTextActions: (msg) => textActionsSheet.openFor(msg),
  onRetry: retryFailed,
  onAskUserSubmit: async (msg, answers) => {
    const chat = store.getChat();
    if (!chat || !msg?.id) return;
    msg.askUserAnswers = { skipped: false, answers, submittedAt: Date.now() };
    await store.updateMessage(chat.id, msg.id, msg);
    const lines = answers.map((a, idx) => {
      const val = a.customText ? a.customText : a.optionLabel;
      return `${idx + 1}. ${a.question} — ${val}`;
    });
    const isEn = store.getPrefs().lang === 'en';
    const reply = isEn ? `My answers:\n${lines.join('\n')}` : `Мои ответы:\n${lines.join('\n')}`;
    await handleSend({ text: reply, attachments: [] });
  },
  onAskUserSkip: async (msg) => {
    const chat = store.getChat();
    if (!chat || !msg?.id) return;
    msg.askUserAnswers = { skipped: true, answers: [], submittedAt: Date.now() };
    await store.updateMessage(chat.id, msg.id, msg);
    await thread.renderChat(store.getChat(chat.id));
  },
  onContinue: async () => {
    if (generationController) return;
    const chat = store.getChat();
    if (!chat) return;
    const isEn = store.getPrefs().lang === 'en';
    const text = isEn
      ? 'Continue exactly from where you stopped, without repeating.'
      : 'Продолжи ровно с того места, где остановился, без повторов.';
    const userMsg = { id: uid('msg'), role: 'user', text, ts: Date.now(), tokens: estimateTokens(text), attachments: [] };
    await store.addMessage(chat.id, userMsg);
    thread.appendMessage(userMsg);
    syncHeaderAndHero();
    await generateForUser(chat, userMsg, []);
  },
  onDeleteMessage: async (msgId) => {
    const cid = store.getActiveChatId();
    if (!cid) return;
    await store.deleteMessageFrom(cid, msgId);
    await thread.renderChat(store.getChat());
    chatSearch.refresh();
    syncHeaderAndHero();
  },
});

const sidebar = createSidebar({
  store,
  onSelectChat: async (chatId, query = '') => {
    stopGeneration();
    chatSearch.reset();
    store.setActiveChat(chatId);
    composer.setDraftContext(chatId);
    switchTab('chat');
    await thread.renderChat(store.getChat(chatId));
    syncHeaderAndHero();
    if (query) {
      requestAnimationFrame(() => {
        thread.highlightMessageByQuery(query);
        chatSearch.openWithQuery(query);
      });
    }
  },
  onNewChat: () => startNewChat(),
  onSettings: () => openSettingsSheet(),
});

const composer = createComposer({
  store,
  lightbox,
  onSend: handleSend,
  onStop: stopGeneration,
  onStartVoice: () => {
    if (activeView !== 'chat') switchTab('chat');
    voice.start('inline');
  },
});

// ---------------------------------------------------------------------------
// Voice Dictation Wiring (auto-lang live transcript + fading waveform bar)
// ---------------------------------------------------------------------------
const WAVE_BARS = 44;
const waveLevels = new Array(WAVE_BARS).fill(0);
const waveNodes = [];
if (els.voiceWave) {
  els.voiceWave.textContent = '';
  for (let i = 0; i < WAVE_BARS; i++) {
    const bar = document.createElement('i');
    els.voiceWave.appendChild(bar);
    waveNodes.push(bar);
  }
}

function paintVoiceWave() {
  for (let i = 0; i < waveNodes.length; i++) {
    const lvl = waveLevels[i] || 0;
    const h = Math.round(3 + lvl * 21);
    const alpha = lvl > 0.05 ? (0.46 + lvl * 0.42).toFixed(2) : '0.32';
    waveNodes[i].style.height = `${h}px`;
    waveNodes[i].style.backgroundColor = `rgba(255, 255, 255, ${alpha})`;
  }
}

function resetVoiceWave() {
  waveLevels.fill(0);
  paintVoiceWave();
}

function showVoiceError() {
  if (!els.voiceErrorCard) return;
  const isEn = store.getPrefs().lang === 'en';
  if (els.voiceErrorText) {
    els.voiceErrorText.textContent = isEn
      ? "Yamix AI didn't quite catch what you said. Please try again."
      : 'Yamix AI не совсем расслышал, что вы сказали. Пожалуйста, попробуйте снова.';
  }
  setAnimatedVisibility(els.voiceErrorCard, true, { duration: 190 });
}

function hideVoiceError() {
  if (!els.voiceErrorCard || els.voiceErrorCard.hidden) return;
  setAnimatedVisibility(els.voiceErrorCard, false, { duration: 160 });
}

function updateTranscriptViews({ fullText }) {
  // Recognized speech streams live directly into the input field for easy editing.
  if (composer.isRecording()) {
    if (String(fullText || '').trim()) window.__yamixLastVoiceTurn = true;
    composer.setValue(fullText || '', false);
  }
}

const voice = createVoiceController({
  getInitialDraft: () => composer.getValue(),
  onTranscript: updateTranscriptViews,
  onLevel(level) {
    waveLevels.shift();
    waveLevels.push(level);
    paintVoiceWave();
  },
  onNoSpeech() {
    showVoiceError();
  },
  onDone({ action, fullText }) {
    if (action === 'cancel') {
      composer.setValue(fullText);
      return;
    }
    composer.setValue(fullText);
    if (fullText.trim()) {
      composer.focus();
    }
  },
  async onAudioClip({ blob, mimeType }) {
    try {
      const transcript = await transcribeAudioBlob(blob, mimeType);
      if (transcript) {
        const current = composer.getValue().trim();
        const combined = current ? `${current} ${transcript}` : transcript;
        composer.setValue(combined, true);
        composer.focus();
        return;
      }
      showVoiceError();
    } catch {
      showVoiceError();
    }
  },
  onHint: (text) => composer.setHint(text),
  onStateChange({ active, mode }) {
    const inlineOn = active && mode === 'inline';
    if (inlineOn) {
      hideVoiceError();
      resetVoiceWave();
      composer.setRecording(true);
      setAnimatedVisibility(els.voiceBar, true);
    } else if (composer.isRecording()) {
      setAnimatedVisibility(els.voiceBar, false, {
        duration: 200,
        animationName: 'yamix-voice-exit',
        onClosed: () => composer.setRecording(false),
      });
    } else {
      composer.setRecording(false);
      setAnimatedVisibility(els.voiceBar, false, {
        duration: 200,
        animationName: 'yamix-voice-exit',
      });
    }
  },
});

// Dictation actions: white square stops recording and leaves text editable in input
els.voiceStopBtn?.addEventListener('click', () => voice.stop({ action: 'insert' }));
els.voiceErrorCloseBtn?.addEventListener('click', () => hideVoiceError());

// ---------------------------------------------------------------------------
// Global UI Events & Mobile Viewport Sync
// ---------------------------------------------------------------------------
// The time-aware greeting is informational; tapping it does not change it.


let viewportBaseline = window.visualViewport?.height || window.innerHeight;
let viewportUpdateFrame = 0;
function scheduleViewportUpdate() {
  if (viewportUpdateFrame) return;
  viewportUpdateFrame = requestAnimationFrame(() => {
    viewportUpdateFrame = 0;
    updateViewportHeight();
  });
}
function updateViewportHeight() {
  const viewport = window.visualViewport;
  const h = viewport?.height || window.innerHeight;
  const root = document.documentElement;
  root.style.setProperty('--app-height', `${Math.round(h)}px`);
  root.style.setProperty('--viewport-offset-top', `${Math.round(viewport?.offsetTop || 0)}px`);

  const focusedField = document.activeElement?.matches('textarea, input:not([type="file"]):not([type="button"])');
  const keyboardOpen = Boolean(focusedField && viewportBaseline - h > 110);
  const previousKeyboardOpen = els.app.dataset.keyboardOpen === 'true';
  els.app.dataset.keyboardOpen = String(keyboardOpen);
  if (previousKeyboardOpen !== keyboardOpen) {
    window.dispatchEvent(new CustomEvent('yamix:keyboard-state', { detail: { open: keyboardOpen } }));
  }
  if (!keyboardOpen && !focusedField) viewportBaseline = Math.max(h, window.innerHeight);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', scheduleViewportUpdate, { passive: true });
  window.visualViewport.addEventListener('scroll', scheduleViewportUpdate, { passive: true });
}
window.addEventListener('resize', scheduleViewportUpdate, { passive: true });
document.addEventListener('focusin', scheduleViewportUpdate);
document.addEventListener('focusout', () => setTimeout(scheduleViewportUpdate, 80));

// Network state: no top-bar indicator anymore. Offline work is silent by design
// (local chats + SW cache); only a meaningful transition pops a subtle toast.
window.addEventListener('offline', () => {
  showToast(getStrings(store.getPrefs().lang).offlineSavedToast);
});
window.addEventListener('online', () => {
  showToast(store.getPrefs().lang === 'en' ? 'Connection restored' : 'Соединение восстановлено');
});

document.addEventListener('visibilitychange', handleGreetingVisibility);
window.addEventListener('pagehide', () => {
  persistVisit();
  composer.flushDraft(); // never lose the last keystrokes on tab close
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') composer.flushDraft();
});

function hasAnyOverlayOpen() {
  return Boolean(
    lightbox.isOpen() ||
    modelPicker.isOpen() ||
    textActionsSheet.isOpen() ||
    voice.isActive() ||
    settings.isCropperOpen() ||
    settings.isOpen() ||
    chatSearch.isOpen() ||
    composer.hasOpenPopover() ||
    sidebar.isOpen()
  );
}

function closeTopOverlay() {
  if (lightbox.isOpen()) { lightbox.close(); return true; }
  if (modelPicker.isOpen()) { modelPicker.close(); return true; }
  if (textActionsSheet.isOpen()) { textActionsSheet.close(); return true; }
  if (voice.isActive()) { voice.stop({ action: 'cancel' }); return true; }
  if (settings.isCropperOpen()) { settings.closeCropper(); return true; }
  if (settings.isOpen()) { settings.setOpen(false); return true; }
  if (chatSearch.isOpen()) { chatSearch.setOpen(false); return true; }
  if (composer.hasOpenPopover()) { composer.closePopovers(); return true; }
  if (sidebar.isOpen()) { sidebar.setOpen(false); return true; }
  return false;
}

// Smart Android Back gesture/button via History API: closes top overlay instead of exiting app.
let overlayHistoryActive = false;
let ignoringPopState = false;
function syncOverlayHistory() {
  const anyOpen = hasAnyOverlayOpen();
  if (anyOpen && !overlayHistoryActive) {
    overlayHistoryActive = true;
    try { history.pushState({ yamixOverlay: true }, ''); } catch { /* noop */ }
  } else if (!anyOpen && overlayHistoryActive) {
    overlayHistoryActive = false;
    if (history.state?.yamixOverlay) {
      ignoringPopState = true;
      try { history.back(); } catch { ignoringPopState = false; }
    }
  }
}

window.addEventListener('popstate', () => {
  if (ignoringPopState) {
    ignoringPopState = false;
    return;
  }
  overlayHistoryActive = false;
  if (closeTopOverlay()) {
    // If another overlay remains underneath, keep one guard entry on history stack.
    setTimeout(syncOverlayHistory, 40);
  }
});

// Observe overlay visibility transitions so every open/close path stays in sync.
const overlayObserver = new MutationObserver(() => {
  syncOverlayHistory();
});
['lightbox', 'modelSheet', 'textActionsSheet', 'settingsSheet', 'avatarCropDialog', 'chatSearchBar', 'sidebar', 'popoverBackdrop', 'voiceBar'].forEach((id) => {
  const node = document.getElementById(id);
  if (node) {
    overlayObserver.observe(node, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeTopOverlay();
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    sidebar.setOpen(true);
    setTimeout(() => $('#sidebarSearch')?.focus(), 120);
  }
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    startNewChat();
  }
});

store.subscribe((reason) => {
  if (reason === 'prefs') {
    composer.syncFromStore();
    syncHeaderAndHero();
    const curLang = normalizeLang(store.getPrefs().lang);
    const curName = (store.getPrefs().displayName || '').trim();
    if (curLang !== lastLang || curName !== lastDisplayName) {
      lastLang = curLang;
      lastDisplayName = curName;
      applyLanguage();
      if (!store.getChat()?.messages?.length) {
        setGreeting(pickGreeting(false), false);
      }
    }
    if (sidebar.isOpen()) sidebar.render();
  } else if (reason === 'chats' || reason === 'messages' || reason === 'activeChat') {
    if (reason === 'chats' && !store.getActiveChatId() && !$('#thread').hidden) {
      chatSearch.reset();
      thread.renderChat(null);
    }
    if (sidebar.isOpen()) sidebar.render();
    syncHeaderAndHero();
    renderUsage();
  }
});

// ---------------------------------------------------------------------------
// Offline-first Service Worker registration + self-healing version guard
// ---------------------------------------------------------------------------
// The v1.3 bug: a stale /styles.css from the HTTP cache could pair with a new
// index.html, producing a half-broken UI. The guard below makes that state
// impossible to keep: whenever a new sw.js takes control (a deploy landed),
// the page reloads exactly once and the new SW's cache:'reload' precache
// replaces every shell file coherently.
const SW_RELOAD_KEY = 'yamix_sw_reload_v2';

function readSwReloadFlag() {
  try { return sessionStorage.getItem(SW_RELOAD_KEY); } catch { return null; }
}

function writeSwReloadFlag(value) {
  try { sessionStorage.setItem(SW_RELOAD_KEY, value); } catch { /* ignore */ }
}

function clearSwReloadFlag() {
  try { sessionStorage.removeItem(SW_RELOAD_KEY); } catch { /* ignore */ }
}

async function fetchSwSignature() {
  const res = await fetch('/sw.js', { cache: 'no-store' });
  if (!res.ok) return null;
  const text = await res.text();
  const m = text.match(/CACHE_NAME\s*=\s*'([^']+)'/);
  return m ? m[1] : null;
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let swReg = null;
  let checkingBuild = false;

  const reloadOnceFor = (target) => {
    const marker = target || 'pending';
    if (readSwReloadFlag() === marker) return;
    writeSwReloadFlag(marker);
    window.location.reload();
  };

  const checkForNewBuild = async () => {
    if (checkingBuild || !navigator.onLine) return;
    checkingBuild = true;
    try {
      const live = await fetchSwSignature();
      if (!live || !window.__YAMIX_UI__ || live === window.__YAMIX_UI__) return;
      await swReg?.update().catch(() => {});
      reloadOnceFor(live);
    } catch {
      // network hiccup — ignore
    } finally {
      checkingBuild = false;
    }
  };

  const bootSw = () => {
    // Clear the reload marker once the fresh page has loaded so future deploys
    // in the same session can still trigger a single coherent reload.
    const flag = readSwReloadFlag();
    if (flag === window.__YAMIX_UI__ || flag === 'pending' || flag === 'controllerchange') {
      clearSwReloadFlag();
    }

    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swReg = reg;
        return reg.update().catch(() => {});
      })
      .catch(() => {});
  };
  if (document.readyState === 'complete') bootSw();
  else window.addEventListener('load', bootSw, { once: true });

  // A new SW took control while an old one was serving this page:
  // reload once so HTML/CSS/JS come from the same version.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    reloadOnceFor('controllerchange');
  });

  // The SW tells us when a fresh version activated.
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type !== 'yamix:sw-activated') return;
    if (!data.cache || data.cache === window.__YAMIX_UI__) return;
    reloadOnceFor(data.cache);
  });

  // Returning to the app (tab switch or mobile bfcache restore): compare the
  // running build marker with the live sw.js and reload once if outdated.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForNewBuild();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) checkForNewBuild();
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
let netProbeInFlight = false;
async function probeRealOnline() {
  if (netProbeInFlight) return null;
  netProbeInFlight = true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    // /api/* always bypasses the Service Worker, so any HTTP response proves live connectivity.
    const r = await fetch(`/api/chat?ping=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    return r.status > 0;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    netProbeInFlight = false;
  }
}

function setOfflinePillVisible(offline) {
  const pill = $('#offlinePill');
  if (pill) pill.hidden = !offline;
}

async function syncNetworkStatus() {
  if (navigator.onLine !== false) {
    setOfflinePillVisible(false);
    return;
  }
  // Android Chrome Beta / PWA can transiently report navigator.onLine === false on Wi-Fi/4G handoff.
  // Verify with a real request before displaying "Оффлайн".
  const reallyOnline = await probeRealOnline();
  if (reallyOnline === null) return;
  setOfflinePillVisible(!reallyOnline);
}

window.addEventListener('online', () => setOfflinePillVisible(false));
window.addEventListener('offline', () => { syncNetworkStatus(); });
window.addEventListener('focus', () => { syncNetworkStatus(); });
window.addEventListener('pageshow', () => { syncNetworkStatus(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') syncNetworkStatus();
});

updateViewportHeight();
lastLang = normalizeLang(store.getPrefs().lang);
lastDisplayName = (store.getPrefs().displayName || '').trim();
applyTheme();
applyLanguage();
syncNetworkStatus(false);
setGreeting(pickGreeting(false), false);
store.init().then(() => {
  composer.setDraftContext(store.getActiveChatId()); // restore typed-but-unsent text
  syncHeaderAndHero();
  renderUsage();
  sidebar.render();
});

// ---------------------------------------------------------------------------
// v1.75 — Compact TTS Playback Bar (shown strictly while speaking)
// ---------------------------------------------------------------------------
const ttsBar = document.getElementById('ttsBar');
const ttsPauseBtn = document.getElementById('ttsPauseBtn');
const ttsPauseLabel = document.getElementById('ttsPauseLabel');
const ttsRateBtn = document.getElementById('ttsRateBtn');
const ttsStopBtn = document.getElementById('ttsStopBtn');

if (ttsBar) {
  const syncTtsBar = (st) => {
    const isEn = store.getPrefs().lang === 'en';
    setAnimatedVisibility(ttsBar, Boolean(st?.active));
    if (ttsPauseLabel) {
      ttsPauseLabel.textContent = st?.paused
        ? (isEn ? 'Resume' : 'Далее')
        : (isEn ? 'Pause' : 'Пауза');
    }
    if (ttsRateBtn) ttsRateBtn.textContent = `${st?.rate || getSpeechRate()}×`;
  };
  onSpeechState(syncTtsBar);
  ttsPauseBtn?.addEventListener('click', () => { haptic(5); toggleSpeechPause(); });
  ttsRateBtn?.addEventListener('click', () => { haptic(5); cycleSpeechRate(); });
  ttsStopBtn?.addEventListener('click', () => { haptic(6); stopSpeaking(); });
}

// ---------------------------------------------------------------------------
// v1.75 — Sandboxed HTML / SVG Code Preview (sandbox="allow-scripts" only)
// ---------------------------------------------------------------------------
const codePreviewModal = document.getElementById('codePreviewModal');
const codePreviewTitle = document.getElementById('codePreviewTitle');
const codePreviewFrame = document.getElementById('codePreviewFrame');
const codePreviewCloseBtn = document.getElementById('codePreviewCloseBtn');

function closeCodePreview() {
  if (!codePreviewModal) return;
  setAnimatedVisibility(codePreviewModal, false);
  if (codePreviewFrame) codePreviewFrame.srcdoc = '';
}

function buildJsSandboxDoc(rawCode) {
  const safeCode = String(rawCode || '').replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';"><style>
    body{margin:0;padding:16px;background:#0e0e0f;color:#e5e7eb;font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word}
    .line{padding:3px 0;border-bottom:1px solid rgba(255,255,255,.06)}
    .warn{color:#f59e0b}.err{color:#f87171}.muted{color:#9ca3af}
  </style></head><body><main><div class="muted">Running in isolated sandbox…</div></main><script>
    (function(){
      var out=document.body.firstElementChild;out.textContent='';
      function fmt(v){try{if(typeof v==='string')return v;return JSON.stringify(v,null,2)}catch(e){return String(v)}}
      function push(cls,args){var d=document.createElement('div');d.className='line '+cls;d.textContent=Array.prototype.slice.call(args).map(fmt).join(' ');out.appendChild(d)}
      console.log=function(){push('',arguments)};
      console.info=function(){push('',arguments)};
      console.warn=function(){push('warn',arguments)};
      console.error=function(){push('err',arguments)};
      window.addEventListener('error',function(ev){push('err',[ev.message||'Error'])});
      try{
        ${safeCode}
        if(!out.childNodes.length){push('muted',['Done (no console output).'])}
      }catch(err){push('err',[err&&err.stack?err.stack:String(err)])}
    })();
  <\/script></body></html>`;
}

window.addEventListener('yamix:preview-code', (e) => {
  const { lang, code } = e.detail || {};
  if (!codePreviewModal || !codePreviewFrame || !code) return;
  const cleanLang = String(lang || 'html').toLowerCase();
  const isJs = cleanLang === 'js' || cleanLang === 'javascript' || cleanLang === 'mjs';
  if (codePreviewTitle) codePreviewTitle.textContent = isJs ? 'JS SANDBOX' : cleanLang.toUpperCase();
  codePreviewFrame.srcdoc = isJs
    ? buildJsSandboxDoc(code)
    : cleanLang === 'svg'
      ? `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:;"></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0e0e0f;color:#fff">${code}</body></html>`
      : code;
  setAnimatedVisibility(codePreviewModal, true);
});

codePreviewCloseBtn?.addEventListener('click', () => { haptic(5); closeCodePreview(); });
codePreviewModal?.addEventListener('click', (e) => {
  if (e.target === codePreviewModal) closeCodePreview();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && codePreviewModal && !codePreviewModal.hidden) closeCodePreview();
});

