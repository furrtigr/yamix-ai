// Yamix AI — Advanced Multi-Step Orchestrator (hard cap: MAX_SUB_REQUESTS = 10)
// Implements all strategies from "Идеи обгона Deepseek":
//   • Spec / Checklist Guard (zero extra LLM call extraction + critic verification)
//   • Panel of Models / Best-of-N (up to 3 diverse families in parallel + judge)
//   • Generate → Test → Fix (real sandbox verification for JSON & math blocks)
//   • Multi-step Pipeline (Planner → Parallel Executors → Critic → Synthesizer)
//   • Deep Research Loop (decompose → parallel search → gap check → cite sources)

import { createRequestBudget, MAX_SUB_REQUESTS } from './router.js';

// 1. Spec / Checklist Guard — extract explicit requirements from user prompt (0 extra calls)
export function extractRequirementChecklist(userText) {
  const src = String(userText || '');
  const items = [];
  const push = (s) => {
    const clean = String(s || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (clean.length < 4 || items.length >= 8) return;
    if (!items.some((x) => x.toLowerCase() === clean.toLowerCase())) items.push(clean);
  };

  for (const line of src.split(/\r?\n/)) {
    const t = line.trim();
    if (/^(?:[-*•]|\d+[.)])\s+/.test(t)) {
      push(t.replace(/^(?:[-*•]|\d+[.)])\s+/, ''));
    }
  }
  if (!items.length) {
    const sentences = src.split(/(?<=[.!?])\s+/);
    for (const s of sentences) {
      if (/(долж\w*|обязательн\w*|необходимо|нужно|сравни|объясни|добавь|убери|проверь|без\s+\S+|только\s+\S+|must|should|include|without|only|compare)/i.test(s)) {
        push(s);
      }
    }
  }
  return items;
}

export function buildChecklistPrompt(items = []) {
  if (!items.length) return '';
  const body = items.map((item, i) => `${i + 1}. ${item}`).join('\n');
  return `[Yamix Checklist Guard] Перед отправкой ответа убедись, что закрыт каждый пункт:\n${body}`;
}

// 2. Generate → Test → Fix — verify draft artifacts using the isolated Tool Sandbox
export async function verifyDraftWithSandbox(draftText, { registry, sandbox } = {}) {
  const src = String(draftText || '');
  const issues = [];
  const checked = [];

  // Verify fenced JSON blocks
  const jsonBlocks = [...src.matchAll(/```json\s*([\s\S]*?)```/gi)];
  for (let i = 0; i < Math.min(4, jsonBlocks.length); i++) {
    const raw = jsonBlocks[i][1].trim();
    if (!raw || !registry?.has('json_formatter')) continue;
    const res = await sandbox.execute(registry, 'json_formatter', { input: raw, mode: 'validate' });
    checked.push({ type: 'json', index: i + 1, ok: Boolean(res.ok && res.data?.valid) });
    if (!res.ok || !res.data?.valid) {
      issues.push(`JSON block #${i + 1} syntax error: ${res.data?.error || res.error}`);
    }
  }

  // Verify explicit simple equations like "20% of 250 = 60" or "= 42" inside math lines
  const eqMatches = [...src.matchAll(/\b(\d+(?:\.\d+)?)\s*([+\-*/])\s*(\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)\b/g)];
  for (let i = 0; i < Math.min(4, eqMatches.length); i++) {
    const [, aStr, opSym, bStr, claimedStr] = eqMatches[i];
    const opMap = { '+': 'add', '-': 'subtract', '*': 'multiply', '/': 'divide' };
    const op = opMap[opSym];
    if (!op || !registry?.has('calculator')) continue;
    const res = await sandbox.execute(registry, 'calculator', {
      operation: op,
      a: Number(aStr),
      b: Number(bStr),
    });
    if (res.ok && Number.isFinite(res.data?.result)) {
      const actual = res.data.result;
      const claimed = Number(claimedStr);
      const ok = Math.abs(actual - claimed) <= 0.01;
      checked.push({ type: 'math', expr: `${aStr}${opSym}${bStr}`, actual, claimed, ok });
      if (!ok) {
        issues.push(`Math mismatch: ${aStr} ${opSym} ${bStr} equals ${actual}, not ${claimed}`);
      }
    }
  }

  return { ok: issues.length === 0, checked, issues };
}

export async function runGenerateTestFix({
  initialDraft,
  registry,
  sandbox,
  fixDraft,
  maxRounds = 2,
  budget = createRequestBudget(MAX_SUB_REQUESTS),
}) {
  let draft = String(initialDraft || '');
  const history = [];

  for (let round = 0; round <= Math.max(0, Math.min(3, maxRounds)); round++) {
    const check = await verifyDraftWithSandbox(draft, { registry, sandbox });
    history.push({ round, ...check });
    if (check.ok || !fixDraft || !budget.canConsume(1)) {
      return { ok: check.ok, draft, rounds: round, history, budget: budget.snapshot() };
    }
    budget.consume(1);
    draft = await fixDraft(draft, check.issues, round);
  }

  const finalCheck = await verifyDraftWithSandbox(draft, { registry, sandbox });
  return { ok: finalCheck.ok, draft, rounds: history.length - 1, history, finalCheck, budget: budget.snapshot() };
}

