/* MailFlow 未读提醒 —— 页面右下角气泡（Shadow DOM，不污染页面样式） */

(() => {
  const DEFAULTS = {
    serverUrl: 'http://192.168.1.4:88',
    showOverlay: true,
    alwaysShow: false,
  };
  const HOST_ID = 'mailflow-unread-badge';
  const REFRESH_EVERY_MS = 30000;

  let host = null;
  let linkEl = null;
  let countEl = null;
  let settings = { ...DEFAULTS };
  let currentState = null;
  let lastKick = 0;

  const STYLE = `
    .mf {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 46px;
      height: 46px;
      border-radius: 15px;
      background: transparent;
      box-shadow: 0 6px 18px rgba(0, 0, 0, .22), 0 2px 6px rgba(0, 0, 0, .12);
      text-decoration: none;
      cursor: pointer;
      transition: transform .16s ease, box-shadow .16s ease;
      -webkit-tap-highlight-color: transparent;
    }
    .mf:hover {
      transform: translateY(-1px) scale(1.04);
      box-shadow: 0 10px 26px rgba(0, 0, 0, .26), 0 3px 8px rgba(0, 0, 0, .14);
    }
    .mf:active { transform: scale(.96); }
    .mf-icon { width: 46px; height: 46px; display: block; border-radius: 15px; }
    .mf-count {
      position: absolute;
      right: -8px;
      bottom: -8px;
      box-sizing: border-box;
      min-width: 24px;
      height: 24px;
      padding: 0 7px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 9px;
      background: #FF3B30;
      color: #ffffff;
      font: 700 12.5px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      letter-spacing: -.2px;
      box-shadow: 0 2px 6px rgba(255, 59, 48, .35);
    }
    .mf-count[hidden] { display: none; }
    .mf-count.is-error { background: #9AA0A6; box-shadow: 0 2px 6px rgba(0, 0, 0, .2); }
    @media (prefers-reduced-motion: reduce) {
      .mf, .mf:hover, .mf:active { transition: none; transform: none; }
    }
    @media print { :host { display: none !important; } }
  `;

  const ICON = (() => {
    try {
      const url = chrome.runtime.getURL('icons/icon128.png');
      return `<img class="mf-icon" src="${url}" alt="" width="46" height="46" draggable="false">`;
    } catch (_) {
      return '';
    }
  })();

  function normalizeBase(raw) {
    let base = String(raw || '').trim();
    if (!base) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) base = 'http://' + base;
    return base.replace(/\/+$/, '');
  }

  function mount() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = [
      'all: initial',
      'position: fixed',
      'right: 24px',
      'bottom: 24px',
      'z-index: 2147483647',
      'width: 46px',
      'height: 46px',
      'margin: 0',
      'padding: 0',
      'border: 0',
      'background: none',
      'transform: none',
      'display: block',
      'pointer-events: auto',
    ].map((rule) => rule + ' !important').join('; ') + ';';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML =
      '<style>' + STYLE + '</style>' +
      '<a class="mf" href="#" target="_blank" rel="noopener noreferrer">' + ICON +
      '<span class="mf-count" hidden>0</span></a>';

    linkEl = shadow.querySelector('.mf');
    countEl = shadow.querySelector('.mf-count');
    (document.body || document.documentElement).appendChild(host);
  }

  function unmount() {
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null;
    linkEl = null;
    countEl = null;
  }

  function render() {
    const ok = !!(currentState && currentState.ok);
    const total = ok ? Number(currentState.total) || 0 : 0;
    const enabled = settings.showOverlay !== false;
    const visible = enabled && (settings.alwaysShow === true || (ok && total > 0));

    if (!visible) {
      unmount();
      return;
    }

    mount();
    if (!linkEl || !countEl) return;

    const base = normalizeBase(settings.serverUrl);
    linkEl.href = base || '#';
    const label = ok ? total + ' 封未读' : (currentState && currentState.error) || '未连接';
    linkEl.title = 'MailFlow · ' + label + '（点击打开）';
    linkEl.setAttribute('aria-label', 'MailFlow，' + label);

    if (!ok) {
      countEl.textContent = '!';
      countEl.classList.add('is-error');
      countEl.hidden = false;
    } else if (total > 0) {
      countEl.textContent = total > 99 ? '99+' : String(total);
      countEl.classList.remove('is-error');
      countEl.hidden = false;
    } else {
      countEl.textContent = '0';
      countEl.classList.remove('is-error');
      countEl.hidden = true;
    }
  }

  function refreshFromServer() {
    try {
      const result = chrome.runtime.sendMessage({ type: 'refresh' });
      if (result && typeof result.then === 'function') {
        result.then((state) => {
          if (state) {
            currentState = state;
            render();
          }
        }).catch(() => {});
      }
    } catch (_) { /* 扩展上下文失效时忽略 */ }
  }

  function kick() {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastKick < 15000) return;
    lastKick = now;
    refreshFromServer();
  }

  async function init() {
    try {
      const sync = await chrome.storage.sync.get(DEFAULTS);
      settings = { ...DEFAULTS, ...sync };
      const local = await chrome.storage.local.get('state');
      currentState = local.state || null;
    } catch (_) {
      settings = { ...DEFAULTS };
    }
    render();

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync') {
        settings = { ...settings, ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.newValue])) };
        render();
      }
      if (area === 'local' && changes.state) {
        currentState = changes.state.newValue || null;
        render();
      }
    });

    document.addEventListener('visibilitychange', kick);
    window.setInterval(kick, REFRESH_EVERY_MS);
  }

  init();
})();