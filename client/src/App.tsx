import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Zap,
  Timer,
  Gift,
  Trophy,
  Bell,
  Watch,
  Wifi,
  WifiOff,
  Sparkles,
} from 'lucide-react';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AppState, FeedbackPayload } from './types';
import { api, getApiBase, isLocalMode, isNativeApp, setApiBase, setRunMode } from './api';
import { syncAiProactiveAlarms } from './aiAssistant';
import { GamificationBar } from './components/GamificationBar';
import { QuickCheckIn } from './components/QuickCheckIn';
import { FocusTimer } from './components/FocusTimer';
import { RewardShop } from './components/RewardShop';
import { AchievementsView } from './components/AchievementsView';
import { ReminderCenter } from './components/ReminderCenter';
import { AiAssistantView } from './components/AiAssistantView';
import { BandModeView } from './components/BandModeView';
import { FeedbackToast } from './components/FeedbackToast';
import { burstCelebration } from './utils/celebrate';
import { playCheckInSound, playFocusCompleteSound, playLevelUpSound } from './utils/sound';
import { showSystemNotification } from './utils/notify';

type TabKey = 'checkin' | 'focus' | 'assistant' | 'rewards' | 'achievements' | 'reminders';

export const App: React.FC = () => {
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackPayload | null>(null);
  const [bandMode, setBandMode] = useState(() => window.location.pathname.startsWith('/band'));
  const [autoStartFocus, setAutoStartFocus] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => getApiBase() || 'http://192.168.0.103:3456');
  const [serverUrlErr, setServerUrlErr] = useState('');
  const localMode = isLocalMode();
  const toastTimerRef = useRef<number | null>(null);

  const [tab, setTab] = useState<TabKey>(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('tab') as TabKey | null;
    if (t && ['checkin', 'focus', 'assistant', 'rewards', 'achievements', 'reminders'].includes(t)) return t;
    return 'checkin';
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      setAutoStartFocus(true);
    }
    void syncAiProactiveAlarms();

    if (!isNativeApp()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
      const id = event?.notification?.id ?? 0;
      if (id >= 21000 && id <= 21099) {
        setTab('assistant');
      } else if (id === 20001) {
        setTab('focus');
      }
    })
      .then((h) => {
        handle = h;
      })
      .catch(() => {});

    return () => {
      void handle?.remove();
    };
  }, []);

  const triggerFeedback = useCallback((fb?: FeedbackPayload) => {
    if (!fb) return;
    setFeedback(fb);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setFeedback(null), 5500);

    if (fb.leveledUp || (fb.newAchievements && fb.newAchievements.length > 0)) {
      playLevelUpSound();
      burstCelebration('big');
    } else if (fb.type === 'focus') {
      playFocusCompleteSound();
      burstCelebration('big');
    } else if (fb.type === 'checkin' || fb.type === 'micro_win') {
      playCheckInSound();
      burstCelebration('normal');
    } else if (fb.type === 'redeem') {
      playCheckInSound();
      burstCelebration('normal');
    }
  }, []);

  const handleStateChange = useCallback(
    (nextState: AppState, fb?: FeedbackPayload) => {
      setState((prev) => ({ ...nextState, meta: nextState.meta || prev?.meta }));
      if (fb) triggerFeedback(fb);
    },
    [triggerFeedback]
  );

  // 初始加载 + SSE 三端实时同步订阅（独立离线模式直接走本机存储，零网络依赖）
  useEffect(() => {
    let active = true;
    api
      .bootstrap()
      .then((data) => {
        if (active) {
          setState(data);
          setLoading(false);
          if (localMode) setConnected(true);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err.message);
          setLoading(false);
        }
      });

    if (localMode) {
      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          api
            .bootstrap()
            .then((data) => {
              if (active) setState(data);
            })
            .catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      return () => {
        active = false;
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }

    const es = new EventSource(`${getApiBase()}/api/events`);
    es.addEventListener('connected', () => setConnected(true));
    es.addEventListener('state', (ev) => {
      try {
        const next = JSON.parse((ev as MessageEvent).data) as AppState;
        setState((prev) => ({ ...next, meta: prev?.meta }));
      } catch {
        // ignore
      }
    });
    es.addEventListener('notify', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as { title: string; body: string };
        showSystemNotification(payload.title, payload.body);
        triggerFeedback({
          type: 'info',
          title: payload.title,
          message: payload.body,
          xpDelta: 0,
          coinDelta: 0,
        });
      } catch {
        // ignore
      }
    });
    es.onerror = () => setConnected(false);

    return () => {
      active = false;
      es.close();
    };
  }, [triggerFeedback, localMode]);

  // 电脑端全局数字键 1-9 一键打卡快捷键
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (!state || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[1-9]$/.test(e.key)) {
        const habit = state.habits.find((h) => h.hotkey === e.key);
        if (habit) {
          e.preventDefault();
          api.checkInHabit(habit.id).then((res) => handleStateChange(res.state, res.feedback));
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, handleStateChange]);

  if (loading) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', color: '#94a3b8' }}>
        正在连接日进有功跨端引擎...
      </div>
    );
  }

  if (error || !state) {
    return (
      <div
        style={{
          display: 'grid',
          placeItems: 'center',
          minHeight: '100vh',
          padding: 24,
        }}
      >
        <div className="card" style={{ width: 'min(440px, 100%)', textAlign: 'center' }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>📡</div>
          <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>无法连接到日进有功服务端</h2>
          <p style={{ margin: '0 0 14px', fontSize: 13, color: '#fda4af', lineHeight: 1.6 }}>
            {error || '未知错误'}
            {isNativeApp()
              ? '（请确保手机与电脑处于同一 Wi-Fi，且电脑端服务正在运行）'
              : '（请确认后端服务已启动）'}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, textAlign: 'left' }}>
            <label style={{ fontSize: 12, color: '#94a3b8' }}>
              电脑端服务地址（例如 http://192.168.0.26:3456）
              <input
                className="input"
                style={{ marginTop: 4 }}
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="http://192.168.0.26:3456"
              />
            </label>
            {serverUrlErr && <div style={{ fontSize: 12, color: '#fda4af' }}>{serverUrlErr}</div>}
            <button
              className="btn btn-primary"
              onClick={() => {
                try {
                  setApiBase(serverUrlInput);
                  setRunMode('server');
                  window.location.reload();
                } catch (e) {
                  setServerUrlErr((e as Error).message);
                }
              }}
            >
              保存地址并重新连接
            </button>
            <button
              className="btn"
              style={{
                borderColor: 'rgba(16, 185, 129, 0.45)',
                color: '#34d399',
              }}
              onClick={() => {
                setRunMode('local');
                window.location.reload();
              }}
            >
              📱 切换为手机独立离线模式（无需电脑）
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (bandMode) {
    return (
      <>
        <FeedbackToast feedback={feedback} onClose={() => setFeedback(null)} />
        <BandModeView
          state={state}
          onStateChange={handleStateChange}
          onExitBandMode={() => {
            setBandMode(false);
            window.history.replaceState({}, '', '/');
          }}
        />
      </>
    );
  }

  const navItems: Array<{ key: TabKey; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { key: 'checkin', label: '极速一键打卡', shortLabel: '打卡', icon: <Zap size={18} /> },
    { key: 'focus', label: '专注计时器', shortLabel: '专注', icon: <Timer size={18} /> },
    { key: 'assistant', label: 'AI 私人助理', shortLabel: '助理', icon: <Sparkles size={18} /> },
    { key: 'rewards', label: '正向奖励商店', shortLabel: '奖励', icon: <Gift size={18} /> },
    { key: 'achievements', label: '成就与热力图', shortLabel: '成长', icon: <Trophy size={18} /> },
    { key: 'reminders', label: '提醒与三端手环', shortLabel: '手环', icon: <Bell size={18} /> },
  ];

  return (
    <div className="app-shell">
      <FeedbackToast feedback={feedback} onClose={() => setFeedback(null)} />

      {/* 桌面端左侧边栏 */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">⚡</div>
          <div>
            <h1>日进有功</h1>
            <span>UPWARD · 正向激励系统</span>
          </div>
        </div>

        {navItems.map((item) => (
          <button
            key={item.key}
            className={`nav-btn ${tab === item.key ? 'active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}

        <button
          className="nav-btn"
          style={{ marginTop: 6 }}
          onClick={() => {
            setBandMode(true);
            window.history.replaceState({}, '', '/band');
          }}
        >
          <Watch size={18} color="#fbbf24" />
          <span>穿戴 / 手环模式</span>
        </button>

        <div className="sidebar-footer">
          <div style={{ display: 'flex', alignItems: 'center', color: connected ? '#34d399' : '#fda4af' }}>
            {connected ? <Wifi size={14} style={{ marginRight: 6 }} /> : <WifiOff size={14} style={{ marginRight: 6 }} />}
            {localMode
              ? '手机独立离线模式 · 本地存储'
              : connected
              ? '三端实时同步已连接'
              : '重连同步通道中...'}
          </div>
          <div style={{ lineHeight: 1.5 }}>{state.stats.profile.motto}</div>
        </div>
      </aside>

      {/* 主内容区域 */}
      <main className="main-area">
        <GamificationBar stats={state.stats} />

        {tab === 'checkin' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <QuickCheckIn habits={state.habits} onStateChange={handleStateChange} />
            <FocusTimer
              activeFocus={state.activeFocus}
              onStateChange={handleStateChange}
              autoStartSignal={autoStartFocus}
            />
          </div>
        )}

        {tab === 'focus' && (
          <FocusTimer
            activeFocus={state.activeFocus}
            onStateChange={handleStateChange}
            autoStartSignal={autoStartFocus}
          />
        )}

        {tab === 'assistant' && (
          <AiAssistantView appState={state} onAppStateChange={handleStateChange} />
        )}

        {tab === 'rewards' && (
          <RewardShop
            coins={state.stats.profile.coins}
            rewards={state.rewards}
            onStateChange={handleStateChange}
          />
        )}

        {tab === 'achievements' && (
          <AchievementsView
            achievements={state.achievements}
            heatmap={state.heatmap}
            logs={state.recentLogs}
          />
        )}

        {tab === 'reminders' && (
          <ReminderCenter
            reminders={state.reminders}
            notificationConfig={state.notificationConfig}
            meta={state.meta}
            onStateChange={handleStateChange}
            onEnterBandMode={() => {
              setBandMode(true);
              window.history.replaceState({}, '', '/band');
            }}
          />
        )}
      </main>

      {/* 安卓/移动端底部导航 */}
      <nav className="mobile-nav" aria-label="移动端主导航">
        {navItems.map((item) => (
          <button
            key={item.key}
            className={`mobile-nav-btn ${tab === item.key ? 'active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.icon}
            <span>{item.shortLabel}</span>
          </button>
        ))}
      </nav>
    </div>
  );
};
