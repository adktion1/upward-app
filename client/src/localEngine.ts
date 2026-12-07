// 手机端完全独立运行的本地离线引擎（零电脑依赖、数据本地持久化 + 安卓原生定时通知）

import type {
  ActionLog,
  ActiveFocus,
  AppState,
  FeedbackPayload,
  Habit,
  HeatmapPoint,
  LevelInfo,
  NotificationConfig,
  Profile,
  ReminderItem,
  RewardItem,
  Stats,
} from './types';
import {
  cancelNativeFocusNotification,
  dispatchClientExternalPush,
  formatBandNotification,
  scheduleNativeFocusNotification,
  showSystemNotification,
  syncNativeReminders,
} from './utils/notify';

const STORAGE_KEY = 'upward_local_store_v1';

interface StoredHabit {
  id: number;
  title: string;
  icon: string;
  category: string;
  xp_reward: number;
  coin_reward: number;
  hotkey: string;
  allow_multiple_per_day: number;
  sort_order: number;
  archived: number;
  created_at: string;
}

interface StoredFocus {
  id: number;
  status: 'idle' | 'running' | 'paused';
  mode: 'pomodoro' | 'stopwatch';
  task_title: string;
  planned_seconds: number;
  elapsed_seconds: number;
  started_at_ms: number;
  source: string;
  updated_at: string;
}

interface LocalDbSchema {
  version: number;
  nextIds: {
    habit: number;
    log: number;
    reward: number;
    reminder: number;
  };
  profile: Profile;
  habits: StoredHabit[];
  actionLogs: ActionLog[];
  rewards: RewardItem[];
  reminders: ReminderItem[];
  unlockedAchievements: Record<string, string>;
  activeFocus: StoredFocus;
  notificationConfig: NotificationConfig;
}

const LEVEL_TITLES = [
  { minLevel: 1, title: '微光启程', badge: '🌱' },
  { minLevel: 3, title: '日拱一卒', badge: '🔥' },
  { minLevel: 6, title: '破局行者', badge: '⚡' },
  { minLevel: 10, title: '心流匠人', badge: '💎' },
  { minLevel: 15, title: '复利大师', badge: '🚀' },
  { minLevel: 22, title: '长期主义者', badge: '👑' },
];

const PRAISE_BY_TYPE: Record<string, string[]> = {
  checkin: [
    '太棒了！又完成了一件正确的事，微小的积累正在悄悄改变你。',
    '干得漂亮！自律不是煎熬，而是你给自己最好的礼物。',
    '咔哒一声，复利+1！今天的你比昨天更进一步。',
    '每一次果断打卡，都是在向理想中的自己投票。',
    '行动力满分！把想法落地的一刻最闪耀。',
  ],
  micro_win: [
    '哪怕再小的正确选择，也值得被热烈肯定！',
    '你战胜了惯性，这就是上进最真实的样子。',
    '记录下此刻的微光，星星之火足以燎原。',
    '做对一件事，大脑记住一次正向奖励，继续保持！',
  ],
  focus: [
    '深度专注完成！在这喧嚣的世界里，你稳稳守住了自己的注意力。',
    '心流达成！刚才的每一分钟都在为你沉淀硬实力。',
    '了不起的定力！又一段高质量时间收入囊中。',
    '专注是最稀缺的超能力，你刚刚完美驾驭了它！',
  ],
  redeem: [
    '这是你用努力换来的正大光明的享受，尽情放松吧！',
    '劳逸结合才能走得更远，好好犒劳一下上进的自己！',
  ],
};

interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  icon: string;
  rewardCoins: number;
  check: (stats: Stats & { level: number }) => boolean;
}

