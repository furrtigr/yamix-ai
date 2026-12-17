// Yamix AI — Thin Orchestrator (UI v1.5.14, original shell + focused additions)
// UI build marker: MUST equal the CACHE_NAME in /sw.js. Verified by CI.
window.__YAMIX_UI__ = 'yamix-ui-v1.5.14';

import { $, uid, estimateTokens, formatBytes, haptic, showToast } from './utils/dom.js';
import { createStore } from './store.js';
import { askConfirm, askPrompt } from './utils/dialog.js';
import { createVoiceController, stopSpeaking } from './voice.js';
import { createLightbox } from './ui/lightbox.js';
import { createComposer } from './ui/composer.js';
import { createThread, DEMO_RESPONSE } from './ui/thread.js';
import { createChatSearch } from './ui/search.js';
import { createSidebar } from './ui/sidebar.js';
import { createSettings } from './ui/settings.js';

const els = {
  app: $('#app'),
  chatView: $('#chatView'),
  usageView: $('#usageView'),
  hero: $('#hero'),
  heroLogo: $('#heroLogo'),
  greetingText: $('#greetingText'),
  themeMeta: document.querySelector('meta[name="theme-color"]'),
  schemeMeta: document.querySelector('meta[name="color-scheme"]'),
  navTabs: Array.from(document.querySelectorAll('.nav-tab')),
  usageChats: $('#usageChats'),
  usageMessages: $('#usageMessages'),
  usageStorage: $('#usageStorage'),
  usageSaved: $('#usageSaved'),

  // Inline ChatGPT+ Voice Dictation Card
  voiceBar: $('#voiceBar'),
  voiceStatusDot: $('#voiceStatusDot'),
  voiceStatusText: $('#voiceStatusText'),
  voiceTimer: $('#voiceTimer'),
  voiceLangBtn: $('#voiceLangBtn'),
  voiceCancelBtn: $('#voiceCancelBtn'),
  voicePauseBtn: $('#voicePauseBtn'),
  voiceDoneBtn: $('#voiceDoneBtn'),

  chatTitleBtn: $('#chatTitleBtn'),
  chatTitleText: $('#chatTitleText'),
  chatMenu: $('#chatMenu'),
};

const store = createStore();
const lightbox = createLightbox();

let activeView = 'chat';
let lastGreeting = '';
let lastDisplayName = '';
let streamTimer = null;
let stopStreamResolve = null;
let streamAbortedByNav = false;

// ---------------------------------------------------------------------------
// Theme: Graphite is the only theme (switcher removed in v1.5.6)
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

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) {
    return { text: 'Доброе утро', followUp: 'Что планируем на сегодня?' };
  }
  if (hour >= 12 && hour < 18) {
    return { text: 'Добрый день', followUp: 'Что разберём сегодня?' };
  }
  if (hour >= 18 && hour < 23) {
    return { text: 'Добрый вечер', followUp: 'Что обсудим вечером?' };
  }
  return { text: 'Доброй ночи', followUp: 'Поздний вопрос? Я на связи.' };
}

function getGreetingPool() {
  const { text: timeBase, followUp } = getTimeGreeting();
  const name = (store.getPrefs().displayName || '').trim();
  const timeGreeting = name ? `${timeBase}, ${name}` : timeBase;
  const returnGreeting = name ? `С возвращением, ${name}` : 'С возвращением';
  const pool = returningVisit ? [returnGreeting, timeGreeting] : [timeGreeting];

  pool.push(
    followUp,
    'Чем я могу быть полезен?',
    'С чего начнём?',
    'Идея, вопрос или задача?',
    'Готов к работе — пишите'
  );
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
    els.chatTitleBtn.hidden = activeView !== 'chat' || !hasThread;
    if (els.chatTitleText) els.chatTitleText.textContent = hasThread ? chat.title || 'Новый чат' : '';
    if (!hasThread || activeView !== 'chat') setChatMenu(false);
  }
}

// ---------------------------------------------------------------------------
// Chat header menu: title tap -> Rename / Delete
// ---------------------------------------------------------------------------
function setChatMenu(open) {
  if (!els.chatMenu || !els.chatTitleBtn) return;
  els.chatMenu.hidden = !open;
  els.chatTitleBtn.setAttribute('aria-expanded', String(open));
}

els.chatTitleBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  haptic(5);
  setChatMenu(els.chatMenu.hidden);
});

document.addEventListener('click', (e) => {
  if (els.chatMenu && !els.chatMenu.hidden && !e.target.closest('#chatTitleWrap')) setChatMenu(false);
});

