// Yamix AI — Thin Orchestrator (UI v1.3, In-Chat Search, Settings Tab, Unified Voice, Zero-Dep PWA)

import { $, uid, estimateTokens, clampText, haptic, showToast } from './utils/dom.js';
import { createStore } from './store.js';
import { createVoiceController, stopSpeaking } from './voice.js';
import { createLightbox } from './ui/lightbox.js';
import { createComposer } from './ui/composer.js';
import { createThread, DEMO_RESPONSE } from './ui/thread.js';
import { createChatSearch } from './ui/search.js';
import { createSidebar } from './ui/sidebar.js';
import { createSettings } from './ui/settings.js';
import { createTerminal } from './ui/terminal.js';

const THEME_COLORS = {
  graphite: '#0b0b0b',
  oled: '#000000',
  light: '#eeede9',
};

const els = {
  app: $('#app'),
  topbarLabel: $('#topbarLabel'),
  topbarStatusBtn: $('#topbarStatusBtn'),
  statusDot: $('#topbarStatusDot'),
  newChatTopBtn: $('#newChatTopBtn'),
  chatView: $('#chatView'),
  terminalView: $('#terminalView'),
  hero: $('#hero'),
  heroLogo: $('#heroLogo'),
  heroAgentHint: $('#heroAgentHint'),
  greetingText: $('#greetingText'),
  themeMeta: document.querySelector('meta[name="theme-color"]'),
  schemeMeta: document.querySelector('meta[name="color-scheme"]'),
  navTabs: Array.from(document.querySelectorAll('.nav-tab')),

  // Inline ChatGPT+ Voice Dictation Card
  voiceBar: $('#voiceBar'),
  voiceStatusDot: $('#voiceStatusDot'),
  voiceStatusText: $('#voiceStatusText'),
  voiceTimer: $('#voiceTimer'),
  voiceLangBtn: $('#voiceLangBtn'),
  voiceExpandBtn: $('#voiceExpandBtn'),
  voiceTranscript: $('#voiceTranscript'),
  voiceFinalText: $('#voiceFinalText'),
  voiceInterimText: $('#voiceInterimText'),
  voiceWave: $('#voiceWave'),
  voiceCancelBtn: $('#voiceCancelBtn'),
  voicePauseBtn: $('#voicePauseBtn'),
  voiceDoneBtn: $('#voiceDoneBtn'),
  voiceSendBtn: $('#voiceSendBtn'),

  // Full-Screen Live Voice Stage
  voiceStage: $('#voiceStage'),
  voiceOrb: $('#voiceOrb'),
  voiceStageLogo: $('#voiceStageLogo'),
  voiceStageWave: $('#voiceStageWave'),
  voiceStageDot: $('#voiceStageDot'),
  voiceStageState: $('#voiceStageState'),
  voiceStageTimer: $('#voiceStageTimer'),
  voiceStageLangBtn: $('#voiceStageLangBtn'),
  voiceStageMinimizeBtn: $('#voiceStageMinimizeBtn'),
  voiceStageTranscript: $('#voiceStageTranscript'),
  voiceStageFinal: $('#voiceStageFinal'),
  voiceStageInterim: $('#voiceStageInterim'),
  voiceStagePauseBtn: $('#voiceStagePauseBtn'),
  voiceStageInsertBtn: $('#voiceStageInsertBtn'),
  voiceStageSendBtn: $('#voiceStageSendBtn'),
  voiceStageCloseBtn: $('#voiceStageCloseBtn'),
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
// Theme Management (Graphite / OLED / Light)
// ---------------------------------------------------------------------------
function applyTheme(theme = store.getPrefs().theme) {
  const clean = THEME_COLORS[theme] ? theme : 'graphite';
  document.documentElement.dataset.theme = clean;
  if (els.themeMeta) els.themeMeta.setAttribute('content', THEME_COLORS[clean]);
  if (els.schemeMeta) els.schemeMeta.setAttribute('content', clean === 'light' ? 'light' : 'dark');
  const logoSrc = clean === 'light' ? '/assets/yamix-logo-dark.webp' : '/assets/yamix-logo.webp';
  if (els.heroLogo) els.heroLogo.src = logoSrc;
  if (els.voiceStageLogo) els.voiceStageLogo.src = logoSrc;
  sidebar?.updateLogo();
  thread?.updateLogos();
}

function cycleTheme() {
  const order = ['graphite', 'oled', 'light'];
  const cur = store.getPrefs().theme;
  const next = order[(order.indexOf(cur) + 1) % order.length];
  store.updatePrefs({ theme: next });
  applyTheme(next);
  const names = { graphite: 'Тема: Графит', oled: 'Тема: OLED', light: 'Тема: Светлая' };
  showToast(names[next]);
}

// ---------------------------------------------------------------------------
// Dynamic Greetings
// ---------------------------------------------------------------------------
function getGreetingPool() {
  const hour = new Date().getHours();
  let timeBase = 'Добрый день';
  if (hour >= 5 && hour < 12) timeBase = 'Доброе утро';
  else if (hour >= 12 && hour < 18) timeBase = 'Добрый день';
  else if (hour >= 18 && hour < 23) timeBase = 'Добрый вечер';
  else timeBase = 'Доброй ночи';

  const name = (store.getPrefs().displayName || '').trim();
  const timeGreeting = name ? `${timeBase}, ${name}` : timeBase;

  return [
    timeGreeting,
    timeGreeting,
    name ? `С возвращением, ${name}` : 'С возвращением',
    name ? `Здравствуйте, ${name}` : 'Здравствуйте, чем могу помочь?',
    'Чем я могу быть полезен?',
    'Что разберём сегодня?',
    'С чего начнём?',
    'Идея, вопрос или задача?',
    'Готов к работе — пишите',
  ];
}

function pickGreeting(avoidCurrent = false) {
  const pool = getGreetingPool();
  const candidates = avoidCurrent ? pool.filter((g) => g !== lastGreeting) : pool;
  const list = candidates.length ? candidates : pool;
  const picked = list[Math.floor(Math.random() * list.length)];
  lastGreeting = picked;
  return picked;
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
  const offline = !navigator.onLine;

  if (activeView === 'terminal') {
    els.topbarLabel.textContent = 'Терминал';
    if (els.topbarStatusBtn) els.topbarStatusBtn.hidden = false;
  } else if (hasThread) {
    els.topbarLabel.textContent = clampText(chat.title || 'Yamix', 24);
    if (els.topbarStatusBtn) els.topbarStatusBtn.hidden = false;
  } else if (offline) {
    els.topbarLabel.textContent = 'Офлайн';
    if (els.topbarStatusBtn) els.topbarStatusBtn.hidden = false;
  } else {
    els.topbarLabel.textContent = 'Yamix';
    if (els.topbarStatusBtn) els.topbarStatusBtn.hidden = true;
  }
  if (els.newChatTopBtn) {
    els.newChatTopBtn.hidden = activeView !== 'chat' || !hasThread;
  }

  const agent = store.getAgent();
  if (els.heroAgentHint) {
    if (agent.id !== 'default') {
      els.heroAgentHint.hidden = false;
      els.heroAgentHint.textContent = `Режим: ${agent.badge} ×`;
    } else {
      els.heroAgentHint.hidden = true;
    }
  }
}

function syncOnlineDot() {
  if (!els.statusDot) return;
  const online = navigator.onLine;
  els.statusDot.classList.toggle('is-offline', !online);
  els.topbarStatusBtn?.setAttribute('title', online ? 'Онлайн · Настройки' : 'Офлайн · Настройки');
  syncHeaderAndHero();
}

// ---------------------------------------------------------------------------
// Navigation Views (Chat <-> Terminal)
// ---------------------------------------------------------------------------
function syncNavTabs(activeTab = activeView) {
  for (const btn of els.navTabs) {
    const active = btn.dataset.tab === activeTab;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
}

function openSettingsSheet() {
  composer.closePopovers();
  syncNavTabs('settings');
  settings.setOpen(true);
}

function switchTab(tab) {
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
    return;
  }
  activeView = tab;
  els.app.dataset.view = tab;
  haptic(6);
  composer.closePopovers();
  stopSpeaking();

  const isChat = tab === 'chat';
  els.chatView.hidden = !isChat;
  els.chatView.classList.toggle('is-active', isChat);
  els.terminalView.hidden = isChat;
  els.terminalView.classList.toggle('is-active', !isChat);
  if (!isChat && chatSearch?.isOpen()) chatSearch.setOpen(false);

  syncNavTabs(tab);
  syncHeaderAndHero();
  if (!isChat) terminal.focus();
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
  const agent = store.getAgent();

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
      agent: agent.label,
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
  onThemeChange: (t) => applyTheme(t),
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
  onOpenSettings: () => openSettingsSheet(),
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
  onOpenSettings: () => openSettingsSheet(),
  onToggleTheme: () => cycleTheme(),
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
  onStartVoiceStage: () => {
    if (activeView !== 'chat') switchTab('chat');
    voice.start('stage');
  },
  onOpenTerminal: () => switchTab('terminal'),
  onOpenDemo: () => runDemoReply(),
  onOpenAgents: () => sidebar.setOpen(true),
});

