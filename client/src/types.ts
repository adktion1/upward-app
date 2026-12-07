export interface Profile {
  id: number;
  nickname: string;
  motto: string;
  total_xp: number;
  coins: number;
  daily_goal_xp: number;
  updated_at: string;
}

export interface LevelInfo {
  level: number;
  totalXp: number;
  currentXpInLevel: number;
  requiredXpInLevel: number;
  progress: number;
  title: string;
  badge: string;
}

export interface Stats {
  profile: Profile;
  levelInfo: LevelInfo;
  todayStr: string;
  currentStreak: number;
  maxStreak: number;
  streakMultiplier: number;
  totalActions: number;
  totalFocusSessions: number;
  totalFocusMinutes: number;
  totalRedeems: number;
  todayXp: number;
  todayActions: number;
  todayFocusMinutes: number;
}

export interface Habit {
  id: number;
  title: string;
  icon: string;
  category: string;
  xp_reward: number;
  coin_reward: number;
  hotkey: string;
  allow_multiple_per_day: number;
  sort_order: number;
  todayCount: number;
  completedToday: boolean;
}

export interface ActionLog {
  id: number;
  type: 'checkin' | 'micro_win' | 'focus' | 'redeem' | 'achievement';
  ref_id: number | null;
  title: string;
  icon: string;
  xp_delta: number;
  coin_delta: number;
  duration_min: number;
  note: string;
  source: string;
  date_str: string;
  created_at: string;
}

export interface RewardItem {
  id: number;
  title: string;
  icon: string;
  cost_coins: number;
  description: string;
  redeem_count: number;
}

export interface ReminderItem {
  id: number;
  title: string;
  time_hhmm: string;
  message: string;
  enabled: number;
  last_fired_date: string;
}

export interface AchievementItem {
  id: string;
  name: string;
  desc: string;
  icon: string;
  rewardCoins: number;
  unlocked: boolean;
  unlockedAt: string | null;
}

export interface HeatmapPoint {
  date: string;
  count: number;
  xp: number;
}

export interface ActiveFocus {
  id: number;
  status: 'idle' | 'running' | 'paused';
  mode: 'pomodoro' | 'stopwatch';
  task_title: string;
  planned_seconds: number;
  elapsed_seconds: number;
  started_at_ms: number;
  live_elapsed_seconds: number;
  server_now_ms: number;
  source: string;
}

export interface NotificationConfig {
  id: number;
  band_prefix: string;
  provider: 'none' | 'ntfy' | 'bark' | 'pushplus' | 'webhook';
  endpoint: string;
  token: string;
  notify_on_focus_complete: number;
  notify_on_checkin: number;
  notify_on_reminder: number;
}

export interface AppState {
  stats: Stats;
  habits: Habit[];
  recentLogs: ActionLog[];
  rewards: RewardItem[];
  reminders: ReminderItem[];
  achievements: AchievementItem[];
  heatmap: HeatmapPoint[];
  activeFocus: ActiveFocus;
  notificationConfig: NotificationConfig;
  meta?: {
    connectedClients: number;
    lanUrls: string[];
    port: number;
  };
}

export interface FeedbackPayload {
  type: 'checkin' | 'micro_win' | 'focus' | 'redeem' | 'info';
  title: string;
  message: string;
  xpDelta: number;
  coinDelta: number;
  multiplier?: number;
  leveledUp?: boolean;
  newLevel?: number;
  newTitle?: string;
  currentStreak?: number;
  newAchievements?: Array<{
    id: string;
    name: string;
    desc: string;
    icon: string;
    rewardCoins: number;
  }>;
}
