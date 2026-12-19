import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { tryLocal } from '../public/js/local-engine.js';
import { streamChat } from '../public/js/chat-api.js';
import { onRequest } from '../functions/api/chat.js';
import {
  TAG_COOLDOWN_MS,
  extractSingleEmoji,
  getTagChangeStatus,
  isValidNumericTag,
  normalizeNumericTag,
  stripNonEmoji,
} from '../public/js/utils/profile.js';
import {
  DEFAULT_PERSONALITY,
  isDefaultPersonality,
  normalizePersonality,
} from '../public/js/utils/personality.js';
import { STRINGS, getStrings, normalizeLang } from '../public/js/utils/i18n.js';

const encoder = new TextEncoder();

function makeRequest(body) {
  return new Request('https://yamix.test/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function sse(value) {
  return encoder.encode(`data: ${JSON.stringify(value)}\n\n`);
}

function upstreamStream(values) {
  return new ReadableStream({
    start(controller) {
      for (const value of values) controller.enqueue(sse(value));
      controller.close();
    },
  });
}

async function callGateway(input, run) {
  const response = await onRequest({
    request: makeRequest(input),
    env: { AI: { run } },
  });
  return { response, body: await response.text() };
}

test('local arithmetic handles whitespace, powers, and balanced parentheses', () => {
  assert.equal(tryLocal('2 + 2'), '**2 + 2 = 4**');
  assert.equal(tryLocal('2^3'), '**2^3 = 8**');
  assert.equal(tryLocal('2^3^2'), '**2^3^2 = 512**');
  assert.equal(tryLocal('-2^2'), '**-2^2 = -4**');
  assert.equal(tryLocal('(1+2)'), '**(1+2) = 3**');
  assert.equal(tryLocal('(1+2'), null);
  assert.equal(tryLocal('1+2)'), null);
  assert.equal(tryLocal('10/0'), null);
});

test('gateway enforces the body limit even without content-length', async () => {
  let called = false;
  const { response } = await callGateway(
    { messages: [{ role: 'user', content: 'x'.repeat(2_600_000) }] },
    async () => { called = true; return { response: 'should not run' }; },
  );
  assert.equal(response.status, 413);
  assert.equal(called, false);
});

test('gateway normalizes text content parts instead of stringifying objects', async () => {
  let upstreamInput;
  const { response } = await callGateway(
    { messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }] },
    async (_model, input) => { upstreamInput = input; return { response: 'ok' }; },
  );
  assert.equal(response.status, 200);
  assert.equal(upstreamInput.messages.at(-1).content, 'hello');
});

test('gateway emits upstream stream errors explicitly', async () => {
  const { body } = await callGateway(
    { messages: [{ role: 'user', content: 'hello' }] },
    async () => upstreamStream([{ error: { message: 'upstream failed' } }]),
  );
  assert.match(body, /"error":"upstream failed"/);
  assert.match(body, /"done":true/);
});

test('gateway extracts images embedded in the last user content array', async () => {
  let upstreamInput;
  const image = 'data:image/png;base64,aGVsbG8=';
  const { response } = await callGateway(
    { messages: [{ role: 'user', content: [{ type: 'text', text: 'describe' }, { type: 'image_url', image_url: { url: image } }] }] },
    async (_model, input) => { upstreamInput = input; return { response: 'ok' }; },
  );
  assert.equal(response.status, 200);
  assert.equal(upstreamInput.image, image);
  assert.equal(upstreamInput.stream, true);
  assert.equal(upstreamInput.messages.at(-1).content, 'describe');
});

test('client parses split SSE chunks and a final event without newline', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const chunks = [
    'data: {"delta":"Hel',
    'lo"}\n\nda',
    'ta: {"done":true,"provider":"test"}',
  ];
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { status: 200 });
  const deltas = [];
  const result = await streamChat({ messages: [], onDelta: (delta) => deltas.push(delta) });
  assert.equal(result.text, 'Hello');
  assert.equal(result.provider, 'test');
  assert.deepEqual(deltas, ['Hello']);
});

test('client treats a stream without a done event as interrupted', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response('data: {"delta":"partial"}\n\n', { status: 200 });
  await assert.rejects(
    streamChat({ messages: [] }),
    (error) => error.status === 502 && error.code === 'stream_error',
  );
});

test('client preserves HTTP status and code for retry decisions', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(
    JSON.stringify({ error: 'Bad request', code: 'bad_request' }),
    { status: 400, headers: { 'content-type': 'application/json' } },
  );
  await assert.rejects(
    streamChat({ messages: [] }),
    (error) => error.status === 400 && error.code === 'bad_request',
  );
});

test('client rejects an SSE done event containing an error', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(
    'data: {"done":true,"error":"stream failed"}\n\n',
    { status: 200 },
  );
  await assert.rejects(
    streamChat({ messages: [] }),
    (error) => error.status === 502 && error.code === 'stream_error',
  );
});

test('version markers stay locked and SW avoids redirected /index.html and /sw.js interception', () => {
  const sw = fs.readFileSync('public/sw.js', 'utf8');
  const app = fs.readFileSync('public/js/app.js', 'utf8');
  const guard = fs.readFileSync('public/js/boot-guard.js', 'utf8');
  const html = fs.readFileSync('public/index.html', 'utf8');
  const headers = fs.readFileSync('public/_headers', 'utf8');

  const swVersion = sw.match(/const CACHE_NAME = '([^']+)'/)?.[1];
  const appVersion = app.match(/window\.__YAMIX_UI__ = '([^']+)'/)?.[1];
  const guardVersion = guard.match(/EXPECTED = '([^']+)'/)?.[1];
  const sidebarVersion = html.match(/id="appVersion">([^<]+)<\/small>/)?.[1];

  assert.ok(swVersion, 'SW CACHE_NAME missing');
  assert.equal(appVersion, swVersion);
  assert.equal(guardVersion, swVersion);
  assert.equal(sidebarVersion, swVersion.replace(/^yamix-ui-v/, ''));
  assert.match(app, /getElementById\('appVersion'\)/);

  const shellBlock = sw.match(/const APP_SHELL = \[([\s\S]*?)\];/)?.[1] || '';
  assert.doesNotMatch(shellBlock, /'\/index\.html'/);
  assert.match(sw, /url\.pathname === '\/sw\.js'/);
  assert.match(sw, /!res\.redirected/);
  assert.match(headers, /\/sw\.js\s+Cache-Control:\s*no-store/);
});

