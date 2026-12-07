import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ACHIEVEMENT_DEFS,
  computeStreaks,
  getLevelInfo,
  getLocalDateStr,
  getStreakMultiplier,
  pickPraise,
} from './gamification.mjs';

export function createStore(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // 初始化数据表
  db.exec(`
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      nickname TEXT NOT NULL DEFAULT '上进探索者',
      motto TEXT NOT NULL DEFAULT '只要今天比昨天进步 1%，就值得热烈庆祝',
      total_xp INTEGER NOT NULL DEFAULT 0,
      coins INTEGER NOT NULL DEFAULT 30,
      daily_goal_xp INTEGER NOT NULL DEFAULT 120,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS habits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '⚡',
      category TEXT NOT NULL DEFAULT '成长',
      xp_reward INTEGER NOT NULL DEFAULT 20,
      coin_reward INTEGER NOT NULL DEFAULT 10,
      hotkey TEXT DEFAULT '',
      allow_multiple_per_day INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS action_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL, -- 'checkin' | 'micro_win' | 'focus' | 'redeem' | 'achievement'
      ref_id INTEGER,
      title TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '✨',
      xp_delta INTEGER NOT NULL DEFAULT 0,
      coin_delta INTEGER NOT NULL DEFAULT 0,
      duration_min INTEGER NOT NULL DEFAULT 0,
      note TEXT DEFAULT '',
      source TEXT NOT NULL DEFAULT 'desktop', -- 'desktop' | 'android' | 'band'
      date_str TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rewards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '🎁',
      cost_coins INTEGER NOT NULL DEFAULT 50,
      description TEXT DEFAULT '',
      redeem_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      time_hhmm TEXT NOT NULL, -- '08:30'
      message TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      days_mask TEXT NOT NULL DEFAULT '1,2,3,4,5,6,0',
      last_fired_date TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS unlocked_achievements (
      id TEXT PRIMARY KEY,
      unlocked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS active_focus (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      status TEXT NOT NULL DEFAULT 'idle', -- 'idle' | 'running' | 'paused'
      mode TEXT NOT NULL DEFAULT 'pomodoro', -- 'pomodoro' | 'stopwatch'
      task_title TEXT NOT NULL DEFAULT '深度专注',
      planned_seconds INTEGER NOT NULL DEFAULT 1500,
      elapsed_seconds INTEGER NOT NULL DEFAULT 0,
      started_at_ms INTEGER DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'desktop',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      band_prefix TEXT NOT NULL DEFAULT '⚡上进',
      provider TEXT NOT NULL DEFAULT 'none', -- 'none' | 'ntfy' | 'bark' | 'pushplus' | 'webhook'
      endpoint TEXT NOT NULL DEFAULT '',
      token TEXT NOT NULL DEFAULT '',
      notify_on_focus_complete INTEGER NOT NULL DEFAULT 1,
      notify_on_checkin INTEGER NOT NULL DEFAULT 0,
      notify_on_reminder INTEGER NOT NULL DEFAULT 1
    );
  `);

  const nowIso = () => new Date().toISOString();

  // 初始化默认种子数据（仅首次为空时）
  const profileRow = db.prepare('SELECT id FROM profile WHERE id = 1').get();
  if (!profileRow) {
    db.prepare(
      `INSERT INTO profile (id, nickname, motto, total_xp, coins, daily_goal_xp, updated_at)
       VALUES (1, '上进探索者', '只要做一件正确的事，就给自己即时正向反馈', 0, 30, 120, ?)`
    ).run(nowIso());
  }

  const focusRow = db.prepare('SELECT id FROM active_focus WHERE id = 1').get();
  if (!focusRow) {
    db.prepare(
      `INSERT INTO active_focus (id, status, mode, task_title, planned_seconds, elapsed_seconds, started_at_ms, source, updated_at)
       VALUES (1, 'idle', 'pomodoro', '深度学习 / 核心产出', 1500, 0, 0, 'desktop', ?)`
    ).run(nowIso());
  }

  const notifRow = db.prepare('SELECT id FROM notification_config WHERE id = 1').get();
  if (!notifRow) {
    db.prepare(
      `INSERT INTO notification_config (id, band_prefix, provider, endpoint, token, notify_on_focus_complete, notify_on_checkin, notify_on_reminder)
       VALUES (1, '⚡上进', 'none', '', '', 1, 0, 1)`
    ).run();
  }

  const habitCount = db.prepare('SELECT COUNT(*) as cnt FROM habits').get().cnt;
  if (habitCount === 0) {
    const defaultHabits = [
      ['早起喝杯温水', '💧', '健康', 15, 8, '1', 0, 1],
      ['深度学习/阅读 20 分钟', '📚', '成长', 35, 18, '2', 1, 2],
      ['运动拉伸 / 步数达标', '🏃', '体能', 30, 15, '3', 0, 3],
      ['抵制诱惑（没刷无效短视频）', '🛡️', '自律', 25, 12, '4', 1, 4],
      ['输出复盘 / 写下今日收获', '✍️', '复盘', 30, 15, '5', 0, 5],
      ['23:30 前放下手机准备休息', '🌙', '作息', 30, 15, '6', 0, 6],
    ];
    const insertHabit = db.prepare(
      `INSERT INTO habits (title, icon, category, xp_reward, coin_reward, hotkey, allow_multiple_per_day, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const h of defaultHabits) {
      insertHabit.run(...h, nowIso());
    }
  }

  const rewardCount = db.prepare('SELECT COUNT(*) as cnt FROM rewards').get().cnt;
  if (rewardCount === 0) {
    const defaultRewards = [
      ['安心摸鱼 / 看一集喜欢的番剧', '🎬', 60, '用专注换来的无负罪感快乐'],
      ['点一杯喜欢的咖啡或奶茶', '🧋', 100, '奖励今天努力上进的自己'],
      ['畅玩 1 小时喜欢的游戏', '🎮', 120, '正大光明打游戏，玩得更痛快'],
      ['入手一件心愿单好物基金 +50元', '🛍️', 250, '攒够金币给自己的里程碑奖励'],
    ];
    const insertReward = db.prepare(
      `INSERT INTO rewards (title, icon, cost_coins, description, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const r of defaultRewards) {
      insertReward.run(...r, nowIso());
    }
  }

  const reminderCount = db.prepare('SELECT COUNT(*) as cnt FROM reminders').get().cnt;
  if (reminderCount === 0) {
    const defaultReminders = [
      ['晨间启程提醒', '08:30', '新的一天开始了！先一键完成一个微行动，点亮今日连击 🔥'],
      ['午后专注轻推', '14:00', '下午好！开启 25 分钟番茄专注，把今天最重要的一件事推进一点点 ⚡'],
      ['晚间复盘与赞美', '21:30', '今天做了哪些正确的事？记得一键打卡领取经验值与金币，准备早睡 🌙'],
    ];
    const insertReminder = db.prepare(
      `INSERT INTO reminders (title, time_hhmm, message, enabled) VALUES (?, ?, ?, 1)`
    );
    for (const r of defaultReminders) {
      insertReminder.run(...r);
    }
  }

  // ---- 核心查询与计算方法 ----

  function getStats() {
    const profile = db.prepare('SELECT * FROM profile WHERE id = 1').get();
    const todayStr = getLocalDateStr();

    const activeDatesRows = db
      .prepare(
        `SELECT DISTINCT date_str FROM action_logs
         WHERE type IN ('checkin', 'micro_win', 'focus')
         ORDER BY date_str ASC`
      )
      .all();
    const activeDates = activeDatesRows.map((r) => r.date_str);
    const { currentStreak, maxStreak } = computeStreaks(activeDates, todayStr);

    const agg = db
      .prepare(
        `SELECT
          SUM(CASE WHEN type IN ('checkin', 'micro_win', 'focus') THEN 1 ELSE 0 END) as totalActions,
          SUM(CASE WHEN type = 'focus' THEN 1 ELSE 0 END) as totalFocusSessions,
          SUM(CASE WHEN type = 'focus' THEN duration_min ELSE 0 END) as totalFocusMinutes,
          SUM(CASE WHEN type = 'redeem' THEN 1 ELSE 0 END) as totalRedeems
         FROM action_logs`
      )
      .get();

    const todayAgg = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN xp_delta > 0 THEN xp_delta ELSE 0 END), 0) as todayXp,
          COALESCE(SUM(CASE WHEN type IN ('checkin', 'micro_win', 'focus') THEN 1 ELSE 0 END), 0) as todayActions,
          COALESCE(SUM(CASE WHEN type = 'focus' THEN duration_min ELSE 0 END), 0) as todayFocusMinutes
         FROM action_logs WHERE date_str = ?`
      )
      .get(todayStr);

    const levelInfo = getLevelInfo(profile.total_xp);

    return {
      profile,
      levelInfo,
      todayStr,
      currentStreak,
      maxStreak,
      streakMultiplier: getStreakMultiplier(currentStreak),
      totalActions: agg.totalActions || 0,
      totalFocusSessions: agg.totalFocusSessions || 0,
      totalFocusMinutes: agg.totalFocusMinutes || 0,
      totalRedeems: agg.totalRedeems || 0,
      todayXp: todayAgg.todayXp || 0,
      todayActions: todayAgg.todayActions || 0,
      todayFocusMinutes: todayAgg.todayFocusMinutes || 0,
    };
  }

  function evaluateAchievements() {
    const stats = getStats();
    const unlockedRows = db.prepare('SELECT id FROM unlocked_achievements').all();
    const unlockedSet = new Set(unlockedRows.map((r) => r.id));
    const newlyUnlocked = [];

    for (const def of ACHIEVEMENT_DEFS) {
      if (unlockedSet.has(def.id)) continue;
      if (def.check({ ...stats, level: stats.levelInfo.level })) {
        const ts = nowIso();
        db.prepare('INSERT INTO unlocked_achievements (id, unlocked_at) VALUES (?, ?)').run(def.id, ts);
        db.prepare('UPDATE profile SET coins = coins + ?, updated_at = ? WHERE id = 1').run(
          def.rewardCoins,
          ts
        );
        db.prepare(
          `INSERT INTO action_logs (type, title, icon, xp_delta, coin_delta, duration_min, note, source, date_str, created_at)
           VALUES ('achievement', ?, ?, 0, ?, 0, ?, 'system', ?, ?)`
        ).run(`解锁成就：${def.name}`, def.icon, def.rewardCoins, def.desc, getLocalDateStr(), ts);
        newlyUnlocked.push(def);
      }
    }
    return newlyUnlocked;
  }

  function getHeatmap(days = 90) {
    const start = new Date();
    start.setDate(start.getDate() - (days - 1));
    const startStr = getLocalDateStr(start);
    const rows = db
      .prepare(
        `SELECT date_str,
                COUNT(*) as count,
                COALESCE(SUM(xp_delta), 0) as xp
         FROM action_logs
         WHERE type IN ('checkin', 'micro_win', 'focus') AND date_str >= ?
         GROUP BY date_str
         ORDER BY date_str ASC`
      )
      .all(startStr);

    const map = new Map(rows.map((r) => [r.date_str, r]));
    const result = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const ds = getLocalDateStr(d);
      const hit = map.get(ds);
      result.push({
        date: ds,
        count: hit ? hit.count : 0,
        xp: hit ? hit.xp : 0,
      });
    }
    return result;
  }

  function getActiveFocus() {
    const row = db.prepare('SELECT * FROM active_focus WHERE id = 1').get();
    let liveElapsed = row.elapsed_seconds;
    if (row.status === 'running' && row.started_at_ms > 0) {
      const delta = Math.max(0, Math.floor((Date.now() - row.started_at_ms) / 1000));
      liveElapsed = row.elapsed_seconds + delta;
    }
    return {
      ...row,
      live_elapsed_seconds: liveElapsed,
      server_now_ms: Date.now(),
    };
  }

  function getBootstrapState() {
    const stats = getStats();
    const todayStr = stats.todayStr;
    const habits = db
      .prepare('SELECT * FROM habits WHERE archived = 0 ORDER BY sort_order ASC, id ASC')
      .all();

    const todayHabitCounts = db
      .prepare(
        `SELECT ref_id, COUNT(*) as cnt
         FROM action_logs
         WHERE type = 'checkin' AND date_str = ?
         GROUP BY ref_id`
      )
      .all(todayStr);
    const countMap = new Map(todayHabitCounts.map((r) => [r.ref_id, r.cnt]));

    const enrichedHabits = habits.map((h) => ({
      ...h,
      todayCount: countMap.get(h.id) || 0,
      completedToday: (countMap.get(h.id) || 0) > 0,
    }));

    const recentLogs = db
      .prepare('SELECT * FROM action_logs ORDER BY id DESC LIMIT 40')
      .all();

    const rewards = db.prepare('SELECT * FROM rewards ORDER BY cost_coins ASC, id ASC').all();
    const reminders = db.prepare('SELECT * FROM reminders ORDER BY time_hhmm ASC, id ASC').all();

    const unlockedRows = db.prepare('SELECT * FROM unlocked_achievements').all();
    const unlockedMap = new Map(unlockedRows.map((r) => [r.id, r.unlocked_at]));
    const achievements = ACHIEVEMENT_DEFS.map((def) => ({
      id: def.id,
      name: def.name,
      desc: def.desc,
      icon: def.icon,
      rewardCoins: def.rewardCoins,
      unlocked: unlockedMap.has(def.id),
      unlockedAt: unlockedMap.get(def.id) || null,
    }));

    const notificationConfig = db.prepare('SELECT * FROM notification_config WHERE id = 1').get();

    return {
      stats,
      habits: enrichedHabits,
      recentLogs,
      rewards,
      reminders,
      achievements,
      heatmap: getHeatmap(84),
      activeFocus: getActiveFocus(),
      notificationConfig,
    };
  }

  // ---- 写入动作（均返回正向反馈 payload）----

  function checkInHabit(habitId, { source = 'desktop', note = '' } = {}) {
    const habit = db.prepare('SELECT * FROM habits WHERE id = ? AND archived = 0').get(habitId);
    if (!habit) throw new Error('习惯不存在');

    const todayStr = getLocalDateStr();
    const existingCount = db
      .prepare(`SELECT COUNT(*) as cnt FROM action_logs WHERE type = 'checkin' AND ref_id = ? AND date_str = ?`)
      .get(habitId, todayStr).cnt;

    if (!habit.allow_multiple_per_day && existingCount > 0) {
      return {
        alreadyDone: true,
        feedback: {
          type: 'info',
          title: `「${habit.title}」今日已完成`,
          message: '你今天已经打卡过这一项啦，保持这份好状态！',
          xpDelta: 0,
          coinDelta: 0,
          leveledUp: false,
          newAchievements: [],
        },
        state: getBootstrapState(),
      };
    }

    const beforeStats = getStats();
    const multiplier = beforeStats.streakMultiplier;
    const xpGain = Math.round(habit.xp_reward * multiplier);
    const coinGain = Math.round(habit.coin_reward * multiplier);
    const ts = nowIso();

    db.prepare(
      `INSERT INTO action_logs (type, ref_id, title, icon, xp_delta, coin_delta, duration_min, note, source, date_str, created_at)
       VALUES ('checkin', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    ).run(habit.id, habit.title, habit.icon, xpGain, coinGain, note, source, todayStr, ts);

    db.prepare(
      'UPDATE profile SET total_xp = total_xp + ?, coins = coins + ?, updated_at = ? WHERE id = 1'
    ).run(xpGain, coinGain, ts);

    const newAchievements = evaluateAchievements();
    const afterStats = getStats();
    const leveledUp = afterStats.levelInfo.level > beforeStats.levelInfo.level;

    return {
      alreadyDone: false,
      feedback: {
        type: 'checkin',
        title: `${habit.icon} ${habit.title} 打卡成功！`,
        message: pickPraise('checkin'),
        xpDelta: xpGain,
        coinDelta: coinGain,
        multiplier,
        leveledUp,
        newLevel: afterStats.levelInfo.level,
        newTitle: afterStats.levelInfo.title,
        currentStreak: afterStats.currentStreak,
        newAchievements,
      },
      state: getBootstrapState(),
    };
  }

  function recordMicroWin({ title, icon = '🌟', xp = 15, coins = 8, note = '', source = 'desktop' }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('请输入你刚做的正确小事');

    const safeXp = Math.max(5, Math.min(200, Number(xp) || 15));
    const safeCoins = Math.max(2, Math.min(100, Number(coins) || 8));
    const beforeStats = getStats();
    const multiplier = beforeStats.streakMultiplier;
    const xpGain = Math.round(safeXp * multiplier);
    const coinGain = Math.round(safeCoins * multiplier);
    const ts = nowIso();

    db.prepare(
      `INSERT INTO action_logs (type, title, icon, xp_delta, coin_delta, duration_min, note, source, date_str, created_at)
       VALUES ('micro_win', ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    ).run(cleanTitle, icon, xpGain, coinGain, note, source, getLocalDateStr(), ts);

    db.prepare(
      'UPDATE profile SET total_xp = total_xp + ?, coins = coins + ?, updated_at = ? WHERE id = 1'
    ).run(xpGain, coinGain, ts);

    const newAchievements = evaluateAchievements();
    const afterStats = getStats();
    const leveledUp = afterStats.levelInfo.level > beforeStats.levelInfo.level;

    return {
      feedback: {
        type: 'micro_win',
        title: `${icon} 正向行动已记录！`,
        message: pickPraise('micro_win'),
        xpDelta: xpGain,
        coinDelta: coinGain,
        multiplier,
        leveledUp,
        newLevel: afterStats.levelInfo.level,
        newTitle: afterStats.levelInfo.title,
        currentStreak: afterStats.currentStreak,
        newAchievements,
      },
      state: getBootstrapState(),
    };
  }

  function startFocus({ taskTitle = '深度专注', mode = 'pomodoro', plannedSeconds = 1500, source = 'desktop' }) {
    const ts = nowIso();
    const safePlanned = Math.max(60, Math.min(14400, Number(plannedSeconds) || 1500));
    db.prepare(
      `UPDATE active_focus
       SET status = 'running', mode = ?, task_title = ?, planned_seconds = ?, elapsed_seconds = 0,
           started_at_ms = ?, source = ?, updated_at = ?
       WHERE id = 1`
    ).run(mode === 'stopwatch' ? 'stopwatch' : 'pomodoro', taskTitle.trim() || '深度专注', safePlanned, Date.now(), source, ts);
    return getBootstrapState();
  }

  function pauseFocus() {
    const cur = getActiveFocus();
    if (cur.status !== 'running') return getBootstrapState();
    db.prepare(
      `UPDATE active_focus SET status = 'paused', elapsed_seconds = ?, started_at_ms = 0, updated_at = ? WHERE id = 1`
    ).run(cur.live_elapsed_seconds, nowIso());
    return getBootstrapState();
  }

  function resumeFocus() {
    const cur = getActiveFocus();
    if (cur.status !== 'paused') return getBootstrapState();
    db.prepare(
      `UPDATE active_focus SET status = 'running', started_at_ms = ?, updated_at = ? WHERE id = 1`
    ).run(Date.now(), nowIso());
    return getBootstrapState();
  }

  function cancelFocus() {
    db.prepare(
      `UPDATE active_focus SET status = 'idle', elapsed_seconds = 0, started_at_ms = 0, updated_at = ? WHERE id = 1`
    ).run(nowIso());
    return getBootstrapState();
  }

  function completeFocus({ overrideSeconds = null, note = '', source = 'desktop' } = {}) {
    const cur = getActiveFocus();
    const elapsedSec =
      overrideSeconds !== null && overrideSeconds !== undefined
        ? Math.max(60, Math.floor(Number(overrideSeconds)))
        : Math.max(cur.live_elapsed_seconds, cur.mode === 'pomodoro' ? cur.planned_seconds : 60);

    const minutes = Math.max(1, Math.round(elapsedSec / 60));
    const beforeStats = getStats();
    const multiplier = beforeStats.streakMultiplier;
    // 每分钟专注基础 2.5 XP + 1.2 金币，最低 15 XP / 8 金币
    const xpGain = Math.max(15, Math.round(minutes * 2.5 * multiplier));
    const coinGain = Math.max(8, Math.round(minutes * 1.2 * multiplier));
    const ts = nowIso();

    db.prepare(
      `INSERT INTO action_logs (type, title, icon, xp_delta, coin_delta, duration_min, note, source, date_str, created_at)
       VALUES ('focus', ?, '🎯', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `${cur.task_title}（${minutes}分钟）`,
      xpGain,
      coinGain,
      minutes,
      note,
      source,
      getLocalDateStr(),
      ts
    );

    db.prepare(
      'UPDATE profile SET total_xp = total_xp + ?, coins = coins + ?, updated_at = ? WHERE id = 1'
    ).run(xpGain, coinGain, ts);

    db.prepare(
      `UPDATE active_focus SET status = 'idle', elapsed_seconds = 0, started_at_ms = 0, updated_at = ? WHERE id = 1`
    ).run(ts);

    const newAchievements = evaluateAchievements();
    const afterStats = getStats();
    const leveledUp = afterStats.levelInfo.level > beforeStats.levelInfo.level;

    return {
      minutes,
      taskTitle: cur.task_title,
      feedback: {
        type: 'focus',
        title: `🎯 专注 ${minutes} 分钟完成！`,
        message: pickPraise('focus'),
        xpDelta: xpGain,
        coinDelta: coinGain,
        multiplier,
        leveledUp,
        newLevel: afterStats.levelInfo.level,
        newTitle: afterStats.levelInfo.title,
        currentStreak: afterStats.currentStreak,
        newAchievements,
      },
      state: getBootstrapState(),
    };
  }

  function createHabit({ title, icon = '⚡', category = '成长', xpReward = 20, coinReward = 10, hotkey = '', allowMultiple = false }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('习惯名称不能为空');
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM habits').get().m;
    db.prepare(
      `INSERT INTO habits (title, icon, category, xp_reward, coin_reward, hotkey, allow_multiple_per_day, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      cleanTitle,
      icon || '⚡',
      category || '成长',
      Math.max(5, Math.min(200, Number(xpReward) || 20)),
      Math.max(2, Math.min(100, Number(coinReward) || 10)),
      String(hotkey || '').slice(0, 1),
      allowMultiple ? 1 : 0,
      maxOrder + 1,
      nowIso()
    );
    return getBootstrapState();
  }

  function deleteHabit(id) {
    db.prepare('UPDATE habits SET archived = 1 WHERE id = ?').run(id);
    return getBootstrapState();
  }

  function createReward({ title, icon = '🎁', costCoins = 60, description = '' }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('奖励名称不能为空');
    db.prepare(
      `INSERT INTO rewards (title, icon, cost_coins, description, created_at) VALUES (?, ?, ?, ?, ?)`
    ).run(cleanTitle, icon || '🎁', Math.max(5, Number(costCoins) || 60), description || '', nowIso());
    return getBootstrapState();
  }

  function deleteReward(id) {
    db.prepare('DELETE FROM rewards WHERE id = ?').run(id);
    return getBootstrapState();
  }

  function redeemReward(id, { source = 'desktop' } = {}) {
    const reward = db.prepare('SELECT * FROM rewards WHERE id = ?').get(id);
    if (!reward) throw new Error('奖励不存在');
    const profile = db.prepare('SELECT coins FROM profile WHERE id = 1').get();
    if (profile.coins < reward.cost_coins) {
      throw new Error(`金币不足（当前 ${profile.coins}，需要 ${reward.cost_coins}）`);
    }

    const ts = nowIso();
    db.prepare('UPDATE profile SET coins = coins - ?, updated_at = ? WHERE id = 1').run(reward.cost_coins, ts);
    db.prepare('UPDATE rewards SET redeem_count = redeem_count + 1 WHERE id = ?').run(id);
    db.prepare(
      `INSERT INTO action_logs (type, ref_id, title, icon, xp_delta, coin_delta, duration_min, note, source, date_str, created_at)
       VALUES ('redeem', ?, ?, ?, 0, ?, 0, ?, ?, ?, ?)`
    ).run(id, `兑换奖励：${reward.title}`, reward.icon, -reward.cost_coins, reward.description, source, getLocalDateStr(), ts);

    const newAchievements = evaluateAchievements();
    return {
      feedback: {
        type: 'redeem',
        title: `${reward.icon} 成功兑换「${reward.title}」`,
        message: pickPraise('redeem'),
        xpDelta: 0,
        coinDelta: -reward.cost_coins,
        leveledUp: false,
        newAchievements,
      },
      state: getBootstrapState(),
    };
  }

  function createReminder({ title, timeHhmm, message }) {
    if (!title || !/^\d{2}:\d{2}$/.test(timeHhmm || '')) {
      throw new Error('请填写标题和正确的时间格式（如 08:30）');
    }
    db.prepare('INSERT INTO reminders (title, time_hhmm, message, enabled) VALUES (?, ?, ?, 1)').run(
      title.trim(),
      timeHhmm,
      (message || title).trim()
    );
    return getBootstrapState();
  }

  function toggleReminder(id, enabled) {
    db.prepare('UPDATE reminders SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return getBootstrapState();
  }

  function deleteReminder(id) {
    db.prepare('DELETE FROM reminders WHERE id = ?').run(id);
    return getBootstrapState();
  }

  function checkDueReminders(now = new Date()) {
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const todayStr = getLocalDateStr(now);
    const due = db
      .prepare(
        `SELECT * FROM reminders WHERE enabled = 1 AND time_hhmm = ? AND (last_fired_date IS NULL OR last_fired_date != ?)`
      )
      .all(hhmm, todayStr);

    for (const r of due) {
      db.prepare('UPDATE reminders SET last_fired_date = ? WHERE id = ?').run(todayStr, r.id);
    }
    return due;
  }

  function updateProfile({ nickname, motto, dailyGoalXp }) {
    const cur = db.prepare('SELECT * FROM profile WHERE id = 1').get();
    db.prepare(
      'UPDATE profile SET nickname = ?, motto = ?, daily_goal_xp = ?, updated_at = ? WHERE id = 1'
    ).run(
      nickname !== undefined ? String(nickname).trim() || cur.nickname : cur.nickname,
      motto !== undefined ? String(motto).trim() || cur.motto : cur.motto,
      dailyGoalXp !== undefined ? Math.max(30, Number(dailyGoalXp) || 120) : cur.daily_goal_xp,
      nowIso()
    );
    return getBootstrapState();
  }

  function updateNotificationConfig(payload) {
    const cur = db.prepare('SELECT * FROM notification_config WHERE id = 1').get();
    db.prepare(
      `UPDATE notification_config
       SET band_prefix = ?, provider = ?, endpoint = ?, token = ?,
           notify_on_focus_complete = ?, notify_on_checkin = ?, notify_on_reminder = ?
       WHERE id = 1`
    ).run(
      payload.band_prefix ?? cur.band_prefix,
      payload.provider ?? cur.provider,
      payload.endpoint ?? cur.endpoint,
      payload.token ?? cur.token,
      payload.notify_on_focus_complete !== undefined ? (payload.notify_on_focus_complete ? 1 : 0) : cur.notify_on_focus_complete,
      payload.notify_on_checkin !== undefined ? (payload.notify_on_checkin ? 1 : 0) : cur.notify_on_checkin,
      payload.notify_on_reminder !== undefined ? (payload.notify_on_reminder ? 1 : 0) : cur.notify_on_reminder
    );
    return getBootstrapState();
  }

  function close() {
    db.close();
  }

  return {
    getBootstrapState,
    getActiveFocus,
    checkInHabit,
    recordMicroWin,
    startFocus,
    pauseFocus,
    resumeFocus,
    cancelFocus,
    completeFocus,
    createHabit,
    deleteHabit,
    createReward,
    deleteReward,
    redeemReward,
    createReminder,
    toggleReminder,
    deleteReminder,
    checkDueReminders,
    updateProfile,
    updateNotificationConfig,
    close,
  };
}
