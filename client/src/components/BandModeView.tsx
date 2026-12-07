import React, { useEffect, useState } from 'react';
import { Play, CheckCircle2, ArrowLeft, Flame } from 'lucide-react';
import type { AppState, FeedbackPayload } from '../types';
import { api } from '../api';

interface Props {
  state: AppState;
  onStateChange: (state: AppState, feedback?: FeedbackPayload) => void;
  onExitBandMode: () => void;
}

export const BandModeView: React.FC<Props> = ({ state, onStateChange, onExitBandMode }) => {
  const { stats, habits, activeFocus } = state;
  const [liveSec, setLiveSec] = useState(activeFocus.live_elapsed_seconds || 0);

  useEffect(() => {
    setLiveSec(activeFocus.live_elapsed_seconds || 0);
    if (activeFocus.status !== 'running') return;
    const base = activeFocus.live_elapsed_seconds || 0;
    const startAt = Date.now();
    const t = setInterval(() => {
      setLiveSec(base + Math.floor((Date.now() - startAt) / 1000));
    }, 500);
    return () => clearInterval(t);
  }, [activeFocus.status, activeFocus.live_elapsed_seconds, activeFocus.started_at_ms]);

  const remain = Math.max(0, activeFocus.planned_seconds - liveSec);
  const mm = String(Math.floor(remain / 60)).padStart(2, '0');
  const ss = String(remain % 60).padStart(2, '0');

  async function quickFocusToggle() {
    if (activeFocus.status === 'idle') {
      const { state: s } = await api.startFocus({
        taskTitle: '手环极速专注',
        mode: 'pomodoro',
        plannedSeconds: 1500,
      });
      onStateChange(s);
    } else {
      const res = await api.completeFocus({ overrideSeconds: Math.max(60, liveSec) });
      onStateChange(res.state, res.feedback);
    }
  }

  async function quickHabit(id: number) {
    const res = await api.checkInHabit(id);
    onStateChange(res.state, res.feedback);
  }

  return (
    <div className="band-shell">
      <div className="band-frame">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
          <span style={{ color: '#34d399', fontWeight: 700 }}>
            Lv.{stats.levelInfo.level} · {stats.todayXp}/{stats.profile.daily_goal_xp}XP
          </span>
          <span style={{ color: '#fbbf24', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <Flame size={13} /> {stats.currentStreak}天
          </span>
        </div>

        {/* 极简大号专注控制 */}
        <div
          style={{
            padding: 14,
            borderRadius: 22,
            background: 'rgba(16, 185, 129, 0.14)',
            border: '1px solid rgba(52, 211, 153, 0.4)',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 11, color: '#94a3b8' }}>
            {activeFocus.status === 'running' ? `专注中 · ${activeFocus.task_title}` : '25 分钟一键专注'}
          </div>
          <div style={{ fontSize: 36, fontWeight: 800, margin: '4px 0 8px', fontVariantNumeric: 'tabular-nums' }}>
            {activeFocus.status === 'idle' ? '25:00' : `${mm}:${ss}`}
          </div>
          <button
            className="btn btn-primary"
            style={{ width: '100%', borderRadius: 16, padding: '10px 12px' }}
            onClick={quickFocusToggle}
          >
            {activeFocus.status === 'idle' ? (
              <>
                <Play size={15} /> 立即开始专注
              </>
            ) : (
              <>
                <CheckCircle2 size={15} /> 结束专注领奖
              </>
            )}
          </button>
        </div>

        {/* 手环超大一键打卡列表 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {habits.slice(0, 4).map((h) => (
            <button
              key={h.id}
              onClick={() => quickHabit(h.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 14px',
                borderRadius: 16,
                border: h.completedToday ? '1px solid #10b981' : '1px solid #334155',
                background: h.completedToday ? 'rgba(16,185,129,0.22)' : '#111827',
                color: '#fff',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  textAlign: 'left',
                  marginRight: 8,
                }}
              >
                {h.icon} {h.title}
              </span>
              <span style={{ fontSize: 12, color: h.completedToday ? '#34d399' : '#fbbf24' }}>
                {h.completedToday ? '✓' : `+${h.xp_reward}`}
              </span>
            </button>
          ))}
        </div>

        <button className="btn btn-sm" style={{ marginTop: 4 }} onClick={onExitBandMode}>
          <ArrowLeft size={14} /> 返回完整桌面 / 手机视图
        </button>
      </div>
    </div>
  );
};
