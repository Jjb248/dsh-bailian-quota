# dsh-bailian-quota

在 DeepSeek Harness 界面底部显示阿里云百炼 **Token Plan 个人版**月度额度，并每 30 秒同步。A DSH client+host plugin that keeps your Bailian Token Plan personal quota visible in the bottom bar.

![百炼 Token Plan 额度插件截图：底部额度栏与详情弹窗](docs/screenshot-light.png)

> 截图来自 DSH 界面（验证环境数据），展示底部额度栏与点击后的详情弹窗。

![icon](icon.svg)

## 能力 / Features

- 全局底部额度栏：已用百分比、进度条、已用/总额度、重置时间和更新时间；80% 起警示，100% 变红。
- 点击打开详情：剩余额度、套餐周期、自动续费、加购额度、完整时间。
- 30 秒自动轮询 + 手动立即刷新；失败时保留上次数据并明确提示。
- 自带官方百炼 CLI 依赖，**不用全局安装 `bl`，也不用敲命令**；未登录时额度栏显示“登录百炼”，点一下会打开浏览器完成官方 OAuth 登录，成功后自动刷新。
- 复用官方 CLI 保存的百炼控制台登录，无需填写任何密钥；宿主进程独占令牌，页面只拿到脱敏快照。
- 跟随 DSH 中英文界面，跟随亮/暗主题令牌；窄窗口自适应。

## 安装 / Install

**方式一：打包地址（推荐，国内网络更稳）**

在 DSH 的插件管理里点添加插件，粘贴：

```text
https://fastly.jsdelivr.net/gh/Jjb248/dsh-bailian-quota@v0.2.0/release/dsh-bailian-quota-0.2.0.tgz
```

这是本仓库 `release/` 中的 0.2.0 打包文件（约 83 KB），经 jsDelivr CDN 下载，**不依赖本机 git 直连 GitHub**。

**方式二：GitHub 仓库地址**

```text
https://github.com/Jjb248/dsh-bailian-quota
```

适用于本机 `git` 能稳定访问 github.com 的网络；如果安装卡在连接 GitHub 失败，请改用方式一。

1. 粘贴上面任一地址并安装，安装后启用（若界面提示“立即启用”，点它即可）。首次安装会自动下载内置 CLI 依赖（约 67 个包），需要能访问 npm 源；已在 pnpm 12 + npmmirror 环境实测。
2. 确认底部出现“百炼 Token Plan”额度栏。
3. 点额度栏上的 **登录百炼**，在弹出的浏览器页面完成阿里云百炼登录/授权。回到 DSH 后额度会自动出现。之后不需要再操作，除非登录过期（届时再点一次“登录百炼”即可）。

不需要提前安装 Node.js 全局包或 `bailian-cli`；插件自带 CLI 依赖，直接使用 DSH 的运行时。登录凭据由官方 CLI 保存在本机 `~/.bailian`，本插件不读取或保存你的密码，也不会修改该目录。

> 如果你愿意全局安装官方 CLI，也仍然支持：`npm install -g bailian-cli` 后执行 `bl auth login --oauth`，插件会复用该登录。

> 维护者更新版本时：在仓库目录执行 `pnpm pack --pack-destination release`，把新的 `.tgz` 提交到 `release/`，再更新上面的固定版本号和 gh 标签。

## 结构 / Layout

- `index.js`：DSH 宿主插件入口，注册额度读取/刷新与登录状态路由，管理缓存。
- `bailian.js`：读取官方 CLI 控制台会话、调用控制台额度接口、解析快照、CLI 续期兜底。
- `login.js`：宿主侧管理“登录百炼”流程：用内置 CLI 启动官方 OAuth、捕获登录链接、查询登录状态、取消登录。
- `bailian-cli-entry.mjs`：内置 CLI 入口，保证在 DSH 自带运行时下可用。
- `client.js`：通过 `window.__ModuleLoader__.load` 加载的界面插件，占用 `shell.bottom` 单槽位，含引导登录状态卡片。
- `locale/`、`docs/`、`icon.svg`：插件元数据与详情页。
- `test/`：Node 原生测试（快照解析、鉴权/续期、缓存与 HTTP 路由、登录流程与界面状态流转）。

## 验证 / Verify

```bash
node --test test/*.test.mjs
```

## 已知限制 / Limitations

- 仅面向百炼 Token Plan 个人版控制台；团队/企业版与按量账单不支持。
- 登录依赖官方百炼 CLI 的 OAuth 浏览器流程；完全离线或浏览器无法打开百炼登录页时无法完成首次登录（可退回手动 `bl auth login --oauth`）。
- 控制台接口并非公开稳定 API，若阿里云调整接口地址或字段，需要同步更新。
- 界面显示的是控制台套餐月额度，不是当前 DSH 会话的 token 用量。

更多细节见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md) / [docs/DETAIL.md](docs/DETAIL.md)。
