import { createVoiceController } from './voice.js';

const $ = (sel) => document.querySelector(sel);

const els = {
  app: $('#app'),
  menuBtn: $('#menuBtn'),
  closeDrawerBtn: $('#closeDrawerBtn'),
  drawerBackdrop: $('#drawerBackdrop'),
  sidebar: $('#sidebar'),
  newChatBtn: $('#newChatBtn'),
  topbarLabel: $('#topbarLabel'),

  chatView: $('#chatView'),
  terminalView: $('#terminalView'),
  hero: $('#hero'),
  greetingText: $('#greetingText'),
  thread: $('#thread'),

  dock: $('#dock'),
  composer: $('#composer'),
  promptInput: $('#promptInput'),
  attachments: $('#attachments'),
  composerHint: $('#composerHint'),

  addBtn: $('#addBtn'),
  modelBtn: $('#modelBtn'),
  modelChipName: $('#modelChipName'),
  modelChipTier: $('#modelChipTier'),
  micBtn: $('#micBtn'),
  primaryBtn: $('#primaryBtn'),

  popoverBackdrop: $('#popoverBackdrop'),
  attachMenu: $('#attachMenu'),
  moreMenu: $('#moreMenu'),
  modelMenu: $('#modelMenu'),

  cameraInput: $('#cameraInput'),
  photoInput: $('#photoInput'),
  fileInput: $('#fileInput'),

  voiceBar: $('#voiceBar'),
  voiceWave: $('#voiceWave'),
  voiceTimer: $('#voiceTimer'),
  voiceLangBtn: $('#voiceLangBtn'),
  voiceCancelBtn: $('#voiceCancelBtn'),
  voiceDoneBtn: $('#voiceDoneBtn'),

  voiceStage: $('#voiceStage'),
  voiceOrb: $('#voiceOrb'),
  voiceStageWave: $('#voiceStageWave'),
  voiceStageState: $('#voiceStageState'),
  voiceStageLangBtn: $('#voiceStageLangBtn'),
  voiceStageTranscript: $('#voiceStageTranscript'),
  voiceStagePauseBtn: $('#voiceStagePauseBtn'),
  voiceStageInsertBtn: $('#voiceStageInsertBtn'),
  voiceStageCloseBtn: $('#voiceStageCloseBtn'),

  terminalOutput: $('#terminalOutput'),
  terminalForm: $('#terminalForm'),
  terminalInput: $('#terminalInput'),

  toast: $('#toast'),
  navTabs: Array.from(document.querySelectorAll('.nav-tab')),
  modelOptions: Array.from(document.querySelectorAll('.model-option')),
  toolToggles: Array.from(document.querySelectorAll('.menu-toggle')),
};

// State
const state = {
  view: 'chat',
  openPopover: null, // 'attach' | 'more' | 'model' | null
  model: loadPref('yamix_model', 'auto'),
  tools: { search: false, think: false },
  attachments: [], // { id, kind: 'image'|'file'|'audio', file, name, size, url }
  lastGreeting: '',
  toastTimer: null,
};

function loadPref(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore private-mode storage errors
  }
}

function haptic(ms = 8) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Dynamic greetings (time of day + varied conversational pool)
// ---------------------------------------------------------------------------
function getGreetingPool() {
  const hour = new Date().getHours();
  let timeGreeting = 'Добрый день';
  if (hour >= 5 && hour < 12) timeGreeting = 'Доброе утро';
  else if (hour >= 12 && hour < 18) timeGreeting = 'Добрый день';
  else if (hour >= 18 && hour < 23) timeGreeting = 'Добрый вечер';
  else timeGreeting = 'Доброй ночи';

  return [
    timeGreeting,
    timeGreeting, // slightly higher chance to match time of day on load
    'С возвращением',
    'Здравствуйте, чем могу помочь?',
    'Чем я могу быть полезен?',
    'Давайте начнём общение!',
    'Что разберём сегодня?',
    'С чего начнём?',
    'Идея, вопрос или задача?',
    'Готов к работе — пишите',
  ];
}