els.chatMenu?.addEventListener('click', (e) => {
  const action = e.target.closest('[data-chat-action]')?.dataset.chatAction;
  if (!action) return;
  setChatMenu(false);
  haptic(6);
  const chat = store.getChat();
  if (!chat) return;

  if (action === 'rename') {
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
  } else if (action === 'delete') {
    askConfirm({
      title: 'Удалить чат навсегда?',
      text: `«${chat.title || 'Без названия'}» и все его вложения будут удалены без возможности восстановления.`,
      okLabel: 'Удалить',
      onConfirm: async () => {
        await store.deleteChat(chat.id);
        showToast('Чат удалён');
      },
    });
  }
});

function renderUsage() {
  const stats = store.getStats();
  if (els.usageChats) els.usageChats.textContent = String(stats.chats);
  if (els.usageMessages) els.usageMessages.textContent = String(stats.messages);
  if (els.usageStorage) els.usageStorage.textContent = formatBytes(stats.storageBytes);
  if (els.usageSaved) els.usageSaved.textContent = formatBytes(stats.savedBytes);
}

// ---------------------------------------------------------------------------
// Navigation Views (Chat <-> Usage)
// ---------------------------------------------------------------------------
function syncNavTabs(activeTab = activeView) {
  for (const btn of els.navTabs) {
    const active = btn.dataset.tab === activeTab;
    const wasActive = btn.classList.contains('is-active');
    btn.classList.toggle('is-active', active);
    if (active) {
      btn.setAttribute('aria-current', 'page');
      if (!wasActive) {
        btn.classList.remove('is-entering');
        void btn.offsetWidth;
        btn.classList.add('is-entering');
        window.setTimeout(() => btn.classList.remove('is-entering'), 420);
      }
    } else {
      btn.removeAttribute('aria-current');
      btn.classList.remove('is-entering');
    }
  }
}

function openSettingsSheet() {
  composer.closePopovers();
  syncNavTabs('settings');
  settings.setOpen(true);
}

function switchTab(tab) {
  if (!['chat', 'usage', 'settings'].includes(tab)) return;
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
    syncNavTabs(tab);
    if (tab === 'usage') renderUsage();
    return;
  }
  activeView = tab;
  els.app.dataset.view = tab;
  haptic(6);
  composer.closePopovers();
  stopSpeaking();

  const isChat = tab === 'chat';
  const isUsage = tab === 'usage';
  els.chatView.hidden = !isChat;
  els.chatView.classList.toggle('is-active', isChat);
  els.usageView.hidden = !isUsage;
  els.usageView.classList.toggle('is-active', isUsage);
  if (!isChat && chatSearch?.isOpen()) chatSearch.setOpen(false);

  syncNavTabs(tab);
  syncHeaderAndHero();
  if (isUsage) renderUsage();
}

// ---------------------------------------------------------------------------
// Send Message & UI Demo Stream
// ---------------------------------------------------------------------------
function stopActiveStream(fromNavigation = false) {
  streamAbortedByNav = fromNavigation;
  if (streamTimer) {
    clearInterval(streamTimer);
    streamTimer = null;
  }
  if (stopStreamResolve) {
    const r = stopStreamResolve;
    stopStreamResolve = null;
    r(true);
  }
  composer.setStreaming(false);
}

async function runDemoReply() {
  stopActiveStream(true);
  streamAbortedByNav = false;
  switchTab('chat');
  const chat = await store.ensureActiveChat('Демо интерфейса Yamix');

  const startedAt = performance.now();
  const msg = {
    id: uid('msg'),
    role: 'assistant',
    kind: 'rich',
    isDemo: true,
    modelLabel: 'Yamix',
    thinking: DEMO_RESPONSE.thinking,
    tools: DEMO_RESPONSE.tools,
    text: '',
    tokens: 0,
    durationMs: 0,
    ts: Date.now(),
  };

  composer.setStreaming(true);
  const handle = await thread.appendStreamingMessage(msg);
  const full = DEMO_RESPONSE.text;
  let cursor = 0;

  const aborted = await new Promise((resolve) => {
    stopStreamResolve = resolve;
    streamTimer = setInterval(() => {
      cursor = Math.min(full.length, cursor + 16);
      handle.update(full.slice(0, cursor));
      if (cursor >= full.length) {
        clearInterval(streamTimer);
        streamTimer = null;
        stopStreamResolve = null;
        resolve(false);
      }
    }, 28);
  });

  composer.setStreaming(false);
  if (streamAbortedByNav) {
    streamAbortedByNav = false;
    return;
  }
  msg.text = aborted ? `${full.slice(0, cursor)}\n\n*(остановлено)*` : full;
  msg.tokens = estimateTokens(msg.text);
  msg.durationMs = Math.round(performance.now() - startedAt);
  if (store.getChat(chat.id)) await store.addMessage(chat.id, msg);
  if (store.getActiveChatId() === chat.id) {
    handle.finish(msg);
    chatSearch.refresh();
  }
  syncHeaderAndHero();
}

