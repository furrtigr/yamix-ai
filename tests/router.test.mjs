import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmartRouteChain,
  classifyTask,
  createRequestBudget,
  MAX_SUB_REQUESTS,
  rankRouteCandidates,
  shouldEscalateResponse,
} from '../functions/router.js';

test('MAX_SUB_REQUESTS is strictly capped at 10 and budget blocks the 11th sub-request', () => {
  assert.equal(MAX_SUB_REQUESTS, 10);
  const budget = createRequestBudget(15); // tries to exceed 10 -> clamped to 10
  assert.equal(budget.max, 10);
  for (let i = 0; i < 10; i++) {
    assert.equal(budget.consume(1), true);
  }
  assert.equal(budget.used, 10);
  assert.equal(budget.remaining, 0);
  assert.equal(budget.canConsume(1), false);
  assert.equal(budget.consume(1), false);
});

test('classifyTask routes queries accurately across Tier 0, Tier 1, Tier 2, and Tier 3', () => {
  const t0 = classifyTask('Посчитай 20% от 250', { toolCount: 1 });
  assert.equal(t0.tier, 0);
  assert.equal(t0.label, 'tool-format');

  const t1 = classifyTask('Привет!');
  assert.equal(t1.tier, 1);
  assert.equal(t1.label, 'fast');

  const t1Short = classifyTask('Переведи слово apple на русский');
  assert.equal(t1Short.tier, 1);

  const t2Code = classifyTask('Напиши function sum(a, b) на JavaScript');
  assert.equal(t2Code.tier, 2);
  assert.equal(t2Code.isCode, true);

  const t3Hard = classifyTask('Сравни архитектуру microservices и monolith, плюсы и минусы и спроектируй план миграции');
  assert.equal(t3Hard.tier, 3);
  assert.equal(t3Hard.label, 'flagship');

  const t3Long = classifyTask('Длинный вопрос '.repeat(80));
  assert.equal(t3Long.tier, 3);
});

test('buildSmartRouteChain saves heavy models for Tier 3, preserves manual model first, and respects cooldown/quota', () => {
  const simple = buildSmartRouteChain({ lastUserText: 'Привет' });
  assert.equal(simple.route.tier, 1);
  assert.equal(simple.chain[0], 'groq:qwen/qwen3.8-27b');

  const code = buildSmartRouteChain({ lastUserText: 'Исправь баг в sql запросе' });
  assert.equal(code.route.tier, 2);
  assert.equal(code.chain[0], 'poll:openai/gpt-5.3-codex');

  const hard = buildSmartRouteChain({ lastUserText: 'Проанализируй и сравни стратегии кэширования подробно' });
  assert.equal(hard.route.tier, 3);
  assert.equal(hard.chain[0], 'groq:openai/gpt-oss-120b');

  const manual = buildSmartRouteChain({ requestedModel: 'cohere:command-a-plus-05-2026', lastUserText: 'Привет' });
  assert.equal(manual.chain[0], 'cohere:command-a-plus-05-2026');
  assert.equal(manual.route.manual, true);

  const ranked = rankRouteCandidates(
    ['groq:qwen/qwen3.8-27b', 'gemini:gemini-2.5-flash', 'cheapllm:qwen4-35b-a3b'],
    {
      isCoolingDown: (p) => p === 'groq',
      providerStats: { gemini: { remainingPct: 4 }, cheapllm: { remainingPct: 80 } },
    }
  );
  // cheapllm (healthy) -> gemini (low quota <10%) -> groq (cooling down)
  assert.deepEqual(ranked, ['cheapllm:qwen4-35b-a3b', 'gemini:gemini-2.5-flash', 'groq:qwen/qwen3.8-27b']);

  const minimal = buildSmartRouteChain({ lastUserText: 'Привет', hasExternalKeys: false });
  assert.deepEqual(minimal.chain, ['cf:default']);
});

test('shouldEscalateResponse escalates weak Tier 1 replies within budget and stops when empty', () => {
  const b = createRequestBudget(2);
  assert.equal(shouldEscalateResponse('', 1, b), true);
  assert.equal(shouldEscalateResponse('Не знаю', 1, b), true);
  assert.equal(shouldEscalateResponse('Подробный нормальный ответ для пользователя', 1, b), false);
  b.consume(2);
  assert.equal(shouldEscalateResponse('', 1, b), false);
});

test('rankRouteCandidates penalizes slow TTFT (>2.5s / >5s) and orders faster healthy providers ahead', () => {
  const ranked = rankRouteCandidates(
    ['groq:a', 'gemini:b', 'cohere:c'],
    {
      providerStats: {
        groq: { ttftMs: 5600, remainingPct: 90 },
        gemini: { ttftMs: 3100, remainingPct: 90 },
        cohere: { ttftMs: 420, remainingPct: 90 },
      },
    }
  );
  assert.deepEqual(ranked, ['cohere:c', 'gemini:b', 'groq:a']);
});
