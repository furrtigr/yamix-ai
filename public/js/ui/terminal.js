// Yamix AI — Pocket Developer Terminal (zero-cost browser tools, history, quick chips, safe math parser)

import { $, el, formatBytes, downloadTextFile, haptic } from '../utils/dom.js';

const QUICK_CMDS = ['help', 'status', 'stats', 'demo', 'uuid', 'theme', 'export', 'clear'];

// Strict CSP-safe arithmetic parser (NO eval, NO new Function)
function safeCalc(expr) {
  const src = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/().%^]+$/.test(src) || src.length > 120) {
    throw new Error('Разрешены только числа и + - * / % ^ ( )');
  }
  let pos = 0;
  function peek() { return src[pos]; }
  function parseExpr() {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = src[pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }
  function parseTerm() {
    let val = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = src[pos++];
      const rhs = parsePower();
      if ((op === '/' || op === '%') && rhs === 0) throw new Error('Деление на ноль');
      val = op === '*' ? val * rhs : op === '/' ? val / rhs : val % rhs;
    }
    return val;
  }
  function parsePower() {
    const base = parseUnary();
    if (peek() === '^') {
      pos++;
      return Math.pow(base, parsePower());
    }
    return base;
  }
  function parseUnary() {
    if (peek() === '+') { pos++; return parseUnary(); }
    if (peek() === '-') { pos++; return -parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    if (peek() === '(') {
      pos++;
      const v = parseExpr();
      if (peek() !== ')') throw new Error('Не закрыта скобка');
      pos++;
      return v;
    }
    const start = pos;
    while (/[0-9.]/.test(peek() || '')) pos++;
    const numStr = src.slice(start, pos);
    if (!numStr || isNaN(Number(numStr))) throw new Error('Ожидалось число');
    return Number(numStr);
  }
  const result = parseExpr();
  if (pos < src.length || !Number.isFinite(result)) throw new Error('Некорректное выражение');
  return Math.round(result * 1e10) / 1e10;
}

