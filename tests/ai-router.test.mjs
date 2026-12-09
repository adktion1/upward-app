import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEEPSEEK_BASE_URL,
  GEMINI_OPENAI_BASE_URL,
  buildRouteCandidates,
  callWithRouteFallback,
  clearRouteCooldowns,
  markRouteCooldown,
  normalizeBaseUrl,
  orderCandidatesByCooldown,
  upgradeDeprecatedGeminiModel,
} from '../client/src/aiRouter.ts';

function makeConfig(overrides = {}) {
  return {
    apiKey: 'AIzaTestKey123',
    baseUrl: GEMINI_OPENAI_BASE_URL,
    model: 'gemini-flash-lite-latest',
    lightModel: 'gemini-3.1-flash-lite',
    proactiveUseLightModel: true,
    autoFallback: true,
    fallbackEnabled: true,
    fallbackApiKey: 'sk-deepseek-test',
    fallbackBaseUrl: DEEPSEEK_BASE_URL,
    fallbackModel: 'deepseek-chat',
    ...overrides,
  };
}

test('normalizeBaseUrl：自动升级 Gemini 旧原生地址并规范化尾斜杠', () => {
  assert.equal(
    normalizeBaseUrl('https://generativelanguage.googleapis.com/v1beta', GEMINI_OPENAI_BASE_URL),
    GEMINI_OPENAI_BASE_URL
  );
  assert.equal(
    normalizeBaseUrl('https://generativelanguage.googleapis.com/v1beta/', GEMINI_OPENAI_BASE_URL),
    GEMINI_OPENAI_BASE_URL
  );
  assert.equal(
    normalizeBaseUrl('https://api.deepseek.com/v1///', DEEPSEEK_BASE_URL),
    'https://api.deepseek.com/v1'
  );
  assert.equal(normalizeBaseUrl('', DEEPSEEK_BASE_URL), 'https://api.deepseek.com/v1');
});

test('buildRouteCandidates：chat 与 proactive 场景分流、关闭轻量优先、仅备用与同名去重', () => {
  const cfg = makeConfig();

  const chatRoutes = buildRouteCandidates(cfg, 'chat');
  assert.deepEqual(
    chatRoutes.map((r) => `${r.tier}:${r.model}`),
    ['primary:gemini-flash-lite-latest', 'light:gemini-3.1-flash-lite', 'fallback:deepseek-chat']
  );

  const proactiveRoutes = buildRouteCandidates(cfg, 'proactive');
  assert.deepEqual(
    proactiveRoutes.map((r) => `${r.tier}:${r.model}`),
    ['light:gemini-3.1-flash-lite', 'fallback:deepseek-chat', 'primary:gemini-flash-lite-latest']
  );

  const proactiveNoLight = buildRouteCandidates(
    makeConfig({ proactiveUseLightModel: false }),
    'proactive'
  );
  assert.deepEqual(
    proactiveNoLight.map((r) => `${r.tier}:${r.model}`),
    ['primary:gemini-flash-lite-latest', 'light:gemini-3.1-flash-lite', 'fallback:deepseek-chat']
  );

  const fallbackOnly = buildRouteCandidates(makeConfig({ apiKey: '' }), 'chat');
  assert.deepEqual(
    fallbackOnly.map((r) => `${r.tier}:${r.model}`),
    ['fallback:deepseek-chat']
  );

  const sameModelDedup = buildRouteCandidates(
    makeConfig({ lightModel: 'gemini-flash-lite-latest', fallbackEnabled: false }),
    'chat'
  );
  assert.deepEqual(
    sameModelDedup.map((r) => `${r.tier}:${r.model}`),
    ['primary:gemini-flash-lite-latest']
  );
});