async function handleSend({ text, attachments }) {
  if (text.trim().toLowerCase() === '/demo' && !attachments.length) {
    await runDemoReply();
    return;
  }

  haptic(10);
  const chat = await store.ensureActiveChat(text || attachments[0]?.name || 'Новый чат');
  const prefs = store.getPrefs();

  let savedBytes = 0;
  let mediaTokens = 0;
  const storedAttachments = [];

  for (const att of attachments) {
    const blobId = att.blob ? uid('blob') : null;
    if (blobId) await store.putBlob(blobId, att.blob);
    savedBytes += Math.max(0, (att.originalSize || 0) - (att.size || 0));
    mediaTokens += att.kind === 'image' ? 260 : att.textSnippet ? Math.min(2500, estimateTokens(att.textSnippet)) : 80;
    storedAttachments.push({
      id: att.id,
      kind: att.kind,
      blobId,
      name: att.name,
      mimeType: att.mimeType,
      size: att.size,
      originalSize: att.originalSize,
      width: att.width,
      height: att.height,
      compressed: att.compressed,
      textSnippet: att.textSnippet,
      truncated: att.truncated,
    });
  }

  const userMsg = {
    id: uid('msg'),
    role: 'user',
    text,
    tokens: estimateTokens(text) + mediaTokens,
    attachments: storedAttachments,
    ts: Date.now(),
  };

  await store.addMessage(chat.id, userMsg);

  const activeTools = [];
  if (prefs.tools.search) activeTools.push('Веб-поиск');
  if (prefs.tools.think) activeTools.push('Глубокий анализ');

  const previewMsg = {
    id: uid('msg'),
    role: 'assistant',
    kind: 'preview',
    tokens: 0,
    ts: Date.now(),
    meta: {
      tools: activeTools,
      estTokens: userMsg.tokens,
      savedBytes,
    },
  };

  await store.addMessage(chat.id, previewMsg);
  await thread.renderChat(store.getChat());
  chatSearch.refresh();
  thread.scrollToBottom(true);
  syncHeaderAndHero();
}

async function startNewChat() {
  stopActiveStream(true);
  stopSpeaking();
  chatSearch.reset();
  store.setActiveChat(null);
  composer.clearAttachments(true);
  composer.setValue('');
  await thread.renderChat(null);
  setGreeting(pickGreeting(true), true);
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
  onClose: () => syncNavTabs(activeView),
  onAfterClear: () => startNewChat(),
  onAfterImport: async () => {
    sidebar.render();
    const chats = store.getChats();
    if (chats[0]) {
      store.setActiveChat(chats[0].id);
      await thread.renderChat(chats[0]);
      chatSearch.reset();
      syncHeaderAndHero();
    }
  },
});

const thread = createThread({
  store,
  lightbox,
  onEditUser: (text) => {
    composer.setValue(text, true);
    showToast('Текст возвращён в поле ввода');
  },
  onRequestDemo: () => runDemoReply(),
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
  onSelectChat: async (chatId) => {
    stopActiveStream(true);
    chatSearch.reset();
    store.setActiveChat(chatId);
    switchTab('chat');
    await thread.renderChat(store.getChat(chatId));
    syncHeaderAndHero();
  },
  onNewChat: () => startNewChat(),
});

const composer = createComposer({
  store,
  lightbox,
  onSend: handleSend,
  onStop: () => stopActiveStream(),
  onStartVoice: () => {
    if (activeView !== 'chat') switchTab('chat');
    voice.start('inline');
  },
  onOpenDemo: () => runDemoReply(),
});

// ---------------------------------------------------------------------------
// Voice Dictation Wiring (plain dictation into the composer)
// ---------------------------------------------------------------------------
function updateTranscriptViews({ fullText }) {
  // Classic dictation: recognized speech lands directly in the input field,
  // so the user can watch, edit and send the text as usual.
  if (composer.isRecording()) {
    composer.setValue(fullText || '', false);
  }
}