const ACHIEVEMENT_DEFS: AchievementDef[] = [
  {
    id: 'first_step',
    name: '千里之行',
    desc: '完成第 1 次正向打卡或微行动',
    icon: '🌱',
    rewardCoins: 20,
    check: (s) => s.totalActions >= 1,
  },
  {
    id: 'first_focus',
    name: '初入心流',
    desc: '完成第 1 次专注计时',
    icon: '⏱️',
    rewardCoins: 30,
    check: (s) => s.totalFocusSessions >= 1,
  },
  {
    id: 'streak_3',
    name: '三日成势',
    desc: '连续 3 天保持上进记录',
    icon: '🔥',
    rewardCoins: 50,
    check: (s) => s.maxStreak >= 3,
  },
  {
    id: 'streak_7',
    name: '七日破茧',
    desc: '连续 7 天坚持正向行动',
    icon: '⚡',
    rewardCoins: 120,
    check: (s) => s.maxStreak >= 7,
  },
  {
    id: 'focus_120m',
    name: '深度潜航',
    desc: '累计专注时长达到 120 分钟',
    icon: '🌊',
    rewardCoins: 80,
    check: (s) => s.totalFocusMinutes >= 120,
  },
  {
    id: 'actions_25',
    name: '笃行不怠',
    desc: '累计完成 25 次正向行动',
    icon: '🏆',
    rewardCoins: 100,
    check: (s) => s.totalActions >= 25,
  },
  {
    id: 'level_5',
    name: '势不可挡',
    desc: '成长等级达到 Lv.5',
    icon: '👑',
    rewardCoins: 150,
    check: (s) => s.level >= 5,
  },
  {
    id: 'self_reward',
    name: '悦己闭环',
    desc: '使用金币在奖励商店兑换 1 次自我奖励',
    icon: '🎁',
    rewardCoins: 25,
    check: (s) => s.totalRedeems >= 1,
  },
];

function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  let total = 0;
  for (let l = 1; l < level; l++) {
    total += 100 + l * 40;
  }
  return total;
}

function getLevelInfo(totalXp: number): LevelInfo {
  const safeXp = Math.max(0, Math.floor(totalXp || 0));
  let level = 1;
  while (xpForLevel(level + 1) <= safeXp) {
    level++;
  }
  const currentLevelBase = xpForLevel(level);
  const nextLevelBase = xpForLevel(level + 1);
  const currentXpInLevel = safeXp - currentLevelBase;
  const requiredXpInLevel = nextLevelBase - currentLevelBase;
  const progress = Math.min(100, Math.round((currentXpInLevel / requiredXpInLevel) * 100));

  let titleObj = LEVEL_TITLES[0];
  for (const item of LEVEL_TITLES) {
    if (level >= item.minLevel) titleObj = item;
  }

  return {
    level,
    totalXp: safeXp,
    currentXpInLevel,
    requiredXpInLevel,
    progress,
    title: titleObj.title,
    badge: titleObj.badge,
  };
}

function getStreakMultiplier(streakDays: number): number {
  if (streakDays >= 30) return 1.5;
  if (streakDays >= 14) return 1.3;
  if (streakDays >= 7) return 1.2;
  if (streakDays >= 3) return 1.1;
  return 1.0;
}

function pickPraise(type: string): string {
  const list = PRAISE_BY_TYPE[type] || PRAISE_BY_TYPE.checkin;
  return list[Math.floor(Math.random() * list.length)];
}

function getLocalDateStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function computeStreaks(sortedDates: string[], todayStr = getLocalDateStr()) {
  if (!sortedDates || sortedDates.length === 0) {
    return { currentStreak: 0, maxStreak: 0 };
  }
  const unique = [...new Set(sortedDates)].sort();
  const toDayNum = (s: string) => Math.floor(new Date(`${s}T00:00:00Z`).getTime() / 86400000);

  let maxStreak = 1;
  let running = 1;
  for (let i = 1; i < unique.length; i++) {
    if (toDayNum(unique[i]) - toDayNum(unique[i - 1]) === 1) {
      running++;
      if (running > maxStreak) maxStreak = running;
    } else {
      running = 1;
    }
  }

  const lastDay = unique[unique.length - 1];
  const diffFromToday = toDayNum(todayStr) - toDayNum(lastDay);
  let currentStreak = 0;
  if (diffFromToday === 0 || diffFromToday === 1) {
    currentStreak = 1;
    for (let i = unique.length - 2; i >= 0; i--) {
      if (toDayNum(unique[i + 1]) - toDayNum(unique[i]) === 1) {
        currentStreak++;
      } else {
        break;
      }
    }
  }

  return { currentStreak, maxStreak };
}

