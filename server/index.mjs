import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './db.mjs';
import { dispatchExternalPush, formatBandNotification } from './notifier.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'client', 'dist');
const PUBLIC_DIR = path.join(ROOT_DIR, 'client', 'public');
const APK_PATH = path.join(ROOT_DIR, 'dist-apk', 'upward-app.apk');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function getLanAddresses(port) {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(interfaces)) {
    const lowerName = name.toLowerCase();
    for (const iface of interfaces[name] || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      const ip = iface.address;
      // 跳过链路本地地址和常见代理/TUN虚拟网段 (198.18.0.0/15, 169.254.0.0/16)
      if (ip.startsWith('169.254.') || ip.startsWith('198.18.') || ip.startsWith('198.19.')) {
        continue;
      }
      // 优先常规家庭/办公局域网段与物理网卡
      let score = 50;
      if (ip.startsWith('192.168.')) score = 100;
      else if (ip.startsWith('10.')) score = 80;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score = 70;
      if (/wlan|wi-fi|wifi|ethernet|以太网/i.test(lowerName)) score += 20;
      if (/vethernet|wsl|docker|vmware|virtual|tun|tap|clash|meta/i.test(lowerName)) score -= 60;
      candidates.push({ url: `http://${ip}:${port}`, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((c) => c.url);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON 格式错误'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(payload);
}

export function createUpwardServer({ dbPath = path.join(ROOT_DIR, 'data', 'upward.db'), port = 3456 } = {}) {
  const store = createStore(dbPath);
  const sseClients = new Set();

  function broadcast(event, data) {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(chunk);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function triggerClientAndBandNotify(title, body, { allowExternal = true, kind = 'info' } = {}) {
    const state = store.getBootstrapState();
    const cfg = state.notificationConfig;
    const formatted = formatBandNotification(cfg.band_prefix, title, body);
    broadcast('notify', {
      id: Date.now(),
      kind,
      title: formatted.title,
      body: formatted.body,
      rawTitle: title,
      rawBody: body,
    });
    if (allowExternal) {
      return dispatchExternalPush(cfg, { title, body });
    }
    return Promise.resolve({ sent: false, reason: '已关闭外部推送' });
  }

  // 每 20 秒检查一次是否到达每日上进提醒时间
  const reminderTimer = setInterval(() => {
    try {
      const due = store.checkDueReminders(new Date());
      const state = store.getBootstrapState();
      const cfg = state.notificationConfig;
      for (const item of due) {
        triggerClientAndBandNotify(item.title, item.message, {
          allowExternal: Boolean(cfg.notify_on_reminder),
          kind: 'reminder',
        });
      }
    } catch (err) {
      console.error('[reminder-check]', err);
    }
  }, 20_000);
  reminderTimer.unref?.();

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    // ---- SSE 实时三端同步流 ----
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, connectedClients: sseClients.size + 1 })}\n\n`);
      sseClients.add(res);
      const heartbeat = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(heartbeat);
          sseClients.delete(res);
        }
      }, 25_000);
      req.on('close', () => {
        clearInterval(heartbeat);
        sseClients.delete(res);
      });
      return;
    }

    // ---- API 路由 ----
    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          connectedClients: sseClients.size,
          lanUrls: getLanAddresses(port),
          serverTime: new Date().toISOString(),
        });
      }

      if (req.method === 'GET' && pathname === '/api/apk/info') {
        if (fs.existsSync(APK_PATH)) {
          const stat = fs.statSync(APK_PATH);
          return sendJson(res, 200, {
            available: true,
            fileName: 'upward-app.apk',
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
            downloadPath: '/download/upward.apk',
          });
        }
        return sendJson(res, 200, {
          available: false,
          fileName: 'upward-app.apk',
          sizeBytes: 0,
          updatedAt: null,
          downloadPath: '/download/upward.apk',
        });
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/download/upward.apk') {
        if (!fs.existsSync(APK_PATH)) {
          return sendJson(res, 404, { error: 'APK 安装包尚未构建生成' });
        }
        const stat = fs.statSync(APK_PATH);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="upward-app.apk"',
          'Content-Length': String(stat.size),
          'Access-Control-Allow-Origin': '*',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(APK_PATH).pipe(res);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/bootstrap') {
        return sendJson(res, 200, {
          ...store.getBootstrapState(),
          meta: {
            connectedClients: sseClients.size,
            lanUrls: getLanAddresses(port),
            port,
          },
        });
      }

      // 极简穿戴/手环摘要接口（低流量，适合第三方手环快应用或快捷指令直接调用）
      if (req.method === 'GET' && pathname === '/api/band/summary') {
        const s = store.getBootstrapState();
        return sendJson(res, 200, {
          level: s.stats.levelInfo.level,
          title: s.stats.levelInfo.title,
          todayXp: s.stats.todayXp,
          dailyGoalXp: s.stats.profile.daily_goal_xp,
          coins: s.stats.profile.coins,
          streak: s.stats.currentStreak,
          activeFocus: s.activeFocus,
          quickHabits: s.habits.slice(0, 6).map((h) => ({
            id: h.id,
            title: h.title,
            icon: h.icon,
            done: h.completedToday,
            xp: h.xp_reward,
          })),
        });
      }

      // 极速一键打卡
      const checkInMatch = pathname.match(/^\/api\/habits\/(\d+)\/checkin$/);
      if (req.method === 'POST' && checkInMatch) {
        const habitId = Number(checkInMatch[1]);
        const body = await readJsonBody(req);
        const result = store.checkInHabit(habitId, body);
        broadcast('state', result.state);
        if (!result.alreadyDone && result.state.notificationConfig.notify_on_checkin) {
          triggerClientAndBandNotify(
            result.feedback.title,
            `+${result.feedback.xpDelta}XP +${result.feedback.coinDelta}金币 · 连击${result.feedback.currentStreak}天`,
            { allowExternal: true, kind: 'checkin' }
          );
        }
        return sendJson(res, 200, result);
      }

      // 新增习惯
      if (req.method === 'POST' && pathname === '/api/habits') {
        const body = await readJsonBody(req);
        const state = store.createHabit(body);
        broadcast('state', state);
        return sendJson(res, 201, { state });
      }

      const habitDelMatch = pathname.match(/^\/api\/habits\/(\d+)$/);
      if (req.method === 'DELETE' && habitDelMatch) {
        const state = store.deleteHabit(Number(habitDelMatch[1]));
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      // 记录“做了一件正确的事”微行动
      if (req.method === 'POST' && pathname === '/api/micro-wins') {
        const body = await readJsonBody(req);
        const result = store.recordMicroWin(body);
        broadcast('state', result.state);
        return sendJson(res, 201, result);
      }

      // 专注计时器控制（跨三端实时同步）
      if (req.method === 'POST' && pathname === '/api/focus/start') {
        const body = await readJsonBody(req);
        const state = store.startFocus(body);
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      if (req.method === 'POST' && pathname === '/api/focus/pause') {
        const state = store.pauseFocus();
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      if (req.method === 'POST' && pathname === '/api/focus/resume') {
        const state = store.resumeFocus();
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      if (req.method === 'POST' && pathname === '/api/focus/cancel') {
        const state = store.cancelFocus();
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      if (req.method === 'POST' && pathname === '/api/focus/complete') {
        const body = await readJsonBody(req);
        const result = store.completeFocus(body);
        broadcast('state', result.state);
        if (result.state.notificationConfig.notify_on_focus_complete) {
          triggerClientAndBandNotify(
            `专注 ${result.minutes}m 完成`,
            `+${result.feedback.xpDelta}XP +${result.feedback.coinDelta}金币 · ${result.taskTitle}`,
            { allowExternal: true, kind: 'focus' }
          );
        }
        return sendJson(res, 200, result);
      }

      // 自定义正向奖励商店
      if (req.method === 'POST' && pathname === '/api/rewards') {
        const body = await readJsonBody(req);
        const state = store.createReward(body);
        broadcast('state', state);
        return sendJson(res, 201, { state });
      }

      const rewardRedeemMatch = pathname.match(/^\/api\/rewards\/(\d+)\/redeem$/);
      if (req.method === 'POST' && rewardRedeemMatch) {
        const body = await readJsonBody(req);
        const result = store.redeemReward(Number(rewardRedeemMatch[1]), body);
        broadcast('state', result.state);
        return sendJson(res, 200, result);
      }

      const rewardDelMatch = pathname.match(/^\/api\/rewards\/(\d+)$/);
      if (req.method === 'DELETE' && rewardDelMatch) {
        const state = store.deleteReward(Number(rewardDelMatch[1]));
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      // 每日上进提醒
      if (req.method === 'POST' && pathname === '/api/reminders') {
        const body = await readJsonBody(req);
        const state = store.createReminder(body);
        broadcast('state', state);
        return sendJson(res, 201, { state });
      }

      const reminderMatch = pathname.match(/^\/api\/reminders\/(\d+)$/);
      if (req.method === 'PATCH' && reminderMatch) {
        const body = await readJsonBody(req);
        const state = store.toggleReminder(Number(reminderMatch[1]), Boolean(body.enabled));
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }
      if (req.method === 'DELETE' && reminderMatch) {
        const state = store.deleteReminder(Number(reminderMatch[1]));
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      // 个人资料与每日目标
      if (req.method === 'PATCH' && pathname === '/api/profile') {
        const body = await readJsonBody(req);
        const state = store.updateProfile(body);
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      // 手环与通知通道设置
      if (req.method === 'PATCH' && pathname === '/api/notification-config') {
        const body = await readJsonBody(req);
        const state = store.updateNotificationConfig(body);
        broadcast('state', state);
        return sendJson(res, 200, { state });
      }

      // 手环通知镜像测试
      if (req.method === 'POST' && pathname === '/api/notification-test') {
        const body = await readJsonBody(req);
        const state = store.getBootstrapState();
        const title = body.title || '每日上进测试';
        const message =
          body.message ||
          `当前 Lv.${state.stats.levelInfo.level} · 今日已获 ${state.stats.todayXp}XP · 连击 ${state.stats.currentStreak} 天，继续加油！`;
        const pushRes = await triggerClientAndBandNotify(title, message, {
          allowExternal: true,
          kind: 'test',
        });
        return sendJson(res, 200, { ok: true, pushRes });
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API 路由不存在' });
      }
    } catch (err) {
      return sendJson(res, 400, { error: err.message || '请求处理失败' });
    }

    // ---- 静态资源托管（生产模式）----
    const staticRoot = fs.existsSync(DIST_DIR) ? DIST_DIR : PUBLIC_DIR;
    let relPath = pathname === '/' ? '/index.html' : pathname;
    let filePath = path.join(staticRoot, relPath);

    if (!filePath.startsWith(staticRoot)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // SPA fallback（支持 /band 穿戴模式直达）
      filePath = path.join(staticRoot, 'index.html');
    }

    if (fs.existsSync(filePath)) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Upward API Server 运行中。请先运行 npm run build 构建前端，或运行 npm run dev:client 进行开发预览。');
    }
  });

  function close() {
    clearInterval(reminderTimer);
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    store.close();
    return new Promise((resolve) => server.close(resolve));
  }

  return { server, store, close };
}

// 直接作为主程序启动
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = Number(process.env.PORT || 3456);
  const { server } = createUpwardServer({ port: PORT });
  server.listen(PORT, '0.0.0.0', () => {
    const lanUrls = getLanAddresses(PORT);
    console.log(`\n🚀 日进有功 (Upward) 跨端服务已启动！`);
    console.log(`   电脑本机访问: http://localhost:${PORT}`);
    if (lanUrls.length > 0) {
      console.log(`   安卓局域网直连: ${lanUrls[0]}`);
      console.log(`   手环/穿戴模式:  ${lanUrls[0]}/band`);
    }
    console.log('');
  });
}
