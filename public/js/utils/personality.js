// Yamix AI — Personality & Tone definitions (shared client metadata + normalization)

export const TONE_OPTIONS = [
  { id: 'default', label: 'По умолчанию' },
  { id: 'professional', label: 'Профессиональный' },
  { id: 'friendly', label: 'Дружелюбный' },
  { id: 'candid', label: 'Откровенный' },
  { id: 'quirky', label: 'Причудливый' },
  { id: 'efficient', label: 'Эффективный' },
  { id: 'cynical', label: 'Циничный' },
];

export const VALID_TONE_IDS = new Set(TONE_OPTIONS.map((t) => t.id));

export const GENDER_OPTIONS = [
  { id: 'auto', label: 'Автоматически' },
  { id: 'male', label: 'Мужской' },
  { id: 'female', label: 'Женский' },
];

export const VALID_GENDER_IDS = new Set(GENDER_OPTIONS.map((g) => g.id));

export const TRAIT_SLIDERS = [
  { key: 'warmth', label: 'Дружелюбие' },
  { key: 'enthusiasm', label: 'Энтузиазм' },
  { key: 'formatting', label: 'Заголовки и списки' },
  { key: 'emoji', label: 'Эмодзи' },
];

export const DEFAULT_PERSONALITY = {
  tone: 'default',
  gender: 'auto',
  warmth: 1,
  enthusiasm: 1,
  formatting: 1,
  emoji: 1,
};

function clampLevel(value, fallback = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(2, Math.round(n)));
}

export function normalizePersonality(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const tone = VALID_TONE_IDS.has(src.tone) ? src.tone : DEFAULT_PERSONALITY.tone;
  const gender = VALID_GENDER_IDS.has(src.gender) ? src.gender : DEFAULT_PERSONALITY.gender;
  return {
    tone,
    gender,
    warmth: clampLevel(src.warmth ?? DEFAULT_PERSONALITY.warmth),
    enthusiasm: clampLevel(src.enthusiasm ?? DEFAULT_PERSONALITY.enthusiasm),
    formatting: clampLevel(src.formatting ?? DEFAULT_PERSONALITY.formatting),
    emoji: clampLevel(src.emoji ?? DEFAULT_PERSONALITY.emoji),
  };
}

export function isDefaultPersonality(raw) {
  const p = normalizePersonality(raw);
  return (
    p.tone === DEFAULT_PERSONALITY.tone &&
    p.gender === DEFAULT_PERSONALITY.gender &&
    p.warmth === DEFAULT_PERSONALITY.warmth &&
    p.enthusiasm === DEFAULT_PERSONALITY.enthusiasm &&
    p.formatting === DEFAULT_PERSONALITY.formatting &&
    p.emoji === DEFAULT_PERSONALITY.emoji
  );
}

export function getToneLabel(toneId) {
  return TONE_OPTIONS.find((t) => t.id === toneId)?.label || 'По умолчанию';
}
