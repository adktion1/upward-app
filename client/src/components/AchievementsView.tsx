import React from 'react';
import { Trophy, CalendarDays, History } from 'lucide-react';
import type { AchievementItem, ActionLog, HeatmapPoint } from '../types';

interface Props {
  achievements: AchievementItem[];
  heatmap: HeatmapPoint[];
  logs: ActionLog[];
}

function heatClass(xp: number): string {
  if (xp <= 0) return 'heat-cell';
  if (xp < 35) return 'heat-cell heat-l1';
  if (xp < 80) return 'heat-cell heat-l2';
  if (xp < 140) return 'heat-cell heat-l3';
  return 'heat-cell heat-l4';
}

function sourceBadge(src: string): string {
  if (src === 'android') return '📱 安卓';
  if (src === 'band') return '⌚ 手环';
  if (src === 'system') return '🏆 系统';
  return '💻 电脑';
}

export const AchievementsView: React.FC<Props> = ({ achievements, heatmap, logs }) => {
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">
              <CalendarDays size={19} color="#34d399" /> 84 天上进成长热力图
            </h2>
            <span className="pill">每一格都是复利的证明</span>
          </div>
          <div className="heatmap-grid">
            {heatmap.map((pt) => (
              <div
                key={pt.date}
                className={heatClass(pt.xp)}
                title={`${pt.date} · ${pt.count} 次正行动 · +${pt.xp} XP`}
              />
            ))}
          </div>
          <div style={{ marginTop: 12, fontSize: 12, color: '#94a3b8', display: 'flex', justifyContent: 'space-between' }}>
            <span>颜色越亮，代表当日上进能量越高</span>
            <span>共统计近 {heatmap.length} 天</span>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2 className="card-title">
              <Trophy size={19} color="#fbbf24" /> 成就徽章墙
            </h2>
            <span className="pill amber">
              已解锁 {unlockedCount} / {achievements.length}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {achievements.map((a) => (
              <div
                key={a.id}
                style={{
                  padding: 12,
                  borderRadius: 14,
                  border: a.unlocked
                    ? '1px solid rgba(251, 191, 36, 0.5)'
                    : '1px solid rgba(148, 163, 184, 0.14)',
                  background: a.unlocked
                    ? 'rgba(251, 191, 36, 0.1)'
                    : 'rgba(15, 23, 42, 0.5)',
                  opacity: a.unlocked ? 1 : 0.55,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 22 }}>{a.icon}</span>
                  <span className="pill amber">+{a.rewardCoins}币</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: 14, marginTop: 6 }}>{a.name}</div>
                <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>{a.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            <History size={19} color="#38bdf8" /> 最近正向行动时间轴
          </h2>
          <span className="pill sky">三端实时汇总</span>
        </div>
        {logs.length === 0 ? (
          <p style={{ color: '#94a3b8', fontSize: 14 }}>
            还没有记录哦，快去一键打卡或开启专注，点亮你的第一条上进记录！
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {logs.map((log) => (
              <div
                key={log.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'rgba(15, 23, 42, 0.72)',
                  border: '1px solid rgba(148, 163, 184, 0.1)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontSize: 22 }}>{log.icon}</span>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{log.title}</div>
                    <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                      {log.date_str} {new Date(log.created_at).toLocaleTimeString('zh-CN', { hour12: false })} ·{' '}
                      {sourceBadge(log.source)}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  {log.xp_delta > 0 && <span className="pill">+{log.xp_delta} XP</span>}
                  {log.coin_delta > 0 && <span className="pill amber">+{log.coin_delta} 币</span>}
                  {log.coin_delta < 0 && <span className="pill sky">{log.coin_delta} 币</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
