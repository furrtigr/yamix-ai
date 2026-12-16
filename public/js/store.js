// Yamix AI — Local-first State + IndexedDB persistence (chats, attachments, memory, settings)
// Zero-cost, instant offline boot, private by default.

import { uid, clampText, setHapticsEnabled } from './utils/dom.js';

const DB_NAME = 'yamix_ai_db';
const DB_VERSION = 1;
const STORE_CHATS = 'chats';
const STORE_BLOBS = 'blobs';
const PREFS_KEY = 'yamix_prefs_v1';

export const AGENTS = [
  { id: 'default', label: 'Общий', badge: '', hint: 'Сбалансированный мультимодальный ассистент' },
  { id: 'architect', label: 'Код', badge: 'Архитектор', hint: 'Чистый код, системная архитектура, минимум воды' },
  { id: 'analyst', label: 'Разбор', badge: 'Аналитик', hint: 'Структурные выводы, плюсы/минусы, факты' },
  { id: 'concise', label: 'Кратко', badge: 'Лаконично', hint: 'Максимум смысла в 2–4 строках, экономия токенов' },
  { id: 'translate', label: 'Перевод', badge: 'Переводчик', hint: 'Точный естественный перевод RU ↔ EN' },
];

const DEFAULT_PREFS = {
  theme: 'graphite', // 'graphite' | 'oled' | 'light'
  agent: 'default',
  tools: { search: false, think: false },
  haptics: true,
  enterToSend: true,
  compressImages: true,
  autoScroll: true,
  displayName: '',
  memory: '',
  voiceLang: 0,
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return structuredClone(DEFAULT_PREFS);
    }
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      tools: { ...DEFAULT_PREFS.tools, ...(parsed.tools || {}) },
    };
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
  setHapticsEnabled(prefs.haptics);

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
        chats = all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      }
      storageReady = true;
    }
    emit('init');
  }

  function getPrefs() {
    return prefs;
  }

  function updatePrefs(patch) {
    Object.assign(prefs, patch);
    if (patch.tools) prefs.tools = { ...prefs.tools, ...patch.tools };
    if ('haptics' in patch) setHapticsEnabled(prefs.haptics);
    persistPrefs(prefs);
    emit('prefs');
  }

  function getAgent(id = prefs.agent) {
    return AGENTS.find((a) => a.id === id) || AGENTS[0];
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
      agent: prefs.agent,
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
    // Auto-title from first user message
    const userMsgs = chat.messages.filter((m) => m.role === 'user');
    if (userMsgs.length === 1 && message.role === 'user') {
      const source = message.text || message.attachments?.[0]?.name || 'Новый чат';
      chat.title = clampText(source, 46);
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
    // If removing a user message immediately followed by a preview/assistant reply, drop both cleanly
    if (removed.role === 'user' && chat.messages[idx] && chat.messages[idx].role === 'assistant') {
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

  async function renameChat(chatId, nextTitle) {
    const chat = getChat(chatId);
    if (!chat) return;
    const clean = clampText(nextTitle, 60);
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
        messages++;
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

  function exportAll() {
    return JSON.stringify(
      {
        app: 'yamix-ai',
        schema: 1,
        exportedAt: new Date().toISOString(),
        prefs: {
          theme: prefs.theme,
          agent: prefs.agent,
          memory: prefs.memory,
        },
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

  async function importAll(jsonText) {
    const data = JSON.parse(jsonText);
    if (!data || !Array.isArray(data.chats)) {
      throw new Error('Неверный формат файла Yamix');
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
    if (data.prefs?.memory && typeof data.prefs.memory === 'string' && !prefs.memory) {
      updatePrefs({ memory: data.prefs.memory });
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
    getAgent,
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
    togglePinChat,
    renameChat,
    deleteChat,
    clearAllChats,
    getStats,
    exportAll,
    importAll,
  };
}