const terminal = createTerminal({
  store,
  onThemeChange: (t) => applyTheme(t),
  onRunDemo: () => runDemoReply(),
  pickGreeting: () => pickGreeting(false),
});

// ---------------------------------------------------------------------------
// Next-Gen Voice Controller Wiring (Inline Timeline + Full-Screen Stage)
// ---------------------------------------------------------------------------
function updateTranscriptViews({ finalPart, interimPart }) {
  const hasAny = Boolean(finalPart || interimPart);

  // Inline live ribbon inside composer
  if (els.voiceTranscript) {
    els.voiceTranscript.hidden = !hasAny;
    els.voiceFinalText.textContent = finalPart;
    els.voiceInterimText.textContent = finalPart && interimPart ? ` ${interimPart}` : interimPart;
    els.voiceTranscript.scrollTop = els.voiceTranscript.scrollHeight;
  }

  // Full-screen Voice Stage transcript
  if (els.voiceStageFinal && els.voiceStageInterim) {
    if (hasAny) {
      els.voiceStageFinal.textContent = finalPart;
      els.voiceStageInterim.textContent = finalPart && interimPart ? ` ${interimPart}` : interimPart;
      els.voiceStageTranscript.classList.remove('is-placeholder');
    } else {
      els.voiceStageFinal.textContent = '';
      els.voiceStageInterim.textContent = 'Говорите — слова появятся мгновенно';
      els.voiceStageTranscript.classList.add('is-placeholder');
    }
    els.voiceStageTranscript.scrollTop = els.voiceStageTranscript.scrollHeight;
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
    els.voiceStageLangBtn.textContent = langLabel;
    els.voiceTimer.textContent = formattedTime;
    if (els.voiceStageTimer) els.voiceStageTimer.textContent = formattedTime;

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

    const stageOn = active && mode === 'stage';
    els.voiceStage.hidden = !stageOn;
    if (stageOn) {
      els.voiceStageState.textContent = stateLabel;
      els.voiceStageDot?.classList.toggle('is-speaking', !paused && isSpeaking);
      els.voiceStageDot?.classList.toggle('is-paused', paused);
      els.voiceStagePauseBtn.setAttribute('aria-label', paused ? 'Продолжить' : 'Пауза');
      els.voiceStagePauseBtn.classList.toggle('is-paused', paused);
    }
  },
});

