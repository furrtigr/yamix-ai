// Yamix AI — Local-first State + IndexedDB persistence (chats, attachments, settings)
// Zero-cost, instant offline boot, private by default.

import { uid, clampText, setHapticsEnabled } from './utils/dom.js';
import { DEFAULT_PERSONALITY, normalizePersonality } from './utils/personality.js';
import { normalizeLang } from './utils/i18n.js';

const DB_NAME = 'yamix_ai_db';
const DB_VERSION = 1;
const STORE_CHATS = 'chats';
const STORE_BLOBS = 'blobs';
const PREFS_KEY = 'yamix_prefs_v1';
const DRAFTS_KEY = 'yamix_drafts_v1';
const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // drafts live 30 days
const DRAFT_MAX_CHARS = 8000; // mirrors the gateway per-message cap

const TITLE_FILLERS = new Set([
  'привет', 'здравствуй', 'здравствуйте', 'слушай', 'скажи', 'подскажи', 'помоги',
  'пожалуйста', 'можешь', 'расскажи', 'напиши', 'сделай', 'объясни', 'дай', 'нужно',
  'хочу', 'мне', 'я', 'как', 'что', 'hi', 'hello', 'hey', 'please', 'can', 'could',
  'you', 'tell', 'me', 'help', 'write', 'make', 'explain',
]);

export function buildSmartTitle(raw) {
  let clean = String(raw || '')
    .replace(/```[\s\S]*?```/g, ' code ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[`*_~#>]+/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'New chat';

  // Take first sentence/clause when concise
  const firstClause = clean.split(/(?<=[.!?])\s+|\n/)[0] || clean;
  const words = firstClause.replace(/[«»"'.,!?;:()[\]{}]/g, ' ').trim().split(/\s+/).filter(Boolean);
  let start = 0;
  while (start < words.length - 2 && TITLE_FILLERS.has(words[start].toLowerCase())) {
    start++;
  }
  const picked = words.slice(start, start + 5);
  let title = (picked.length ? picked : words.slice(0, 5)).join(' ').trim();
  if (!title) return clampText(clean, 36);
  title = title.charAt(0).toUpperCase() + title.slice(1);
  return clampText(title, 38);
}

const DEFAULT_PREFS = {
  theme: 'graphite',
  lang: 'ru',
  haptics: true,
  compressImages: true,
  autoScroll: true,
  enterToSend: false,
  selectedModel: 'auto',
  displayName: '',
  about: '',
  voiceLang: 0,
  personality: { ...DEFAULT_PERSONALITY },
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return structuredClone(DEFAULT_PREFS);
    }
    const parsed = JSON.parse(raw);
    const merged = {
      ...DEFAULT_PREFS,
      ...parsed,
      lang: normalizeLang(parsed?.lang),
      enterToSend: Boolean(parsed?.enterToSend),
      displayName: typeof parsed?.displayName === 'string' ? parsed.displayName.slice(0, 20) : '',
      about: typeof parsed?.about === 'string' ? parsed.about.slice(0, 500) : '',
      personality: normalizePersonality(parsed?.personality),
    };
    // Legacy cleanup: unused model-tool toggles, agent modes, and removed global memory tab.
    delete merged.tools;
    delete merged.agent;
    delete merged.memory;
    return merged;
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}

function persistPrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota / private mode
  }
}

// --- Drafts (composer text per chat, survives reloads) ---------------------
function loadDrafts() {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function persistDrafts(drafts) {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
    return true;
  } catch {
    return false; // quota / private mode — draft stays in memory for this session
  }
}

function pruneDrafts(drafts) {
  const now = Date.now();
  let removed = 0;
  for (const [key, entry] of Object.entries(drafts)) {
    const stale = !entry || typeof entry.text !== 'string' || now - (entry.ts || 0) > DRAFT_MAX_AGE_MS;
    if (stale) {
      delete drafts[key];
      removed++;
    }
  }
  return removed;
}

