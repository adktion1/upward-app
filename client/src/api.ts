import type { AppState, FeedbackPayload, NotificationConfig } from './types';
import { localEngine } from './localEngine';

const SERVER_URL_STORAGE_KEY = 'upward_server_url';
const RUN_MODE_STORAGE_KEY = 'upward_run_mode';

export type RunMode = 'local' | 'server';

export interface ApkInfo {
  available: boolean;
  fileName: string;
  sizeBytes: number;
  updatedAt: string | null;
  downloadPath: string;
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (win.Capacitor?.isNativePlatform?.()) return true;
  return window.location.protocol === 'capacitor:' || window.location.protocol === 'file:';
}

/**
 * 运行模式：
 * - 安卓原生 App 默认使用 'local'（手机完全独立离线模式，无需连接电脑网络）
 * - 电脑/手机浏览器网页默认使用 'server'（连接同源后端）
 */
export function getRunMode(): RunMode {
  if (typeof window === 'undefined') return 'server';
  const stored = localStorage.getItem(RUN_MODE_STORAGE_KEY);
  if (stored === 'local' || stored === 'server') return stored;
  return isNativeApp() ? 'local' : 'server';
}

export function setRunMode(mode: RunMode): RunMode {
  if (typeof window !== 'undefined') {
    localStorage.setItem(RUN_MODE_STORAGE_KEY, mode);
  }
  return mode;
}

export function isLocalMode(): boolean {
  return getRunMode() === 'local';
}

export function getApiBase(): string {
  if (typeof window === 'undefined') return '';
  const stored = (localStorage.getItem(SERVER_URL_STORAGE_KEY) || '').trim().replace(/\/+$/, '');
  if (stored) return stored;
  if (isNativeApp()) {
    const envDefault = (import.meta.env.VITE_DEFAULT_SERVER_URL || 'http://192.168.0.103:3456')
      .trim()
      .replace(/\/+$/, '');
    return envDefault;
  }
  return '';
}

