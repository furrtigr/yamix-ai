// Yamix AI — On-device local engine (instant, offline, $0, no network)
// Handles deterministic queries without spending model neurons:
// arithmetic, date/time, unit conversion, text stats.
// Returns a ready-to-show string, or null if the query needs a model.

function normalize(s) {
  return String(s || '').trim().replace(/\s+/g, ' ');
}

// --- Safe arithmetic parser (recursive descent, no eval) ---
function evalExpr(src) {
  // Remove formatting whitespace before parsing; otherwise "2 + 2" was rejected.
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
    // Exponentiation is right-associative and may have a unary exponent.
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
  // Must look like a pure expression and contain an operator or be a single number calc
  if (!ARITH_RE.test(t)) return null;
  if (!/[+\-*/×÷^]/.test(t)) return null;
  if (t.length > 120) return null;
  // Reject if it contains letters (units etc. handled elsewhere)
  if (/[a-zа-яё]/i.test(t)) return null;
  try {
    const v = evalExpr(t);
    return `**${t} = ${fmtNum(v)}**`;
  } catch {
    return null;
  }
}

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

const CONVERSIONS = [
  { re: /^(-?[\d.,]+)\s*(км|km)\s*(?:в|to)\s*(мили|миль|miles?|mi)(?![a-zа-яё0-9])/iu, f: (v) => v * 0.621371, from: 'км', to: 'миль' },
  { re: /^(-?[\d.,]+)\s*(мили|миль|miles?|mi)\s*(?:в|to)\s*(км|km)(?![a-zа-яё0-9])/iu, f: (v) => v * 1.60934, from: 'миль', to: 'км' },
  { re: /^(-?[\d.,]+)\s*°?\s*(c|с|цельсия|celsius)\s*(?:в|to)\s*°?\s*(f|ф|фаренгейта|fahrenheit)(?![a-zа-яё0-9])/iu, f: (v) => v * 9 / 5 + 32, from: '°C', to: '°F' },
  { re: /^(-?[\d.,]+)\s*°?\s*(f|ф|фаренгейта|fahrenheit)\s*(?:в|to)\s*°?\s*(c|с|цельсия|celsius)(?![a-zа-яё0-9])/iu, f: (v) => (v - 32) * 5 / 9, from: '°F', to: '°C' },
  { re: /^(-?[\d.,]+)\s*(кг|kg)\s*(?:в|to)\s*(фунт|фунтов|lbs?|lb)(?![a-zа-яё0-9])/iu, f: (v) => v * 2.20462, from: 'кг', to: 'фунтов' },
  { re: /^(-?[\d.,]+)\s*(фунт|фунтов|lbs?|lb)\s*(?:в|to)\s*(кг|kg)(?![a-zа-яё0-9])/iu, f: (v) => v * 0.453592, from: 'фунтов', to: 'кг' },
  { re: /^(-?[\d.,]+)\s*(м|m|метр[a-zа-яё]*)\s*(?:в|to)\s*(фут[a-zа-яё]*|feet|ft)(?![a-zа-яё0-9])/iu, f: (v) => v * 3.28084, from: 'м', to: 'футов' },
  { re: /^(-?[\d.,]+)\s*(фут[a-zа-яё]*|feet|ft)\s*(?:в|to)\s*(м|m|метр[a-zа-яё]*)(?![a-zа-яё0-9])/iu, f: (v) => v * 0.3048, from: 'футов', to: 'м' },
  { re: /^(-?[\d.,]+)\s*(л|liter|litre|liters?|litres?)\s*(?:в|to)\s*(галлон[a-zа-яё]*|gallons?|gal)(?![a-zа-яё0-9])/iu, f: (v) => v * 0.264172, from: 'л', to: 'галлонов' },
];

function tryConvert(text) {
  const t = normalize(text);
  for (const c of CONVERSIONS) {
    const m = t.match(c.re);
    if (m) {
      const v = parseFloat(String(m[1]).replace(',', '.'));
      if (Number.isFinite(v)) return `**${fmtNum(v)} ${c.from} = ${fmtNum(c.f(v))} ${c.to}**`;
    }
  }
  return null;
}

function tryStats(text) {
  const t = normalize(text).toLowerCase();
  if (!/(сколько (слов|символов|букв)|подсчитай слова|посчитай слова|word count|сколько знаков)/.test(t)) return null;
  // The stats query itself is short; real stats need the target text after a colon/dash.
  // If user pasted text after ":", count it.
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

export function tryLocal(text) {
  if (!text || !String(text).trim()) return null;
  // Only for short, clearly deterministic queries — never hijack open-ended chat.
  if (String(text).length > 300) return null;
  return tryArithmetic(text) || tryDateTime(text) || tryConvert(text) || tryStats(text) || null;
}

export function isLocalQuery(text) {
  return Boolean(tryLocal(text));
}