function openDB() {
  return new Promise((resolve) => {
    if (!window.indexedDB) {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CHATS)) {
          db.createObjectStore(STORE_CHATS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbOp(db, storeName, mode, fn) {
  if (!db) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      tx.oncomplete = () => resolve(req?.result ?? true);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function createStore() {
  let db = null;
  const prefs = loadPrefs();
  persistPrefs(prefs); // normalise + strip legacy keys after migrations
  setHapticsEnabled(prefs.haptics);
  const drafts = loadDrafts();
  pruneDrafts(drafts);
  persistDrafts(drafts);

  /** @type {Array<any>} */
  let chats = [];
  let activeChatId = null;
  let storageReady = false;
  const listeners = new Set();
  const blobUrlCache = new Map(); // blobId -> objectURL

  function emit(reason = 'change') {
    for (const fn of listeners) fn(reason);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  async function init() {
    db = await openDB();
    if (db) {
      const all = await idbOp(db, STORE_CHATS, 'readonly', (s) => s.getAll());
      if (Array.isArray(all)) {
        // Reliable storage: skip corrupted records instead of crashing boot.
        chats = all
          .filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      }
      storageReady = true;
    }
    // Best-effort: ask the browser not to evict our data under storage pressure.
    requestPersistence().then((ok) => {
      persisted = Boolean(ok);
      emit('quota');
    });
    emit('init');
  }

  // --- Drafts ---------------------------------------------------------------
  function saveDraft(chatId, text) {
    const key = chatId || '__global__';
    const clean = String(text || '').slice(0, DRAFT_MAX_CHARS);
    try {
      if (!clean.trim()) delete drafts[key];
      else drafts[key] = { text: clean, ts: Date.now() };
      pruneDrafts(drafts);
      persistDrafts(drafts);
    } catch {
      // memory-only fallback
    }
  }

  function loadDraft(chatId) {
    const key = chatId || '__global__';
    const entry = drafts[key];
    return entry && typeof entry.text === 'string' ? entry.text : '';
  }

  function clearDraft(chatId) {
    saveDraft(chatId, '');
  }

  // --- Storage quota (navigator.storage) -----------------------------------
  let persisted = false;
  let quotaCache = null;

  async function requestPersistence() {
    try {
      if (!navigator.storage) return false;
      if (navigator.storage.persisted && (await navigator.storage.persisted())) return true;
      if (!navigator.storage.persist) return false;
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }

  async function getQuota() {
    try {
      if (!navigator.storage?.estimate) return quotaCache;
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      let isPersisted = persisted;
      try {
        if (navigator.storage.persisted) isPersisted = await navigator.storage.persisted();
      } catch {
        // keep last known flag
      }
      persisted = isPersisted;
      quotaCache = {
        usage,
        quota,
        percent: quota > 0 ? Math.min(100, Math.round((usage / quota) * 100)) : 0,
        persisted: isPersisted,
      };
      return quotaCache;
    } catch {
      return quotaCache;
    }
  }

  function isPersisted() {
    return persisted;
  }

  function getPrefs() {
    return prefs;
  }

  function updatePrefs(patch) {
    Object.assign(prefs, patch);
    if ('haptics' in patch) setHapticsEnabled(prefs.haptics);
    persistPrefs(prefs);
    emit('prefs');
  }

  function getChats() {
    return [...chats].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  function getChat(id = activeChatId) {
    if (!id) return null;
    return chats.find((c) => c.id === id) || null;
  }

  function getActiveChatId() {
    return activeChatId;
  }

  function setActiveChat(id) {
    activeChatId = id;
    emit('activeChat');
  }

  async function saveChat(chat) {
    await idbOp(db, STORE_CHATS, 'readwrite', (s) => s.put(chat));
  }

  async function ensureActiveChat(seedTitle = 'Новый чат') {
    let chat = getChat(activeChatId);
    if (chat) return chat;
    const now = Date.now();
    chat = {
      id: uid('chat'),
      title: clampText(seedTitle, 48) || 'Новый чат',
      pinned: false,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    chats.unshift(chat);
    activeChatId = chat.id;
    await saveChat(chat);
    emit('chats');
    return chat;
  }

  async function putBlob(id, blob) {
    if (blob) {
      blobUrlCache.set(id, URL.createObjectURL(blob));
      await idbOp(db, STORE_BLOBS, 'readwrite', (s) => s.put({ id, blob, savedAt: Date.now() }));
    }
  }

  async function getBlobUrl(id) {
    if (blobUrlCache.has(id)) return blobUrlCache.get(id);
    const rec = await idbOp(db, STORE_BLOBS, 'readonly', (s) => s.get(id));
    if (rec?.blob) {
      const url = URL.createObjectURL(rec.blob);
      blobUrlCache.set(id, url);
      return url;
    }
    return null;
  }

  function revokeBlobUrl(id) {
    const url = blobUrlCache.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      blobUrlCache.delete(id);
    }
  }

  async function deleteBlobsForChat(chat) {
    if (!chat?.messages) return;
    for (const msg of chat.messages) {
      for (const att of msg.attachments || []) {
        if (att.blobId) {
          revokeBlobUrl(att.blobId);
          await idbOp(db, STORE_BLOBS, 'readwrite', (s) => s.delete(att.blobId));
        }
      }
    }
  }

  async function addMessage(chatId, message) {
    const chat = getChat(chatId);
    if (!chat) return null;
    chat.messages.push(message);
    chat.updatedAt = Date.now();
    // Auto-title from first user message (smart short 3-5 word summary, zero API cost)
    const userMsgs = chat.messages.filter((m) => m.role === 'user');
    if (userMsgs.length === 1 && message.role === 'user') {
      const source = message.text || message.attachments?.[0]?.name || 'New chat';
      chat.title = buildSmartTitle(source);
    }
    await saveChat(chat);
    emit('messages');
    return message;
  }

  async function updateMessage(chatId, messageId, patch) {
    const chat = getChat(chatId);
    if (!chat) return null;
    const msg = chat.messages.find((m) => m.id === messageId);
    if (!msg) return null;
    Object.assign(msg, patch);
    chat.updatedAt = Date.now();
    await saveChat(chat);
    emit('messages');
    return msg;
  }

  async function deleteMessageFrom(chatId, messageId) {
    const chat = getChat(chatId);
    if (!chat) return;
    const idx = chat.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    const [removed] = chat.messages.splice(idx, 1);
    for (const att of removed.attachments || []) {
      if (att.blobId) {
        revokeBlobUrl(att.blobId);
        await idbOp(db, STORE_BLOBS, 'readwrite', (s) => s.delete(att.blobId));
      }
    }
    // Keep locally generated status rows paired with their user message on deletion.
    const following = chat.messages[idx];
    if (removed.role === 'user' && following && (
      following.role === 'assistant' || following.kind === 'local_status' || following.kind === 'preview'
    )) {
      chat.messages.splice(idx, 1);
    }
    chat.updatedAt = Date.now();
    await saveChat(chat);
    emit('messages');
  }

  async function togglePinChat(chatId) {
    const chat = getChat(chatId);
    if (!chat) return;
    chat.pinned = !chat.pinned;
    await saveChat(chat);
    emit('chats');
  }

  async function archiveChat(chatId) {
    const chat = getChat(chatId);
    if (!chat) return;
    chat.archived = true;
    if (activeChatId === chatId) activeChatId = null;
    await saveChat(chat);
    emit('chats');
  }

  async function unarchiveChat(chatId) {
    const chat = getChat(chatId);
    if (!chat) return;
    chat.archived = false;
    await saveChat(chat);
    emit('chats');
  }

  async function renameChat(chatId, nextTitle) {
    const chat = getChat(chatId);
    if (!chat) return;
    const clean = clampText(nextTitle, 100);
    if (!clean) return;
    chat.title = clean;
    chat.updatedAt = Date.now();
    await saveChat(chat);
    emit('chats');
  }

  async function deleteChat(chatId) {
    const idx = chats.findIndex((c) => c.id === chatId);
    if (idx === -1) return;
    const [removed] = chats.splice(idx, 1);
    await deleteBlobsForChat(removed);
    await idbOp(db, STORE_CHATS, 'readwrite', (s) => s.delete(chatId));
    if (activeChatId === chatId) activeChatId = null;
    emit('chats');
  }

  async function clearAllChats() {
    for (const url of blobUrlCache.values()) URL.revokeObjectURL(url);
    blobUrlCache.clear();
    chats = [];
    activeChatId = null;
    await idbOp(db, STORE_CHATS, 'readwrite', (s) => s.clear());
    await idbOp(db, STORE_BLOBS, 'readwrite', (s) => s.clear());
    emit('chats');
  }

  function getStats() {
    let messages = 0;
    let attachments = 0;
    let originalBytes = 0;
    let finalBytes = 0;
    let estTokens = 0;
    for (const c of chats) {
      for (const m of c.messages || []) {
        if (m.kind !== 'local_status' && m.kind !== 'preview' && !m.isDemo) messages++;
        estTokens += m.tokens || 0;
        for (const a of m.attachments || []) {
          attachments++;
          originalBytes += a.originalSize || a.size || 0;
          finalBytes += a.size || 0;
        }
      }
    }
    const approxJsonBytes = (() => {
      try {
        return new Blob([JSON.stringify(chats)]).size;
      } catch {
        return 0;
      }
    })();
    return {
      chats: chats.length,
      messages,
      attachments,
      estTokens,
      originalBytes,
      finalBytes,
      savedBytes: Math.max(0, originalBytes - finalBytes),
      approxJsonBytes,
      storageBytes: approxJsonBytes + finalBytes,
      storageReady,
    };
  }

  function exportAll(extra = {}) {
    return JSON.stringify(
      {
        app: 'yamix-ai',
        kind: 'yamix-backup',
        schema: 2,
        exportedAt: new Date().toISOString(),
        prefs: {
          theme: prefs.theme,
          lang: prefs.lang,
          displayName: prefs.displayName || '',
          about: prefs.about || '',
          agentGender: prefs.agentGender || 'auto',
          tone: prefs.tone || '',
          enterToSend: Boolean(prefs.enterToSend),
          autoScroll: prefs.autoScroll !== false,
          streaming: prefs.streaming !== false,
          haptics: prefs.haptics !== false,
          ttsAutoSpeak: Boolean(prefs.ttsAutoSpeak),
          ttsHandsFree: Boolean(prefs.ttsHandsFree),
          ttsRate: Number(prefs.ttsRate) || 1,
          ttsVoiceURI: String(prefs.ttsVoiceURI || ''),
        },
        ...(extra && typeof extra === 'object' ? extra : {}),
        chats: chats.map((c) => ({
          ...c,
          messages: (c.messages || []).map((m) => ({
            ...m,
            attachments: (m.attachments || []).map(({ blobId, ...rest }) => rest),
          })),
        })),
      },
      null,
      2
    );
  }

  async function importAll(jsonText, { mode = 'merge' } = {}) {
    const data = JSON.parse(jsonText);
    if (!data || !Array.isArray(data.chats)) {
      throw new Error('Неверный формат файла Yamix');
    }
    if (data.prefs && typeof data.prefs === 'object') {
      const allowed = [
        'theme', 'lang', 'displayName', 'about', 'agentGender', 'tone',
        'enterToSend', 'autoScroll', 'streaming', 'haptics',
        'ttsAutoSpeak', 'ttsHandsFree', 'ttsRate', 'ttsVoiceURI',
      ];
      const patch = {};
      for (const k of allowed) {
        if (data.prefs[k] !== undefined) patch[k] = data.prefs[k];
      }
      if (Object.keys(patch).length) updatePrefs(patch);
    }
    if (mode === 'replace') {
      await clearAllChats();
    }
    let added = 0;
    for (const incoming of data.chats) {
      if (!incoming?.id || !Array.isArray(incoming.messages)) continue;
      const existingIdx = chats.findIndex((c) => c.id === incoming.id);
      if (existingIdx >= 0) chats[existingIdx] = incoming;
      else chats.push(incoming);
      await saveChat(incoming);
      added++;
    }
    chats.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    emit('chats');
    return added;
  }

  return {
    init,
    subscribe,
    getPrefs,
    updatePrefs,
    getChats,
    getChat,
    getActiveChatId,
    setActiveChat,
    ensureActiveChat,
    putBlob,
    getBlobUrl,
    addMessage,
    updateMessage,
    deleteMessageFrom,
    replaceMessages: async (chatId, nextMessages) => {
      const chat = chats.find((c) => c.id === chatId);
      if (!chat) return null;
      chat.messages = Array.isArray(nextMessages) ? nextMessages : [];
      chat.updatedAt = Date.now();
      await saveChat(chat);
      return chat;
    },
    togglePinChat,
    renameChat,
    archiveChat,
    unarchiveChat,
    deleteChat,
    clearAllChats,
    getStats,
    exportAll,
    importAll,
    saveDraft,
    loadDraft,
    clearDraft,
    getQuota,
    requestPersistence,
    isPersisted,
    isStorageReady: () => storageReady,
  };
}
