// 浏览器 / Android PWA / Capacitor 原生系统通知与定时提醒封装（自动适配手环通知镜像展示）

import { LocalNotifications } from '@capacitor/local-notifications';
import type { NotificationConfig, ReminderItem } from '../types';

function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (win.Capacitor?.isNativePlatform?.()) return true;
  return window.location.protocol === 'capacitor:' || window.location.protocol === 'file:';
}

const ANDROID_CHANNEL_ID = 'upward_alerts';
const REMINDER_ID_BASE = 10000;
const REMINDER_ID_MAX = 19999;
const FOCUS_NOTIFY_ID = 20001;
const PROACTIVE_CHAT_ID_BASE = 21000;
const PROACTIVE_CHAT_ID_MAX = 21099;

let channelReady = false;

export function formatBandNotification(prefix: string, title: string, body: string) {
  const cleanPrefix = (prefix || '⚡上进').trim();
  const shortTitle = `${cleanPrefix} · ${title}`.slice(0, 36);
  const shortBody = String(body || '').replace(/\s+/g, ' ').trim().slice(0, 72);
  return { title: shortTitle, body: shortBody };
}

function getCapacitorLocalNotifications() {
  if (!isNativeApp()) return null;
  return LocalNotifications;
}

async function ensureNativeChannel() {
  if (channelReady) return;
  const capLocal = getCapacitorLocalNotifications();
  if (!capLocal) return;
  try {
    await capLocal.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: '日进有功上进提醒',
      description: '每日定时提醒、专注完成与打卡正向反馈（支持手环震动镜像）',
      importance: 4,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
    });
    channelReady = true;
  } catch {
    // 某些低版本系统或非 Android 平台不支持 createChannel，忽略即可
  }
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (isNativeApp()) return 'default';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function getNotificationPermissionAsync(): Promise<NotificationPermission | 'unsupported'> {
  const capLocal = getCapacitorLocalNotifications();
  if (capLocal) {
    try {
      const res = await capLocal.checkPermissions();
      if (res.display === 'granted') return 'granted';
      if (res.display === 'denied') return 'denied';
      return 'default';
    } catch {
      return 'default';
    }
  }
  return getNotificationPermission();
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  const capLocal = getCapacitorLocalNotifications();
  if (capLocal) {
    try {
      await ensureNativeChannel();
      const res = await capLocal.requestPermissions();
      return res.display === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

export async function showSystemNotification(title: string, body: string) {
  const capLocal = getCapacitorLocalNotifications();
  if (capLocal) {
    try {
      await ensureNativeChannel();
      const check = await capLocal.checkPermissions();
      if (check.display !== 'granted') {
        const req = await capLocal.requestPermissions();
        if (req.display !== 'granted') return false;
      }
      await capLocal.schedule({
        notifications: [
          {
            id: Math.floor(30000 + (Date.now() % 1_000_000)),
            title,
            body,
            channelId: ANDROID_CHANNEL_ID,
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: 'upward-notify',
          renotify: true,
          vibrate: [120, 60, 120],
          actions: [
            { action: 'checkin', title: '⚡ 立即打卡' },
            { action: 'focus', title: '🎯 开启专注' },
          ],
        } as NotificationOptions);
        return true;
      }
    }
    new Notification(title, { body, icon: '/icon.svg' });
    return true;
  } catch {
    return false;
  }
}

/**
 * 在独立离线模式下，将所有已开启的每日定时提醒同步注册到 Android 原生本地定时通知
 */
export async function syncNativeReminders(
  reminders: ReminderItem[],
  bandPrefix: string,
  enabled: boolean
): Promise<boolean> {
  const capLocal = getCapacitorLocalNotifications();
  if (!capLocal) return false;

  try {
    await ensureNativeChannel();
    const pending = await capLocal.getPending();
    const oldReminderIds = pending.notifications
      .filter((n) => n.id >= REMINDER_ID_BASE && n.id <= REMINDER_ID_MAX)
      .map((n) => ({ id: n.id }));
    if (oldReminderIds.length > 0) {
      await capLocal.cancel({ notifications: oldReminderIds });
    }

    if (!enabled) return true;
    const perm = await capLocal.checkPermissions();
    if (perm.display !== 'granted') return false;

    const toSchedule = reminders
      .filter((r) => Boolean(r.enabled) && /^\d{2}:\d{2}$/.test(r.time_hhmm))
      .map((r) => {
        const [hourStr, minStr] = r.time_hhmm.split(':');
        const hour = Number(hourStr);
        const minute = Number(minStr);
        const formatted = formatBandNotification(bandPrefix, r.title, r.message);
        return {
          id: REMINDER_ID_BASE + (r.id % 9000),
          title: formatted.title,
          body: formatted.body,
          channelId: ANDROID_CHANNEL_ID,
          schedule: {
            on: { hour, minute },
            repeats: true,
            allowWhileIdle: true,
          },
        };
      });

    if (toSchedule.length > 0) {
      await capLocal.schedule({ notifications: toSchedule });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 预约专注倒计时到期时的原生本地通知（锁屏/退后台也能准点提醒并震动手环）
 */
export async function scheduleNativeFocusNotification(
  taskTitle: string,
  remainingSeconds: number,
  bandPrefix: string
): Promise<boolean> {
  const capLocal = getCapacitorLocalNotifications();
  if (!capLocal || remainingSeconds <= 2) return false;

  try {
    await ensureNativeChannel();
    await capLocal.cancel({ notifications: [{ id: FOCUS_NOTIFY_ID }] });
    const perm = await capLocal.checkPermissions();
    if (perm.display !== 'granted') return false;

    const mins = Math.max(1, Math.round(remainingSeconds / 60));
    const formatted = formatBandNotification(
      bandPrefix,
      `专注 ${mins}m 完成`,
      `「${taskTitle}」番茄钟已结束，回 App 领取 XP 与金币奖励！`
    );

    await capLocal.schedule({
      notifications: [
        {
          id: FOCUS_NOTIFY_ID,
          title: formatted.title,
          body: formatted.body,
          channelId: ANDROID_CHANNEL_ID,
          schedule: {
            at: new Date(Date.now() + remainingSeconds * 1000),
            allowWhileIdle: true,
          },
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelNativeFocusNotification(): Promise<void> {
  const capLocal = getCapacitorLocalNotifications();
  if (!capLocal) return;
  try {
    await capLocal.cancel({ notifications: [{ id: FOCUS_NOTIFY_ID }] });
  } catch {
    // ignore
  }
}

export interface ProactivePingSlot {
  id: number;
  timeHhmm: string;
  title: string;
  body: string;
  enabled: boolean;
}

/**
 * 将 AI 私人助理的「每日主动找你聊」时段注册为 Android 原生定时通知（即使没开 App，手环也会准点震动叫你聊天）
 */
export async function syncNativeProactiveChatAlarms(
  slots: ProactivePingSlot[],
  assistantName: string,
  enabled: boolean
): Promise<boolean> {
  const capLocal = getCapacitorLocalNotifications();
  if (!capLocal) return false;

  try {
    await ensureNativeChannel();
    const pending = await capLocal.getPending();
    const oldIds = pending.notifications
      .filter((n) => n.id >= PROACTIVE_CHAT_ID_BASE && n.id <= PROACTIVE_CHAT_ID_MAX)
      .map((n) => ({ id: n.id }));
    if (oldIds.length > 0) {
      await capLocal.cancel({ notifications: oldIds });
    }

    if (!enabled) return true;
    const perm = await capLocal.checkPermissions();
    if (perm.display !== 'granted') return false;

    const toSchedule = slots
      .filter((s) => s.enabled && /^\d{2}:\d{2}$/.test(s.timeHhmm))
      .map((s) => {
        const [h, m] = s.timeHhmm.split(':').map(Number);
        const formatted = formatBandNotification(assistantName || '私助', s.title, s.body);
        return {
          id: PROACTIVE_CHAT_ID_BASE + (s.id % 90),
          title: formatted.title,
          body: formatted.body,
          channelId: ANDROID_CHANNEL_ID,
          schedule: {
            on: { hour: h, minute: m },
            repeats: true,
            allowWhileIdle: true,
          },
        };
      });

    if (toSchedule.length > 0) {
      await capLocal.schedule({ notifications: toSchedule });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 独立模式下可选的外部推送通道分发（若配置了 ntfy/Bark/Webhook 且手机联网时顺带推送，不影响离线使用）
 */
export async function dispatchClientExternalPush(
  config: NotificationConfig,
  payload: { title: string; body: string }
): Promise<{ sent: boolean; reason?: string; error?: string; status?: number }> {
  if (!config || config.provider === 'none' || !config.endpoint.trim()) {
    return { sent: false, reason: '已使用手机原生离线通知（无需外部推送通道）' };
  }

  const formatted = formatBandNotification(config.band_prefix, payload.title, payload.body);
  const endpoint = config.endpoint.trim();

  try {
    if (config.provider === 'ntfy') {
      const headers: Record<string, string> = {
        Title: formatted.title,
        Priority: '4',
        Tags: 'zap,trophy',
      };
      if (config.token) headers.Authorization = `Bearer ${config.token.trim()}`;
      const res = await fetch(endpoint, { method: 'POST', headers, body: formatted.body });
      return { sent: res.ok, status: res.status };
    }

    if (config.provider === 'bark') {
      const base = endpoint.replace(/\/+$/, '');
      const url = `${base}/${encodeURIComponent(formatted.title)}/${encodeURIComponent(formatted.body)}?group=Upward`;
      const res = await fetch(url);
      return { sent: res.ok, status: res.status };
    }

    if (config.provider === 'pushplus') {
      const res = await fetch(endpoint || 'https://www.pushplus.plus/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: config.token,
          title: formatted.title,
          content: formatted.body,
        }),
      });
      return { sent: res.ok, status: res.status };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.token ? { Authorization: `Bearer ${config.token.trim()}` } : {}),
      },
      body: JSON.stringify({
        source: 'upward-app-standalone',
        title: formatted.title,
        body: formatted.body,
        timestamp: new Date().toISOString(),
      }),
    });
    return { sent: res.ok, status: res.status };
  } catch (err) {
    return { sent: false, error: (err as Error).message };
  }
}