const voice = createVoiceController({
  initialLangIdx: store.getPrefs().voiceLang,
  getInitialDraft: () => composer.getValue(),
  onLangChange: (idx) => store.updatePrefs({ voiceLang: idx }),
  onTranscript: updateTranscriptViews,
  onDone({ action, fullText }) {
    if (action === 'cancel') {
      composer.setValue(fullText);
      return;
    }
    composer.setValue(fullText);
    if (action === 'send' && fullText.trim()) {
      composer.sendNow();
    } else if (action === 'insert' && fullText.trim()) {
      composer.focus();
    }
  },
  onAudioClip({ blob, mimeType, durationSec, autoSend }) {
    composer.addAudioClip(blob, mimeType, durationSec, autoSend);
  },
  onHint: (text) => composer.setHint(text),
  onToast: (t) => showToast(t),
  onStateChange({ active, mode, paused, isSpeaking, isFallback, elapsedSec, langLabel, message }) {
    const formattedTime = voice.formatDuration(elapsedSec);
    els.voiceLangBtn.textContent = langLabel;
    els.voiceTimer.textContent = formattedTime;

    const inlineOn = active && mode === 'inline';
    composer.setRecording(inlineOn);
    els.voiceBar.hidden = !inlineOn;

    const stateLabel = paused
      ? 'Пауза'
      : isFallback
      ? 'Аудиоклип'
      : isSpeaking
      ? 'Говорите…'
      : message || 'Слушаю…';

    if (els.voiceStatusText) els.voiceStatusText.textContent = stateLabel;
    if (els.voiceStatusDot) {
      els.voiceStatusDot.classList.toggle('is-speaking', active && !paused && isSpeaking);
      els.voiceStatusDot.classList.toggle('is-paused', active && paused);
    }
    els.voicePauseBtn.classList.toggle('is-paused', paused);
    els.voicePauseBtn.setAttribute('aria-label', paused ? 'Продолжить' : 'Пауза');
  },
});

// Dictation bar actions
els.voiceCancelBtn.addEventListener('click', () => voice.stop({ action: 'cancel' }));
els.voicePauseBtn.addEventListener('click', () => voice.togglePause());
els.voiceLangBtn.addEventListener('click', () => voice.cycleLang());
els.voiceDoneBtn.addEventListener('click', () => voice.stop({ action: 'insert' }));

// ---------------------------------------------------------------------------
// Global UI Events & Mobile Viewport Sync
// ---------------------------------------------------------------------------
// The time-aware greeting is informational; tapping it does not change it.

for (const tab of els.navTabs) {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
}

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
  showToast('Нет сети — чаты сохраняются локально');
});
window.addEventListener('online', () => {
  showToast('Соединение восстановлено');
});

document.addEventListener('visibilitychange', handleGreetingVisibility);
window.addEventListener('pagehide', persistVisit);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (lightbox.isOpen()) lightbox.close();
    else if (voice.isActive()) voice.stop({ action: 'cancel' });
    else if (settings.isOpen()) settings.setOpen(false);
    else if (chatSearch.isOpen()) chatSearch.setOpen(false);
    else if (composer.hasOpenPopover()) composer.closePopovers();
    else if (sidebar.isOpen()) sidebar.setOpen(false);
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
    const curName = (store.getPrefs().displayName || '').trim();
    if (curName !== lastDisplayName) {
      lastDisplayName = curName;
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
const SW_RELOAD_KEY = 'yamix_sw_reload_v1';

async function fetchSwSignature() {
  const res = await fetch('/sw.js', { cache: 'no-store' });
  if (!res.ok) return null;
  const text = await res.text();
  const m = text.match(/CACHE_NAME\s*=\s*'([^']+)'/);
  return m ? m[1] : null;
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  const hadController = Boolean(navigator.serviceWorker.controller);

  const bootSw = () => {
    // If we just reloaded because of a new SW version, wipe the marker.
    sessionStorage.removeItem(SW_RELOAD_KEY);

    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  };
  if (document.readyState === 'complete') bootSw();
  else window.addEventListener('load', bootSw, { once: true });

  // A new SW took control while an old one was serving this page:
  // reload once so HTML/CSS/JS come from the same version.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || sessionStorage.getItem(SW_RELOAD_KEY)) return;
    sessionStorage.setItem(SW_RELOAD_KEY, '1');
    window.location.reload();
  });

  // The SW tells us when a fresh version activated.
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type !== 'yamix:sw-activated') return;
    if (!data.cache || data.cache === window.__YAMIX_UI__) return;
    if (sessionStorage.getItem(SW_RELOAD_KEY)) return;
    sessionStorage.setItem(SW_RELOAD_KEY, '1');
    window.location.reload();
  });

  // Returning to the app (mobile bfcache / tab switch): compare the running
  // build marker with the live sw.js. If a new deploy landed, reload once.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    if (sessionStorage.getItem(SW_RELOAD_KEY)) return;
    try {
      const live = await fetchSwSignature();
      if (live && window.__YAMIX_UI__ && live !== window.__YAMIX_UI__) {
        sessionStorage.setItem(SW_RELOAD_KEY, '1');
        window.location.reload();
      }
    } catch {
      // network hiccup — ignore
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
updateViewportHeight();
lastDisplayName = (store.getPrefs().displayName || '').trim();
applyTheme();
setGreeting(pickGreeting(false), false);
store.init().then(() => {
  syncHeaderAndHero();
  renderUsage();
  sidebar.render();
});