test('冷却机制：429 冷却后跳过，全冷却时回退最早恢复，clearRouteCooldowns 立即重置', () => {
  clearRouteCooldowns();
  const candidates = buildRouteCandidates(makeConfig(), 'chat');
  const now = 1_000_000;

  markRouteCooldown(candidates[0], '429', 60_000, now);
  const reordered = orderCandidatesByCooldown(candidates, now + 1_000);
  assert.deepEqual(
    reordered.map((r) => r.model),
    ['gemini-3.1-flash-lite', 'deepseek-chat', 'gemini-flash-lite-latest']
  );

  // 全部冷却时按最早解禁时间排序，绝不死锁
  markRouteCooldown(candidates[1], '429', 30_000, now);
  markRouteCooldown(candidates[2], '503', 10_000, now);
  const allCooling = orderCandidatesByCooldown(candidates, now + 1_000);
  assert.deepEqual(
    allCooling.map((r) => r.model),
    ['deepseek-chat', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']
  );

  clearRouteCooldowns();
  const afterClear = orderCandidatesByCooldown(candidates, now + 1_000);
  assert.deepEqual(
    afterClear.map((r) => r.model),
    ['gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'deepseek-chat']
  );
});

test('callWithRouteFallback：主 429 降级轻量、双失败降级备用、全失败聚合报错', async () => {
  clearRouteCooldowns();
  const candidates = buildRouteCandidates(makeConfig(), 'chat');

  // 1. 主 429 -> 轻量成功
  const calls1 = [];
  const res1 = await callWithRouteFallback({
    candidates,
    buildPayload: (c) => ({ model: c.model, messages: [] }),
    now: 2_000_000,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      calls1.push(body.model);
      if (body.model === 'gemini-flash-lite-latest') {
        return new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 429 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: '轻量接管成功' } }] }), {
        status: 200,
      });
    },
  });
  assert.deepEqual(calls1, ['gemini-flash-lite-latest', 'gemini-3.1-flash-lite']);
  assert.equal(res1.usedCandidate.model, 'gemini-3.1-flash-lite');
  assert.equal(res1.routedFromFallback, true);

  // 2. 主 429 + 轻量 503 -> 备用成功
  clearRouteCooldowns();
  const calls2 = [];
  const res2 = await callWithRouteFallback({
    candidates,
    buildPayload: (c) => ({ model: c.model, messages: [] }),
    now: 3_000_000,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init.body));
      calls2.push(body.model);
      if (body.model === 'gemini-flash-lite-latest') {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
      }
      if (body.model === 'gemini-3.1-flash-lite') {
        return new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: '备用兜底成功' } }] }), {
        status: 200,
      });
    },
  });
  assert.deepEqual(calls2, ['gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'deepseek-chat']);
  assert.equal(res2.usedCandidate.model, 'deepseek-chat');
  assert.equal(res2.routedFromFallback, true);
  assert.equal(res2.fallbackReasons.length, 2);

  // 3. 全部失败 -> 聚合所有原因
  clearRouteCooldowns();
  await assert.rejects(
    () =>
      callWithRouteFallback({
        candidates,
        buildPayload: (c) => ({ model: c.model, messages: [] }),
        now: 4_000_000,
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init.body));
          return new Response(JSON.stringify({ error: { message: `${body.model} failed` } }), { status: 429 });
        },
      }),
    (err) => {
      assert.match(err.message, /所有可用线路均调用失败/);
      assert.match(err.message, /gemini-flash-lite-latest/);
      assert.match(err.message, /gemini-3\.1-flash-lite/);
      assert.match(err.message, /deepseek-chat/);
      return true;
    }
  );
  clearRouteCooldowns();
});

test('upgradeDeprecatedGeminiModel：平滑升级已下线或拥堵 Gemini 模型且保留其他模型', () => {
  assert.equal(upgradeDeprecatedGeminiModel('gemini-2.5-flash', 'primary'), 'gemini-flash-lite-latest');
  assert.equal(upgradeDeprecatedGeminiModel('gemini-2.5-pro', 'primary'), 'gemini-flash-lite-latest');
  assert.equal(upgradeDeprecatedGeminiModel('gemini-4-hydrogen', 'primary'), 'gemini-flash-lite-latest');
  assert.equal(upgradeDeprecatedGeminiModel('gemini-2.5-flash', 'light'), 'gemini-3.1-flash-lite');
  assert.equal(upgradeDeprecatedGeminiModel('gemini-2.5-flash-lite', 'light'), 'gemini-3.1-flash-lite');
  assert.equal(upgradeDeprecatedGeminiModel('gemini-3.5-flash-lite', 'light'), 'gemini-3.1-flash-lite');
  assert.equal(upgradeDeprecatedGeminiModel('deepseek-chat', 'primary'), 'deepseek-chat');
  assert.equal(upgradeDeprecatedGeminiModel('', 'light'), '');
});

test('callWithRouteFallback：正确解析 Google 数组格式错误响应', async () => {
  clearRouteCooldowns();
  const candidates = buildRouteCandidates(
    makeConfig({ lightModel: '', fallbackEnabled: false }),
    'chat'
  );
  await assert.rejects(
    () =>
      callWithRouteFallback({
        candidates,
        buildPayload: (c) => ({ model: c.model, messages: [] }),
        now: 5_000_000,
        fetchImpl: async () =>
          new Response(
            JSON.stringify([{ error: { code: 404, message: 'model retired from Google' } }]),
            { status: 404 }
          ),
      }),
    (err) => {
      assert.match(err.message, /model retired from Google/);
      return true;
    }
  );
  clearRouteCooldowns();
});