function createInitialDb(): LocalDbSchema {
  const ts = new Date().toISOString();
  return {
    version: 1,
    nextIds: {
      habit: 7,
      log: 1,
      reward: 5,
      reminder: 4,
    },
    profile: {
      id: 1,
      nickname: '上进探索者',
      motto: '只要做一件正确的事，就给自己即时正向反馈',
      total_xp: 0,
      coins: 30,
      daily_goal_xp: 120,
      updated_at: ts,
    },
    habits: [
      { id: 1, title: '早起喝杯温水', icon: '💧', category: '健康', xp_reward: 15, coin_reward: 8, hotkey: '1', allow_multiple_per_day: 0, sort_order: 1, archived: 0, created_at: ts },
      { id: 2, title: '深度学习/阅读 20 分钟', icon: '📚', category: '成长', xp_reward: 35, coin_reward: 18, hotkey: '2', allow_multiple_per_day: 1, sort_order: 2, archived: 0, created_at: ts },
      { id: 3, title: '运动拉伸 / 步数达标', icon: '🏃', category: '体能', xp_reward: 30, coin_reward: 15, hotkey: '3', allow_multiple_per_day: 0, sort_order: 3, archived: 0, created_at: ts },
      { id: 4, title: '抵制诱惑（没刷无效短视频）', icon: '🛡️', category: '自律', xp_reward: 25, coin_reward: 12, hotkey: '4', allow_multiple_per_day: 1, sort_order: 4, archived: 0, created_at: ts },
      { id: 5, title: '输出复盘 / 写下今日收获', icon: '✍️', category: '复盘', xp_reward: 30, coin_reward: 15, hotkey: '5', allow_multiple_per_day: 0, sort_order: 5, archived: 0, created_at: ts },
      { id: 6, title: '23:30 前放下手机准备休息', icon: '🌙', category: '作息', xp_reward: 30, coin_reward: 15, hotkey: '6', allow_multiple_per_day: 0, sort_order: 6, archived: 0, created_at: ts },
    ],
    actionLogs: [],
    rewards: [
      { id: 1, title: '安心摸鱼 / 看一集喜欢的番剧', icon: '🎬', cost_coins: 60, description: '用专注换来的无负罪感快乐', redeem_count: 0 },
      { id: 2, title: '点一杯喜欢的咖啡或奶茶', icon: '🧋', cost_coins: 100, description: '奖励今天努力上进的自己', redeem_count: 0 },
      { id: 3, title: '畅玩 1 小时喜欢的游戏', icon: '🎮', cost_coins: 120, description: '正大光明打游戏，玩得更痛快', redeem_count: 0 },
      { id: 4, title: '入手一件心愿单好物基金 +50元', icon: '🛍️', cost_coins: 250, description: '攒够金币给自己的里程碑奖励', redeem_count: 0 },
    ],
    reminders: [
      { id: 1, title: '晨间启程提醒', time_hhmm: '08:30', message: '新的一天开始了！先一键完成一个微行动，点亮今日连击 🔥', enabled: 1, last_fired_date: '' },
      { id: 2, title: '午后专注轻推', time_hhmm: '14:00', message: '下午好！开启 25 分钟番茄专注，把今天最重要的一件事推进一点点 ⚡', enabled: 1, last_fired_date: '' },
      { id: 3, title: '晚间复盘与赞美', time_hhmm: '21:30', message: '今天做了哪些正确的事？记得一键打卡领取经验值与金币，准备早睡 🌙', enabled: 1, last_fired_date: '' },
    ],
    unlockedAchievements: {},
    activeFocus: {
      id: 1,
      status: 'idle',
      mode: 'pomodoro',
      task_title: '深度学习 / 核心产出',
      planned_seconds: 1500,
      elapsed_seconds: 0,
      started_at_ms: 0,
      source: 'android',
      updated_at: ts,
    },
    notificationConfig: {
      id: 1,
      band_prefix: '⚡上进',
      provider: 'none',
      endpoint: '',
      token: '',
      notify_on_focus_complete: 1,
      notify_on_checkin: 0,
      notify_on_reminder: 1,
    },
  };
}

function loadDb(): LocalDbSchema {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDbSchema;
      if (parsed && parsed.profile && Array.isArray(parsed.habits)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt data and initialize fresh store
  }
  const init = createInitialDb();
  saveDb(init);
  return init;
}

