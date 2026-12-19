import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEpisodes,
  buildHierarchicalMemory,
  extractFactGraph,
  HOT_WINDOW_SIZE,
} from '../functions/memory.js';

test('short conversations stay untouched in L1 hot window without compression overhead', () => {
  const msgs = [
    { role: 'user', content: 'Привет' },
    { role: 'assistant', content: 'Привет! Чем помочь?' },
  ];
  const res = buildHierarchicalMemory(msgs);
  assert.equal(res.memoryPrompt, '');
  assert.equal(res.hotMessages.length, 2);
  assert.equal(res.stats.compressedCount, 0);
});

test('long conversations compress old turns into L2 episodes and L3 structured fact graph while keeping L1 verbatim', () => {
  const msgs = [
    { role: 'user', content: 'Меня зовут Алекс. Проект называется Yamix AI v1.82.' },
    { role: 'assistant', content: 'Принял, работаем над Yamix AI v1.82.' },
    { role: 'user', content: 'Обязательно не добавляй платные API. Максимум 10 подзапросов за один ответ.' },
    { role: 'assistant', content: 'Понял, строго держу лимит 10 подзапросов и без платных API.' },
    { role: 'user', content: 'Решили оставить router.js и подключить memory.js к chat.js.' },
    { role: 'assistant', content: 'Сделано, router.js подключён к chat.js.' },
  ];
  // Add 10 newer turns so the first 6 drop out of L1 hot window (8)
  for (let i = 1; i <= 10; i++) {
    msgs.push({ role: 'user', content: `Свежий вопрос #${i}: как оптимизировать цикл обработки? ${'подробности '.repeat(15)}` });
    msgs.push({ role: 'assistant', content: `Свежий ответ #${i}: используй батчинг и кэш. ${'объяснение '.repeat(15)}` });
  }

  const res = buildHierarchicalMemory(msgs, { hotWindow: HOT_WINDOW_SIZE });
  assert.equal(res.hotMessages.length, HOT_WINDOW_SIZE);
  assert.equal(res.stats.compressedCount, msgs.length - HOT_WINDOW_SIZE);
  assert.ok(res.memoryPrompt.includes('L3_FACTS='));
  assert.ok(res.memoryPrompt.includes('L2_EPISODES:'));
  assert.ok(res.memoryPrompt.length <= 2200);
  assert.ok(res.stats.savedChars > 0);

  // Ensure exact critical facts/constraints/decisions survived compression!
  assert.ok(res.graph.constraints.some((c) => /10 подзапросов|платные/i.test(c)));
  assert.ok(res.graph.decisions.some((d) => /router\.js|memory\.js/i.test(d)));
  assert.ok(res.graph.entities.includes('router.js'));
  assert.ok(res.graph.entities.includes('chat.js'));
  assert.ok(res.episodes.length >= 1);
});

test('extractFactGraph and buildEpisodes deduplicate facts and cap episode count cleanly', () => {
  const repeated = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: 'Не используй старый api.js. Лимит 1000 запросов.',
  }));
  const graph = extractFactGraph(repeated);
  assert.equal(graph.constraints.length, 1);
  assert.ok(graph.entities.includes('api.js'));

  const episodes = buildEpisodes(repeated, 4);
  assert.ok(episodes.length <= 8);
});
