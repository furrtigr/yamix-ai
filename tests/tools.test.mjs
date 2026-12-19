import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BUILTIN_TOOLS,
  createToolRegistry,
  createToolSandbox,
  defaultRegistry,
  defaultSandbox,
  parseModelToolCalls,
  planAutoToolCalls,
  runAgentToolLoop,
  runToolOrchestrator,
  stripToolCallTags,
  TOOLS_API_VERSION,
} from '../functions/tools/index.js';
import { onRequest as toolsHandler } from '../functions/api/tools.js';

test('Tool Registry enforces all 4 required properties (name, description, parameters, execute)', () => {
  assert.equal(TOOLS_API_VERSION, '1.91');
  assert.equal(BUILTIN_TOOLS.length, 7);
  for (const t of BUILTIN_TOOLS) {
    assert.equal(typeof t.name, 'string');
    assert.equal(typeof t.description, 'string');
    assert.equal(t.parameters?.type, 'object');
    assert.equal(typeof t.execute, 'function');
  }

  const reg = createToolRegistry();
  assert.throws(() => reg.register({ name: 'bad', description: 'missing params and exec' }));
  assert.throws(() => reg.register({ name: 'BadName', description: 'uppercase invalid', parameters: { type: 'object' }, execute: () => 1 }));
  // Register dup_tool and ensure duplicate throws:
  const reg2 = createToolRegistry();
  reg2.register({ name: 'dup_tool', description: 'valid tool desc', parameters: { type: 'object' }, execute: () => 1 });
  assert.throws(() => reg2.register({ name: 'dup_tool', description: 'duplicate tool desc', parameters: { type: 'object' }, execute: () => 2 }));

  const discovered = defaultRegistry.listPublicTools();
  assert.equal(discovered.length, 7);
  assert.ok(discovered.every((d) => !('execute' in d)), 'Discovery output must never expose execute');
});

test('Calculator tool handles add, subtract, multiply, divide, percent, safe expressions, and division by zero', async () => {
  const rAdd = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'add', a: 17, b: 25 });
  assert.equal(rAdd.ok, true);
  assert.equal(rAdd.data.result, 42);

  const rSub = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'subtract', a: 100, b: 37 });
  assert.equal(rSub.data.result, 63);

  const rMul = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'multiply', a: 12, b: 12 });
  assert.equal(rMul.data.result, 144);

  const rDiv = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'divide', a: 84, b: 4 });
  assert.equal(rDiv.data.result, 21);

  const rPct = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'percent', a: 250, b: 20 });
  assert.equal(rPct.data.result, 50);

  const rExpr = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'expression', expression: '(10 + 5) * 4 - 2^3' });
  assert.equal(rExpr.data.result, 52);

  const rZero = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'divide', a: 10, b: 0 });
  assert.equal(rZero.ok, false);
  assert.match(rZero.error, /Division by zero/i);

  const rUnsafe = await defaultSandbox.execute(defaultRegistry, 'calculator', { operation: 'expression', expression: 'process.exit(1)' });
  assert.equal(rUnsafe.ok, false);
});

test('DateTime tool uses server clock with separate timezone and computes date difference', async () => {
  const fixedNow = Date.UTC(2026, 11, 19, 17, 30, 0);
  const sb = createToolSandbox({ nowFn: () => fixedNow });

  const nowRes = await sb.execute(defaultRegistry, 'datetime', { action: 'now', timezone: 'Europe/Minsk' });
  assert.equal(nowRes.ok, true);
  assert.equal(nowRes.data.timezone, 'Europe/Minsk');
  assert.equal(nowRes.data.date, '2026-12-19');
  assert.equal(nowRes.data.time, '20:30:00');
  assert.ok(nowRes.data.weekdayRu);

  const diffRes = await sb.execute(defaultRegistry, 'datetime', { action: 'diff', fromDate: '2026-12-19', toDate: '2026-12-31' });
  assert.equal(diffRes.ok, true);
  assert.equal(diffRes.data.days, 12);
  assert.equal(diffRes.data.direction, 'future');
});