function saveDb(db: LocalDbSchema) {
  try {
    // 保留最多 2000 条记录以防极端情况下超存储配额
    if (db.actionLogs.length > 2000) {
      db.actionLogs = db.actionLogs.slice(-2000);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // ignore storage quota errors
  }
}

function computeStats(db: LocalDbSchema): Stats {
  const todayStr = getLocalDateStr();
  const activeDates: string[] = [];
  let totalActions = 0;
  let totalFocusSessions = 0;
  let totalFocusMinutes = 0;
  let totalRedeems = 0;
  let todayXp = 0;
  let todayActions = 0;
  let todayFocusMinutes = 0;

  for (const log of db.actionLogs) {
    const isPositiveAction = log.type === 'checkin' || log.type === 'micro_win' || log.type === 'focus';
    if (isPositiveAction) {
      activeDates.push(log.date_str);
      totalActions++;
    }
    if (log.type === 'focus') {
      totalFocusSessions++;
      totalFocusMinutes += log.duration_min || 0;
    }
    if (log.type === 'redeem') {
      totalRedeems++;
    }
    if (log.date_str === todayStr) {
      if (log.xp_delta > 0) todayXp += log.xp_delta;
      if (isPositiveAction) todayActions++;
      if (log.type === 'focus') todayFocusMinutes += log.duration_min || 0;
    }
  }

  const { currentStreak, maxStreak } = computeStreaks(activeDates, todayStr);
  const levelInfo = getLevelInfo(db.profile.total_xp);

  return {
    profile: { ...db.profile },
    levelInfo,
    todayStr,
    currentStreak,
    maxStreak,
    streakMultiplier: getStreakMultiplier(currentStreak),
    totalActions,
    totalFocusSessions,
    totalFocusMinutes,
    totalRedeems,
    todayXp,
    todayActions,
    todayFocusMinutes,
  };
}

function evaluateAchievements(db: LocalDbSchema) {
  const stats = computeStats(db);
  const newlyUnlocked: Array<{ id: string; name: string; desc: string; icon: string; rewardCoins: number }> = [];

  for (const def of ACHIEVEMENT_DEFS) {
    if (db.unlockedAchievements[def.id]) continue;
    if (def.check({ ...stats, level: stats.levelInfo.level })) {
      const ts = new Date().toISOString();
      db.unlockedAchievements[def.id] = ts;
      db.profile.coins += def.rewardCoins;
      db.profile.updated_at = ts;
      db.actionLogs.push({
        id: db.nextIds.log++,
        type: 'achievement',
        ref_id: null,
        title: `解锁成就：${def.name}`,
        icon: def.icon,
        xp_delta: 0,
        coin_delta: def.rewardCoins,
        duration_min: 0,
        note: def.desc,
        source: 'system',
        date_str: getLocalDateStr(),
        created_at: ts,
      });
      newlyUnlocked.push({
        id: def.id,
        name: def.name,
        desc: def.desc,
        icon: def.icon,
        rewardCoins: def.rewardCoins,
      });
    }
  }
  return newlyUnlocked;
}

function computeHeatmap(db: LocalDbSchema, days = 84): HeatmapPoint[] {
  const start = new Date();
  start.setDate(start.getDate() - (days - 1));
  const startStr = getLocalDateStr(start);
  const map = new Map<string, { count: number; xp: number }>();

  for (const log of db.actionLogs) {
    if (log.type !== 'checkin' && log.type !== 'micro_win' && log.type !== 'focus') continue;
    if (log.date_str < startStr) continue;
    const prev = map.get(log.date_str) || { count: 0, xp: 0 };
    prev.count += 1;
    prev.xp += log.xp_delta || 0;
    map.set(log.date_str, prev);
  }

  const result: HeatmapPoint[] = [];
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

function buildActiveFocus(db: LocalDbSchema): ActiveFocus {
  const row = db.activeFocus;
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

function buildAppState(db: LocalDbSchema): AppState {
  const stats = computeStats(db);
  const todayStr = stats.todayStr;
  const countMap = new Map<number, number>();

  for (const log of db.actionLogs) {
    if (log.type === 'checkin' && log.date_str === todayStr && log.ref_id !== null) {
      countMap.set(log.ref_id, (countMap.get(log.ref_id) || 0) + 1);
    }
  }

  const habits: Habit[] = db.habits
    .filter((h) => !h.archived)
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    .map((h) => {
      const todayCount = countMap.get(h.id) || 0;
      return {
        id: h.id,
        title: h.title,
        icon: h.icon,
        category: h.category,
        xp_reward: h.xp_reward,
        coin_reward: h.coin_reward,
        hotkey: h.hotkey,
        allow_multiple_per_day: h.allow_multiple_per_day,
        sort_order: h.sort_order,
        todayCount,
        completedToday: todayCount > 0,
      };
    });

  const recentLogs = [...db.actionLogs].reverse().slice(0, 40);
  const rewards = [...db.rewards].sort((a, b) => a.cost_coins - b.cost_coins || a.id - b.id);
  const reminders = [...db.reminders].sort((a, b) => a.time_hhmm.localeCompare(b.time_hhmm) || a.id - b.id);
  const achievements = ACHIEVEMENT_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    desc: def.desc,
    icon: def.icon,
    rewardCoins: def.rewardCoins,
    unlocked: Boolean(db.unlockedAchievements[def.id]),
    unlockedAt: db.unlockedAchievements[def.id] || null,
  }));

  return {
    stats,
    habits,
    recentLogs,
    rewards,
    reminders,
    achievements,
    heatmap: computeHeatmap(db, 84),
    activeFocus: buildActiveFocus(db),
    notificationConfig: { ...db.notificationConfig },
    meta: {
      connectedClients: 1,
      lanUrls: [],
      port: 0,
    },
  };
}

