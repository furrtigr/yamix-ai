// Yamix AI — Verified Model Leaderboards (Text, Code, Image)
// "Max" is a single global automatic router across ALL categories (text, code, web search, images).
// Auto web-search grounding is built into the router, so there are strictly 3 category tabs.

export const MAX_ROUTER = {
  id: 'auto',
  name: 'Max',
  brand: 'max',
  router: true,
  caps: ['vision', 'web', 'image'],
};

export const MODEL_TABS = [
  { id: 'text', labelRu: 'Топ моделей для текста', labelEn: 'Top Text Models' },
  { id: 'code', labelRu: 'Топ моделей для кода', labelEn: 'Top Code Models' },
  { id: 'image', labelRu: 'Топ моделей для изображений', labelEn: 'Top Image Models' },
];

export const MODEL_CATALOG = {
  text: [
    { id: 'unorouter:claude-haiku-5-5:free', name: 'claude-haiku-5-5', brand: 'anthropic', caps: [] },
    { id: 'gemini:gemini-2.5-flash', name: 'gemini-2.5-flash', brand: 'google', caps: ['vision', 'web'] },
    { id: 'unorouter:gpt-5.6-luna:free', name: 'gpt-5.6-luna', brand: 'openai', caps: [] },
    { id: 'unorouter:gpt-4.1:free', name: 'gpt-4.1', brand: 'openai', caps: [] },
    { id: 'gemini:gemini-3-flash-preview', name: 'gemini-3-flash-preview', brand: 'google', caps: ['vision', 'web'] },
    { id: 'poll:moonshotai/kimi-k3.1-pro', name: 'kimi-k3.1-pro', brand: 'kimi', caps: ['vision', 'web'] },
    { id: 'poll:x-ai/grok-4.7', name: 'grok-4.7', brand: 'xai', caps: ['web'] },
    { id: 'unorouter:grok-4.20-non-reasoning:free', name: 'grok-4.20', brand: 'xai', caps: [] },
    {
      id: 'poll:deepseek/deepseek-v4.1-flash-1017',
      name: 'deepseek-v4.1-flash',
      brand: 'deepseek',
      caps: [],
      backups: [
        {
          id: 'ovh:DeepSeek-V4.1-Flash-1017',
          name: 'deepseek-v4.1-flash',
          brand: 'ovh',
          providerLabel: 'OVHcloud',
          caps: [],
        },
      ],
    },
    { id: 'unorouter:glm-5.3-flash:free', name: 'glm-5.3-flash', brand: 'glm', caps: [] },
    { id: 'cohere:command-a-plus-05-2026', name: 'command-a-plus', brand: 'cohere', caps: [] },
    {
      id: 'groq:openai/gpt-oss-120b',
      name: 'gpt-oss-120b',
      brand: 'openai',
      caps: [],
      backups: [
        {
          id: 'ovh:gpt-oss-120b',
          name: 'gpt-oss-120b',
          brand: 'ovh',
          providerLabel: 'OVHcloud',
          caps: [],
        },
      ],
    },
    { id: 'poll:openai/gpt-5.4-mini', name: 'gpt-5.4-mini', brand: 'openai', caps: ['vision'] },
    { id: 'cheapllm:qwen4-35b-a3b', name: 'qwen4-35b-a3b', brand: 'qwen', caps: [] },
    { id: 'groq:qwen/qwen3.8-27b', name: 'qwen3.8-27b', brand: 'qwen', caps: [] },
    { id: 'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free', name: 'nemotron-3-ultra', brand: 'nvidia', caps: [] },
    { id: 'gemini:gemini-3.5-flash-lite', name: 'gemini-3.5-flash-lite', brand: 'google', caps: ['vision', 'web'] },
    { id: 'kilo:kilo-auto/free', name: 'kilo-auto-free', brand: 'kilo', caps: [] },
    { id: 'ovh:Qwen3.5-397B-A17B', name: 'qwen3.5-397b-ovh', brand: 'ovh', caps: [] },
    { id: 'blockrun:poolside/laguna-xs-2.1', name: 'laguna-xs-2.1', brand: 'blockrun', caps: [] },
  ],
  code: [
    { id: 'poll:openai/gpt-5.3-codex', name: 'gpt-5.3-codex', brand: 'openai', caps: [] },
    { id: 'unorouter:claude-haiku-5-5:free', name: 'claude-haiku-5-5', brand: 'anthropic', caps: [] },
    { id: 'unorouter:qwen2.5-coder-32b:free', name: 'qwen2.5-coder-32b', brand: 'qwen', caps: [] },
    { id: 'unorouter:gpt-4.1:free', name: 'gpt-4.1', brand: 'openai', caps: [] },
    {
      id: 'poll:deepseek/deepseek-v4.1-flash-1017',
      name: 'deepseek-v4.1-flash',
      brand: 'deepseek',
      caps: [],
      backups: [
        {
          id: 'ovh:DeepSeek-V4.1-Flash-1017',
          name: 'deepseek-v4.1-flash',
          brand: 'ovh',
          providerLabel: 'OVHcloud',
          caps: [],
        },
      ],
    },
    { id: 'poll:moonshotai/kimi-k3.1-pro', name: 'kimi-k3.1-pro', brand: 'kimi', caps: ['vision'] },
    {
      id: 'groq:openai/gpt-oss-120b',
      name: 'gpt-oss-120b',
      brand: 'openai',
      caps: [],
      backups: [
        {
          id: 'ovh:gpt-oss-120b',
          name: 'gpt-oss-120b',
          brand: 'ovh',
          providerLabel: 'OVHcloud',
          caps: [],
        },
      ],
    },
    { id: 'gemini:gemini-2.5-flash', name: 'gemini-2.5-flash', brand: 'google', caps: ['vision'] },
    { id: 'cohere:command-a-reasoning-08-2025', name: 'command-a-reasoning', brand: 'cohere', caps: [] },
    { id: 'cheapllm:qwen4-35b-a3b', name: 'qwen4-35b-a3b', brand: 'qwen', caps: [] },
    { id: 'groq:qwen/qwen3.8-27b', name: 'qwen3.8-27b', brand: 'qwen', caps: [] },
    { id: 'openrouter:prime-intellect/intellect-4:free', name: 'intellect-4', brand: 'prime', caps: [] },
    { id: 'openrouter:nvidia/nemotron-3.5-lightning:free', name: 'nemotron-3.5-lightning', brand: 'nvidia', caps: [] },
    { id: 'blockrun:poolside/laguna-xs-2.1', name: 'laguna-xs-2.1', brand: 'blockrun', caps: [] },
  ],
  image: [
    { id: 'img:black-forest-labs/flux.1.1-pro', name: 'flux.1.1-pro', brand: 'flux', caps: ['image'] },
    {
      id: 'img:black-forest-labs/flux.1-schnell',
      name: 'flux.1-schnell',
      brand: 'flux',
      caps: ['image'],
      backups: [
        {
          id: 'img:cf/@cf/black-forest-labs/flux-1-schnell',
          name: 'flux.1-schnell',
          brand: 'cf',
          providerLabel: 'CF Workers AI',
          caps: ['image'],
        },
      ],
    },
    { id: 'img:tongyi-mai/z-image-turbo', name: 'z-image-turbo', brand: 'zimage', caps: ['image'] },
    { id: 'img:black-forest-labs/flux.2-klein-4b', name: 'flux.2-klein-4b', brand: 'flux', caps: ['image'] },
  ],
};

export function findModelById(id) {
  if (!id || id === 'auto' || id === 'auto-code' || id === 'auto-image') {
    return { ...MAX_ROUTER, category: 'all' };
  }
  for (const cat of ['text', 'code', 'image']) {
    for (const m of MODEL_CATALOG[cat]) {
      if (m.id === id) return { ...m, category: cat };
      const bk = m.backups?.find((b) => b.id === id);
      if (bk) return { ...bk, isBackup: true, category: cat };
    }
  }
  return { ...MAX_ROUTER, category: 'all' };
}

export function isImageModel(id) {
  return String(id || '').startsWith('img:');
}

const IMAGE_PROMPT_RE = /^\s*(?:нарисуй|сгенерируй\s+(?:картинку|изображение|фото|арт|логотип|постер|аватар|иллюстрацию)|создай\s+(?:картинку|изображение|фото|арт|логотип|постер|аватар)|изобрази|generate\s+(?:an?\s+)?(?:image|picture|photo|art|logo|illustration)|draw\s+(?:me\s+)?(?:a\s+)?|create\s+(?:an?\s+)?(?:image|picture|photo|art|logo|illustration))/i;

export function isImagePrompt(text) {
  return IMAGE_PROMPT_RE.test(String(text || ''));
}
