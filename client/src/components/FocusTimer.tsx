import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, CheckCircle2, Timer, Infinity as InfinityIcon } from 'lucide-react';
import type { ActiveFocus, AppState, FeedbackPayload } from '../types';
import { api, isLocalMode } from '../api';

interface Props {
  activeFocus: ActiveFocus;
  onStateChange: (state: AppState, feedback?: FeedbackPayload) => void;
  autoStartSignal?: boolean;
}

const PRESET_MINUTES = [15, 25, 45, 60];

function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export const FocusTimer: React.FC<Props> = ({ activeFocus, onStateChange, autoStartSignal }) => {
  const [taskTitle, setTaskTitle] = useState(activeFocus.task_title || '深度专注 / 核心产出');
  const [mode, setMode] = useState<'pomodoro' | 'stopwatch'>(activeFocus.mode || 'pomodoro');
  const [plannedMin, setPlannedMin] = useState(Math.round((activeFocus.planned_seconds || 1500) / 60));
  const [liveElapsed, setLiveElapsed] = useState(activeFocus.live_elapsed_seconds || 0);
  const [busy, setBusy] = useState(false);
  const autoCompletedRef = useRef(false);

  // 同步来自其他端（电脑/安卓/手环）的计时状态
  useEffect(() => {
    setLiveElapsed(activeFocus.live_elapsed_seconds || 0);
    if (activeFocus.status !== 'idle') {
      setTaskTitle(activeFocus.task_title);
      setMode(activeFocus.mode);
      setPlannedMin(Math.max(1, Math.round(activeFocus.planned_seconds / 60)));
    }
    autoCompletedRef.current = false;
  }, [
    activeFocus.status,
    activeFocus.mode,
    activeFocus.task_title,
    activeFocus.planned_seconds,
    activeFocus.live_elapsed_seconds,
    activeFocus.started_at_ms,
  ]);

  // 本地每秒滴答刷新（锚定服务端时间戳，多端零漂移）
  useEffect(() => {
    if (activeFocus.status !== 'running') return;
    const baseElapsed = activeFocus.live_elapsed_seconds || 0;
    const baseClientNow = Date.now();
    const timer = setInterval(() => {
      const next = baseElapsed + Math.floor((Date.now() - baseClientNow) / 1000);
      setLiveElapsed(next);
      if (
        activeFocus.mode === 'pomodoro' &&
        next >= activeFocus.planned_seconds &&
        !autoCompletedRef.current
      ) {
        autoCompletedRef.current = true;
        handleComplete(activeFocus.planned_seconds);
      }
    }, 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFocus.status, activeFocus.started_at_ms, activeFocus.mode, activeFocus.planned_seconds]);

  // 支持 PWA 快捷方式一键直达开启专注
  useEffect(() => {
    if (autoStartSignal && activeFocus.status === 'idle') {
      handleStart();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartSignal]);

  async function handleStart() {
    setBusy(true);
    try {
      const { state } = await api.startFocus({
        taskTitle: taskTitle.trim() || '深度专注',
        mode,
        plannedSeconds: plannedMin * 60,
      });
      onStateChange(state);
    } finally {
      setBusy(false);
    }
  }

  async function handlePause() {
    setBusy(true);
    try {
      const { state } = await api.pauseFocus();
      onStateChange(state);
    } finally {
      setBusy(false);
    }
  }

  async function handleResume() {
    setBusy(true);
    try {
      const { state } = await api.resumeFocus();
      onStateChange(state);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    setBusy(true);
    try {
      const { state } = await api.cancelFocus();
      onStateChange(state);
    } finally {
      setBusy(false);
    }
  }

  async function handleComplete(overrideSeconds?: number) {
    setBusy(true);
    try {
      const res = await api.completeFocus({
        overrideSeconds: overrideSeconds ?? Math.max(60, liveElapsed),
      });
      onStateChange(res.state, res.feedback);
    } finally {
      setBusy(false);
    }
  }

  const totalSec = activeFocus.status === 'idle' ? plannedMin * 60 : activeFocus.planned_seconds;
  const displaySec =
    mode === 'pomodoro'
      ? Math.max(0, totalSec - (activeFocus.status === 'idle' ? 0 : liveElapsed))
      : activeFocus.status === 'idle'
      ? 0
      : liveElapsed;

  const progress =
    activeFocus.status === 'idle'
      ? 0
      : mode === 'pomodoro'
      ? Math.min(1, liveElapsed / Math.max(1, totalSec))
      : Math.min(1, (liveElapsed % 3600) / 3600);

  const radius = 108;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  const estXp = Math.max(15, Math.round(plannedMin * 2.5));
  const estCoins = Math.max(8, Math.round(plannedMin * 1.2));

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">
          <Timer size={19} color="#34d399" /> 跨端专注计时器
        </h2>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className={`btn btn-sm ${mode === 'pomodoro' ? 'btn-primary' : ''}`}
            disabled={activeFocus.status !== 'idle'}
            onClick={() => setMode('pomodoro')}
          >
            <Timer size={13} /> 番茄钟
          </button>
          <button
            className={`btn btn-sm ${mode === 'stopwatch' ? 'btn-primary' : ''}`}
            disabled={activeFocus.status !== 'idle'}
            onClick={() => setMode('stopwatch')}
          >
            <InfinityIcon size={13} /> 心流正计时
          </button>
        </div>
      </div>

      <div className="focus-stage">
        <input
          className="input"
          style={{ maxWidth: 420, textAlign: 'center', fontWeight: 600 }}
          value={taskTitle}
          disabled={activeFocus.status !== 'idle'}
          onChange={(e) => setTaskTitle(e.target.value)}
          placeholder="此刻你要专注完成哪件正确的事？"
        />

        <div className="ring-wrap">
          <svg className="ring-svg" width="248" height="248" viewBox="0 0 248 248">
            <circle
              cx="124"
              cy="124"
              r={radius}
              fill="none"
              stroke="rgba(148, 163, 184, 0.14)"
              strokeWidth="12"
            />
            <circle
              cx="124"
              cy="124"
              r={radius}
              fill="none"
              stroke="url(#focusGrad)"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 0.45s ease' }}
            />
            <defs>
              <linearGradient id="focusGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#34d399" />
                <stop offset="100%" stopColor="#fbbf24" />
              </linearGradient>
            </defs>
          </svg>

          <div style={{ textAlign: 'center', zIndex: 2 }}>
            <div className="ring-time">{formatSeconds(displaySec)}</div>
            <div className="ring-sub">
              {activeFocus.status === 'running'
                ? isLocalMode()
                  ? '专注中 · 离线独立计时（到期自动提醒）'
                  : '专注中 · 三端实时同步'
                : activeFocus.status === 'paused'
                ? '已暂停 · 随时继续'
                : mode === 'pomodoro'
                ? `预计完成奖励 +${estXp} XP / +${estCoins} 金币`
                : '每专注 1 分钟即可获得正向奖励'}
            </div>
          </div>
        </div>

        {activeFocus.status === 'idle' && mode === 'pomodoro' && (
          <div className="preset-row">
            {PRESET_MINUTES.map((m) => (
              <button
                key={m}
                className={`btn btn-sm ${plannedMin === m ? 'btn-amber' : ''}`}
                onClick={() => setPlannedMin(m)}
              >
                {m} 分钟
              </button>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
          {activeFocus.status === 'idle' && (
            <button className="btn btn-primary" disabled={busy} onClick={handleStart}>
              <Play size={16} /> 开始专注
            </button>
          )}

          {activeFocus.status === 'running' && (
            <>
              <button className="btn" disabled={busy} onClick={handlePause}>
                <Pause size={16} /> 暂停
              </button>
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => handleComplete()}
                title="即使提前结束，也会按已专注时长给予你正向反馈！"
              >
                <CheckCircle2 size={16} /> 结算本次专注领奖
              </button>
            </>
          )}

          {activeFocus.status === 'paused' && (
            <>
              <button className="btn btn-primary" disabled={busy} onClick={handleResume}>
                <Play size={16} /> 继续专注
              </button>
              <button className="btn btn-amber" disabled={busy} onClick={() => handleComplete()}>
                <CheckCircle2 size={16} /> 结算已专注时长
              </button>
              <button className="btn btn-danger" disabled={busy} onClick={handleCancel}>
                <RotateCcw size={15} /> 重置
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