test('emoji validator accepts only emoji and rejects text or digits', () => {
  assert.equal(extractSingleEmoji('🔥'), '🔥');
  assert.equal(extractSingleEmoji('🐯'), '🐯');
  assert.equal(extractSingleEmoji('❤️'), '❤️');
  assert.equal(extractSingleEmoji('👨‍💻'), '👨‍💻');
  assert.equal(extractSingleEmoji('a'), '');
  assert.equal(extractSingleEmoji('Привет'), '');
  assert.equal(extractSingleEmoji('123'), '');
  assert.equal(extractSingleEmoji(''), '');
  assert.equal(stripNonEmoji('a🔥b12😎!'), '🔥😎');
});

test('profile tags allow strictly 3 digits and enforce 7-day cooldown', () => {
  assert.equal(isValidNumericTag('007'), true);
  assert.equal(isValidNumericTag('456'), true);
  assert.equal(isValidNumericTag('000'), true);
  assert.equal(isValidNumericTag('7'), false);
  assert.equal(isValidNumericTag('45'), false);
  assert.equal(isValidNumericTag('1234'), false);
  assert.equal(isValidNumericTag('Dev'), false);
  assert.equal(normalizeNumericTag('#4a5b67'), '456');

  const now = 1_700_000_000_000;
  assert.equal(getTagChangeStatus({ tag: '', updatedAt: 0 }, now).allowed, true);
  const blocked = getTagChangeStatus({ tag: '007', updatedAt: now }, now + 24 * 60 * 60 * 1000);
  assert.equal(blocked.allowed, false);
  assert.match(blocked.label, /6 дн\./);
  assert.equal(getTagChangeStatus({ tag: '007', updatedAt: now }, now + TAG_COOLDOWN_MS).allowed, true);
});

test('personality normalization clamps traits and gateway applies sanitized instructions', async () => {
  assert.deepEqual(
    normalizePersonality({ tone: 'unknown', gender: 'invalid', warmth: 9, enthusiasm: -3, formatting: 2, emoji: 'bad' }),
    { tone: 'default', gender: 'auto', warmth: 2, enthusiasm: 0, formatting: 2, emoji: 1 },
  );
  assert.equal(isDefaultPersonality(DEFAULT_PERSONALITY), true);
  assert.equal(isDefaultPersonality({ tone: 'cynical', gender: 'auto', warmth: 1, enthusiasm: 1, formatting: 1, emoji: 1 }), false);
  assert.equal(isDefaultPersonality({ tone: 'default', gender: 'female', warmth: 1, enthusiasm: 1, formatting: 1, emoji: 1 }), false);

  let defaultSystem = '';
  await callGateway(
    { messages: [{ role: 'user', content: 'hi' }], personality: DEFAULT_PERSONALITY },
    async (_model, input) => { defaultSystem = input.messages[0].content; return { response: 'ok' }; },
  );
  assert.doesNotMatch(defaultSystem, /Тон:|Дружелюбие:|Эмодзи:/);
  assert.match(defaultSystem, /подбирай грамматический род естественно/);
  assert.match(defaultSystem, /Род собеседника определяй сам/);

  let customSystem = '';
  await callGateway(
    {
      messages: [{ role: 'user', content: 'hi' }],
      personality: { tone: 'cynical', gender: 'female', warmth: 0, enthusiasm: 2, formatting: 2, emoji: 0 },
    },
    async (_model, input) => { customSystem = input.messages[0].content; return { response: 'ok' }; },
  );
  assert.match(customSystem, /женском роде/);
  assert.match(customSystem, /ироничный/);
  assert.match(customSystem, /Дружелюбие: минимальное/);
  assert.match(customSystem, /Энтузиазм: энергичная/);
  assert.match(customSystem, /заголовки и структурированные списки/);
  assert.match(customSystem, /не используй эмодзи/);

  let profileSystem = '';
  await callGateway(
    {
      messages: [{ role: 'user', content: 'hi' }],
      personality: {
        tone: 'default',
        gender: 'male',
        name: '  Даня\nИванов  ',
        about: 'Люблю TypeScript\n\tи   мобильный UI',
      },
    },
    async (_model, input) => { profileSystem = input.messages[0].content; return { response: 'ok' }; },
  );
  assert.match(profileSystem, /Имя собеседника: «Даня Иванов»/);
  assert.match(profileSystem, /О собеседнике \(учитывай интересы и контекст в ответах\): Люблю TypeScript и мобильный UI/);
  assert.doesNotMatch(profileSystem, /\n/);
});

test('dom svg helper preserves extra class attribute', () => {
  const domSrc = fs.readFileSync('public/js/utils/dom.js', 'utf8');
  assert.match(domSrc, /if \(extra\.class\) node\.setAttribute\('class', extra\.class\)/);
  const cssSrc = fs.readFileSync('public/styles.css', 'utf8');
  assert.match(cssSrc, /\.customize-tone-group\s*\{[^}]*z-index:\s*30/);
});

test('i18n supports strictly Russian and English with matching keys', () => {
  assert.equal(normalizeLang('en'), 'en');
  assert.equal(normalizeLang('ru'), 'ru');
  assert.equal(normalizeLang('fr'), 'ru');
  assert.deepEqual(Object.keys(STRINGS.ru).sort(), Object.keys(STRINGS.en).sort());
  assert.equal(getStrings('en').promptPlaceholder, 'Message…');
  assert.equal(getStrings('ru').promptPlaceholder, 'Напишите…');
});