test('Text Analyzer and JSON Formatter tools validate edge cases accurately', async () => {
  const emptyText = await defaultSandbox.execute(defaultRegistry, 'text_analyzer', { text: '   ' });
  assert.equal(emptyText.ok, true);
  assert.equal(emptyText.data.isEmpty, true);
  assert.equal(emptyText.data.words, 0);

  const fullText = await defaultSandbox.execute(defaultRegistry, 'text_analyzer', {
    text: 'Привет мир! Это тест инструментов Yamix. Работает отлично?',
  });
  assert.equal(fullText.ok, true);
  assert.equal(fullText.data.isEmpty, false);
  assert.equal(fullText.data.words, 8);
  assert.equal(fullText.data.sentences, 3);

  const pretty = await defaultSandbox.execute(defaultRegistry, 'json_formatter', { input: '{"a":1,"b":[2,3]}', mode: 'pretty', indent: 2 });
  assert.equal(pretty.ok, true);
  assert.equal(pretty.data.valid, true);
  assert.ok(pretty.data.formatted.includes('\n'));

  const minified = await defaultSandbox.execute(defaultRegistry, 'json_formatter', { input: '{\n  "a": 1,\n  "b": 2\n}', mode: 'minify' });
  assert.equal(minified.data.formatted, '{"a":1,"b":2}');

  const invalid = await defaultSandbox.execute(defaultRegistry, 'json_formatter', { input: '{"a": 1, "b": }', mode: 'validate' });
  assert.equal(invalid.ok, true);
  assert.equal(invalid.data.valid, false);
  assert.ok(invalid.data.error);
});

test('Sandbox enforces permissions, prototype-pollution stripping, timeout, and output caps', async () => {
  const reg = createToolRegistry([
    {
      name: 'secret_net',
      description: 'Needs network permission.',
      permissions: ['network'],
      parameters: { type: 'object', properties: {} },
      execute: () => ({ ok: true }),
    },
    {
      name: 'slow_tool',
      description: 'Sleeps longer than sandbox timeout.',
      permissions: ['pure'],
      timeoutMs: 120,
      parameters: { type: 'object', properties: {} },
      execute: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 1000)),
    },
    {
      name: 'huge_tool',
      description: 'Returns oversized output.',
      permissions: ['pure'],
      parameters: { type: 'object', properties: {} },
      execute: () => ({ payload: 'x'.repeat(12000) }),
    },
    {
      name: 'echo_tool',
      description: 'Echoes sanitized args.',
      permissions: ['pure'],
      parameters: { type: 'object', properties: { data: { type: 'string' } } },
      execute: (args) => ({ receivedKeys: Object.keys(args), data: args.data }),
    },
  ]);

  const sb = createToolSandbox({ allowedPermissions: ['pure'], maxOutputChars: 500, maxTimeoutMs: 500 });

  const denied = await sb.execute(reg, 'secret_net', {});
  assert.equal(denied.ok, false);
  assert.match(denied.error, /Permission denied/i);

  const timedOut = await sb.execute(reg, 'slow_tool', {}, { timeoutMs: 100 });
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.error, /timed out/i);

  const capped = await sb.execute(reg, 'huge_tool', {});
  assert.equal(capped.ok, true);
  assert.equal(capped.truncated, true);

  const evil = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"bad":1},"data":"safe"}');
  const echoed = await sb.execute(reg, 'echo_tool', evil);
  assert.equal(echoed.ok, true);
  assert.deepEqual(echoed.data.receivedKeys, ['data']);
  assert.equal(({}).polluted, undefined);
  assert.ok(sb.getLogs(10).length >= 4);
});

test('Orchestrator supports auto-planning, parallel calls, and sequential multi-step <tool_call> loops', async () => {
  const autoCalc = planAutoToolCalls('Сколько будет (15 + 5) * 4?', defaultRegistry);
  assert.equal(autoCalc[0]?.name, 'calculator');

  const autoPct = planAutoToolCalls('Посчитай 20% от 350', defaultRegistry);
  assert.equal(autoPct[0]?.name, 'calculator');
  assert.equal(autoPct[0]?.arguments?.operation, 'percent');

  const autoDt = planAutoToolCalls('Какой сегодня день недели и сколько времени?', defaultRegistry);
  assert.equal(autoDt[0]?.name, 'datetime');

  const autoSearch = planAutoToolCalls('последние новости Cloudflare', defaultRegistry, { enableWebSearch: true });
  assert.equal(autoSearch[0]?.name, 'web_search');

  const noRedundantSearch = planAutoToolCalls('Какой сегодня день недели?', defaultRegistry, { enableWebSearch: true });
  assert.equal(noRedundantSearch[0]?.name, 'datetime');

  const orchestrated = await runToolOrchestrator({
    registry: defaultRegistry,
    sandbox: defaultSandbox,
    userText: 'Посчитай 15% от 200',
    messages: [
      { role: 'system', content: 'Base' },
      { role: 'user', content: 'Посчитай 15% от 200' },
    ],
  });
  assert.equal(orchestrated.toolPills.length, 1);
  assert.equal(orchestrated.toolPills[0].name, 'calculator');
  assert.ok(orchestrated.messages.some((m) => m.role === 'system' && m.content.includes('30')));

  const parsed = parseModelToolCalls(
    '<tool_call>{"name":"calculator","arguments":{"operation":"add","a":2,"b":3}}</tool_call>\n<tool_call>{"name":"datetime","arguments":{"action":"now"}}</tool_call>'
  );
  assert.equal(parsed.length, 2);
  assert.equal(stripToolCallTags('ok <tool_call>{"name":"a"}</tool_call> done'), 'ok  done');

  let calls = 0;
  const loopRes = await runAgentToolLoop({
    registry: defaultRegistry,
    sandbox: defaultSandbox,
    initialMessages: [{ role: 'user', content: 'calc then analyze' }],
    callModel: async (conv, step) => {
      calls += 1;
      if (step === 0) {
        return '<tool_call>{"name":"calculator","arguments":{"operation":"multiply","a":6,"b":7}}</tool_call>';
      }
      if (step === 1) {
        assert.ok(conv.some((m) => m.content.includes('42')));
        return '<tool_call>{"name":"text_analyzer","arguments":{"text":"Ответ равен 42."}}</tool_call>';
      }
      return 'Готово: 42 (3 слова).';
    },
  });
  assert.equal(calls, 3);
  assert.equal(loopRes.results.length, 2);
  assert.equal(loopRes.text, 'Готово: 42 (3 слова).');
});

