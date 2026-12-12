const $ = (sel) => document.querySelector(sel);

const dot = $('#dot');
const totalEl = $('#total');
const statusEl = $('#status');
const accountsEl = $('#accounts');
const updatedEl = $('#updated');
const refreshBtn = $('#refresh');
const openLink = $('#open');

function normalizeBase(raw) {
  let base = String(raw || '').trim();
  if (!base) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) base = 'http://' + base;
  return base.replace(/\/+$/, '');
}

function timeText(ts) {
  if (!ts) return '还没有拉取过数据';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return '更新于 ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function render(state) {
  const ok = !!(state && state.ok);
  dot.className = 'dot ' + (ok ? 'ok' : state ? 'bad' : '');

  if (ok) {
    const total = Number(state.total) || 0;
    totalEl.textContent = String(total);
    statusEl.classList.remove('error');
    statusEl.textContent = total > 0 ? '有未读邮件' : '收件箱已清空';
  } else {
    totalEl.textContent = '–';
    statusEl.classList.add('error');
    statusEl.textContent = (state && state.error) || '未连接，请先在设置里填好地址和 Token';
  }

  updatedEl.textContent = timeText(state && state.updatedAt);
}

async function renderAccounts(state) {
  const byAccount = (state && state.byAccount) || {};
  const res = await chrome.runtime.sendMessage({ type: 'getAccounts' }).catch(() => null);
  if (!res || !res.ok || !Array.isArray(res.accounts) || res.accounts.length < 2) {
    accountsEl.classList.remove('show');
    accountsEl.textContent = '';
    return;
  }
  accountsEl.textContent = '';
  for (const acc of res.accounts) {
    const count = Number(byAccount[acc.id]);
    const li = document.createElement('li');

    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.style.background = acc.color || '#6366f1';

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = acc.name;
    name.title = acc.email || acc.name;

    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = Number.isFinite(count) ? String(count) : '–';

    li.append(chip, name, num);
    accountsEl.appendChild(li);
  }
  accountsEl.classList.add('show');
}

async function loadState() {
  const { state } = await chrome.storage.local.get('state');
  render(state || null);
  return state || null;
}

async function refresh() {
  refreshBtn.disabled = true;
  const state = await chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => null);
  render(state || null);
  refreshBtn.disabled = false;
  if (state) renderAccounts(state);
}

async function init() {
  const sync = await chrome.storage.sync.get({ serverUrl: 'http://192.168.1.4:88' });
  const base = normalizeBase(sync.serverUrl);
  openLink.href = base || '#';

  const state = await loadState();
  renderAccounts(state);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.state) render(changes.state.newValue || null);
  });

  refreshBtn.addEventListener('click', refresh);
  $('#openSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());

  // 打开弹窗时如果数据超过 20 秒没更新，自动刷新一次
  if (!state || !state.updatedAt || Date.now() - state.updatedAt > 20000) {
    refreshBtn.disabled = true;
    const fresh = await chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => null);
    render(fresh || state || null);
    refreshBtn.disabled = false;
    if (fresh) renderAccounts(fresh);
  }
}

init();