export const localEngine = {
  async bootstrap(): Promise<AppState> {
    const db = loadDb();
    void syncNativeReminders(
      db.reminders,
      db.notificationConfig.band_prefix,
      Boolean(db.notificationConfig.notify_on_reminder)
    );
    return buildAppState(db);
  },

  async checkInHabit(
    habitId: number,
    note = '',
    source: 'desktop' | 'android' | 'band' = 'android'
  ): Promise<{ alreadyDone: boolean; feedback: FeedbackPayload; state: AppState }> {
    const db = loadDb();
    const habit = db.habits.find((h) => h.id === habitId && !h.archived);
    if (!habit) throw new Error('习惯不存在');

    const todayStr = getLocalDateStr();
    const existingCount = db.actionLogs.filter(
      (l) => l.type === 'checkin' && l.ref_id === habitId && l.date_str === todayStr
    ).length;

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
        state: buildAppState(db),
      };
    }

    const beforeStats = computeStats(db);
    const multiplier = beforeStats.streakMultiplier;
    const xpGain = Math.round(habit.xp_reward * multiplier);
    const coinGain = Math.round(habit.coin_reward * multiplier);
    const ts = new Date().toISOString();

    db.actionLogs.push({
      id: db.nextIds.log++,
      type: 'checkin',
      ref_id: habit.id,
      title: habit.title,
      icon: habit.icon,
      xp_delta: xpGain,
      coin_delta: coinGain,
      duration_min: 0,
      note,
      source,
      date_str: todayStr,
      created_at: ts,
    });
    db.profile.total_xp += xpGain;
    db.profile.coins += coinGain;
    db.profile.updated_at = ts;

    const newAchievements = evaluateAchievements(db);
    const afterStats = computeStats(db);
    const leveledUp = afterStats.levelInfo.level > beforeStats.levelInfo.level;
    saveDb(db);

    if (db.notificationConfig.notify_on_checkin) {
      const formatted = formatBandNotification(
        db.notificationConfig.band_prefix,
        `打卡 +${xpGain}XP`,
        `${habit.icon} ${habit.title} 完成！当前连击 ${afterStats.currentStreak} 天`
      );
      void showSystemNotification(formatted.title, formatted.body);
      void dispatchClientExternalPush(db.notificationConfig, {
        title: `打卡 +${xpGain}XP`,
        body: `${habit.icon} ${habit.title} 完成！当前连击 ${afterStats.currentStreak} 天`,
      });
    }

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
      state: buildAppState(db),
    };
  },

  async createHabit(payload: {
    title: string;
    icon: string;
    category: string;
    xpReward: number;
    coinReward: number;
    hotkey?: string;
    allowMultiple?: boolean;
  }): Promise<{ state: AppState }> {
    const db = loadDb();
    const cleanTitle = String(payload.title || '').trim();
    if (!cleanTitle) throw new Error('习惯名称不能为空');
    const maxOrder = db.habits.reduce((m, h) => Math.max(m, h.sort_order), 0);

    db.habits.push({
      id: db.nextIds.habit++,
      title: cleanTitle,
      icon: payload.icon || '⚡',
      category: payload.category || '成长',
      xp_reward: Math.max(5, Math.min(200, Number(payload.xpReward) || 20)),
      coin_reward: Math.max(2, Math.min(100, Number(payload.coinReward) || 10)),
      hotkey: String(payload.hotkey || '').slice(0, 1),
      allow_multiple_per_day: payload.allowMultiple ? 1 : 0,
      sort_order: maxOrder + 1,
      archived: 0,
      created_at: new Date().toISOString(),
    });
    saveDb(db);
    return { state: buildAppState(db) };
  },

  async deleteHabit(habitId: number): Promise<{ state: AppState }> {
    const db = loadDb();
    const target = db.habits.find((h) => h.id === habitId);
    if (target) target.archived = 1;
    saveDb(db);
    return { state: buildAppState(db) };
  },

  async recordMicroWin(
    payload: { title: string; icon?: string; xp?: number; coins?: number; note?: string },
    source: 'desktop' | 'android' | 'band' = 'android'
  ): Promise<{ feedback: FeedbackPayload; state: AppState }> {
    const db = loadDb();
    const cleanTitle = String(payload.title || '').trim();
    if (!cleanTitle) throw new Error('请输入你刚做的正确小事');

    const safeXp = Math.max(5, Math.min(200, Number(payload.xp) || 15));
    const safeCoins = Math.max(2, Math.min(100, Number(payload.coins) || 8));
    const beforeStats = computeStats(db);
    const multiplier = beforeStats.streakMultiplier;
    const xpGain = Math.round(safeXp * multiplier);
    const coinGain = Math.round(safeCoins * multiplier);
    const icon = payload.icon || '🌟';
    const ts = new Date().toISOString();

    db.actionLogs.push({
      id: db.nextIds.log++,
      type: 'micro_win',
      ref_id: null,
      title: cleanTitle,
      icon,
      xp_delta: xpGain,
      coin_delta: coinGain,
      duration_min: 0,
      note: payload.note || '',
      source,
      date_str: getLocalDateStr(),
      created_at: ts,
    });
    db.profile.total_xp += xpGain;
    db.profile.coins += coinGain;
    db.profile.updated_at = ts;

    const newAchievements = evaluateAchievements(db);
    const afterStats = computeStats(db);
    const leveledUp = afterStats.levelInfo.level > beforeStats.levelInfo.level;
    saveDb(db);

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
      state: buildAppState(db),
    };
  },

  async startFocus(
    payload: { taskTitle: string; mode: 'pomodoro' | 'stopwatch'; plannedSeconds: number },
    source: 'desktop' | 'android' | 'band' = 'android'
  ): Promise<{ state: AppState }> {
    const db = loadDb();
    const safePlanned = Math.max(60, Math.min(14400, Number(payload.plannedSeconds) || 1500));
    const mode = payload.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro';
    const taskTitle = payload.taskTitle.trim() || '深度专注';

    db.activeFocus = {
      id: 1,
      status: 'running',
      mode,
      task_title: taskTitle,
      planned_seconds: safePlanned,
      elapsed_seconds: 0,
      started_at_ms: Date.now(),
      source,
      updated_at: new Date().toISOString(),
    };
    saveDb(db);

    if (mode === 'pomodoro' && db.notificationConfig.notify_on_focus_complete) {
      void scheduleNativeFocusNotification(taskTitle, safePlanned, db.notificationConfig.band_prefix);
    } else {
      void cancelNativeFocusNotification();
    }

    return { state: buildAppState(db) };
  },

  async pauseFocus(): Promise<{ state: AppState }> {
    const db = loadDb();
    const cur = buildActiveFocus(db);
    if (cur.status !== 'running') return { state: buildAppState(db) };

    db.activeFocus.status = 'paused';
    db.activeFocus.elapsed_seconds = cur.live_elapsed_seconds;
    db.activeFocus.started_at_ms = 0;
    db.activeFocus.updated_at = new Date().toISOString();
    saveDb(db);
    void cancelNativeFocusNotification();
    return { state: buildAppState(db) };
  },

  async resumeFocus(): Promise<{ state: AppState }> {
    const db = loadDb();
    const cur = buildActiveFocus(db);
    if (cur.status !== 'paused') return { state: buildAppState(db) };

    db.activeFocus.status = 'running';
    db.activeFocus.started_at_ms = Date.now();
    db.activeFocus.updated_at = new Date().toISOString();
    saveDb(db);

    if (db.activeFocus.mode === 'pomodoro' && db.notificationConfig.notify_on_focus_complete) {
      const remain = Math.max(0, db.activeFocus.planned_seconds - db.activeFocus.elapsed_seconds);
      void scheduleNativeFocusNotification(db.activeFocus.task_title, remain, db.notificationConfig.band_prefix);
    }
    return { state: buildAppState(db) };
  },

  async cancelFocus(): Promise<{ state: AppState }> {
    const db = loadDb();
    db.activeFocus.status = 'idle';
    db.activeFocus.elapsed_seconds = 0;
    db.activeFocus.started_at_ms = 0;
    db.activeFocus.updated_at = new Date().toISOString();
    saveDb(db);
    void cancelNativeFocusNotification();
    return { state: buildAppState(db) };
  },

  async completeFocus(
    payload: { overrideSeconds?: number; note?: string } = {},
    source: 'desktop' | 'android' | 'band' = 'android'
  ): Promise<{ minutes: number; taskTitle: string; feedback: FeedbackPayload; state: AppState }> {
    const db = loadDb();
    const cur = buildActiveFocus(db);
    const elapsedSec =
      payload.overrideSeconds !== null && payload.overrideSeconds !== undefined
        ? Math.max(60, Math.floor(Number(payload.overrideSeconds)))
        : Math.max(cur.live_elapsed_seconds, cur.mode === 'pomodoro' ? cur.planned_seconds : 60);

    const minutes = Math.max(1, Math.round(elapsedSec / 60));
    const beforeStats = computeStats(db);
    const multiplier = beforeStats.streakMultiplier;
    const xpGain = Math.max(15, Math.round(minutes * 2.5 * multiplier));
    const coinGain = Math.max(8, Math.round(minutes * 1.2 * multiplier));
    const ts = new Date().toISOString();

    db.actionLogs.push({
      id: db.nextIds.log++,
      type: 'focus',
      ref_id: null,
      title: `${cur.task_title}（${minutes}分钟）`,
      icon: '🎯',
      xp_delta: xpGain,
      coin_delta: coinGain,
      duration_min: minutes,
      note: payload.note || '',
      source,
      date_str: getLocalDateStr(),
      created_at: ts,
    });
    db.profile.total_xp += xpGain;
    db.profile.coins += coinGain;
    db.profile.updated_at = ts;

    db.activeFocus.status = 'idle';
    db.activeFocus.elapsed_seconds = 0;
    db.activeFocus.started_at_ms = 0;
    db.activeFocus.updated_at = ts;

    const newAchievements = evaluateAchievements(db);
    const afterStats = computeStats(db);
    const leveledUp = afterStats.levelInfo.level > beforeStats.levelInfo.level;
    saveDb(db);
    void cancelNativeFocusNotification();

    if (db.notificationConfig.notify_on_focus_complete) {
      const title = `专注 ${minutes}m 完成`;
      const body = `「${cur.task_title}」+${xpGain} XP / +${coinGain} 金币！继续保持 🔥`;
      const formatted = formatBandNotification(db.notificationConfig.band_prefix, title, body);
      void showSystemNotification(formatted.title, formatted.body);
      void dispatchClientExternalPush(db.notificationConfig, { title, body });
    }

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
      state: buildAppState(db),
    };
  },

  async createReward(payload: {
    title: string;
    icon: string;
    costCoins: number;
    description: string;
  }): Promise<{ state: AppState }> {
    const db = loadDb();
    const cleanTitle = String(payload.title || '').trim();
    if (!cleanTitle) throw new Error('奖励名称不能为空');

    db.rewards.push({
      id: db.nextIds.reward++,
      title: cleanTitle,
      icon: payload.icon || '🎁',
      cost_coins: Math.max(5, Number(payload.costCoins) || 60),
      description: payload.description || '',
      redeem_count: 0,
    });
    saveDb(db);
    return { state: buildAppState(db) };
  },

  async redeemReward(
    id: number,
    source: 'desktop' | 'android' | 'band' = 'android'
  ): Promise<{ feedback: FeedbackPayload; state: AppState }> {
    const db = loadDb();
    const reward = db.rewards.find((r) => r.id === id);
    if (!reward) throw new Error('奖励不存在');
    if (db.profile.coins < reward.cost_coins) {
      throw new Error(`金币不足（当前 ${db.profile.coins}，需要 ${reward.cost_coins}）`);
    }

    const ts = new Date().toISOString();
    db.profile.coins -= reward.cost_coins;
    db.profile.updated_at = ts;
    reward.redeem_count += 1;

    db.actionLogs.push({
      id: db.nextIds.log++,
      type: 'redeem',
      ref_id: id,
      title: `兑换奖励：${reward.title}`,
      icon: reward.icon,
      xp_delta: 0,
      coin_delta: -reward.cost_coins,
      duration_min: 0,
      note: reward.description,
      source,
      date_str: getLocalDateStr(),
      created_at: ts,
    });

    const newAchievements = evaluateAchievements(db);
    saveDb(db);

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
      state: buildAppState(db),
    };
  },

  async deleteReward(id: number): Promise<{ state: AppState }> {
    const db = loadDb();
    db.rewards = db.rewards.filter((r) => r.id !== id);
    saveDb(db);
    return { state: buildAppState(db) };
  },

  async createReminder(payload: {
    title: string;
    timeHhmm: string;
    message: string;
  }): Promise<{ state: AppState }> {
    const db = loadDb();
    if (!payload.title || !/^\d{2}:\d{2}$/.test(payload.timeHhmm || '')) {
      throw new Error('请填写标题和正确的时间格式（如 08:30）');
    }
    db.reminders.push({
      id: db.nextIds.reminder++,
      title: payload.title.trim(),
      time_hhmm: payload.timeHhmm,
      message: (payload.message || payload.title).trim(),
      enabled: 1,
      last_fired_date: '',
    });
    saveDb(db);
    void syncNativeReminders(
      db.reminders,
      db.notificationConfig.band_prefix,
      Boolean(db.notificationConfig.notify_on_reminder)
    );
    return { state: buildAppState(db) };
  },

  async toggleReminder(id: number, enabled: boolean): Promise<{ state: AppState }> {
    const db = loadDb();
    const target = db.reminders.find((r) => r.id === id);
    if (target) target.enabled = enabled ? 1 : 0;
    saveDb(db);
    void syncNativeReminders(
      db.reminders,
      db.notificationConfig.band_prefix,
      Boolean(db.notificationConfig.notify_on_reminder)
    );
    return { state: buildAppState(db) };
  },

  async deleteReminder(id: number): Promise<{ state: AppState }> {
    const db = loadDb();
    db.reminders = db.reminders.filter((r) => r.id !== id);
    saveDb(db);
    void syncNativeReminders(
      db.reminders,
      db.notificationConfig.band_prefix,
      Boolean(db.notificationConfig.notify_on_reminder)
    );
    return { state: buildAppState(db) };
  },

  async updateProfile(payload: {
    nickname?: string;
    motto?: string;
    dailyGoalXp?: number;
  }): Promise<{ state: AppState }> {
    const db = loadDb();
    if (payload.nickname !== undefined) {
      db.profile.nickname = String(payload.nickname).trim() || db.profile.nickname;
    }
    if (payload.motto !== undefined) {
      db.profile.motto = String(payload.motto).trim() || db.profile.motto;
    }
    if (payload.dailyGoalXp !== undefined) {
      db.profile.daily_goal_xp = Math.max(30, Number(payload.dailyGoalXp) || 120);
    }
    db.profile.updated_at = new Date().toISOString();
    saveDb(db);
    return { state: buildAppState(db) };
  },

  async updateNotificationConfig(payload: Partial<NotificationConfig>): Promise<{ state: AppState }> {
    const db = loadDb();
    const cur = db.notificationConfig;
    db.notificationConfig = {
      ...cur,
      band_prefix: payload.band_prefix ?? cur.band_prefix,
      provider: payload.provider ?? cur.provider,
      endpoint: payload.endpoint ?? cur.endpoint,
      token: payload.token ?? cur.token,
      notify_on_focus_complete:
        payload.notify_on_focus_complete !== undefined
          ? payload.notify_on_focus_complete
            ? 1
            : 0
          : cur.notify_on_focus_complete,
      notify_on_checkin:
        payload.notify_on_checkin !== undefined
          ? payload.notify_on_checkin
            ? 1
            : 0
          : cur.notify_on_checkin,
      notify_on_reminder:
        payload.notify_on_reminder !== undefined
          ? payload.notify_on_reminder
            ? 1
            : 0
          : cur.notify_on_reminder,
    };
    saveDb(db);
    void syncNativeReminders(
      db.reminders,
      db.notificationConfig.band_prefix,
      Boolean(db.notificationConfig.notify_on_reminder)
    );
    return { state: buildAppState(db) };
  },

  async testNotification(payload: { title?: string; message?: string } = {}) {
    const db = loadDb();
    const title = payload.title || '手环通知联动测试';
    const body = payload.message || '手机独立离线模式已就绪！开启手环通知同步即可抬腕震动提醒 ⚡';
    const formatted = formatBandNotification(db.notificationConfig.band_prefix, title, body);
    const nativeSent = await showSystemNotification(formatted.title, formatted.body);
    await syncNativeReminders(
      db.reminders,
      db.notificationConfig.band_prefix,
      Boolean(db.notificationConfig.notify_on_reminder)
    );
    const pushRes = await dispatchClientExternalPush(db.notificationConfig, { title, body });
    return {
      ok: true,
      pushRes: nativeSent
        ? { sent: true, reason: pushRes.sent ? '原生通知与外部通道均已触发' : '已触发本机原生系统通知' }
        : pushRes,
    };
  },
};