function pickGreeting(avoidCurrent = false) {
  const pool = getGreetingPool();
  const candidates = avoidCurrent
    ? pool.filter((g) => g !== state.lastGreeting)
    : pool;
  const list = candidates.length ? candidates : pool;
  const picked = list[Math.floor(Math.random() * list.length)];
  state.lastGreeting = picked;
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

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------
function showToast(msg, duration = 2200) {
  clearTimeout(state.toastTimer);
  els.toast.textContent = msg;
  els.toast.hidden = false;
  // restart entrance animation
  els.toast.style.animation = 'none';
  void els.toast.offsetHeight;
  els.toast.style.animation = '';
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

// ---------------------------------------------------------------------------
// Popovers (+ attach menu, Ещё sub-menu, Model selector)
// ---------------------------------------------------------------------------
function closePopovers() {
  state.openPopover = null;
  els.attachMenu.hidden = true;
  els.moreMenu.hidden = true;
  els.modelMenu.hidden = true;
  els.popoverBackdrop.hidden = true;
  els.addBtn.setAttribute('aria-expanded', 'false');
  els.modelBtn.setAttribute('aria-expanded', 'false');
}

function openPopover(name) {
  if (state.openPopover === name) {
    closePopovers();
    return;
  }
  closePopovers();
  haptic(6);
  state.openPopover = name;
  els.popoverBackdrop.hidden = false;
  if (name === 'attach') {
    els.attachMenu.hidden = false;
    els.addBtn.setAttribute('aria-expanded', 'true');
  } else if (name === 'more') {
    els.moreMenu.hidden = false;
    els.addBtn.setAttribute('aria-expanded', 'true');
  } else if (name === 'model') {
    els.modelMenu.hidden = false;
    els.modelBtn.setAttribute('aria-expanded', 'true');
  }
}

// ---------------------------------------------------------------------------
// Drawer (left menu)
// ---------------------------------------------------------------------------
function setDrawer(open) {
  haptic(6);
  els.sidebar.classList.toggle('is-open', open);
  els.sidebar.setAttribute('aria-hidden', String(!open));
  els.menuBtn.setAttribute('aria-expanded', String(open));
  els.drawerBackdrop.hidden = !open;
  if (open) closePopovers();
}

// ---------------------------------------------------------------------------
// Composer sizing & morphing
// ---------------------------------------------------------------------------
function syncComposerState() {
  const hasText = els.promptInput.value.trim().length > 0;
  const hasAttachments = state.attachments.length > 0;
  const isFocused = document.activeElement === els.promptInput;
  const isMultiline = els.promptInput.value.includes('\n') || els.promptInput.scrollHeight > 44;

  const shouldExpand = hasText || hasAttachments || isFocused || isMultiline || state.openPopover === 'model';
  els.composer.dataset.expanded = String(shouldExpand);

  const canSend = hasText || hasAttachments;
  els.primaryBtn.dataset.mode = canSend ? 'send' : 'voice';
  els.primaryBtn.setAttribute('aria-label', canSend ? 'Отправить сообщение' : 'Голосовой режим');
}

function resizeTextarea() {
  const ta = els.promptInput;
  ta.style.height = 'auto';
  const next = Math.min(ta.scrollHeight, 148);
  ta.style.height = `${Math.max(26, next)}px`;
  syncComposerState();
}

// ---------------------------------------------------------------------------
// Model selection
// ---------------------------------------------------------------------------
function applyModel(modelId) {
  state.model = modelId;
  savePref('yamix_model', modelId);
  for (const opt of els.modelOptions) {
    const selected = opt.dataset.model === modelId;
    opt.classList.toggle('is-selected', selected);
    opt.setAttribute('aria-checked', String(selected));
    if (selected) {
      els.modelChipName.textContent = opt.dataset.label || 'Yamix Auto';
      els.modelChipTier.textContent = opt.dataset.tier || '';
    }
  }
}

// ---------------------------------------------------------------------------
// Attachments (Camera, Photo, File, Audio fallback)
// ---------------------------------------------------------------------------
function formatBytes(bytes) {
  if (!bytes) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function addFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  for (const file of files) {
    if (state.attachments.length >= 8) {
      showToast('Максимум 8 вложений на сообщение');
      break;
    }
    const isImage = file.type.startsWith('image/');
    const url = isImage ? URL.createObjectURL(file) : null;
    state.attachments.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: isImage ? 'image' : 'file',
      file,
      name: file.name || (isImage ? 'Изображение' : 'Файл'),
      size: file.size || 0,
      url,
    });
  }
  renderAttachments();
  syncComposerState();
  haptic(8);
}

function addAudioAttachment(blob, mimeType, durationSec) {
  const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
  const url = URL.createObjectURL(blob);
  state.attachments.push({
    id: `aud-${Date.now()}`,
    kind: 'audio',
    file: blob,
    name: `Голос (${voice.formatDuration(durationSec)}).${ext}`,
    size: blob.size,
    url,
  });
  renderAttachments();
  syncComposerState();
  showToast('Аудиозапись прикреплена');
}

