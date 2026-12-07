import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeStreaks, getLevelInfo, getStreakMultiplier } from '../server/gamification.mjs';
import { formatBandNotification } from '../server/notifier.mjs';
import { createUpwardServer } from '../server/index.mjs';

test('游戏化等级、连击倍率与手环通知格式化纯逻辑校验', () => {
  const lv1 = getLevelInfo(0);
  assert.equal(lv1.level, 1);
  assert.equal(lv1.title, '微光启程');

  const lv2 = getLevelInfo(140);
  assert.equal(lv2.level, 2);

  assert.equal(getStreakMultiplier(1), 1.0);
  assert.equal(getStreakMultiplier(3), 1.1);
  assert.equal(getStreakMultiplier(7), 1.2);
  assert.equal(getStreakMultiplier(30), 1.5);

  const streak = computeStreaks(['2026-11-28', '2026-11-29', '2026-11-30'], '2026-11-30');
  assert.equal(streak.currentStreak, 3);
  assert.equal(streak.maxStreak, 3);

  const bandMsg = formatBandNotification('⚡上进', '专注完成', '已完成 25 分钟深度学习并获得正向奖励');
  assert.match(bandMsg.title, /^⚡上进 · 专注完成/);
  assert.ok(bandMsg.body.length <= 72);
});

test('端到端 HTTP API：一键打卡、微行动、专注计时、奖励兑换与手环摘要', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upward-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const { server, close } = createUpwardServer({ dbPath, port: 0 });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. 初始化状态拉取
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.ok(boot.habits.length >= 6);
    assert.ok(boot.rewards.length >= 4);
    assert.ok(boot.reminders.length >= 3);

    // 2. 极速一键打卡
    const firstHabit = boot.habits[0];
    const checkInRes = await fetch(`${baseUrl}/api/habits/${firstHabit.id}/checkin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'android' }),
    });
    assert.equal(checkInRes.status, 200);
    const checkInData = await checkInRes.json();
    assert.equal(checkInData.alreadyDone, false);
    assert.ok(checkInData.feedback.xpDelta > 0);
    assert.ok(checkInData.feedback.coinDelta > 0);
    // 首次行动应解锁 first_step 成就
    assert.ok(checkInData.feedback.newAchievements.some((a) => a.id === 'first_step'));

    // 3. 记录微行动正反馈
    const microRes = await fetch(`${baseUrl}/api/micro-wins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '忍住没刷短视频', icon: '🛡️', xp: 20, coins: 15, source: 'desktop' }),
    });
    assert.equal(microRes.status, 201);
    const microData = await microRes.json();
    assert.equal(microData.feedback.xpDelta, 20);

    // 4. 开启专注计时 -> 暂停 -> 恢复 -> 结算领奖
    const startRes = await fetch(`${baseUrl}/api/focus/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskTitle: '攻克核心算法题', mode: 'pomodoro', plannedSeconds: 1500, source: 'band' }),
    });
    assert.equal(startRes.status, 200);
    const startData = await startRes.json();
    assert.equal(startData.state.activeFocus.status, 'running');

    await fetch(`${baseUrl}/api/focus/pause`, { method: 'POST' });
    await fetch(`${baseUrl}/api/focus/resume`, { method: 'POST' });

    const completeRes = await fetch(`${baseUrl}/api/focus/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overrideSeconds: 1500, source: 'band' }),
    });
    assert.equal(completeRes.status, 200);
    const completeData = await completeRes.json();
    assert.equal(completeData.minutes, 25);
    assert.ok(completeData.feedback.xpDelta >= 60);
    assert.ok(completeData.feedback.newAchievements.some((a) => a.id === 'first_focus'));

    // 5. 使用金币兑换正向奖励
    const cheapestReward = completeData.state.rewards[0];
    const redeemRes = await fetch(`${baseUrl}/api/rewards/${cheapestReward.id}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'desktop' }),
    });
    assert.equal(redeemRes.status, 200);
    const redeemData = await redeemRes.json();
    assert.equal(redeemData.feedback.coinDelta, -cheapestReward.cost_coins);
    assert.ok(redeemData.feedback.newAchievements.some((a) => a.id === 'self_reward'));

    // 6. 穿戴/手环极简摘要接口
    const bandRes = await fetch(`${baseUrl}/api/band/summary`);
    assert.equal(bandRes.status, 200);
    const bandData = await bandRes.json();
    assert.ok(bandData.todayXp > 0);
    assert.ok(bandData.quickHabits.length > 0);

    // 7. 手环通知镜像测试接口
    const notifyRes = await fetch(`${baseUrl}/api/notification-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '测试推送' }),
    });
    assert.equal(notifyRes.status, 200);
  } finally {
    await close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