test('v1.1.0 UI cleanup removes message delete/time and sidebar message counters', () => {
  const threadSrc = fs.readFileSync('public/js/ui/thread.js', 'utf8');
  assert.doesNotMatch(threadSrc, /class:\s*'msg-time'/);
  assert.doesNotMatch(threadSrc, /onDeleteMessage\?\./);
  const sidebarSrc = fs.readFileSync('public/js/ui/sidebar.js', 'utf8');
  assert.doesNotMatch(sidebarSrc, /class:\s*'history-count'/);
});

test('v1.1.1 removes all shadows, places attachments above prompt, and centers scroll-bottom button', () => {
  const cssSrc = fs.readFileSync('public/styles.css', 'utf8');
  const nonNoneShadows = [...cssSrc.matchAll(/box-shadow:\s*([^;}]+)/g)]
    .map((m) => m[1].trim())
    .filter((v) => v !== 'none');
  assert.deepEqual(nonNoneShadows, []);
  assert.doesNotMatch(cssSrc, /drop-shadow|text-shadow/);

  const html = fs.readFileSync('public/index.html', 'utf8');
  const anchorIdx = html.indexOf('class="composer-anchor"');
  const scrollIdx = html.indexOf('id="scrollBottomBtn"');
  assert.ok(anchorIdx > 0 && scrollIdx > anchorIdx);

  const threadSrc = fs.readFileSync('public/js/ui/thread.js', 'utf8');
  assert.match(threadSrc, /wrap\.appendChild\(media\)[\s\S]*wrap\.appendChild\(bubble\)[\s\S]*wrap\.appendChild\(actions\)/);
});

test('v1.1.2 adds gallery/PDF/code lightbox and global sidebar message search button', () => {
  const lightboxSrc = fs.readFileSync('public/js/ui/lightbox.js', 'utf8');
  assert.match(lightboxSrc, /openGallery/);
  assert.match(lightboxSrc, /isPdfItem/);
  assert.match(lightboxSrc, /lightbox-code-lines/);

  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.match(html, /id="sidebarGlobalSearchBtn"/);
  assert.match(html, /id="lightboxNav"/);
  assert.match(html, /id="lightboxCopyBtn"/);

  const sidebarSrc = fs.readFileSync('public/js/ui/sidebar.js', 'utf8');
  assert.match(sidebarSrc, /history-match-mark/);
  assert.match(sidebarSrc, /onSelectChat\?\.\(hit\.chat\.id,\s*rawQuery\)/);
});

test('v1.1.4 adds offline status pill wired to online/offline events', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.match(html, /id="offlinePill"/);
  const appSrc = fs.readFileSync('public/js/app.js', 'utf8');
  assert.match(appSrc, /addEventListener\('online'/);
  assert.match(appSrc, /addEventListener\('offline'/);
  assert.equal(getStrings('ru').offlineLabel, 'Оффлайн');
  assert.equal(getStrings('en').offlineLabel, 'Offline');
});

test('v1.1.6 reveals user message actions on tap and auto-hides after 4s', () => {
  const threadSrc = fs.readFileSync('public/js/ui/thread.js', 'utf8');
  assert.match(threadSrc, /classList\.add\('is-revealed'\)/);
  assert.match(threadSrc, /setTimeout\(hideRevealedUserActions,\s*4000\)/);
  const cssSrc = fs.readFileSync('public/styles.css', 'utf8');
  assert.match(cssSrc, /\.msg-user-wrap\.is-revealed\s+\.msg-actions-user/);
});

test('v1.2.0 puts pencil+Soon on assistant replies, keeps only copy on user tap, hides sidebar search by default, and adds clear About button', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.match(html, /id="sidebarSearchWrap" hidden/);
  assert.match(html, /id="userAboutClearBtn"/);

  const threadSrc = fs.readFileSync('public/js/ui/thread.js', 'utf8');
  assert.match(threadSrc, /onOpenTextActions\?\./);
  assert.match(threadSrc, /userScrolledUp/);
  assert.doesNotMatch(threadSrc, /onEditUser\?\./);

  const cssSrc = fs.readFileSync('public/styles.css', 'utf8');
  const nonNoneShadows = [...cssSrc.matchAll(/box-shadow:\s*([^;}]+)/g)]
    .map((m) => m[1].trim())
    .filter((v) => v !== 'none');
  assert.deepEqual(nonNoneShadows, []);
});

test('v1.3.0 adds Whisper /api/transcribe, text-actions bottom sheet, smart titles, and swipe-dismiss handles', async () => {
  assert.ok(fs.existsSync('functions/api/transcribe.js'));
  const stt = await import('../functions/api/transcribe.js');
  const health = await stt.onRequestGet();
  const hJson = await health.json();
  assert.equal(hJson.ok, true);
  assert.ok(Array.isArray(hJson.models) && hJson.models.includes('@cf/openai/whisper-large-v3-turbo'));

  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.match(html, /id="textActionsSheet"/);
  assert.match(html, /id="textActionsList"/);

  const storeSrc = fs.readFileSync('public/js/store.js', 'utf8');
  assert.match(storeSrc, /export function buildSmartTitle/);

  const settingsSrc = fs.readFileSync('public/js/ui/settings.js', 'utf8');
  assert.match(settingsSrc, /attachSheetSwipeDismiss/);

  const threadSrc = fs.readFileSync('public/js/ui/thread.js', 'utf8');
  assert.doesNotMatch(threadSrc, /savingsPercent/);
  assert.match(threadSrc, /makeCopySwapHandler/);
  assert.match(threadSrc, /highlightMessageByQuery/);

  const taSrc = fs.readFileSync('public/js/ui/text-actions.js', 'utf8');
  assert.match(taSrc, /is-dragging/);
  assert.match(taSrc, /is-swipe-closing/);
  const cssSrc = fs.readFileSync('public/styles.css', 'utf8');
  assert.match(cssSrc, /\.sheet\.is-dragging/);
});