async function sha256Hex(str) {
  if (!crypto?.subtle) throw new Error('Web Crypto недоступен');
  const buf = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(b64.trim());
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function createTerminal({ store, onThemeChange, onRunDemo, pickGreeting }) {
  const output = $('#terminalOutput');
  const form = $('#terminalForm');
  const input = $('#terminalInput');
  const chipsBar = $('#terminalChips');
  const clearBtn = $('#terminalClearBtn');

  const cmdHistory = [];
  let histIdx = 0;

  function append(text, cls = '') {
    output.appendChild(el('div', { class: cls, text }));
    output.scrollTop = output.scrollHeight;
  }

  function initChips() {
    if (!chipsBar) return;
    chipsBar.textContent = '';
    for (const cmd of QUICK_CMDS) {
      chipsBar.appendChild(
        el('button', {
          type: 'button',
          class: 'term-chip',
          text: cmd,
          onclick: () => {
            haptic(5);
            execute(cmd);
          },
        })
      );
    }
  }

  async function execute(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    cmdHistory.push(trimmed);
    histIdx = cmdHistory.length;
    append(`$ ${trimmed}`, 'term-line-cmd');

    const spaceIdx = trimmed.indexOf(' ');
    const cmd = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
    const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

    if (cmd === 'clear') {
      output.textContent = '';
      return;
    }

    if (cmd === 'help') {
      append('Система:    status · stats · theme [id] · memory [text]');
      append('Интерфейс:  demo · greet · time · export · clear');
      append('Утилиты:    calc <expr> · json <str> · hash <str> · b64 enc|dec <str> · uuid');
      return;
    }

    if (cmd === 'status') {
      const sw = navigator.serviceWorker?.controller ? 'active' : 'warming';
      const prefs = store.getPrefs();
      append(`ui:      Yamix UI v1.2 (zero-dep ES modules)`, 'term-line-ok');
      append(`network: ${navigator.onLine ? 'online' : 'offline'} | sw: ${sw} | idb: ${store.getStats().storageReady ? 'ready' : 'fallback'}`);
      append(`theme:   ${prefs.theme} | agent: ${prefs.agent}`);
      append(`screen:  ${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio || 1}x`);
      append(`api:     pending stage 2 (/api/chat)`);
      return;
    }

    if (cmd === 'stats') {
      const s = store.getStats();
      append(`чатов: ${s.chats} | сообщений: ${s.messages} | вложений: ${s.attachments}`);
      append(`оценка токенов: ~${s.estTokens}`);
      append(`размер: ${formatBytes(s.storageBytes)} | сэкономлено сжатием: ${formatBytes(s.savedBytes)}`, 'term-line-ok');
      return;
    }

    if (cmd === 'theme') {
      const valid = ['graphite', 'oled', 'light'];
      if (!arg) {
        append(`active: ${store.getPrefs().theme} (варианты: ${valid.join(', ')})`);
        return;
      }
      const next = arg.toLowerCase();
      if (!valid.includes(next)) {
        append(`Неизвестная тема: ${arg}. Доступны: ${valid.join(', ')}`, 'term-line-err');
        return;
      }
      store.updatePrefs({ theme: next });
      onThemeChange?.(next);
      append(`→ theme: ${next}`, 'term-line-ok');
      return;
    }

    if (cmd === 'memory') {
      if (!arg) {
        const m = store.getPrefs().memory;
        append(m ? `memory: ${m}` : 'Память пуста. Используйте: memory <текст>');
        return;
      }
      if (arg === 'clear') {
        store.updatePrefs({ memory: '' });
        append('Память очищена.', 'term-line-ok');
        return;
      }
      store.updatePrefs({ memory: arg });
      append(`Память обновлена (${arg.length} симв.)`, 'term-line-ok');
      return;
    }

    if (cmd === 'demo') {
      append('Запускаю демо-ответ UI в чате…', 'term-line-ok');
      onRunDemo?.();
      return;
    }

    if (cmd === 'greet') {
      append(pickGreeting?.() || 'Добрый день');
      return;
    }

    if (cmd === 'time') {
      const now = new Date();
      append(`local: ${now.toLocaleString('ru-RU')}`);
      append(`utc:   ${now.toISOString()}`, 'term-line-muted');
      return;
    }

    if (cmd === 'uuid') {
      const id = crypto?.randomUUID ? crypto.randomUUID() : 'Web Crypto недоступен';
      append(id, 'term-line-ok');
      return;
    }

    if (cmd === 'calc') {
      if (!arg) {
        append('Пример: calc (12 + 8) * 3.5', 'term-line-muted');
        return;
      }
      try {
        append(`= ${safeCalc(arg)}`, 'term-line-ok');
      } catch (e) {
        append(e.message, 'term-line-err');
      }
      return;
    }

    if (cmd === 'json') {
      if (!arg) {
        append('Пример: json {"a":1,"b":[2,3]}', 'term-line-muted');
        return;
      }
      try {
        append(JSON.stringify(JSON.parse(arg), null, 2), 'term-line-ok');
      } catch (e) {
        append(`JSON ошибка: ${e.message}`, 'term-line-err');
      }
      return;
    }

    if (cmd === 'hash') {
      if (!arg) {
        append('Пример: hash yamix-ai', 'term-line-muted');
        return;
      }
      try {
        append(`sha256: ${await sha256Hex(arg)}`, 'term-line-ok');
      } catch (e) {
        append(e.message, 'term-line-err');
      }
      return;
    }

    if (cmd === 'b64') {
      const m = arg.match(/^(enc|dec)\s+([\s\S]+)$/i);
      if (m && m[1].toLowerCase() === 'enc') {
        append(utf8ToBase64(m[2]), 'term-line-ok');
      } else if (m && m[1].toLowerCase() === 'dec') {
        try {
          append(base64ToUtf8(m[2]), 'term-line-ok');
        } catch {
          append('Некорректная Base64 строка', 'term-line-err');
        }
      } else {
        append('Пример: b64 enc Привет  или  b64 dec 0J/RgNC40LLQtdGC', 'term-line-muted');
      }
      return;
    }

    if (cmd === 'export') {
      const date = new Date().toISOString().slice(0, 10);
      downloadTextFile(`yamix-backup-${date}.json`, store.exportAll());
      append('Резервная копия JSON выгружена.', 'term-line-ok');
      return;
    }

    append(`Команда «${cmd}» не найдена. Введите help.`, 'term-line-muted');
  }

  function init() {
    append('Yamix Shell — локальная консоль (0 ₽, офлайн)', 'term-line-ok');
    append('Нажмите чип ниже или введите help.', 'term-line-muted');
    initChips();
  }

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    execute(input.value);
    input.value = '';
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && cmdHistory.length) {
      e.preventDefault();
      histIdx = Math.max(0, histIdx - 1);
      input.value = cmdHistory[histIdx] || '';
    } else if (e.key === 'ArrowDown' && cmdHistory.length) {
      e.preventDefault();
      histIdx = Math.min(cmdHistory.length, histIdx + 1);
      input.value = cmdHistory[histIdx] || '';
    }
  });

  clearBtn?.addEventListener('click', () => {
    haptic(5);
    output.textContent = '';
    append('Консоль очищена.', 'term-line-muted');
  });

  init();

  return {
    focus: () => input?.focus({ preventScroll: true }),
    execute,
  };
}