// 3. Panel of Models / Best-of-N (up to 3 diverse model families + Judge, strictly <= 10 sub-requests)
export async function runPanelBestOfN({
  query,
  targets = [],
  callTarget,
  judgeTarget,
  budget = createRequestBudget(MAX_SUB_REQUESTS),
}) {
  const uniqueTargets = [...new Set(targets)].slice(0, Math.min(3, Math.max(0, budget.remaining - 1)));
  if (!uniqueTargets.length) {
    throw new Error('Insufficient sub-request budget for Panel of Models');
  }

  // Run diverse models in parallel
  const reserved = uniqueTargets.filter(() => budget.consume(1));
  const settled = await Promise.allSettled(
    reserved.map(async (target) => ({
      target,
      text: String(await callTarget(target, query) || '').trim(),
    }))
  );

  const candidates = settled
    .filter((s) => s.status === 'fulfilled' && s.value.text)
    .map((s) => s.value);

  if (!candidates.length) {
    throw new Error('All panel models failed');
  }
  if (candidates.length === 1 || !judgeTarget || !budget.canConsume(1)) {
    return {
      text: candidates[0].text,
      winner: candidates[0].target,
      candidates: candidates.map((c) => ({ target: c.target, chars: c.text.length })),
      judged: false,
      budget: budget.snapshot(),
    };
  }

  budget.consume(1);
  const judgePrompt =
    `Ты независимый судья. Ниже вопрос пользователя и ${candidates.length} независимых ответа от разных семейств моделей.\n` +
    `Отбрось ошибки и галлюцинации, объедини самые сильные и точные части в один ясный ответ.\n\n` +
    `ВОПРОС:\n${query}\n\n` +
    candidates.map((c, i) => `--- ОТВЕТ ${i + 1} (${c.target}) ---\n${c.text.slice(0, 2600)}`).join('\n\n');

  const judgedText = String(await callTarget(judgeTarget, judgePrompt) || '').trim();
  return {
    text: judgedText || candidates[0].text,
    winner: judgedText ? `judge:${judgeTarget}` : candidates[0].target,
    candidates: candidates.map((c) => ({ target: c.target, chars: c.text.length })),
    judged: Boolean(judgedText),
    budget: budget.snapshot(),
  };
}

// 4. Multi-step Pipeline: Planner -> Parallel Executors -> Critic -> Synthesizer (<= 10 sub-requests)
export async function runMultiStepPipeline({
  query,
  checklist = [],
  callRole,
  maxTasks = 3,
  budget = createRequestBudget(MAX_SUB_REQUESTS),
}) {
  if (!budget.consume(1)) throw new Error('Budget exhausted before planner');
  const planRaw = await callRole('planner', query, { checklist });
  let tasks = [];
  try {
    const match = String(planRaw || '').match(/\[[\s\S]*\]/);
    const parsed = match ? JSON.parse(match[0]) : null;
    if (Array.isArray(parsed)) tasks = parsed.map(String).filter(Boolean);
  } catch {
    tasks = String(planRaw || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim())
      .filter((l) => l.length >= 4);
  }
  const safeMax = Math.max(1, Math.min(maxTasks, Math.max(1, budget.remaining - 2)));
  const selectedTasks = (tasks.length ? tasks : [query]).slice(0, safeMax);

  const reserved = selectedTasks.filter(() => budget.consume(1));
  const execSettled = await Promise.allSettled(
    reserved.map(async (task) => ({ task, output: String(await callRole('executor', task, { query }) || '').trim() }))
  );
  const parts = execSettled.filter((s) => s.status === 'fulfilled' && s.value.output).map((s) => s.value);

  let critique = '';
  if (budget.canConsume(2) && parts.length) {
    budget.consume(1);
    critique = String(await callRole('critic', query, { parts, checklist }) || '').trim();
  }

  let finalText = parts.map((p) => p.output).join('\n\n');
  if (budget.canConsume(1)) {
    budget.consume(1);
    finalText = String(await callRole('synthesizer', query, { parts, critique, checklist }) || finalText).trim();
  }

  return {
    text: finalText,
    tasks: selectedTasks,
    critique,
    partsCount: parts.length,
    budget: budget.snapshot(),
  };
}

// 5. Deep Research Loop: Decompose -> Parallel Web Search -> Dedupe -> Synthesize (<= 10 sub-requests)
export function buildResearchQueries(topic, max = 3) {
  const base = String(topic || '').trim().slice(0, 180);
  if (!base) return [];
  const candidates = [
    base,
    `${base} comparison pros cons`,
    `${base} latest benchmarks 2026`,
  ];
  return [...new Set(candidates)].slice(0, Math.max(1, Math.min(4, max)));
}

export async function runDeepResearch({
  query,
  queries = null,
  registry,
  sandbox,
  synthesize = null,
  budget = createRequestBudget(MAX_SUB_REQUESTS),
}) {
  const planned = Array.isArray(queries) && queries.length
    ? queries.slice(0, 4)
    : buildResearchQueries(query, Math.min(3, Math.max(1, budget.remaining - 1)));

  const calls = planned
    .filter(() => budget.consume(1))
    .map((q) => ({ name: 'web_search', arguments: { query: q, maxResults: 5 } }));

  const searchResults = calls.length ? await sandbox.executeParallel(registry, calls) : [];
  const seenUrls = new Set();
  const sources = [];
  for (const r of searchResults) {
    if (!r.ok || !Array.isArray(r.data?.results)) continue;
    for (const item of r.data.results) {
      if (!item?.url || seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      sources.push(item);
      if (sources.length >= 12) break;
    }
  }

  let synthesis = '';
  if (typeof synthesize === 'function' && budget.canConsume(1)) {
    budget.consume(1);
    synthesis = String(await synthesize({ query, sources, queries: planned }) || '').trim();
  }

  return {
    query,
    queries: planned,
    sourcesCount: sources.length,
    sources,
    synthesis,
    budget: budget.snapshot(),
  };
}