test('v1.3.2 wires History API back navigation and 1:1 finger-tracking sidebar drag', () => {
  const appSrc = fs.readFileSync('public/js/app.js', 'utf8');
  assert.match(appSrc, /yamixOverlay/);
  assert.match(appSrc, /closeTopOverlay/);
  assert.match(appSrc, /addEventListener\('popstate'/);

  const sidebarSrc = fs.readFileSync('public/js/ui/sidebar.js', 'utf8');
  assert.match(sidebarSrc, /applyDrawerProgress/);
  assert.match(sidebarSrc, /is-swipe-settling/);
  assert.match(sidebarSrc, /hasBlockingOverlay/);

  const cssSrc = fs.readFileSync('public/styles.css', 'utf8');
  assert.match(cssSrc, /\.sidebar\.is-dragging/);
});

test('v1.3.3 adds Enter-to-send toggle defaulting to off', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.match(html, /id="optEnterToSend"/);
  const storeSrc = fs.readFileSync('public/js/store.js', 'utf8');
  assert.match(storeSrc, /enterToSend:\s*false/);
  const composerSrc = fs.readFileSync('public/js/ui/composer.js', 'utf8');
  assert.match(composerSrc, /enterToSend/);
});

test('v1.4.1 removes global Memory tab from settings while preserving enterToSend persistence', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.doesNotMatch(html, /id="tabBtnMemory"/);
  assert.doesNotMatch(html, /id="tabPanelMemory"/);
  assert.doesNotMatch(html, /id="memoryEditor"/);

  const storeSrc = fs.readFileSync('public/js/store.js', 'utf8');
  assert.doesNotMatch(storeSrc, /delete merged\.enterToSend/);
  assert.match(storeSrc, /delete merged\.memory/);

  const cssSrc = fs.readFileSync('public/styles.css', 'utf8');
  const nonNoneShadows = [...cssSrc.matchAll(/box-shadow:\s*([^;}]+)/g)]
    .map((m) => m[1].trim())
    .filter((v) => v !== 'none');
  assert.deepEqual(nonNoneShadows, []);
});