voice.setVisualTargets({
  inline: els.voiceWave,
  stage: els.voiceStageWave,
  orb: els.voiceOrb,
});

// Inline dictation bar actions
els.voiceCancelBtn.addEventListener('click', () => voice.stop({ action: 'cancel' }));
els.voicePauseBtn.addEventListener('click', () => voice.togglePause());
els.voiceLangBtn.addEventListener('click', () => voice.cycleLang());
els.voiceExpandBtn.addEventListener('click', () => voice.setMode('stage'));
els.voiceDoneBtn.addEventListener('click', () => voice.stop({ action: 'insert' }));
els.voiceSendBtn.addEventListener('click', () => voice.stop({ action: 'send' }));

// Full-screen Voice Stage actions
els.voiceStageMinimizeBtn.addEventListener('click', () => voice.setMode('inline'));
els.voiceStagePauseBtn.addEventListener('click', () => voice.togglePause());
els.voiceStageLangBtn.addEventListener('click', () => voice.cycleLang());
els.voiceStageInsertBtn.addEventListener('click', () => voice.stop({ action: 'insert' }));
els.voiceStageSendBtn.addEventListener('click', () => voice.stop({ action: 'send' }));
els.voiceStageCloseBtn.addEventListener('click', () => voice.stop({ action: 'cancel' }));

// ---------------------------------------------------------------------------
// Global UI Events & Mobile Viewport Sync
// ---------------------------------------------------------------------------
els.topbarStatusBtn?.addEventListener('click', () => openSettingsSheet());
els.newChatTopBtn?.addEventListener('click', () => {
  haptic(6);
  startNewChat();
});

els.hero.addEventListener('click', (e) => {
  if (e.target.closest('#heroAgentHint')) {
    haptic(5);
    store.updatePrefs({ agent: 'default' });
    showToast('Режим: Общий');
    return;
  }
  haptic(5);
  setGreeting(pickGreeting(true), true);
});

for (const tab of els.navTabs) {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
}

function updateViewportHeight() {
  const h = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', updateViewportHeight);
  window.visualViewport.addEventListener('scroll', updateViewportHeight);
}
window.addEventListener('resize', updateViewportHeight);

window.addEventListener('online', () => {
  syncOnlineDot();
  showToast('Соединение восстановлено');
});
window.addEventListener('offline', () => {
  syncOnlineDot();
  showToast('Офлайн-режим: локальные чаты доступны');
});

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
        setGreeting(getGreetingPool()[0], false);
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
  }
});

// ---------------------------------------------------------------------------
// Offline-first Service Worker registration
// ---------------------------------------------------------------------------
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
updateViewportHeight();
lastDisplayName = (store.getPrefs().displayName || '').trim();
applyTheme();
syncOnlineDot();
setGreeting(pickGreeting(false), false);
store.init().then(() => {
  syncHeaderAndHero();
  sidebar.render();
});
