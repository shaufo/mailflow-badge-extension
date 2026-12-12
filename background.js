/* MailFlow 未读提醒 —— 后台服务（MV3 service worker）
 *
 * 唯一的外部请求：GET <server>/api/mail/unread-counts
 * 鉴权：Authorization: Bearer mfat_…（MailFlow 个人 API Token，需 read 权限）
 */

const DEFAULTS = {
  serverUrl: 'http://192.168.1.4:88',
  token: '',
  pollMinutes: 1,
  showOverlay: true,
  alwaysShow: false,
  notifyNewMail: true,
};

const ALARM_NAME = 'mailflow-poll';
const BADGE_COLOR = '#FF3B30';
const REFRESH_COOLDOWN_MS = 10000;

let pollInFlight = null;
let lastPollAt = 0;

/* ---------- 配置与请求 ---------- */

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

function normalizeBase(raw) {
  let base = String(raw || '').trim();
  if (!base) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) base = 'http://' + base;
  return base.replace(/\/+$/, '');
}

async function apiGet(path, settings) {
  const base = normalizeBase(settings.serverUrl);
  if (!base) throw new Error('还没有填写服务器地址');
  const token = String(settings.token || '').trim();
  if (!token) throw new Error('还没有填写 API Token');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let res;
  try {
    res = await fetch(base + path, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('连接超时，请检查服务器地址与网络');
    throw new Error('连不上服务器：' + ((err && err.message) || '网络错误'));
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body && body.error ? String(body.error) : '';
    } catch (_) { /* 非 JSON 响应 */ }
    if (res.status === 401) throw new Error(detail || 'Token 无效，或服务器未开启 API Token');
    if (res.status === 403) throw new Error(detail || 'Token 缺少 read 权限');
    if (res.status === 429) throw new Error('请求过于频繁，请把轮询间隔调大');
    throw new Error('服务器返回 ' + res.status + (detail ? '：' + detail : ''));
  }
  return res.json();
}

/* ---------- 图标角标 ---------- */

async function setBadge(total) {
  const text = !Number.isFinite(total) || total <= 0 ? '' : total > 999 ? '999+' : String(total);
  try {
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    await chrome.action.setBadgeText({ text });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
    }
  } catch (_) { /* 角标不可用时忽略 */ }
}

async function setErrorBadge() {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: '#9AA0A6' });
    await chrome.action.setBadgeText({ text: '!' });
  } catch (_) { /* 忽略 */ }
}

/* ---------- 通知 ---------- */

function notifyNewMail(total, delta) {
  try {
    chrome.notifications.create('mailflow-' + Date.now(), {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'MailFlow：' + total + ' 封未读',
      message: delta > 0 ? '刚收到 ' + delta + ' 封新邮件' : '有新邮件到达',
      priority: 2,
    });
  } catch (_) { /* 通知权限被拒时忽略 */ }
}

chrome.notifications.onClicked.addListener(async (id) => {
  if (!String(id).startsWith('mailflow-')) return;
  const settings = await getSettings();
  const base = normalizeBase(settings.serverUrl);
  if (base) chrome.tabs.create({ url: base });
  chrome.notifications.clear(id);
});

/* ---------- 轮询 ---------- */

async function poll({ force = false } = {}) {
  if (pollInFlight) return pollInFlight;
  if (!force && Date.now() - lastPollAt < REFRESH_COOLDOWN_MS) {
    const { state } = await chrome.storage.local.get('state');
    return state || null;
  }

  pollInFlight = (async () => {
    const settings = await getSettings();
    const { state: prev } = await chrome.storage.local.get('state');

    if (!settings.token || !settings.serverUrl) {
      await setBadge(null);
      const state = {
        ok: false,
        total: null,
        byAccount: {},
        error: '未配置：请在扩展设置里填入服务器地址和 API Token',
        updatedAt: Date.now(),
      };
      await chrome.storage.local.set({ state });
      lastPollAt = Date.now();
      return state;
    }

    try {
      const data = await apiGet('/api/mail/unread-counts', settings);
      const total = Number(data.total) || 0;
      const state = {
        ok: true,
        total,
        byAccount: data.byAccount || {},
        complete: data.complete !== false,
        snoozed: Number(data.snoozed) || 0,
        serverUrl: normalizeBase(settings.serverUrl),
        error: null,
        updatedAt: Date.now(),
      };
      await chrome.storage.local.set({ state });
      await setBadge(total);

      if (settings.notifyNewMail && prev && prev.ok && Number.isFinite(prev.total) && total > prev.total) {
        notifyNewMail(total, total - prev.total);
      }
      lastPollAt = Date.now();
      return state;
    } catch (err) {
      const state = {
        ok: false,
        total: prev && Number.isFinite(prev.total) ? prev.total : null,
        byAccount: (prev && prev.byAccount) || {},
        error: (err && err.message) || '请求失败',
        updatedAt: Date.now(),
      };
      await chrome.storage.local.set({ state });
      await setErrorBadge();
      lastPollAt = Date.now();
      return state;
    }
  })();

  try {
    return await pollInFlight;
  } finally {
    pollInFlight = null;
  }
}

/* ---------- 定时器 ---------- */

async function ensureAlarm() {
  const { pollMinutes } = await getSettings();
  const period = Math.min(60, Math.max(1, Number(pollMinutes) || 1));
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, { periodInMinutes: period });
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
  await poll({ force: true });
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  await poll({ force: true });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) poll({ force: true });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  const keys = Object.keys(changes);
  if (!keys.some((k) => Object.prototype.hasOwnProperty.call(DEFAULTS, k))) return;
  if (keys.some((k) => k === 'pollMinutes' || k === 'serverUrl' || k === 'token')) {
    ensureAlarm();
  }
  poll({ force: true });
});

/* ---------- 与 popup / options / content script 通信 ---------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (!msg || typeof msg !== 'object') return sendResponse(null);

      if (msg.type === 'getState') {
        const { state } = await chrome.storage.local.get('state');
        sendResponse(state || null);
        return;
      }

      if (msg.type === 'refresh') {
        sendResponse(await poll({ force: true }));
        return;
      }

      if (msg.type === 'getSettings') {
        sendResponse(await getSettings());
        return;
      }

      if (msg.type === 'test') {
        const candidate = {
          serverUrl: msg.serverUrl,
          token: msg.token,
        };
        try {
          const data = await apiGet('/api/mail/unread-counts', candidate);
          sendResponse({ ok: true, total: Number(data.total) || 0 });
        } catch (err) {
          sendResponse({ ok: false, error: (err && err.message) || '测试失败' });
        }
        return;
      }

      if (msg.type === 'getAccounts') {
        const settings = await getSettings();
        try {
          const list = await apiGet('/api/accounts', settings);
          const accounts = Array.isArray(list)
            ? list.map((a) => ({
                id: a.id,
                name: a.name || a.email_address || '账户',
                email: a.email_address || '',
                color: a.color || '#6366f1',
              }))
            : [];
          sendResponse({ ok: true, accounts });
        } catch (err) {
          sendResponse({ ok: false, error: (err && err.message) || '读取账户失败' });
        }
        return;
      }

      sendResponse(null);
    } catch (err) {
      sendResponse({ ok: false, error: (err && err.message) || '未知错误' });
    }
  })();
  return true; // 异步响应
});