function removeAttachment(id) {
  const idx = state.attachments.findIndex((a) => a.id === id);
  if (idx === -1) return;
  const [removed] = state.attachments.splice(idx, 1);
  if (removed.url) URL.revokeObjectURL(removed.url);
  renderAttachments();
  syncComposerState();
}

function clearAttachments(revoke = true) {
  if (revoke) {
    for (const a of state.attachments) {
      if (a.url) URL.revokeObjectURL(a.url);
    }
  }
  state.attachments = [];
  renderAttachments();
  syncComposerState();
}

function renderAttachments() {
  const box = els.attachments;
  box.textContent = '';
  if (!state.attachments.length) {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  for (const item of state.attachments) {
    const chip = document.createElement('div');
    if (item.kind === 'image') {
      chip.className = 'chip chip-img';
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = item.name;
      chip.appendChild(img);
    } else if (item.kind === 'audio') {
      chip.className = 'chip chip-audio';
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = item.url;
      chip.appendChild(audio);
    } else {
      chip.className = 'chip chip-file';
      const meta = document.createElement('div');
      meta.className = 'chip-meta';
      const name = document.createElement('span');
      name.className = 'chip-name';
      name.textContent = item.name;
      const size = document.createElement('span');
      size.className = 'chip-size';
      size.textContent = formatBytes(item.size);
      meta.append(name, size);
      chip.appendChild(meta);
    }

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'chip-remove';
    rm.setAttribute('aria-label', `Удалить ${item.name}`);
    rm.textContent = '×';
    rm.addEventListener('click', () => removeAttachment(item.id));
    chip.appendChild(rm);
    box.appendChild(chip);
  }
}

// ---------------------------------------------------------------------------
// Send message (local design preview — no fake AI replies)
// ---------------------------------------------------------------------------
function sendMessage() {
  const text = els.promptInput.value.trim();
  const items = [...state.attachments];
  if (!text && !items.length) return;

  haptic(10);
  els.hero.hidden = true;
  els.thread.hidden = false;

  const userMsg = document.createElement('div');
  userMsg.className = 'msg msg-user';
  if (items.length) {
    const media = document.createElement('div');
    media.className = 'msg-media';
    for (const item of items) {
      if (item.kind === 'image' && item.url) {
        const img = document.createElement('img');
        img.src = item.url;
        img.alt = item.name;
        media.appendChild(img);
      } else {
        const tag = document.createElement('span');
        tag.className = 'msg-file-tag';
        tag.textContent = `${item.name} · ${formatBytes(item.size)}`;
        media.appendChild(tag);
      }
    }
    userMsg.appendChild(media);
  }
  if (text) {
    const p = document.createElement('div');
    p.textContent = text;
    userMsg.appendChild(p);
  }
  els.thread.appendChild(userMsg);

  // Honest minimal placeholder while backend API isn't connected yet
  const reply = document.createElement('div');
  reply.className = 'msg msg-assistant';
  const head = document.createElement('div');
  head.className = 'msg-assistant-head';
  const logo = document.createElement('img');
  logo.src = '/assets/yamix-logo.webp';
  logo.alt = '';
  const lbl = document.createElement('span');
  lbl.textContent = els.modelChipName.textContent;
  head.append(logo, lbl);

  const body = document.createElement('div');
  body.textContent = 'Дизайн-режим: интерфейс готов, подключение бесплатного ИИ-шлюза (/api/chat) — следующий этап.';
  reply.append(head, body);
  els.thread.appendChild(reply);

  els.promptInput.value = '';
  // Keep preview URLs alive inside the rendered thread bubble
  clearAttachments(false);
  resizeTextarea();
  els.chatView.scrollTop = els.chatView.scrollHeight;
}

function startNewChat() {
  els.thread.textContent = '';
  els.thread.hidden = true;
  els.hero.hidden = false;
  setGreeting(pickGreeting(true), true);
  clearAttachments(true);
  els.promptInput.value = '';
  resizeTextarea();
  switchTab('chat');
  setDrawer(false);
}

// ---------------------------------------------------------------------------
// Views / Bottom Nav Tabs (Chat <-> Terminal)
// ---------------------------------------------------------------------------
function switchTab(tab) {
  if (state.view === tab) return;
  state.view = tab;
  els.app.dataset.view = tab;
  haptic(6);
  closePopovers();

  const isChat = tab === 'chat';
  els.chatView.hidden = !isChat;
  els.chatView.classList.toggle('is-active', isChat);
  els.terminalView.hidden = isChat;
  els.terminalView.classList.toggle('is-active', !isChat);
  els.topbarLabel.textContent = isChat ? 'Yamix' : 'Терминал';

  for (const btn of els.navTabs) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }

  if (!isChat) {
    els.terminalInput.focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------------------
// Minimal interactive Terminal preview
// ---------------------------------------------------------------------------
function appendTermLine(text, cls = '') {
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = text;
  els.terminalOutput.appendChild(line);
  els.terminalOutput.scrollTop = els.terminalOutput.scrollHeight;
}

function initTerminal() {
  appendTermLine('Yamix Shell — предпросмотр будущего терминала', 'term-line-ok');
  appendTermLine('Введите help для списка доступных локальных команд.', 'term-line-muted');
}

function runTermCommand(raw) {
  const cmd = raw.trim();
  if (!cmd) return;
  appendTermLine(`$ ${cmd}`, 'term-line-cmd');
  const key = cmd.toLowerCase();
  if (key === 'clear') {
    els.terminalOutput.textContent = '';
    return;
  }
  if (key === 'help') {
    appendTermLine('Доступно: help, status, model, time, greet, clear');
    return;
  }
  if (key === 'status') {
    appendTermLine('ui: graphite v0.2 | voice: ready | api: pending stage 2', 'term-line-ok');
    return;
  }
  if (key === 'model') {
    appendTermLine(`active mode: ${els.modelChipName.textContent} (${els.modelChipTier.textContent})`);
    return;
  }
  if (key === 'time') {
    appendTermLine(new Date().toLocaleString('ru-RU'));
    return;
  }
  if (key === 'greet') {
    appendTermLine(pickGreeting(false));
    return;
  }
  appendTermLine(`Команда «${cmd}» пока не подключена — полная песочница появится позже.`, 'term-line-muted');
}

// ---------------------------------------------------------------------------
// Voice controller wiring (inline mic + full-screen Voice Stage)
// ---------------------------------------------------------------------------
const voice = createVoiceController({
  getInitialDraft: () => els.promptInput.value,
  onTranscript({ draft, fullText }) {
    els.promptInput.value = fullText;
    resizeTextarea();
    if (voice.getMode() === 'stage') {
      els.voiceStageTranscript.textContent = draft || 'Говорите — я распознаю речь в реальном времени';
    }
  },
  onAudioClip({ blob, mimeType, durationSec }) {
    addAudioAttachment(blob, mimeType, durationSec);
  },
  onHint(text) {
    if (!text) {
      els.composerHint.hidden = true;
      els.composerHint.textContent = '';
    } else {
      els.composerHint.hidden = false;
      els.composerHint.textContent = text;
    }
  },
  onToast: (t) => showToast(t),
  onStateChange({ active, mode, paused, elapsedSec, langLabel, message }) {
    els.voiceLangBtn.textContent = langLabel;
    els.voiceStageLangBtn.textContent = langLabel;
    els.voiceTimer.textContent = voice.formatDuration(elapsedSec);

    const inlineOn = active && mode === 'inline';
    els.composer.dataset.recording = String(inlineOn);
    els.voiceBar.hidden = !inlineOn;
    els.micBtn.classList.toggle('is-active', active);

    const stageOn = active && mode === 'stage';
    els.voiceStage.hidden = !stageOn;
    if (stageOn) {
      els.voiceStageState.textContent = paused ? 'Пауза' : message || 'Слушаю…';
      els.voiceStagePauseBtn.setAttribute('aria-label', paused ? 'Продолжить' : 'Пауза');
      els.voiceStagePauseBtn.classList.toggle('is-paused', paused);
    }
  },
});

voice.setCanvases([els.voiceWave, els.voiceStageWave], els.voiceOrb);

// ---------------------------------------------------------------------------
// Mobile virtual keyboard height tracking (smooth composer positioning)
// ---------------------------------------------------------------------------
function updateViewportHeight() {
  const h = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
}

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', updateViewportHeight);
  window.visualViewport.addEventListener('scroll', updateViewportHeight);
}
window.addEventListener('resize', updateViewportHeight);

// ---------------------------------------------------------------------------
// Event listeners
// ---------------------------------------------------------------------------
els.menuBtn.addEventListener('click', () => setDrawer(!els.sidebar.classList.contains('is-open')));
els.closeDrawerBtn.addEventListener('click', () => setDrawer(false));
els.drawerBackdrop.addEventListener('click', () => setDrawer(false));
els.newChatBtn.addEventListener('click', startNewChat);

els.hero.addEventListener('click', () => {
  haptic(5);
  setGreeting(pickGreeting(true), true);
});

els.addBtn.addEventListener('click', () => openPopover('attach'));
els.modelBtn.addEventListener('click', () => openPopover('model'));
els.popoverBackdrop.addEventListener('click', closePopovers);

// Attach menu actions
els.attachMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'camera') {
    closePopovers();
    els.cameraInput.value = '';
    els.cameraInput.click();
  } else if (action === 'photo') {
    closePopovers();
    els.photoInput.value = '';
    els.photoInput.click();
  } else if (action === 'file') {
    closePopovers();
    els.fileInput.value = '';
    els.fileInput.click();
  } else if (action === 'more') {
    openPopover('more');
  }
});

