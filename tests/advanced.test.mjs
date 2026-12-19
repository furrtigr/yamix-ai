import test from 'node:test';
import assert from 'node:assert/strict';
import { compressWithChunkRetrieval, scoreChunks, splitIntoChunks } from '../functions/chunking.js';
import { createScratchpadTool } from '../functions/tools/scratchpad.js';
import { createToolRegistry, createToolSandbox, defaultRegistry, defaultSandbox } from '../functions/tools/index.js';
import { createRequestBudget, MAX_SUB_REQUESTS } from '../functions/router.js';
import {
  buildChecklistPrompt,
  extractRequirementChecklist,
  runDeepResearch,
  runGenerateTestFix,
  runMultiStepPipeline,
  runPanelBestOfN,
  verifyDraftWithSandbox,
} from '../functions/orchestrator-advanced.js';
import { onRequest as researchHandler } from '../functions/api/research.js';

test('Chunking + Retrieval splits oversized documents and retrieves the highest-scoring needle chunk', () => {
  const filler = 'Обычный фоновый текст о погоде и общих темах без нужного термина. '.repeat(25);
  const needle = 'СЕКРЕТНАЯ_МЕТКА: квота сервера ровно 4200 запросов в минуту.\n';
  const big = [filler, filler, filler, needle + filler, filler, filler].join('\n\n');

  const chunks = splitIntoChunks(big, { chunkSize: 1200, overlap: 150 });
  assert.ok(chunks.length >= 4);

  const scored = scoreChunks(chunks, 'какая квота сервера СЕКРЕТНАЯ_МЕТКА?');
  const top = [...scored].sort((a, b) => b.score - a.score)[0];
  assert.ok(top.text.includes('4200'));

  const compressed = compressWithChunkRetrieval(big, 'какая квота сервера СЕКРЕТНАЯ_МЕТКА?', {
    triggerChars: 2000,
    maxOutputChars: 5500,
    chunkSize: 1200,
    topK: 4,
  });
  assert.equal(compressed.chunked, true);
  assert.ok(compressed.text.includes('4200'));
  assert.ok(compressed.text.length <= 5500);
});

test('Scratchpad tool persists notes across calls, supports search/append/delete, and blocks path traversal', async () => {
  const localMap = new Map();
  const tool = createScratchpadTool(localMap);
  const reg = createToolRegistry([tool]);
  const sb = createToolSandbox();

  const w1 = await sb.execute(reg, 'scratchpad', { action: 'write', path: 'plan.md', content: 'Step 1: router\nStep 2: memory' });
  assert.equal(w1.ok, true);

  const w2 = await sb.execute(reg, 'scratchpad', { action: 'write', path: 'plan.md', content: 'Step 3: chunking', append: true });
  assert.equal(w2.ok, true);

  const rd = await sb.execute(reg, 'scratchpad', { action: 'read', path: 'plan.md' });
  assert.equal(rd.data.found, true);
  assert.ok(rd.data.content.includes('Step 3: chunking'));

  const sr = await sb.execute(reg, 'scratchpad', { action: 'search', query: 'memory' });
  assert.equal(sr.data.count, 1);
  assert.equal(sr.data.matches[0].line, 2);

  const ls = await sb.execute(reg, 'scratchpad', { action: 'list' });
  assert.equal(ls.data.count, 1);

  const traversal = await sb.execute(reg, 'scratchpad', { action: 'read', path: '../etc/passwd' });
  assert.equal(traversal.ok, false);
  assert.match(traversal.error, /Invalid scratchpad path/i);

  const del = await sb.execute(reg, 'scratchpad', { action: 'delete', path: 'plan.md' });
  assert.equal(del.data.deleted, true);
});

