// Yamix AI — Pure profile helpers (emoji-only validation, #000-#999 tags, 7-day cooldown)

export const TAG_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const DEV_TAG = 'Dev';

function splitGraphemes(raw) {
  const value = String(raw || '');
  if (!value) return [];
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return Array.from(new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(value), (x) => x.segment);
  }
  return Array.from(value);
}

export function isPureEmoji(value) {
  const s = String(value || '');
  if (!s) return false;
  if (/[\p{L}\p{N}\s]/u.test(s)) return false;
  const hasEmojiBase = /\p{Extended_Pictographic}/u.test(s) || /^\p{Regional_Indicator}{2}$/u.test(s);
  if (!hasEmojiBase) return false;
  return /^[\p{Extended_Pictographic}\p{Emoji_Component}\p{Regional_Indicator}\u200d\ufe0e\ufe0f]+$/u.test(s);
}

export function extractSingleEmoji(raw) {
  const graphemes = splitGraphemes(String(raw || '').trim());
  const first = graphemes[0] || '';
  return isPureEmoji(first) ? first : '';
}

export function stripNonEmoji(raw) {
  return splitGraphemes(raw).filter(isPureEmoji).join('');
}

export function normalizeNumericTag(raw) {
  return String(raw || '').replace(/\D+/g, '').slice(0, 3);
}

export function isValidNumericTag(raw) {
  return /^\d{3}$/.test(String(raw || ''));
}

export function formatTag(tag) {
  if (!tag) return '#---';
  return `#${tag}`;
}

export function getTagChangeStatus(state, now = Date.now()) {
  if (!state?.tag || !state?.updatedAt) {
    return { allowed: true, remainingMs: 0, label: '' };
  }
  const elapsed = Math.max(0, now - Number(state.updatedAt));
  if (elapsed >= TAG_COOLDOWN_MS) {
    return { allowed: true, remainingMs: 0, label: '' };
  }
  const remainingMs = TAG_COOLDOWN_MS - elapsed;
  const totalHours = Math.ceil(remainingMs / (60 * 60 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const label = days > 0
    ? `Смена доступна через ${days} дн.${hours ? ` ${hours} ч.` : ''}`
    : `Смена доступна через ${Math.max(1, hours)} ч.`;
  return { allowed: false, remainingMs, label };
}
