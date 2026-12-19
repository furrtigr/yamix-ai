// Yamix AI — On-device local engine (instant, offline, $0, no network)
// Handles deterministic queries & slash tools without spending model quota:
// arithmetic, date/time, unit/color conversion, JSON formatter, JWT decoder,
// numeric/text stats, regex tester, and smart slash-command routing.

function normalize(s) {
  return String(s || '').trim().replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------
// 1. Slash commands catalog (autocomplete + automatic tool routing)
// ---------------------------------------------------------------------------
export const SLASH_COMMANDS = [
  { cmd: '/img', argHint: 'описание', descRu: 'Создать изображение', descEn: 'Generate image', kind: 'image' },
  { cmd: '/web', argHint: 'запрос', descRu: 'Ответ с поиском в сети', descEn: 'Answer with web search', kind: 'web' },
  { cmd: '/code', argHint: 'задача', descRu: 'Автороутер для кода', descEn: 'Code auto-router', kind: 'code' },
  { cmd: '/short', argHint: 'вопрос', descRu: 'Очень краткий ответ', descEn: 'Ultra-concise answer', kind: 'prompt' },
  { cmd: '/ru', argHint: 'текст', descRu: 'Перевести / ответить по-русски', descEn: 'Translate / reply in Russian', kind: 'prompt' },
  { cmd: '/en', argHint: 'текст', descRu: 'Перевести / ответить на английском', descEn: 'Translate / reply in English', kind: 'prompt' },
  { cmd: '/json', argHint: '{...}', descRu: 'Оффлайн: проверить и красиво отформатировать JSON', descEn: 'Offline: validate & format JSON', kind: 'local' },
  { cmd: '/jwt', argHint: 'token', descRu: 'Оффлайн: декодировать JWT и срок exp', descEn: 'Offline: decode JWT & exp', kind: 'local' },
  { cmd: '/stats', argHint: '1, 2, 3', descRu: 'Оффлайн: min/max/avg/median/sum', descEn: 'Offline: numeric stats', kind: 'local' },
  { cmd: '/regex', argHint: '/pat/g текст', descRu: 'Оффлайн: проверить regex', descEn: 'Offline: test regex', kind: 'local' },
  { cmd: '/calc', argHint: '2^10+5', descRu: 'Оффлайн: калькулятор', descEn: 'Offline: calculator', kind: 'local' },
  { cmd: '/help', argHint: '', descRu: 'Справка по командам и оффлайн-инструментам', descEn: 'Help for commands & offline tools', kind: 'local' },
];

function buildHelpMarkdown() {
  return [
    '**Быстрые команды и оффлайн-инструменты:**',
    '',
    '**Инструменты ИИ:**',
    '- `/img описание` — генерация изображения (даже если выбрана текстовая модель)',
    '- `/web запрос` — принудительный поиск актуальных данных в сети',
    '- `/code задача` — отправка в лучший кодерский роутер (`auto-code`)',
    '- `/short вопрос` — предельно краткий ответ',
    '- `/ru текст` / `/en текст` — перевод или ответ на нужном языке',
    '',
    '**Мгновенно оффлайн (0 запросов квоты):**',
    '- `/json {...}` — валидация и форматирование JSON',
    '- `/jwt <token>` — декодирование header/payload и проверка `exp`',
    '- `/stats 10, 20, 35` — количество, сумма, среднее, медиана, min/max',
    '- `/regex /шаблон/g текст` — поиск совпадений регулярного выражения',
    '- `/calc 2^10 + (15 * 3)` — точный калькулятор',
    '- Без слэша: `15 км в мили`, `25 °C в F`, `2048 мб в гб`, `#ff0088`, `rgb(20, 40, 200)`',
  ].join('\n');
}

export function parseSlashCommand(raw) {
  const s = String(raw || '').trim();
  if (!s.startsWith('/')) return null;
  const m = s.match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const cmd = `/${m[1].toLowerCase()}`;
  const arg = (m[2] || '').trim();

  if (cmd === '/help') return { cmd, arg, kind: 'local', text: buildHelpMarkdown() };
  if (cmd === '/json') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Укажите JSON после `/json`, например: `/json {"a":1,"b":[2,3]}`' };
    return { cmd, arg, kind: 'local', text: formatJsonOffline(arg) };
  }
  if (cmd === '/jwt') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Укажите JWT-токен после `/jwt`.' };
    return { cmd, arg, kind: 'local', text: decodeJwtOffline(arg) };
  }
  if (cmd === '/stats') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Укажите числа после `/stats`, например: `/stats 12, 5, 19, 8`' };
    return { cmd, arg, kind: 'local', text: numericStatsOffline(arg) || 'Не найдено чисел для расчёта.' };
  }
  if (cmd === '/regex') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Формат: `/regex /шаблон/g проверяемый текст`' };
    return { cmd, arg, kind: 'local', text: testRegexOffline(arg) };
  }
  if (cmd === '/calc') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Укажите выражение, например: `/calc (12 + 8) * 3`' };
    return { cmd, arg, kind: 'local', text: tryArithmetic(arg) || 'Не удалось вычислить выражение.' };
  }
  if (cmd === '/img') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Опишите картинку после `/img`, например: `/img закат над горами, минимализм`' };
    return { cmd, arg, kind: 'image', prompt: arg };
  }
  if (cmd === '/web') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Напишите вопрос после `/web`.' };
    return { cmd, arg, kind: 'web', prompt: arg };
  }
  if (cmd === '/code') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Опишите задачу после `/code`.' };
    return { cmd, arg, kind: 'code', prompt: arg };
  }
  if (cmd === '/short') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Напишите вопрос после `/short`.' };
    return { cmd, arg, kind: 'prompt', prompt: `Ответь максимально кратко (1–3 предложения, без воды):\n${arg}` };
  }
  if (cmd === '/ru') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Напишите текст после `/ru`.' };
    return { cmd, arg, kind: 'prompt', prompt: `Переведи на естественный русский язык (или ответь по-русски):\n${arg}` };
  }
  if (cmd === '/en') {
    if (!arg) return { cmd, arg, kind: 'local', text: 'Напишите текст после `/en`.' };
    return { cmd, arg, kind: 'prompt', prompt: `Translate into natural English (or answer in English):\n${arg}` };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 2. Safe arithmetic parser (recursive descent, no eval)
// ---------------------------------------------------------------------------
function evalExpr(src) {
  const s = String(src)
    .replace(/,/g, '.')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\s+/g, '');
  let i = 0;
  const peek = () => s[i];
  const eat = (ch) => { if (s[i] === ch) { i++; return true; } return false; };

  function parseExpr() {
    let v = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = s[i++];
      const r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }

  function parseTerm() {
    let v = parseUnary();
    while (peek() === '*' || peek() === '/') {
      const op = s[i++];
      const r = parseUnary();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }

  function parseUnary() {
    if (eat('-')) return -parseUnary();
    if (eat('+')) return parseUnary();
    return parsePower();
  }

  function parsePower() {
    const base = parsePrimary();
    if (!eat('^')) return base;
    const exponent = parseUnary();
    if (!Number.isFinite(exponent) || Math.abs(exponent) > 10000) throw new Error('exponent');
    return base ** exponent;
  }

  function parsePrimary() {
    if (eat('(')) {
      const v = parseExpr();
      if (!eat(')')) throw new Error('missing-parenthesis');
      return v;
    }
    const start = i;
    while (i < s.length && /[0-9.]/.test(s[i])) i++;
    const num = s.slice(start, i);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(num)) throw new Error('bad-number');
    return Number(num);
  }

  const v = parseExpr();
  if (i < s.length) throw new Error('trailing');
  if (!Number.isFinite(v)) throw new Error('nonfinite');
  return v;
}