export function setApiBase(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean) {
    localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    return '';
  }
  if (!/^https?:\/\/.+/i.test(clean)) {
    throw new Error('服务端地址须以 http:// 或 https:// 开头');
  }
  localStorage.setItem(SERVER_URL_STORAGE_KEY, clean);
  return clean;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const fullUrl = `${getApiBase()}${url}`;
  const res = await fetch(fullUrl, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export function detectDeviceSource(): 'desktop' | 'android' | 'band' {
  if (typeof window === 'undefined') return 'desktop';
  if (window.location.pathname.startsWith('/band')) return 'band';
  if (isNativeApp()) return 'android';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

export const api = {
  bootstrap: () => (isLocalMode() ? localEngine.bootstrap() : request<AppState>('/api/bootstrap')),

  getApkInfo: () =>
    isLocalMode()
      ? Promise.resolve<ApkInfo>({
          available: false,
          fileName: 'upward-app.apk',
          sizeBytes: 0,
          updatedAt: null,
          downloadPath: '/download/upward.apk',
        })
      : request<ApkInfo>('/api/apk/info'),

  checkInHabit: (habitId: number, note = '') =>
    isLocalMode()
      ? localEngine.checkInHabit(habitId, note, detectDeviceSource())
      : request<{ alreadyDone: boolean; feedback: FeedbackPayload; state: AppState }>(
          `/api/habits/${habitId}/checkin`,
          {
            method: 'POST',
            body: JSON.stringify({ source: detectDeviceSource(), note }),
          }
        ),

  createHabit: (payload: {
    title: string;
    icon: string;
    category: string;
    xpReward: number;
    coinReward: number;
    hotkey?: string;
    allowMultiple?: boolean;
  }) =>
    isLocalMode()
      ? localEngine.createHabit(payload)
      : request<{ state: AppState }>('/api/habits', { method: 'POST', body: JSON.stringify(payload) }),

  deleteHabit: (habitId: number) =>
    isLocalMode()
      ? localEngine.deleteHabit(habitId)
      : request<{ state: AppState }>(`/api/habits/${habitId}`, { method: 'DELETE' }),

  recordMicroWin: (payload: { title: string; icon?: string; xp?: number; coins?: number; note?: string }) =>
    isLocalMode()
      ? localEngine.recordMicroWin(payload, detectDeviceSource())
      : request<{ feedback: FeedbackPayload; state: AppState }>('/api/micro-wins', {
          method: 'POST',
          body: JSON.stringify({ ...payload, source: detectDeviceSource() }),
        }),

  startFocus: (payload: { taskTitle: string; mode: 'pomodoro' | 'stopwatch'; plannedSeconds: number }) =>
    isLocalMode()
      ? localEngine.startFocus(payload, detectDeviceSource())
      : request<{ state: AppState }>('/api/focus/start', {
          method: 'POST',
          body: JSON.stringify({ ...payload, source: detectDeviceSource() }),
        }),

  pauseFocus: () =>
    isLocalMode()
      ? localEngine.pauseFocus()
      : request<{ state: AppState }>('/api/focus/pause', { method: 'POST', body: '{}' }),

  resumeFocus: () =>
    isLocalMode()
      ? localEngine.resumeFocus()
      : request<{ state: AppState }>('/api/focus/resume', { method: 'POST', body: '{}' }),

  cancelFocus: () =>
    isLocalMode()
      ? localEngine.cancelFocus()
      : request<{ state: AppState }>('/api/focus/cancel', { method: 'POST', body: '{}' }),

  completeFocus: (payload: { overrideSeconds?: number; note?: string } = {}) =>
    isLocalMode()
      ? localEngine.completeFocus(payload, detectDeviceSource())
      : request<{ minutes: number; taskTitle: string; feedback: FeedbackPayload; state: AppState }>(
          '/api/focus/complete',
          {
            method: 'POST',
            body: JSON.stringify({ ...payload, source: detectDeviceSource() }),
          }
        ),

  createReward: (payload: { title: string; icon: string; costCoins: number; description: string }) =>
    isLocalMode()
      ? localEngine.createReward(payload)
      : request<{ state: AppState }>('/api/rewards', { method: 'POST', body: JSON.stringify(payload) }),

  redeemReward: (id: number) =>
    isLocalMode()
      ? localEngine.redeemReward(id, detectDeviceSource())
      : request<{ feedback: FeedbackPayload; state: AppState }>(`/api/rewards/${id}/redeem`, {
          method: 'POST',
          body: JSON.stringify({ source: detectDeviceSource() }),
        }),

  deleteReward: (id: number) =>
    isLocalMode()
      ? localEngine.deleteReward(id)
      : request<{ state: AppState }>(`/api/rewards/${id}`, { method: 'DELETE' }),

  createReminder: (payload: { title: string; timeHhmm: string; message: string }) =>
    isLocalMode()
      ? localEngine.createReminder(payload)
      : request<{ state: AppState }>('/api/reminders', { method: 'POST', body: JSON.stringify(payload) }),

  toggleReminder: (id: number, enabled: boolean) =>
    isLocalMode()
      ? localEngine.toggleReminder(id, enabled)
      : request<{ state: AppState }>(`/api/reminders/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled }),
        }),

  deleteReminder: (id: number) =>
    isLocalMode()
      ? localEngine.deleteReminder(id)
      : request<{ state: AppState }>(`/api/reminders/${id}`, { method: 'DELETE' }),

  updateProfile: (payload: { nickname?: string; motto?: string; dailyGoalXp?: number }) =>
    isLocalMode()
      ? localEngine.updateProfile(payload)
      : request<{ state: AppState }>('/api/profile', { method: 'PATCH', body: JSON.stringify(payload) }),

  updateNotificationConfig: (payload: Partial<NotificationConfig>) =>
    isLocalMode()
      ? localEngine.updateNotificationConfig(payload)
      : request<{ state: AppState }>('/api/notification-config', {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }),

  testNotification: (payload: { title?: string; message?: string } = {}) =>
    isLocalMode()
      ? localEngine.testNotification(payload)
      : request<{ ok: boolean; pushRes: { sent: boolean; reason?: string; error?: string; status?: number } }>(
          '/api/notification-test',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        ),
};
