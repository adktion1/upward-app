// 游戏化正向反馈核心引擎：等级成长曲线、称号、鼓励语与成就体系

export const LEVEL_TITLES = [
  { minLevel: 1, title: '微光启程', badge: '🌱' },
  { minLevel: 3, title: '日拱一卒', badge: '🔥' },
  { minLevel: 6, title: '破局行者', badge: '⚡' },
  { minLevel: 10, title: '心流匠人', badge: '💎' },
  { minLevel: 15, title: '复利大师', badge: '🚀' },
  { minLevel: 22, title: '长期主义者', badge: '👑' },
];

/**
 * 计算达到指定等级所需的累计总经验值
 * L1: 0, L2: 120, L3: 280, L4: 480...
 */
export function xpForLevel(level) {
  if (level <= 1) return 0;
  let total = 0;
  for (let l = 1; l < level; l++) {
    total += 100 + l * 40;
  }
  return total;
}

/**
 * 根据累计总 XP 计算当前等级、本级进度与称号
 */
export function getLevelInfo(totalXp) {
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

/**
 * 根据连击天数计算正向加成倍率（最高 +50%）
 */
export function getStreakMultiplier(streakDays) {
  if (streakDays >= 30) return 1.5;
  if (streakDays >= 14) return 1.3;
  if (streakDays >= 7) return 1.2;
  if (streakDays >= 3) return 1.1;
  return 1.0;
}

/**
 * 正向反馈鼓励文案池：确保只要做正确的事就有即时情绪价值
 */
const PRAISE_BY_TYPE = {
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

export function pickPraise(type = 'checkin') {
  const list = PRAISE_BY_TYPE[type] || PRAISE_BY_TYPE.checkin;
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * 成就定义与解锁判定
 */
export const ACHIEVEMENT_DEFS = [
  {
    id: 'first_step',
    name: '千里之行',
    desc: '完成第 1 次正向打卡或微行动',
    icon: '🌱',
    rewardCoins: 20,
    check: (stats) => stats.totalActions >= 1,
  },
  {
    id: 'first_focus',
    name: '初入心流',
    desc: '完成第 1 次专注计时',
    icon: '⏱️',
    rewardCoins: 30,
    check: (stats) => stats.totalFocusSessions >= 1,
  },
  {
    id: 'streak_3',
    name: '三日成势',
    desc: '连续 3 天保持上进记录',
    icon: '🔥',
    rewardCoins: 50,
    check: (stats) => stats.maxStreak >= 3,
  },
  {
    id: 'streak_7',
    name: '七日破茧',
    desc: '连续 7 天坚持正向行动',
    icon: '⚡',
    rewardCoins: 120,
    check: (stats) => stats.maxStreak >= 7,
  },
  {
    id: 'focus_120m',
    name: '深度潜航',
    desc: '累计专注时长达到 120 分钟',
    icon: '🌊',
    rewardCoins: 80,
    check: (stats) => stats.totalFocusMinutes >= 120,
  },
  {
    id: 'actions_25',
    name: '笃行不怠',
    desc: '累计完成 25 次正向行动',
    icon: '🏆',
    rewardCoins: 100,
    check: (stats) => stats.totalActions >= 25,
  },
  {
    id: 'level_5',
    name: '势不可挡',
    desc: '成长等级达到 Lv.5',
    icon: '👑',
    rewardCoins: 150,
    check: (stats) => stats.level >= 5,
  },
  {
    id: 'self_reward',
    name: '悦己闭环',
    desc: '使用金币在奖励商店兑换 1 次自我奖励',
    icon: '🎁',
    rewardCoins: 25,
    check: (stats) => stats.totalRedeems >= 1,
  },
];

/**
 * 格式化本地日期 YYYY-MM-DD
 */
export function getLocalDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 根据活跃日期列表（去重升序 YYYY-MM-DD）计算当前连击与最长连击
 */
export function computeStreaks(sortedDates, todayStr = getLocalDateStr()) {
  if (!sortedDates || sortedDates.length === 0) {
    return { currentStreak: 0, maxStreak: 0 };
  }
  const unique = [...new Set(sortedDates)].sort();
  const toDayNum = (s) => Math.floor(new Date(`${s}T00:00:00Z`).getTime() / 86400000);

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

  // 当前连击：最后一天必须是今天或昨天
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