test('Checklist Guard and Generate->Test->Fix verify JSON/math artifacts in sandbox within budget <= 10', async () => {
  const prompt = 'Сделай следующее:\n1. Добавь роутер\n2. Не ломай тесты\n3. Проверь JSON';
  const items = extractRequirementChecklist(prompt);
  assert.equal(items.length, 3);
  assert.ok(buildChecklistPrompt(items).includes('[Yamix Checklist Guard]'));

  const badDraft = 'Вот результат:\n```json\n{"a": }\n```\nПроверка: 12 * 3 = 40';
  const check = await verifyDraftWithSandbox(badDraft, { registry: defaultRegistry, sandbox: defaultSandbox });
  assert.equal(check.ok, false);
  assert.equal(check.issues.length, 2);

  const fixed = await runGenerateTestFix({
    initialDraft: badDraft,
    registry: defaultRegistry,
    sandbox: defaultSandbox,
    budget: createRequestBudget(MAX_SUB_REQUESTS),
    fixDraft: async () => 'Исправлено:\n```json\n{"a": 1}\n```\nПроверка: 12 * 3 = 36',
  });
  assert.equal(fixed.ok, true);
  assert.equal(fixed.rounds, 1);
  assert.ok(fixed.budget.used <= 10);
});

test('Panel Best-of-3, Multi-step Pipeline, and Deep Research all respect hard cap MAX_SUB_REQUESTS = 10', async () => {
  const b1 = createRequestBudget(MAX_SUB_REQUESTS);
  const panel = await runPanelBestOfN({
    query: 'Compare SQL and NoSQL',
    targets: ['gemini:a', 'groq:b', 'cohere:c'],
    judgeTarget: 'unorouter:judge',
    budget: b1,
    callTarget: async (target) => (target.includes('judge') ? 'Combined best answer' : `Answer from ${target}`),
  });
  assert.equal(panel.judged, true);
  assert.equal(panel.candidates.length, 3);
  assert.equal(panel.budget.used, 4);
  assert.ok(panel.budget.used <= 10);

  const b2 = createRequestBudget(MAX_SUB_REQUESTS);
  const pipe = await runMultiStepPipeline({
    query: 'Design caching',
    checklist: ['L1', 'L2'],
    budget: b2,
    callRole: async (role) => {
      if (role === 'planner') return '["Task A", "Task B", "Task C"]';
      if (role === 'executor') return 'Partial output';
      if (role === 'critic') return 'No critical bugs';
      return 'Final synthesized design';
    },
  });
  assert.equal(pipe.partsCount, 3);
  assert.equal(pipe.text, 'Final synthesized design');
  assert.equal(pipe.budget.used, 6);
  assert.ok(pipe.budget.used <= 10);

  // Mocked web_search registry for deterministic Deep Research test
  const mockReg = createToolRegistry([
    {
      name: 'web_search',
      description: 'Mock web search tool.',
      permissions: ['network'],
      parameters: { type: 'object', properties: { query: { type: 'string' }, maxResults: { type: 'integer' } }, required: ['query'] },
      execute: (args) => ({
        results: [
          { title: `Result for ${args.query}`, snippet: 'info', url: `https://example.com/${encodeURIComponent(args.query)}` },
          { title: 'Shared URL', snippet: 'dup', url: 'https://example.com/shared' },
        ],
      }),
    },
  ]);
  const b3 = createRequestBudget(MAX_SUB_REQUESTS);
  const res = await runDeepResearch({
    query: 'DeepSeek V4',
    registry: mockReg,
    sandbox: defaultSandbox,
    budget: b3,
    synthesize: async ({ sources }) => `Synthesized from ${sources.length} unique sources`,
  });
  assert.equal(res.sourcesCount, 4); // 3 unique + 1 deduped shared
  assert.equal(res.synthesis, 'Synthesized from 4 unique sources');
  assert.ok(res.budget.used <= 10);
});

test('/api/research endpoint exposes capabilities and handles checklist & verify modes', async () => {
  const getRes = await researchHandler({ request: new Request('https://yamix-ai.pages.dev/api/research', { method: 'GET' }) });
  assert.equal(getRes.status, 200);
  const meta = await getRes.json();
  assert.equal(meta.version, '1.84');
  assert.equal(meta.maxSubRequests, 10);

  const verifyRes = await researchHandler({
    request: new Request('https://yamix-ai.pages.dev/api/research', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'verify', draft: '```json\n{"ok": true}\n```\n10 + 5 = 15' }),
    }),
  });
  assert.equal(verifyRes.status, 200);
  const vj = await verifyRes.json();
  assert.equal(vj.ok, true);
  assert.equal(vj.issues.length, 0);
});