test('/api/tools endpoint supports GET discovery, POST single & parallel execution, and browser sandbox is isolated', async () => {
  const getRes = await toolsHandler({ request: new Request('https://yamix-ai.pages.dev/api/tools', { method: 'GET' }) });
  assert.equal(getRes.status, 200);
  const meta = await getRes.json();
  assert.equal(meta.ok, true);
  assert.equal(meta.version, '1.91');
  assert.equal(meta.count, 7);
  assert.equal(meta.sandbox.isolated, true);
  assert.equal(meta.sandbox.noDynamicEval, true);

  const postSingle = await toolsHandler({
    request: new Request('https://yamix-ai.pages.dev/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'calculator', arguments: { operation: 'expression', expression: '7 * 6' } }),
    }),
  });
  assert.equal(postSingle.status, 200);
  const singleJson = await postSingle.json();
  assert.equal(singleJson.data.result, 42);

  const postParallel = await toolsHandler({
    request: new Request('https://yamix-ai.pages.dev/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        calls: [
          { name: 'calculator', arguments: { operation: 'add', a: 10, b: 5 } },
          { name: 'json_formatter', arguments: { input: '{"ok":true}', mode: 'validate' } },
        ],
      }),
    }),
  });
  assert.equal(postParallel.status, 200);
  const parJson = await postParallel.json();
  assert.equal(parJson.ok, true);
  assert.equal(parJson.mode, 'parallel');
  assert.equal(parJson.results.length, 2);

  const sandboxSrc = fs.readFileSync('public/js/tools-sandbox.js', 'utf8');
  assert.ok(sandboxSrc.includes("setAttribute('sandbox', 'allow-scripts')"));
  assert.ok(!/setAttribute\('sandbox',[^)]*allow-same-origin/.test(sandboxSrc));
  assert.ok(sandboxSrc.includes("default-src 'none'"));

  const calcCode = fs.readFileSync('functions/tools/calculator.js', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.ok(!/\beval\s*\(/.test(calcCode));
  assert.ok(!/\bnew\s+Function\b/.test(calcCode));
});