els.moreMenu.addEventListener('click', (e) => {
  const toggle = e.target.closest('[data-tool]');
  if (toggle) {
    const key = toggle.dataset.tool;
    state.tools[key] = !state.tools[key];
    toggle.setAttribute('aria-checked', String(state.tools[key]));
    haptic(6);
    showToast(
      key === 'search'
        ? state.tools.search ? 'Веб-поиск включён (подключится с API)' : 'Веб-поиск выключен'
        : state.tools.think ? 'Глубокий анализ включён' : 'Глубокий анализ выключен'
    );
    return;
  }
  const act = e.target.closest('[data-action="open-terminal"]');
  if (act) {
    closePopovers();
    switchTab('terminal');
  }
});

// Model selector
els.modelMenu.addEventListener('click', (e) => {
  const opt = e.target.closest('[data-model]');
  if (!opt) return;
  applyModel(opt.dataset.model);
  closePopovers();
  haptic(6);
  showToast(`${opt.dataset.label} · ${opt.dataset.tier}`);
  syncComposerState();
});

// File input handlers
els.cameraInput.addEventListener('change', (e) => addFiles(e.target.files));
els.photoInput.addEventListener('change', (e) => addFiles(e.target.files));
els.fileInput.addEventListener('change', (e) => addFiles(e.target.files));

