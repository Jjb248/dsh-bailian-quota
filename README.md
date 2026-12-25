# dsh-bailian-quota

在 DeepSeek Harness 界面底部显示阿里云百炼 **Token Plan 个人版**月度额度，并每 30 秒同步。A DSH client+host plugin that keeps your Bailian Token Plan personal quota visible in the bottom bar.

![百炼 Token Plan 额度插件截图：底部额度栏与详情弹窗](docs/screenshot-light.png)

> 截图来自 DSH 界面（验证环境数据），展示底部额度栏与点击后的详情弹窗。

![icon](icon.svg)

## 能力 / Features

- 全局底部额度栏：已用百分比、进度条、已用/总额度、重置时间和更新时间；80% 起警示，100% 变红。
- 点击打开详情：剩余额度、套餐周期、自动续费、加购额度、完整时间。
- 30 秒自动轮询 + 手动立即刷新；失败时保留上次数据并明确提示。
- 复用本机 `bl` 控制台登录，无需填写任何密钥；宿主进程独占令牌，页面只拿到脱敏快照。
- 跟随 DSH 中英文界面，跟随亮/暗主题令牌；窄窗口自适应。

## 安装 / Install

1. 先登录官方百炼 CLI（首次）：

   ```bash
   npm install -g bailian-cli
   bl auth login --oauth
   ```

2. 在 DSH 插件管理里安装本目录（`plugin_manager install_bundle`，target 为本目录绝对路径），或在 profile 的 bundle 列表中启用。
3. 确认底部出现“百炼 Token Plan · 已用 x% …”额度栏。

## 结构 / Layout

- `index.js`：DSH 宿主插件入口，注册两个只读 JSON 路由并管理缓存。
- `bailian.js`：读取官方 CLI 控制台会话、调用控制台额度接口、解析快照、CLI 续期兜底。
- `client.js`：通过 `window.__ModuleLoader__.load` 加载的界面插件，占用 `shell.bottom` 单槽位。
- `locale/`、`docs/`、`icon.svg`：插件元数据与详情页。
- `test/`：Node 原生测试（快照解析、鉴权/续期、缓存与 HTTP 路由）。

## 验证 / Verify

```bash
node --test test/*.test.mjs
```

## 已知限制 / Limitations

- 仅面向百炼 Token Plan 个人版控制台；团队/企业版与按量账单不支持。
- 依赖官方 CLI 已建立的百炼控制台会话；插件没有自己的登录界面。
- 控制台接口并非公开稳定 API，若阿里云调整接口地址或字段，需要同步更新。
- 界面显示的是控制台套餐月额度，不是当前 DSH 会话的 token 用量。

更多细节见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md) / [docs/DETAIL.md](docs/DETAIL.md)。
