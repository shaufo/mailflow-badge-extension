const DEFAULTS = {
  serverUrl: 'http://192.168.1.4:88',
  token: '',
  pollMinutes: 1,
  showOverlay: true,
  alwaysShow: false,
  notifyNewMail: true,
};

const $ = (sel) => document.querySelector(sel);
const els = {
  serverUrl: $('#serverUrl'),
  token: $('#token'),
  pollMinutes: $('#pollMinutes'),
  showOverlay: $('#showOverlay'),
  alwaysShow: $('#alwaysShow'),
  notifyNewMail: $('#notifyNewMail'),
  result: $('#result'),
  save: $('#save'),
  test: $('#test'),
  openMailflow: $('#openMailflow'),
};

function normalizeBase(raw) {
  let base = String(raw || '').trim();
  if (!base) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) base = 'http://' + base;
  return base.replace(/\/+$/, '');
}

function setResult(text, ok) {
  els.result.textContent = text;
  els.result.className = 'result ' + (ok ? 'ok' : 'bad');
}

function currentForm() {
  return {
    serverUrl: normalizeBase(els.serverUrl.value),
    token: els.token.value.trim(),
    pollMinutes: Math.min(60, Math.max(1, Number(els.pollMinutes.value) || 1)),
    showOverlay: els.showOverlay.checked,
    alwaysShow: els.alwaysShow.checked,
    notifyNewMail: els.notifyNewMail.checked,
  };
}

async function load() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  els.serverUrl.value = stored.serverUrl || DEFAULTS.serverUrl;
  els.token.value = stored.token || '';
  els.pollMinutes.value = stored.pollMinutes || 1;
  els.showOverlay.checked = stored.showOverlay !== false;
  els.alwaysShow.checked = stored.alwaysShow === true;
  els.notifyNewMail.checked = stored.notifyNewMail !== false;
  els.openMailflow.href = normalizeBase(stored.serverUrl) || '#';
}

async function save() {
  const values = currentForm();
  if (!values.serverUrl) {
    setResult('请填写 MailFlow 地址', false);
    els.serverUrl.focus();
    return;
  }
  await chrome.storage.sync.set(values);
  els.openMailflow.href = values.serverUrl;
  setResult('已保存，下一次检查会立即生效', true);
}

async function test() {
  const values = currentForm();
  if (!values.serverUrl) {
    setResult('请先填写 MailFlow 地址', false);
    return;
  }
  els.test.disabled = true;
  setResult('正在连接…', true);
  const res = await chrome.runtime.sendMessage({
    type: 'test',
    serverUrl: values.serverUrl,
    token: values.token,
  }).catch(() => null);
  els.test.disabled = false;

  if (res && res.ok) {
    setResult('已连接，当前未读 ' + res.total + ' 封', true);
  } else {
    setResult((res && res.error) || '连接失败', false);
  }
}

els.save.addEventListener('click', save);
els.test.addEventListener('click', test);

load();