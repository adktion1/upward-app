import React from 'react';
import { Flame, Coins, Target, Sparkles } from 'lucide-react';
import type { Stats } from '../types';

interface Props {
  stats: Stats;
}

export const GamificationBar: React.FC<Props> = ({ stats }) => {
  const { levelInfo, profile, todayXp, todayActions, todayFocusMinutes, currentStreak, streakMultiplier } = stats;
  const dailyPct = Math.min(100, Math.round((todayXp / Math.max(1, profile.daily_goal_xp)) * 100));

  return (
    <section className="gamification-bar" aria-label="成长与正反馈状态">
      <div className="stat-card">
        <div className="level-header">
          <div className="level-badge">
            <span>{levelInfo.badge}</span>
            <span>
              Lv.{levelInfo.level} · {levelInfo.title}
            </span>
          </div>
          <span className="pill">总 XP {levelInfo.totalXp}</span>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${levelInfo.progress}%` }} />
        </div>
        <div className="metric-sub" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
          <span>
            距下一级还需 {Math.max(0, levelInfo.requiredXpInLevel - levelInfo.currentXpInLevel)} XP
          </span>
          <span>{levelInfo.progress}%</span>
        </div>
      </div>

      <div className="stat-card">
        <div className="metric-label">
          <Target size={15} color="#34d399" /> 今日上进能量
        </div>
        <div className="metric-value" style={{ color: '#34d399' }}>
          {todayXp}
          <span style={{ fontSize: 14, color: '#94a3b8', fontWeight: 500 }}>
            {' '}
            / {profile.daily_goal_xp} XP
          </span>
        </div>
        <div className="progress-track" style={{ height: 6, marginTop: 8 }}>
          <div className="progress-fill" style={{ width: `${dailyPct}%` }} />
        </div>
        <div className="metric-sub">
          今日 {todayActions} 次正行动 · 专注 {todayFocusMinutes} 分钟
        </div>
      </div>

      <div className="stat-card">
        <div className="metric-label">
          <Flame size={15} color="#fbbf24" /> 连续上进连击
        </div>
        <div className="metric-value" style={{ color: '#fbbf24' }}>
          {currentStreak}{' '}
          <span style={{ fontSize: 14, color: '#94a3b8', fontWeight: 500 }}>天</span>
        </div>
        <div className="metric-sub">
          <span className="pill amber">
            <Sparkles size={11} /> 奖励倍率 ×{streakMultiplier.toFixed(1)}
          </span>
        </div>
      </div>

      <div className="stat-card">
        <div className="metric-label">
          <Coins size={15} color="#38bdf8" /> 正向奖励金币
        </div>
        <div className="metric-value" style={{ color: '#38bdf8' }}>
          {profile.coins}
        </div>
        <div className="metric-sub">做对事就攒金币，去奖励商店犒劳自己</div>
      </div>
    </section>
  );
};