test('v2.3.0 keeps single composer model trigger, global pinned Max router, real SVG logos, and auto image routing', async () => {
  const { MAX_ROUTER, MODEL_TABS, MODEL_CATALOG, isImageModel, isImagePrompt } = await import('../public/js/models.js');
  assert.deepEqual(MODEL_TABS.map((t) => t.id), ['text', 'code', 'image']);
  assert.equal(MAX_ROUTER.id, 'auto');
  assert.equal(MAX_ROUTER.router, true);
  assert.ok(!MODEL_CATALOG.text.some((m) => m.router));
  assert.ok(!MODEL_CATALOG.code.some((m) => m.router));
  assert.ok(!MODEL_CATALOG.image.some((m) => m.router));
  assert.ok(MODEL_CATALOG.text.some((m) => m.id === 'unorouter:claude-haiku-5-5:free'));
  assert.ok(MODEL_CATALOG.text.some((m) => m.id === 'unorouter:gpt-4.1:free'));
  assert.ok(MODEL_CATALOG.text.some((m) => m.id === 'cheapllm:qwen4-35b-a3b'));
  assert.equal(isImageModel('img:black-forest-labs/flux.1-schnell'), true);
  assert.equal(isImageModel('gemini:gemini-2.5-flash'), false);
  assert.equal(isImagePrompt('Нарисуй минималистичный логотип'), true);
  assert.equal(isImagePrompt('Draw a sunset over the ocean'), true);
  assert.equal(isImagePrompt('Объясни квантовую физику'), false);

  const imgFn = await import('../functions/api/image.js');
  const health = await imgFn.onRequestGet({ env: {} });
  const hJson = await health.json();
  assert.equal(hJson.ok, true);

  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.doesNotMatch(html, /id="modelTriggerBtn"/);
  assert.match(html, /id="modelPicker"/);
  assert.match(html, /id="modelMaxPinned"/);
  assert.match(html, /id="modelSheet"/);
  assert.equal([...html.matchAll(/data-model-tab=/g)].length, 3);
  assert.doesNotMatch(html, /<span class="soon-pill">Soon<\/span>/);
  assert.match(html, /id="appVersion">1\.91</);

  const domSrc = fs.readFileSync('public/js/utils/dom.js', 'utf8');
  assert.match(domSrc, /if\s*\(!opts\?\.allow\)\s*return;/);
  const appSrc2 = fs.readFileSync('public/js/app.js', 'utf8');
  assert.match(appSrc2, /showToast\(s\.toastDeleted,\s*2200,\s*\{\s*allow:\s*true\s*\}\)/);
  const sbSrc = fs.readFileSync('public/js/ui/sidebar.js', 'utf8');
  assert.match(sbSrc, /showToast\(s\.toastDeleted,\s*2200,\s*\{\s*allow:\s*true\s*\}\)/);

  const pickerSrc = fs.readFileSync('public/js/ui/model-picker.js', 'utf8');
  assert.match(pickerSrc, /attachSheetSwipeDismiss/);
  const appSrc = fs.readFileSync('public/js/app.js', 'utf8');
  assert.match(appSrc, /generateImage\(/);
  assert.match(appSrc, /isImagePrompt\(/);
  assert.match(appSrc, /TEXT_ACTION_PROMPTS/);
});

test("v2.4.1 adds edge rate limiting on /api/chat and /api/image, live usage tracker, and cleans up repo layout", async () => {
  const chatFn = await import("../functions/api/chat.js");
  const imgFn = await import("../functions/api/image.js");

  const chatH = await (await chatFn.onRequest({ request: new Request("https://x/api/chat"), env: {} })).json();
  assert.equal(chatH.rateLimit.chatPerMin, 45);
  const imgH = await (await imgFn.onRequestGet()).json();
  assert.equal(imgH.rateLimit.imagePerMin, 15);

  // Trigger image rate limit on a dedicated test IP (invalid JSON avoids network calls)
  let lastStatus = 0;
  for (let i = 0; i < 16; i++) {
    const res = await imgFn.onRequestPost({
      request: new Request("https://x/api/image", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.99" },
        body: "{bad",
      }),
      env: {},
    });
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429);

  // Verify usage tracker math
  const u = await import("../public/js/usage-tracker.js");
  assert.equal(u.PROVIDER_LIMITS.length, 11);
  assert.equal(u.formatCountdown(u.getMsUntilReset("minute", new Date("2026-12-19T14:20:30Z"))), "00:30");

  // Verify cleaned repo layout
  assert.ok(fs.existsSync("docs/AUDIT.md"));
  assert.ok(!fs.existsSync("AUDIT.md"));
  assert.ok(!fs.existsSync("public/assets/yamix-logo-dark.webp"));
});

test("v2.5.0 adds volumetric speedometer quota gauge, removes operation limits table, and shows per-model percentages", async () => {
  const { getQuotaColor, buildGaugeSvg, createUsageTracker } = await import("../public/js/usage-tracker.js");
  assert.equal(getQuotaColor(100), "#22c55e");
  assert.equal(getQuotaColor(50), "rgb(234, 179, 8)");
  assert.equal(getQuotaColor(25), "rgb(249, 115, 22)");
  assert.equal(getQuotaColor(5), "#ef4444");
  const svgStr = buildGaugeSvg(78, 36);
  assert.match(svgStr, /<svg/);
  assert.match(svgStr, />78\.0</);

  const tracker = createUsageTracker();
  const snap = tracker.getSnapshot();
  assert.equal(snap.totalRemainingPct, 100);
  assert.ok(snap.totalLimit > 15000);
  assert.equal(tracker.getModelRemainingPct("gemini:gemini-2.5-flash"), 100);

  const html = fs.readFileSync("public/index.html", "utf8");
  assert.doesNotMatch(html, /id="limitsTableCard"/);
  assert.match(html, /id="quotaGaugeBtn"/);
  assert.match(html, /id="totalQuotaGauge"/);
  assert.match(html, /id="modelSheet"/);
});

test("v2.6.0 adds keyless OVHcloud and BlockRun providers to gateway, catalog, logos, and usage tracker", async () => {
  const { onRequest } = await import("../functions/api/chat.js");
  const healthRes = await onRequest({
    request: new Request("https://yamix-ai.pages.dev/api/chat", { method: "GET" }),
    env: {},
  });
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.version, "1.91");
  assert.equal(health.providers.ovhKeyless, true);
  assert.equal(health.providers.blockrunKeyless, true);

  const chatSrc = fs.readFileSync("functions/api/chat.js", "utf8");
  assert.match(chatSrc, /async function viaOpenAiKeyless\(/);
  assert.match(chatSrc, /ovh:DeepSeek-V4\.1-Flash-1017/);
  assert.match(chatSrc, /blockrun:poolside\/laguna-xs-2\.1/);

  const { MODEL_CATALOG, findModelById } = await import("../public/js/models.js");
  assert.ok(MODEL_CATALOG.text.some((m) => m.id === "ovh:Qwen3.5-397B-A17B"));
  assert.ok(MODEL_CATALOG.text.some((m) => m.id === "blockrun:poolside/laguna-xs-2.1"));
  assert.ok(MODEL_CATALOG.code.some((m) => m.id === "blockrun:poolside/laguna-xs-2.1"));
  assert.equal(findModelById("ovh:DeepSeek-V4.1-Flash-1017").isBackup, true);
  assert.equal(findModelById("ovh:gpt-oss-120b").isBackup, true);
  assert.equal(findModelById("img:cf/@cf/black-forest-labs/flux-1-schnell").isBackup, true);

  const pickerSrc = fs.readFileSync("public/js/ui/model-picker.js", "utf8");
  assert.match(pickerSrc, /brand === 'ovh'/);
  assert.match(pickerSrc, /brand === 'blockrun'/);

  const { createUsageTracker } = await import("../public/js/usage-tracker.js");
  const tracker = createUsageTracker();
  const snap = tracker.getSnapshot();
  assert.equal(snap.providers.length, 11);
  assert.equal(snap.totalLimit, 19425);
  assert.equal(tracker.getModelRemainingPct("ovh:DeepSeek-V4.1-Flash-1017"), 100);
  assert.equal(tracker.getModelRemainingPct("blockrun:poolside/laguna-xs-2.1"), 100);
});

test("v2.7.0 groups duplicate models with collapsible backup model toggle and label", async () => {
  const { MODEL_CATALOG, findModelById } = await import("../public/js/models.js");
  // No duplicate top-level rows for models that have backups
  assert.ok(!MODEL_CATALOG.text.some((m) => m.id === "ovh:DeepSeek-V4.1-Flash-1017"));
  assert.ok(!MODEL_CATALOG.text.some((m) => m.id === "ovh:gpt-oss-120b"));
  assert.ok(!MODEL_CATALOG.code.some((m) => m.id === "ovh:DeepSeek-V4.1-Flash-1017"));
  assert.ok(!MODEL_CATALOG.image.some((m) => m.id === "img:cf/@cf/black-forest-labs/flux-1-schnell"));

  // Backups attached under primary models
  const dsText = MODEL_CATALOG.text.find((m) => m.id === "poll:deepseek/deepseek-v4.1-flash-1017");
  assert.equal(dsText?.backups?.[0]?.id, "ovh:DeepSeek-V4.1-Flash-1017");
  const gptText = MODEL_CATALOG.text.find((m) => m.id === "groq:openai/gpt-oss-120b");
  assert.equal(gptText?.backups?.[0]?.id, "ovh:gpt-oss-120b");
  const fluxImg = MODEL_CATALOG.image.find((m) => m.id === "img:black-forest-labs/flux.1-schnell");
  assert.equal(fluxImg?.backups?.[0]?.id, "img:cf/@cf/black-forest-labs/flux-1-schnell");

  // findModelById resolves backups with category and providerLabel
  const resolved = findModelById("ovh:DeepSeek-V4.1-Flash-1017");
  assert.equal(resolved.isBackup, true);
  assert.equal(resolved.providerLabel, "OVHcloud");
  assert.equal(resolved.category, "text");

  const pickerSrc = fs.readFileSync("public/js/ui/model-picker.js", "utf8");
  assert.match(pickerSrc, /model-backup-toggle/);
  assert.match(pickerSrc, /Резервная модель/);
  assert.match(pickerSrc, /Backup model/);

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.match(css, /\.model-backups-list/);
  assert.match(css, /\.model-row-backup/);
});

test("v2.7.1 styles toggle switches to match reference screenshot (white ON track / outlined OFF track)", () => {
  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.match(css, /\.switch-row input\[type="checkbox"\][\s\S]*?width:\s*45px;[\s\S]*?height:\s*28px;[\s\S]*?border:\s*2px solid #595959;/);
  assert.match(css, /\.switch-row input\[type="checkbox"\]:checked\s*\{[\s\S]*?background:\s*#ffffff;[\s\S]*?border-color:\s*#ffffff;/);
  assert.match(css, /\.switch-row input\[type="checkbox"\]:checked::after\s*\{[\s\S]*?width:\s*21px;[\s\S]*?height:\s*21px;[\s\S]*?background:\s*#212121;/);
});

test("v1.71 updates voice input to auto-lang fading waveform, white square stop, no pause/send while recording, and dismissable error card", () => {
  const html = fs.readFileSync("public/index.html", "utf8");
  assert.match(html, /id="voiceWave"/);
  assert.match(html, /id="voiceStopBtn"/);
  assert.match(html, /id="voiceErrorCard"/);
  assert.match(html, /id="voiceErrorCloseBtn"/);
  assert.doesNotMatch(html, /id="voicePauseBtn"/);
  assert.doesNotMatch(html, /id="voiceLangBtn"/);
  assert.doesNotMatch(html, /id="voiceDoneBtn"/);

  const voiceSrc = fs.readFileSync("public/js/voice.js", "utf8");
  assert.doesNotMatch(voiceSrc, /recognition\.lang\s*=/);
  assert.match(voiceSrc, /onNoSpeech/);
  assert.match(voiceSrc, /onLevel/);

  const appSrc = fs.readFileSync("public/js/app.js", "utf8");
  assert.doesNotMatch(appSrc, /form\.append\('language'/);
  assert.match(appSrc, /не совсем расслышал/);

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.match(css, /\.voice-wave[\s\S]*?mask-image:\s*linear-gradient/);
  assert.match(css, /\.voice-stop-btn/);
  assert.match(css, /\.voice-error-card/);
});

test("v1.72 displays selected model brand icon inside composer model picker button", () => {
  const html = fs.readFileSync("public/index.html", "utf8");
  assert.match(html, /id="modelPickerIcon"/);
  const pickerSrc = fs.readFileSync("public/js/ui/model-picker.js", "utf8");
  assert.match(pickerSrc, /composerTriggerIcon\.appendChild\(createBrandBadge\(info\.brand\)\)/);
  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.match(css, /\.model-picker-icon/);
});

test("v1.73 fixes duplicate gauge gradient IDs, guards AudioContext close, skips idle limits re-renders, and adds smooth animations", async () => {
  const { buildGaugeSvg } = await import("../public/js/usage-tracker.js");
  const g1 = buildGaugeSvg(80, 36, "composer");
  const g2 = buildGaugeSvg(80, 74, "hero");
  assert.match(g1, /id="qgTrack-composer"/);
  assert.match(g2, /id="qgTrack-hero"/);

  const settingsSrc = fs.readFileSync("public/js/ui/settings.js", "utf8");
  assert.match(settingsSrc, /if \(activeTab !== 'limits'\) return;/);
  assert.match(settingsSrc, /lastHeroGaugePct !== snap\.totalRemainingPct/);

  const voiceSrc = fs.readFileSync("public/js/voice.js", "utf8");
  assert.match(voiceSrc, /audioCtx\.state !== 'closed'/);

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.match(css, /@keyframes yamix-expand-in/);
  assert.match(css, /@keyframes yamix-pop-in/);
  assert.match(css, /@keyframes yamix-slide-up-in/);
  assert.match(css, /overscroll-behavior:\s*contain/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test("v1.74 formats quota percentages with 2 decimals + leading zero in Limits tab and 1 decimal in composer gauge", async () => {
  const { formatQuotaPct, buildGaugeSvg } = await import("../public/js/usage-tracker.js");
  assert.equal(formatQuotaPct(99.9948, "detail"), "99.99");
  assert.equal(formatQuotaPct(32.88, "detail"), "32.88");
  assert.equal(formatQuotaPct(0.6, "detail"), "00.60");
  assert.equal(formatQuotaPct(100, "detail"), "100.00");

  assert.equal(formatQuotaPct(99.9948, "compact"), "99.9");
  assert.equal(formatQuotaPct(50.56, "compact"), "50.5");
  assert.equal(formatQuotaPct(1.74, "compact"), "1.7");
  assert.equal(formatQuotaPct(100, "compact"), "100");

  assert.match(buildGaugeSvg(99.9948, 36, "composer", "compact"), />99\.9</);
  assert.match(buildGaugeSvg(0.6, 74, "hero", "detail"), />00\.60</);
});

test("v1.75 adds provider cooldowns + live status, sandboxed HTML/SVG preview, context compact, Continue button, and TTS bar (no Vaaya)", async () => {
  const { onRequest } = await import("../functions/api/chat.js");
  const res = await onRequest({
    request: new Request("https://yamix-ai.pages.dev/api/chat", { method: "GET" }),
    env: {},
  });
  const body = await res.json();
  assert.equal(body.version, "1.91");
  assert.equal(body.providers.vaaya, undefined);
  assert.equal(body.status.vaaya, undefined);
  assert.equal(body.status.ovh, "ok");
  assert.equal(body.status.blockrun, "ok");

  const html = fs.readFileSync("public/index.html", "utf8");
  assert.match(html, /id="codePreviewModal"/);
  assert.match(html, /id="codePreviewFrame"\s+sandbox="allow-scripts"/);
  assert.doesNotMatch(html, /sandbox="[^"]*allow-same-origin/);
  assert.match(html, /id="ttsBar"/);
  assert.match(html, /id="contextCard"/);
  assert.match(html, /id="compactChatBtn"/);

  const md = fs.readFileSync("public/js/utils/markdown.js", "utf8");
  assert.match(md, /yamix:preview-code/);

  const threadSrc = fs.readFileSync("public/js/ui/thread.js", "utf8");
  assert.match(threadSrc, /msg-continue-btn/);

  const voiceSrc = fs.readFileSync("public/js/voice.js", "utf8");
  assert.match(voiceSrc, /export function toggleSpeechPause/);
  assert.match(voiceSrc, /export function cycleSpeechRate/);

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.match(css, /\.provider-status-dot\.is-cooldown/);
  assert.match(css, /\.tts-bar/);
});

test("v1.77 removes manual slash commands, fixes Settings swipe-refresh & requires 70% swipe to close, keeps offline artillery & TTFT telemetry", async () => {
  const local = await import("../public/js/local-engine.js");
  assert.equal(local.SLASH_COMMANDS, undefined);
  assert.equal(local.parseSlashCommand, undefined);
  assert.match(local.tryLocal('json: {"a":1}'), /JSON валиден/);
  assert.match(local.tryLocal("stats: 10, 20, 30"), /Среднее: \*\*20\*\*/);
  assert.match(local.tryLocal("2048 мб в гб"), /2 ГБ/);
  assert.match(local.tryLocal("#ff0088"), /rgb\(255, 0, 136\)/);
  assert.match(local.tryLocal("rgb(255, 0, 136)"), /#FF0088/);
  assert.match(local.tryLocal("100 °C в K"), /373\.15 K/);
  assert.match(local.tryLocal("jwt: " + btoa(JSON.stringify({ alg: "HS256" })) + "." + btoa(JSON.stringify({ sub: "yamix" })) + ".sig"), /yamix/);

  const html = fs.readFileSync("public/index.html", "utf8");
  assert.doesNotMatch(html, /id="slashMenu"/);

  const settingsSrc = fs.readFileSync("public/js/ui/settings.js", "utf8");
  assert.match(settingsSrc, /closeRatio:\s*0\.7,\s*strictRatio:\s*true/);
  assert.match(settingsSrc, /classList\.remove\('is-settled'\)/);

  const taSrc = fs.readFileSync("public/js/ui/text-actions.js", "utf8");
  assert.match(taSrc, /deltaY >= h \* closeRatio/);
  assert.match(taSrc, /is-settled/);

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.match(css, /\.sheet\.is-settled/);
  assert.doesNotMatch(css, /\.slash-menu/);

  const { createUsageTracker } = await import("../public/js/usage-tracker.js");
  const tr = createUsageTracker();
  tr.recordChat({ provider: "groq", ttftMs: 320, tokPerSec: 95 });
  const groq = tr.getSnapshot().providers.find((p) => p.id === "groq");
  assert.equal(groq.ttftMs, 320);
  assert.equal(groq.tokPerSec, 95);
});

test("v1.78 changes pencil Rewrite action to insert reply text directly into the composer input", async () => {
  const { getStrings } = await import("../public/js/utils/i18n.js");
  assert.equal(getStrings("ru").taRewrite, "Вставить в поле ввода");
  assert.equal(getStrings("en").taRewrite, "Insert into input");

  const appSrc = fs.readFileSync("public/js/app.js", "utf8");
  assert.ok(appSrc.includes("if (actionId === 'rewrite' && target?.text)"));
  assert.ok(appSrc.includes("composer.setValue(target.text, true)"));
  assert.ok(appSrc.includes("setSelectionRange(end, end)"));
});

test("v1.79 removes assistant header logo while keeping model name, and adds footer duration | relative time", () => {
  const th = fs.readFileSync("public/js/ui/thread.js", "utf8");
  assert.ok(!th.includes("el('img', { class: 'msg-head-logo'"));
  assert.ok(th.includes("class: 'msg-head-name'"));
  assert.ok(th.includes("class: 'msg-foot-time'"));
  assert.ok(th.includes("function formatDurationCompact("));
  assert.ok(th.includes("function formatRelativeAgo("));

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.ok(css.includes(".msg-foot-time {"));
});

test("v1.80 streams reasoning tokens & <think> tags with shimmering brain Thinking..., auto-collapse Thought for X, and brain/chevron toggle", async () => {
  const chatSrc = fs.readFileSync("functions/api/chat.js", "utf8");
  assert.ok(chatSrc.includes("function extractReasoning("));
  assert.ok(chatSrc.includes("reasoning_content"));
  assert.ok(chatSrc.includes("p.thought"));

  const apiSrc = fs.readFileSync("public/js/chat-api.js", "utf8");
  assert.ok(apiSrc.includes("routeDeltaWithThinkTags"));
  assert.ok(apiSrc.includes("onReasoning"));

  const th = fs.readFileSync("public/js/ui/thread.js", "utf8");
  assert.ok(th.includes("Thinking..."));
  assert.ok(th.includes("Thought for "));
  assert.ok(th.includes("trace-icon-brain"));
  assert.ok(th.includes("trace-icon-chevron"));
  assert.ok(th.includes("trace-shimmer"));
  assert.ok(th.includes("trace-pulse-dot"));

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.ok(css.includes("@keyframes yamix-thinking-shimmer"));
  assert.ok(css.includes(".trace-box[open]:not(.is-thinking) .trace-icon-brain"));
  assert.ok(css.includes(".trace-box:not([open]) .trace-icon-chevron"));
});

test("v1.85 enforces agent gender (М/Ж), user name, and preferences with profile anchor in long chats", async () => {
  const longHistory = [];
  for (let i = 1; i <= 10; i++) {
    longHistory.push({ role: "user", content: `Вопрос ${i} о коде и интерфейсе` });
    longHistory.push({ role: "assistant", content: `Ответ ${i} с деталями` });
  }
  let captured = [];
  await callGateway(
    {
      messages: longHistory,
      personality: {
        tone: "friendly",
        gender: "female",
        name: "Артём",
        about: "Люблю краткие примеры на JS",
      },
    },
    async (_model, input) => {
      captured = input.messages;
      return { response: "ok" };
    },
  );
  const sysJoined = captured.filter((m) => m.role === "system").map((m) => m.content).join(" || ");
  assert.ok(sysJoined.includes("СТРОГО в женском роде"));
  assert.ok(sysJoined.includes("не путай род агента с родом собеседника"));
  assert.ok(sysJoined.includes("Артём"));
  assert.ok(sysJoined.includes("Люблю краткие примеры на JS"));
  assert.ok(sysJoined.includes("[Активный профиль и род агента]"));

  const settingsSrc = fs.readFileSync("public/js/ui/settings.js", "utf8");
  assert.ok(settingsSrc.includes("genderNoteMale"));
  assert.ok(settingsSrc.includes("genderNoteFemale"));
  const appSrc = fs.readFileSync("public/js/app.js", "utf8");
  assert.ok((appSrc.match(/displayName \|\| ''/g) || []).length >= 2);
});

test("v1.86 renders Activity Stream matching screenshots (Search citations, Explored, Edited files, Running commands shimmer, File Artifact cards)", () => {
  const th = fs.readFileSync("public/js/ui/thread.js", "utf8");
  assert.ok(th.includes("Searched for "));
  assert.ok(th.includes("act-cite-num"));
  assert.ok(th.includes("act-cite-title"));
  assert.ok(th.includes("Explored"));
  assert.ok(th.includes("Edited files"));
  assert.ok(th.includes("act-path-chip"));
  assert.ok(th.includes("Running commands"));
  assert.ok(th.includes("Running Sandbox"));
  assert.ok(th.includes("act-file-card"));
  assert.ok(th.includes("act-file-ext"));
  assert.ok(th.includes("Calculated"));
  assert.ok(th.includes("Checked time"));
  assert.ok(th.includes("Checked JSON"));

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.ok(css.includes(".act-cite-title"));
  assert.ok(css.includes("#2d9cdb"));
  assert.ok(css.includes(".act-file-card"));
  assert.ok(css.includes(".act-path-chip"));

  const orch = fs.readFileSync("functions/tools/orchestrator.js", "utf8");
  assert.ok(orch.includes("entry.sources ="));
  assert.ok(orch.includes("kind = 'edit'"));
  assert.ok(orch.includes("kind = 'read'"));
});

test("v1.90 ships page_reader, JS sandbox runner, TTS auto-speak/hands-free, JSON backup, and router analytics", () => {
  const html = fs.readFileSync("public/index.html", "utf8");
  assert.ok(html.includes('id="optTtsAutoSpeak"'));
  assert.ok(html.includes('id="optTtsHandsFree"'));
  assert.ok(html.includes('id="optTtsRate"'));
  assert.ok(html.includes('id="optTtsVoice"'));
  assert.ok(html.includes('id="routerAnalyticsCard"'));
  assert.ok(html.includes('sandbox="allow-scripts"'));

  const appSrc = fs.readFileSync("public/js/app.js", "utf8");
  assert.ok(appSrc.includes("buildJsSandboxDoc"));
  assert.ok(appSrc.includes("ttsAutoSpeak"));
  assert.ok(appSrc.includes("ttsHandsFree"));
  assert.ok(appSrc.includes("recordSearchStats"));

  const settingsSrc = fs.readFileSync("public/js/ui/settings.js", "utf8");
  assert.ok(settingsSrc.includes("yamix-backup-"));
  assert.ok(settingsSrc.includes("routerStats"));
});

test("v1.91 adds interactive ask_user card UI and COMMAND/STDOUT/STDERR sandbox terminal blocks", () => {
  const th = fs.readFileSync("public/js/ui/thread.js", "utf8");
  assert.ok(th.includes("function renderAskUserCard("));
  assert.ok(th.includes("ask-card"));
  assert.ok(th.includes("ask-skip-btn"));
  assert.ok(th.includes("ask-submit-btn"));
  assert.ok(th.includes("act-term-box"));
  assert.ok(th.includes("'COMMAND'"));
  assert.ok(th.includes("'STDOUT'"));
  assert.ok(th.includes("'STDERR'"));

  const css = fs.readFileSync("public/styles.css", "utf8");
  assert.ok(css.includes(".ask-card"));
  assert.ok(css.includes(".ask-radio.is-selected"));
  assert.ok(css.includes(".act-term-box"));

  const appSrc = fs.readFileSync("public/js/app.js", "utf8");
  assert.ok(appSrc.includes("onAskUserSubmit"));
  assert.ok(appSrc.includes("onAskUserSkip"));
});
