# MailFlow 未读提醒（Chrome 扩展）

连接你自建的 MailFlow，把未读邮件数显示在**网页右下角气泡**和 **Chrome 工具栏角标**上；有新邮件时再弹一条桌面通知。

- 服务端：`http://192.168.1.4:88`（可在设置里改）
- 数据来源：`GET /api/mail/unread-counts`
- 鉴权：MailFlow 个人 API Token（`mfat_…`，至少 `read` 权限），不需要账号密码，也不使用登录 Cookie
- 无构建步骤、无第三方依赖，直接「加载已解压的扩展程序」即可用

## 预览

| 网页右下角气泡 | 工具栏弹出面板 |
| --- | --- |
| ![气泡](screenshots/bubble.png) | ![弹出面板](screenshots/popup.png) |

## 目录

```
mailflow-badge-extension/
├── manifest.json      MV3 清单
├── background.js      轮询未读数、更新角标、发通知
├── content.js         右下角气泡（Shadow DOM，不污染页面样式）
├── popup.html/js      点工具栏图标后的面板：总数 + 每个账户的未读数
├── options.html/js    设置页：服务器地址、Token、间隔、显示开关
├── ui.css             popup 与设置页共用样式
├── icons/             16 / 32 / 48 / 128 图标（由 tools/source-icon.png 缩放生成）
└── tools/
    ├── source-icon.png   高清源图标（277×277）
    └── make-icons.js     缩放脚本（node tools/make-icons.js）
```

## 安装

> 也可以直接在 [Releases](https://github.com/shaufo/mailflow-badge-extension/releases) 下载打包好的 `mailflow-badge-extension.zip`，解压后按下面的步骤加载。

1. 打开 Chrome，地址栏输入 `chrome://extensions`，右上角打开「开发者模式」。
2. 点「加载已解压的扩展程序」，选择本文件夹 `mailflow-badge-extension`。
3. 点工具栏上的 MailFlow 图标 → ⚙（或「扩展程序 → MailFlow 未读提醒 → 扩展程序选项」）打开设置页。

## 配置（关键一步）

**MailFlow 服务端的 API Token 默认是关闭的**，必须先打开，否则接口会返回
`API tokens are turned off on this server`。

1. 用管理员账号登录 MailFlow，进入「设置 → 安全 → API Token」，打开开关。
2. 新建令牌：
   - 名称随便填，例如 `Chrome Extension`
   - 权限至少勾选 **read**（插件只读，不会动邮件）
   - 选一个有效期（到期后重新生成即可）
3. 创建后立刻复制以 `mfat_` 开头的完整字符串（只显示一次）。
4. 在扩展设置页填：
   - MailFlow 地址：`http://192.168.1.4:88`（不要带结尾 `/` 和 `/api`）
   - API Token：粘贴 `mfat_…`
5. 点「测试连接」，显示「已连接，当前未读 N 封」后保存。

## 行为说明

- 后台每 **1 分钟**（可调 1–60）拉一次 `unread-counts`；停留在某个网页上时，切回标签页会额外触发一次检查（10 秒内不重复）。
- 有未读时：右下角出现 46px 气泡，红色圆角角标显示数字，**超过 99 显示 `99+`**；工具栏图标同步显示同样的数字。
- 未读为 0 时气泡自动隐藏（设置里可勾选「没有未读时也显示气泡」）。
- 未读数比上次增加时发一条 Chrome 通知，点击通知直接打开 MailFlow。
- 连不上/Token 失效：气泡角标变成灰色 `!`；工具栏角标也变 `!`，鼠标悬停设置页可看到具体错误。

## 权限说明

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存服务器地址、Token 和显示选项 |
| `alarms` | 定时轮询（MV3 后台不能常驻，靠 alarm 唤醒） |
| `notifications` | 新邮件桌面通知 |
| `http(s)://*/*` | ① 请求你服务器上的未读数接口；② 在任意网页注入右下角气泡 |

插件只发一个只读请求 `GET /api/mail/unread-counts`（popup 里会额外读 `GET /api/accounts` 显示账户名），不上传任何数据、不读取页面内容。

如果不想让气泡出现在所有网站上，可以在 `chrome://extensions` → MailFlow 未读提醒 →「网站访问权限」里改成「在特定网站上」，工具栏角标仍然正常工作。

## 常见问题

- **提示「API tokens are turned off on this server」**：服务端没开 API Token，见上面「配置」第 1 步。
- **提示「Token 缺少 read 权限」**：新建令牌时没勾 read。
- **提示「连不上服务器」**：确认这台电脑能打开 `http://192.168.1.4:88`；地址别写成 `https://`，也别带端口之外的路径。
- **数字不动**：`chrome://extensions` 里看下扩展有没有报错，点 popup 的「立即刷新」手动拉一次。
- **想改气泡位置/大小/颜色**：改 `content.js` 里 `STYLE` 与 `host.style.cssText` 的 `right` / `bottom` / `width` / `height`、以及 `.mf-count` 的 `background`，然后在扩展页点「重新加载」。

## 为什么是轮询而不是 WebSocket

MailFlow 的实时通知走 WebSocket，但那条通道依赖浏览器登录态 Cookie 和同源 Origin 校验，扩展后台（MV3 service worker）拿不到可用会话；而 MV3 后台又无法长期保持长连接。用 API Token + 1 分钟轮询是这里最稳的做法，代价是最多 1 分钟延迟。