test('web_search HTML parser unwraps uddg redirects and strips tags/entities', async () => {
  const { parseDdgHtmlResults } = await import('../functions/tools/web-search.js');
  const html = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fpages.cloudflare.com%2F&amp;rut=1">Cloudflare <b>Pages</b></a>
      <a class="result__snippet" href="#">Fast &amp; scalable frontend hosting.</a>
    </div>
    <div class="result">
      <a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Sponsored Ad</a>
    </div>
  `;
  const parsed = parseDdgHtmlResults(html, 5);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].url, 'https://pages.cloudflare.com/');
  assert.equal(parsed[0].title, 'Cloudflare Pages');
  assert.equal(parsed[0].snippet, 'Fast & scalable frontend hosting.');
});

test('web_search runs sources in parallel with per-source timeouts so a hanging host never blocks fallback', async () => {
  const { webSearchTool } = await import('../functions/tools/web-search.js');
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('duckduckgo.com')) {
      return new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    }
    if (u.includes('wikipedia.org')) {
      return new Response(
        JSON.stringify({
          query: {
            search: [
              { title: 'Cloudflare', snippet: 'CDN and <b>security</b> platform.' },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  };
  try {
    const started = Date.now();
    const res = await webSearchTool.execute({ query: 'Cloudflare', maxResults: 5 }, {});
    const elapsed = Date.now() - started;
    assert.equal(res.count, 1);
    assert.deepEqual(res.sourcesUsed, ['wikipedia']);
    assert.equal(res.results[0].url, 'https://en.wikipedia.org/wiki/Cloudflare');
    assert.ok(elapsed < 3500, `expected <3500ms, got ${elapsed}ms`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('page_reader enforces SSRF protection, extracts clean article text, and sandbox caches repeated calls', async () => {
  const { validatePublicUrl, extractReadableText } = await import('../functions/tools/page-reader.js');
  assert.equal(validatePublicUrl('https://example.com/article').ok, true);
  assert.equal(validatePublicUrl('http://localhost:3000').ok, false);
  assert.equal(validatePublicUrl('http://127.0.0.1/secret').ok, false);
  assert.equal(validatePublicUrl('http://192.168.1.1/').ok, false);
  assert.equal(validatePublicUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validatePublicUrl('https://user:pass@example.com/').ok, false);
  assert.equal(validatePublicUrl('file:///etc/passwd').ok, false);

  const html = `<html><head><title>Yamix &amp; AI</title><meta name="description" content="Fast helper"></head>
    <body><nav>Menu</nav><article><h1>Hello</h1><p>Full article body text.</p><script>alert(1)</script></article><footer>Foot</footer></body></html>`;
  const extracted = extractReadableText(html, 500);
  assert.equal(extracted.title, 'Yamix & AI');
  assert.equal(extracted.description, 'Fast helper');
  assert.ok(extracted.content.includes('Full article body text.'));
  assert.ok(!extracted.content.includes('alert(1)'));
  assert.ok(!extracted.content.includes('Menu'));

  // Verify orchestrator auto-plans page_reader for explicit URLs
  const planned = planAutoToolCalls('Прочитай https://example.com/docs и объясни кратко', defaultRegistry);
  assert.ok(planned.some((c) => c.name === 'page_reader' && c.arguments.url === 'https://example.com/docs'));

  // Verify sandbox TTL cache avoids re-executing cacheable tools
  let runs = 0;
  const cacheReg = createToolRegistry([
    {
      name: 'cached_echo',
      description: 'Echoes input with TTL caching.',
      permissions: ['pure'],
      cacheTtlMs: 60_000,
      parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
      execute: (args) => ({ q: args.q, run: ++runs }),
    },
  ]);
  const cacheSandbox = createToolSandbox({ allowedPermissions: ['pure'] });
  const r1 = await cacheSandbox.execute(cacheReg, 'cached_echo', { q: 'hi' });
  const r2 = await cacheSandbox.execute(cacheReg, 'cached_echo', { q: 'hi' });
  assert.equal(r1.data.run, 1);
  assert.equal(r1.cached, undefined);
  assert.equal(r2.data.run, 1);
  assert.equal(r2.cached, true);
  assert.equal(runs, 1);
});

test('parseAskUserPayload validates 1-6 questions, 2-6 options, strips tag, and toToolPills exposes COMMAND/STDOUT/STDERR', async () => {
  const { parseAskUserPayload, stripAskUserTags, toToolPills } = await import('../functions/tools/index.js');
  const raw = 'Несколько уточнений:<ask_user>{"questions":[{"id":"q1","question":"Выбери стиль","allowCustomResponse":true,"options":[{"id":"a","label":"Кратко","description":"Только суть"},{"id":"b","label":"Подробно","description":"С примерами"}]}]}</ask_user>';
  const parsed = parseAskUserPayload(raw);
  assert.equal(parsed.questions.length, 1);
  assert.equal(parsed.questions[0].options.length, 2);
  assert.equal(parsed.questions[0].allowCustomResponse, true);
  assert.equal(stripAskUserTags(raw), 'Несколько уточнений:');

  assert.equal(parseAskUserPayload('<ask_user>{"questions":[{"question":"One","options":[{"label":"Only"}]}]}</ask_user>'), null);

  const pills = toToolPills([
    { tool: 'calculator', ok: true, durationMs: 2, args: { operation: 'add', a: 1, b: 2 }, data: { result: 3 }, summary: '1 + 2 = 3' },
    { tool: 'web_search', ok: false, durationMs: 50, args: { query: 'x' }, error: 'timeout', summary: 'timeout' },
  ]);
  assert.ok(pills[0].command.startsWith('$ calculator('));
  assert.ok(pills[0].stdout.includes('"result": 3'));
  assert.equal(pills[1].stderr, 'timeout');
});