// Paste images from clipboard
els.promptInput.addEventListener('paste', (e) => {
  const files = Array.from(e.clipboardData?.files || []);
  if (files.length) addFiles(files);
});

// Textarea interactions
els.promptInput.addEventListener('focus', () => {
  closePopovers();
  if (state.view !== 'chat') switchTab('chat');
  syncComposerState();
});
els.promptInput.addEventListener('blur', () => {
  setTimeout(syncComposerState, 80);
});
els.promptInput.addEventListener('input', resizeTextarea);
els.promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

// Mic button -> inline dictation inside composer
els.micBtn.addEventListener('click', () => {
  closePopovers();
  voice.start('inline');
});
els.voiceCancelBtn.addEventListener('click', () => voice.stop({ commit: false }));
els.voiceDoneBtn.addEventListener('click', () => {
  voice.stop({ commit: true });
  els.promptInput.focus();
});
els.voiceLangBtn.addEventListener('click', () => voice.cycleLang());

// Primary white orb: Voice Stage when empty, Send arrow when filled
els.primaryBtn.addEventListener('click', () => {
  closePopovers();
  if (els.primaryBtn.dataset.mode === 'send') {
    sendMessage();
  } else {
    els.voiceStageTranscript.textContent = 'Говорите — я распознаю речь в реальном времени';
    voice.start('stage');
  }
});

// Full-screen Voice Stage controls
els.voiceStagePauseBtn.addEventListener('click', () => voice.togglePause());
els.voiceStageLangBtn.addEventListener('click', () => voice.cycleLang());
els.voiceStageInsertBtn.addEventListener('click', () => {
  voice.stop({ commit: true });
  if (els.promptInput.value.trim()) {
    els.promptInput.focus();
  }
});
els.voiceStageCloseBtn.addEventListener('click', () => voice.stop({ commit: false }));

// Bottom nav tabs
for (const tab of els.navTabs) {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
}

// Terminal form
els.terminalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  runTermCommand(els.terminalInput.value);
  els.terminalInput.value = '';
});

// Escape closes active overlay
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (voice.isActive()) voice.stop({ commit: false });
  else if (state.openPopover) closePopovers();
  else if (els.sidebar.classList.contains('is-open')) setDrawer(false);
});

// Initial boot
updateViewportHeight();
applyModel(state.model);
setGreeting(pickGreeting(false), false);
initTerminal();
syncComposerState();
