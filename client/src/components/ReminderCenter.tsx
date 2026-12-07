import React, { useEffect, useState } from 'react';
import { Bell, Watch, Smartphone, Monitor, Send, Plus, Trash2, CheckCircle2, Download } from 'lucide-react';
import type { AppState, NotificationConfig, ReminderItem } from '../types';
import { api, getApiBase, isLocalMode, setApiBase, setRunMode, type ApkInfo } from '../api';
import {
  getNotificationPermission,
  getNotificationPermissionAsync,
  requestNotificationPermission,
  showSystemNotification,
  syncNativeReminders,
} from '../utils/notify';

interface Props {
  reminders: ReminderItem[];
  notificationConfig: NotificationConfig;
  meta?: AppState['meta'];
  onStateChange: (state: AppState) => void;
  onEnterBandMode: () => void;
}

export const ReminderCenter: React.FC<Props> = ({
  reminders,
  notificationConfig,
  meta,
  onStateChange,
  onEnterBandMode,
}) => {
  const [title, setTitle] = useState('');
  const [timeHhmm, setTimeHhmm] = useState('09:00');
  const [message, setMessage] = useState('');

  const [cfg, setCfg] = useState<NotificationConfig>(notificationConfig);
  const [perm, setPerm] = useState(getNotificationPermission());
  const [statusMsg, setStatusMsg] = useState('');
  const [apkInfo, setApkInfo] = useState<ApkInfo | null>(null);
  const [serverAddr, setServerAddr] = useState(() => getApiBase() || 'http://192.168.0.103:3456');
  const localMode = isLocalMode();

  useEffect(() => {
    setCfg(notificationConfig);
  }, [notificationConfig]);

  useEffect(() => {
    getNotificationPermissionAsync().then(setPerm).catch(() => {});
    if (!localMode) {
      api.getApkInfo().then(setApkInfo).catch(() => {});
    }
  }, [localMode]);

  async function handleAddReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const { state } = await api.createReminder({
      title: title.trim(),
      timeHhmm,
      message: message.trim() || `记得完成「${title.trim()}」，做一件正确的事领取正向奖励！`,
    });
    setTitle('');
    setMessage('');
    onStateChange(state);
  }

  async function handleToggle(r: ReminderItem) {
    const { state } = await api.toggleReminder(r.id, !r.enabled);
    onStateChange(state);
  }

  async function handleDelete(id: number) {
    const { state } = await api.deleteReminder(id);
    onStateChange(state);
  }

  async function handleEnableBrowserNotify() {
    const next = await requestNotificationPermission();
    setPerm(next);
    if (next === 'granted') {
      if (localMode) {
        await syncNativeReminders(reminders, cfg.band_prefix, Boolean(cfg.notify_on_reminder));
      }
      await showSystemNotification('⚡上进 · 通知权限已开启', '后续每日提醒与专注完成将直接由手机本地触发并镜像至手环！');
      setStatusMsg('系统通知已开启！在手机手环 App（如小米运动健康）中开启「日进有功」通知同步后，离线也能准点震动手环！');
    } else {
      setStatusMsg('当前未授予通知权限，请在系统应用设置中允许「日进有功」发送通知。');
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    const { state } = await api.updateNotificationConfig(cfg);
    onStateChange(state);
    setStatusMsg('手环与推送通道配置已保存！');
  }

  async function handleTestPush() {
    setStatusMsg(localMode ? '正在触发本机原生测试通知...' : '正在发送测试通知到所有在线终端及外部推送通道...');
    const res = await api.testNotification();
    if (!localMode && perm === 'granted') {
      await showSystemNotification('⚡上进 · 手环镜像测试', '抬腕可见极简短通知！继续保持每日上进 🔥');
    }
    if (localMode) {
      const nextPerm = await getNotificationPermissionAsync();
      setPerm(nextPerm);
      setStatusMsg(
        res.pushRes.sent
          ? `✅ 测试通知已发送！（${res.pushRes.reason || '请查看手机通知栏与手环震动'}）`
          : '⚠️ 请先点击左侧「授权本机系统通知」或在手机设置中允许通知权限。'
      );
      return;
    }
    setStatusMsg(
      res.pushRes.sent
        ? '✅ 已向所有在线客户端广播，并成功发送到外部推送通道（请查看手机/手环震动）！'
        : `✅ 已向所有在线客户端（电脑/安卓）实时广播通知！（外部通道：${res.pushRes.reason || res.pushRes.error || '未启用'}）`
    );
  }

  const lanUrl = meta?.lanUrls?.[0] || `http://<你的电脑局域网IP>:${meta?.port || 3456}`;
  const apkDownloadHref = `${getApiBase()}/download/upward.apk`;
  const apkLanDownloadUrl = `${lanUrl}/download/upward.apk`;
  const apkSizeMb = apkInfo?.sizeBytes ? (apkInfo.sizeBytes / (1024 * 1024)).toFixed(2) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* 三端接入总览 */}
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            <Watch size={19} color="#34d399" /> 电脑 / 安卓 / 手环 三端无缝接入
          </h2>
          <button className="btn btn-sm btn-primary" onClick={onEnterBandMode}>
            <Watch size={14} /> 预览穿戴/手环极简模式
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
          <div style={{ padding: 14, borderRadius: 14, background: 'rgba(15, 23, 42, 0.8)', border: '1px solid rgba(148,163,184,0.14)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
              <Monitor size={17} color="#38bdf8" /> 1. 电脑端（桌面 App）
            </div>
            <p style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.6 }}>
              在 Chrome/Edge 地址栏右侧点击「安装应用」，即可作为独立桌面程序常驻任务栏，支持键盘 <code>1-9</code> 极速一键打卡与桌面强提醒。
            </p>
          </div>

          <div style={{ padding: 14, borderRadius: 14, background: 'rgba(15, 23, 42, 0.8)', border: '1px solid rgba(148,163,184,0.14)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontWeight: 700, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Smartphone size={17} color="#34d399" /> 2. 安卓手机运行模式
              </span>
              <span className={`pill ${localMode ? '' : 'amber'}`}>
                {localMode ? '独立离线模式' : '连电脑同步模式'}
              </span>
            </div>
            {localMode ? (
              <p style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.6, margin: '8px 0' }}>
                当前为 <b style={{ color: '#34d399' }}>手机完全独立离线模式</b>：所有打卡、专注、金币、奖励与定时提醒均保存在本机，无需连接电脑或同一 Wi-Fi 即可随时使用！
              </p>
            ) : (
              <p style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.6 }}>
                手机连接同一 Wi-Fi 打开：
                <br />
                <code style={{ color: '#34d399', wordBreak: 'break-all' }}>{lanUrl}</code>
              </p>
            )}
            {!localMode && apkInfo?.available && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
                <a
                  href={apkDownloadHref}
                  download="upward-app.apk"
                  className="btn btn-sm btn-primary"
                  style={{ textDecoration: 'none' }}
                >
                  <Download size={14} /> 下载 Android 安装包（{apkSizeMb} MB）
                </a>
                <span style={{ fontSize: 11, color: '#94a3b8', wordBreak: 'break-all' }}>
                  手机直链：<code>{apkLanDownloadUrl}</code>
                </span>
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              <button
                type="button"
                className={`btn btn-sm ${localMode ? 'btn-primary' : ''}`}
                onClick={() => {
                  setRunMode('local');
                  window.location.reload();
                }}
              >
                📱 独立离线使用
              </button>
              <button
                type="button"
                className={`btn btn-sm ${!localMode ? 'btn-amber' : ''}`}
                onClick={() => {
                  try {
                    if (serverAddr.trim()) setApiBase(serverAddr);
                    setRunMode('server');
                    window.location.reload();
                  } catch (err) {
                    setStatusMsg((err as Error).message);
                  }
                }}
              >
                📡 连接电脑同步
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <input
                className="input"
                style={{ fontSize: 12, padding: '6px 10px' }}
                value={serverAddr}
                onChange={(e) => setServerAddr(e.target.value)}
                placeholder="http://192.168.0.103:3456"
                title="可选：连接电脑端局域网服务地址"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  try {
                    setApiBase(serverAddr);
                    setRunMode('server');
                    setStatusMsg('已保存电脑服务端地址，正在切换连接...');
                    window.location.reload();
                  } catch (err) {
                    setStatusMsg((err as Error).message);
                  }
                }}
              >
                保存并连接
              </button>
            </div>
          </div>

          <div style={{ padding: 14, borderRadius: 14, background: 'rgba(15, 23, 42, 0.8)', border: '1px solid rgba(148,163,184,0.14)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
              <Watch size={17} color="#fbbf24" /> 3. 手环端（通用通知镜像）
            </div>
            <p style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.6 }}>
              在手机手环 App（小米运动健康 / 华为运动健康 / Zepp 等）中开启 <b>「日进有功」</b> 的应用通知同步。手机离线独立运行时，每日提醒与专注完成都会直接弹出原生通知并震动手环！
            </p>
          </div>
        </div>
      </div>

      {/* 每日上进提醒设置 */}
      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">
              <Bell size={19} color="#fbbf24" /> 每日上进定时提醒
            </h2>
            <span className="pill amber">
              {localMode ? '本机原生定时触发（离线可用）' : '服务端自动准点触发'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
            {reminders.map((r) => (
              <div
                key={r.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '12px 14px',
                  borderRadius: 13,
                  background: 'rgba(15, 23, 42, 0.78)',
                  border: r.enabled
                    ? '1px solid rgba(16, 185, 129, 0.35)'
                    : '1px solid rgba(148, 163, 184, 0.14)',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="pill">{r.time_hhmm}</span>
                    <b>{r.title}</b>
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>{r.message}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    className={`btn btn-sm ${r.enabled ? 'btn-primary' : ''}`}
                    onClick={() => handleToggle(r)}
                  >
                    {r.enabled ? '已开启' : '已暂停'}
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={() => handleDelete(r.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddReminder} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 8 }}>
              <input
                className="input"
                type="time"
                value={timeHhmm}
                onChange={(e) => setTimeHhmm(e.target.value)}
              />
              <input
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="提醒标题（如：晚间英语阅读）"
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="手环显示的鼓励短文案（留空自动生成）"
              />
              <button className="btn btn-primary" type="submit" style={{ flexShrink: 0 }}>
                <Plus size={15} /> 添加提醒
              </button>
            </div>
          </form>
        </div>

        {/* 手环通知镜像与锁屏外部推送配置 */}
        <form className="card" onSubmit={handleSaveConfig}>
          <div className="card-head">
            <h2 className="card-title">
              <Send size={19} color="#38bdf8" /> 手环通知镜像 & 锁屏推送
            </h2>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={handleEnableBrowserNotify}>
              <CheckCircle2 size={14} /> {perm === 'granted' ? '系统通知已授权' : '授权本机系统通知'}
            </button>
            <button type="button" className="btn btn-sm btn-amber" onClick={handleTestPush}>
              <Bell size={14} /> 发送一次手环测试通知
            </button>
          </div>

          {statusMsg && (
            <div
              style={{
                marginBottom: 12,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                fontSize: 12,
                color: '#d1fae5',
              }}
            >
              {statusMsg}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ fontSize: 12, color: '#94a3b8' }}>
              手环通知前缀（抬腕一眼识别）
              <input
                className="input"
                style={{ marginTop: 4 }}
                value={cfg.band_prefix}
                onChange={(e) => setCfg({ ...cfg, band_prefix: e.target.value })}
              />
            </label>

            <label style={{ fontSize: 12, color: '#94a3b8' }}>
              锁屏稳定推送通道（可选：推荐免费开源 ntfy，安卓锁屏 100% 震动手环）
              <select
                className="select"
                style={{ marginTop: 4 }}
                value={cfg.provider}
                onChange={(e) =>
                  setCfg({ ...cfg, provider: e.target.value as NotificationConfig['provider'] })
                }
              >
                <option value="none">仅使用在线浏览器 / PWA 系统通知</option>
                <option value="ntfy">ntfy（推荐：安卓装 ntfy App 订阅主题，手环秒收）</option>
                <option value="bark">Bark（适合 iOS / 兼容推送网关）</option>
                <option value="pushplus">PushPlus（微信/移动端推送）</option>
                <option value="webhook">自定义 Webhook（飞书 / 钉钉 / Tasker / MacroDroid）</option>
              </select>
            </label>

            {cfg.provider !== 'none' && (
              <>
                <label style={{ fontSize: 12, color: '#94a3b8' }}>
                  推送地址 Endpoint（例如 https://ntfy.sh/upward-你的随机主题名）
                  <input
                    className="input"
                    style={{ marginTop: 4 }}
                    value={cfg.endpoint}
                    onChange={(e) => setCfg({ ...cfg, endpoint: e.target.value })}
                    placeholder="https://ntfy.sh/upward-my-secret-topic"
                  />
                </label>
                <label style={{ fontSize: 12, color: '#94a3b8' }}>
                  Token / 密钥（可选）
                  <input
                    className="input"
                    style={{ marginTop: 4 }}
                    value={cfg.token}
                    onChange={(e) => setCfg({ ...cfg, token: e.target.value })}
                    placeholder="如推送服务需要鉴权请填写"
                  />
                </label>
              </>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, marginTop: 4 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={Boolean(cfg.notify_on_focus_complete)}
                  onChange={(e) => setCfg({ ...cfg, notify_on_focus_complete: e.target.checked ? 1 : 0 })}
                />
                专注计时完成时推送到手环祝贺
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={Boolean(cfg.notify_on_reminder)}
                  onChange={(e) => setCfg({ ...cfg, notify_on_reminder: e.target.checked ? 1 : 0 })}
                />
                每日上进定时提醒时推送到手环
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={Boolean(cfg.notify_on_checkin)}
                  onChange={(e) => setCfg({ ...cfg, notify_on_checkin: e.target.checked ? 1 : 0 })}
                />
                每次一键打卡也推送确认通知到手环
              </label>
            </div>

            <button className="btn btn-primary" type="submit" style={{ marginTop: 6 }}>
              保存联动设置
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
