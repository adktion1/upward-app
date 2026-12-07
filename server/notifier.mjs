/**
 * 手环友好通知格式化与外部推送分发器
 *
 * 设计思路（通用手环镜像方案）：
 * 1. 手环小屏通常只展示通知标题 + 前 30~50 字，因此将通知精炼为「前缀 + 核心数字 + 动作」。
 * 2. 在线客户端（电脑浏览器/Android PWA）通过 SSE 实时收到通知事件并调用系统 Notification API。
 * 3. 当安卓手机锁屏休眠时，如果用户配置了 ntfy / Bark / PushPlus / 自定义 Webhook，
 *    服务端会主动发起推送到手机通知栏 -> 手机系统自动镜像震动提醒到手环！
 */

export function formatBandNotification(prefix, title, body) {
  const cleanPrefix = (prefix || '⚡上进').trim();
  const shortTitle = `${cleanPrefix} · ${title}`.slice(0, 36);
  const shortBody = String(body || '').replace(/\s+/g, ' ').trim().slice(0, 72);
  return { title: shortTitle, body: shortBody };
}

export async function dispatchExternalPush(config, { title, body }) {
  if (!config || config.provider === 'none' || !config.endpoint) {
    return { sent: false, reason: '未配置外部推送通道，仅使用在线客户端通知' };
  }

  const formatted = formatBandNotification(config.band_prefix, title, body);
  const endpoint = config.endpoint.trim();

  try {
    if (config.provider === 'ntfy') {
      // 支持 ntfy.sh/your-topic 或自建 ntfy 服务（安卓装 ntfy App 即可 100% 镜像到手环）
      const headers = {
        Title: formatted.title,
        Priority: '4',
        Tags: 'zap,trophy',
      };
      if (config.token) headers.Authorization = `Bearer ${config.token.trim()}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: formatted.body,
      });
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

    // 通用 Webhook（兼容飞书/钉钉/企微/HomeAssistant/Tasker/MacroDroid）
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.token ? { Authorization: `Bearer ${config.token.trim()}` } : {}),
      },
      body: JSON.stringify({
        source: 'upward-app',
        title: formatted.title,
        body: formatted.body,
        timestamp: new Date().toISOString(),
      }),
    });
    return { sent: res.ok, status: res.status };
  } catch (err) {
    return { sent: false, error: err.message };
  }
}