function fmtNum(n) {
  if (Math.abs(n - Math.round(n)) < 1e-9) return String(Math.round(n));
  return String(Math.round(n * 1e6) / 1e6);
}

const ARITH_RE = /^\s*\(?\s*[\d.,\s()+\-*/×÷^]+\)?\s*$/;
function tryArithmetic(text) {
  const t = normalize(text);
  if (!ARITH_RE.test(t)) return null;
  if (!/[+\-*/×÷^]/.test(t)) return null;
  if (t.length > 160) return null;
  if (/[a-zа-яё]/i.test(t)) return null;
  try {
    const v = evalExpr(t);
    return `**${t} = ${fmtNum(v)}**`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 3. Date / time
// ---------------------------------------------------------------------------
function tryDateTime(text) {
  const t = normalize(text).toLowerCase();
  const now = new Date();
  const timeQ = /(сколько времени|какое время|текущее время|what time|current time)/.test(t);
  const dateQ = /(какое (сегодня )?число|какая дата|какой сегодня день|день недели|what day|what date|today'?s date)/.test(t);
  if (timeQ && !dateQ) {
    return `Сейчас **${now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}** (${now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}).`;
  }
  if (dateQ) {
    return `Сегодня **${now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}**.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. Expanded unit converter (length, mass, temp, time, volume, data bytes)
// ---------------------------------------------------------------------------
const UNIT_GROUPS = {
  length: {
    base: 'm',
    units: {
      m: ['м', 'm', 'метр', 'метра', 'метров', 'meter', 'meters'],
      km: ['км', 'km', 'километр', 'километра', 'километров'],
      cm: ['см', 'cm', 'сантиметр', 'сантиметра', 'сантиметров'],
      mm: ['мм', 'mm', 'миллиметр', 'миллиметра', 'миллиметров'],
      mi: ['мили', 'миль', 'миля', 'mi', 'mile', 'miles'],
      ft: ['фут', 'фута', 'футов', 'ft', 'foot', 'feet'],
      in: ['дюйм', 'дюйма', 'дюймов', 'in', 'inch', 'inches'],
    },
    toBase: { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, ft: 0.3048, in: 0.0254 },
    label: { m: 'м', km: 'км', cm: 'см', mm: 'мм', mi: 'миль', ft: 'футов', in: 'дюйм.' },
  },
  mass: {
    base: 'g',
    units: {
      kg: ['кг', 'kg', 'килограмм', 'килограммов'],
      g: ['г', 'гр', 'g', 'gram', 'grams', 'грамм', 'граммов'],
      lb: ['фунт', 'фунта', 'фунтов', 'lb', 'lbs'],
      oz: ['унция', 'унции', 'унций', 'oz'],
    },
    toBase: { g: 1, kg: 1000, lb: 453.59237, oz: 28.349523 },
    label: { g: 'г', kg: 'кг', lb: 'фунтов', oz: 'унций' },
  },
  time: {
    base: 's',
    units: {
      ms: ['мс', 'ms'],
      s: ['с', 'сек', 's', 'sec', 'секунд', 'секунды'],
      min: ['мин', 'min', 'минут', 'минуты'],
      h: ['ч', 'h', 'hr', 'час', 'часа', 'часов'],
      d: ['д', 'дн', 'd', 'day', 'days', 'день', 'дней', 'суток'],
    },
    toBase: { ms: 0.001, s: 1, min: 60, h: 3600, d: 86400 },
    label: { ms: 'мс', s: 'с', min: 'мин', h: 'ч', d: 'дн.' },
  },
  volume: {
    base: 'l',
    units: {
      l: ['л', 'l', 'литр', 'литра', 'литров', 'liter', 'liters', 'litre', 'litres'],
      ml: ['мл', 'ml', 'миллилитр', 'миллилитров'],
      gal: ['гал', 'галлон', 'галлона', 'галлонов', 'gal', 'gallon', 'gallons'],
    },
    toBase: { l: 1, ml: 0.001, gal: 3.78541178 },
    label: { l: 'л', ml: 'мл', gal: 'гал.' },
  },
  data: {
    base: 'b',
    units: {
      b: ['б', 'байт', 'b', 'byte', 'bytes'],
      kb: ['кб', 'kb', 'килобайт'],
      mb: ['мб', 'mb', 'мегабайт'],
      gb: ['гб', 'gb', 'гигабайт'],
      tb: ['тб', 'tb', 'терабайт'],
    },
    toBase: { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 },
    label: { b: 'Б', kb: 'КБ', mb: 'МБ', gb: 'ГБ', tb: 'ТБ' },
  },
};

function findUnitKey(raw) {
  const token = raw.toLowerCase().replace(/°/g, '').trim();
  for (const [group, def] of Object.entries(UNIT_GROUPS)) {
    for (const [key, aliases] of Object.entries(def.units)) {
      if (aliases.includes(token)) return { group, key, def };
    }
  }
  return null;
}

function tryTempConvert(t) {
  const m = t.match(/^(-?[\d.,]+)\s*°?\s*(c|с|цельсия|celsius|f|ф|фаренгейта|fahrenheit|k|к|кельвин[а-яё]*|kelvin)\s+(?:в|to|in)\s+°?\s*(c|с|цельсия|celsius|f|ф|фаренгейта|fahrenheit|k|к|кельвин[а-яё]*|kelvin)$/iu);
  if (!m) return null;
  const val = parseFloat(m[1].replace(',', '.'));
  if (!Number.isFinite(val)) return null;
  const norm = (x) => {
    const l = x.toLowerCase();
    if (/^(c|с|цельсия|celsius)$/.test(l)) return 'C';
    if (/^(f|ф|фаренгейта|fahrenheit)$/.test(l)) return 'F';
    return 'K';
  };
  const from = norm(m[2]);
  const to = norm(m[3]);
  if (from === to) return null;
  const cVal = from === 'C' ? val : from === 'F' ? (val - 32) * 5 / 9 : val - 273.15;
  const out = to === 'C' ? cVal : to === 'F' ? cVal * 9 / 5 + 32 : cVal + 273.15;
  const sym = (u) => (u === 'K' ? 'K' : `°${u}`);
  return `**${fmtNum(val)} ${sym(from)} = ${fmtNum(out)} ${sym(to)}**`;
}

function tryConvert(text) {
  const t = normalize(text);
  const temp = tryTempConvert(t);
  if (temp) return temp;
  const m = t.match(/^(-?[\d.,]+)\s*([a-zа-яё]+)\s+(?:в|to|in)\s+([a-zа-яё]+)$/iu);
  if (!m) return null;
  const val = parseFloat(m[1].replace(',', '.'));
  if (!Number.isFinite(val)) return null;
  const from = findUnitKey(m[2]);
  const to = findUnitKey(m[3]);
  if (!from || !to || from.group !== to.group || from.key === to.key) return null;
  const baseVal = val * from.def.toBase[from.key];
  const res = baseVal / to.def.toBase[to.key];
  return `**${fmtNum(val)} ${from.def.label[from.key]} = ${fmtNum(res)} ${to.def.label[to.key]}**`;
}

// ---------------------------------------------------------------------------
// 5. Color converter (HEX ↔ RGB ↔ HSL)
// ---------------------------------------------------------------------------
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

function rgbToHex(r, g, b) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

function tryColorConvert(text) {
  const t = normalize(text);
  const hexM = t.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexM) {
    const raw = hexM[1].length === 3 ? hexM[1].split('').map((c) => c + c).join('') : hexM[1];
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    const [h, s, l] = rgbToHsl(r, g, b);
    return `Цвет **#${raw.toUpperCase()}**\n- RGB: \`rgb(${r}, ${g}, ${b})\`\n- HSL: \`hsl(${h}, ${s}%, ${l}%)\``;
  }
  const rgbM = t.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (rgbM) {
    const [r, g, b] = rgbM.slice(1).map(Number);
    if (r > 255 || g > 255 || b > 255) return null;
    const [h, s, l] = rgbToHsl(r, g, b);
    return `Цвет **rgb(${r}, ${g}, ${b})**\n- HEX: \`${rgbToHex(r, g, b)}\`\n- HSL: \`hsl(${h}, ${s}%, ${l}%)\``;
  }
  const hslM = t.match(/^hsl\(\s*(\d{1,3})\s*,\s*(\d{1,3})%?\s*,\s*(\d{1,3})%?\s*\)$/i);
  if (hslM) {
    const [h, s, l] = hslM.slice(1).map(Number);
    if (s > 100 || l > 100) return null;
    const [r, g, b] = hslToRgb(h, s, l);
    return `Цвет **hsl(${h}, ${s}%, ${l}%)**\n- HEX: \`${rgbToHex(r, g, b)}\`\n- RGB: \`rgb(${r}, ${g}, ${b})\``;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 6. JSON formatter, JWT decoder, Regex tester & Numeric stats (offline)
// ---------------------------------------------------------------------------
export function formatJsonOffline(raw) {
  try {
    const parsed = JSON.parse(raw);
    const pretty = JSON.stringify(parsed, null, 2);
    const type = Array.isArray(parsed) ? `массив (${parsed.length})` : parsed === null ? 'null' : typeof parsed;
    return `JSON валиден · тип: **${type}**\n\`\`\`json\n${pretty.slice(0, 6000)}\n\`\`\``;
  } catch (e) {
    return `**Ошибка JSON:** ${e.message}`;
  }
}

function b64UrlDecode(seg) {
  const pad = seg.replace(/-/g, '+').replace(/_/g, '/');
  const padded = pad + '='.repeat((4 - (pad.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeJwtOffline(token) {
  const parts = String(token || '').trim().split('.');
  if (parts.length < 2) return '**Неверный JWT:** ожидается формат `header.payload.signature`.';
  try {
    const header = JSON.parse(b64UrlDecode(parts[0]));
    const payload = JSON.parse(b64UrlDecode(parts[1]));
    let expLine = '';
    if (typeof payload.exp === 'number') {
      const expMs = payload.exp * 1000;
      const expired = Date.now() > expMs;
      expLine = `\n- Срок (\`exp\`): **${new Date(expMs).toLocaleString('ru-RU')}** (${expired ? 'истёк' : 'действует'})`;
    }
    return `**JWT декодирован (локально, не отправлялся в сеть)**${expLine}\n\`\`\`json\n${JSON.stringify({ header, payload }, null, 2).slice(0, 4000)}\n\`\`\``;
  } catch (e) {
    return `**Ошибка декодирования JWT:** ${e.message}`;
  }
}

export function numericStatsOffline(raw) {
  const nums = String(raw || '').match(/-?\d+(?:[.,]\d+)?/g);
  if (!nums || !nums.length) return null;
  const arr = nums.map((x) => parseFloat(x.replace(',', '.'))).filter(Number.isFinite);
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = arr.reduce((a, b) => a + b, 0);
  const avg = sum / arr.length;
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return `**Статистика (${arr.length} чисел):**\n- Мин: **${fmtNum(sorted[0])}** · Макс: **${fmtNum(sorted[sorted.length - 1])}**\n- Сумма: **${fmtNum(sum)}** · Среднее: **${fmtNum(avg)}** · Медиана: **${fmtNum(median)}**`;
}

export function testRegexOffline(arg) {
  const m = String(arg || '').match(/^\/((?:\\\/|[^/])+)\/([gimsuy]*)\s+([\s\S]+)$/);
  if (!m) return 'Формат: `/regex /шаблон/flags проверяемый текст`';
  const [, pattern, flags, target] = m;
  if (pattern.length > 160 || target.length > 2000) return 'Слишком длинный шаблон или текст для локальной проверки.';
  try {
    const re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
    const matches = [];
    let hit;
    let guard = 0;
    while ((hit = re.exec(target)) !== null && guard < 30) {
      matches.push(hit[0]);
      if (hit[0].length === 0) re.lastIndex++;
      guard++;
    }
    if (!matches.length) return `Совпадений для \`/${pattern}/${flags}\` не найдено.`;
    return `Найдено совпадений (**${matches.length}**):\n${matches.map((x) => `- \`${x}\``).join('\n')}`;
  } catch (e) {
    return `**Ошибка regex:** ${e.message}`;
  }
}

function tryTextStats(text) {
  const t = normalize(text).toLowerCase();
  if (!/(сколько (слов|символов|букв)|подсчитай слова|посчитай слова|word count|сколько знаков)/.test(t)) return null;
  const raw = String(text || '');
  const idx = raw.indexOf(':');
  if (idx < 0) return null;
  const target = raw.slice(idx + 1).trim();
  if (!target) return null;
  const words = target.split(/\s+/).filter(Boolean).length;
  const chars = target.length;
  const charsNoSpace = target.replace(/\s/g, '').length;
  return `В тексте: **${words}** слов · **${chars}** символов (без пробелов — ${charsNoSpace}).`;
}

// ---------------------------------------------------------------------------
// 7. Public entry points
// ---------------------------------------------------------------------------
export function tryLocal(text) {
  if (!text || !String(text).trim()) return null;
  const raw = String(text).trim();
  const cmd = parseSlashCommand(raw);
  if (cmd?.kind === 'local') return cmd.text;
  if (raw.length > 500) return null;
  if (/^json\s*:\s*/i.test(raw)) return formatJsonOffline(raw.replace(/^json\s*:\s*/i, ''));
  if (/^jwt\s*:\s*/i.test(raw)) return decodeJwtOffline(raw.replace(/^jwt\s*:\s*/i, ''));
  if (/^stats\s*:\s*/i.test(raw)) return numericStatsOffline(raw.replace(/^stats\s*:\s*/i, ''));
  return tryArithmetic(raw) || tryDateTime(raw) || tryColorConvert(raw) || tryConvert(raw) || tryTextStats(raw) || null;
}

export function isLocalQuery(text) {
  return Boolean(tryLocal(text));
}
