# Developer Workbench

AI 驱动的一体化程序员开发与运维工作台（Electron + React + TypeScript 跨平台桌面端，V1.0）。

一个窗口内完成：**数据库管理（SQLite / MySQL / PostgreSQL / SQL Server / Oracle）· SSH 终端与 SFTP 文件管理 · Redis 管理 · Elasticsearch 查询 · API 调试（类 Postman）· AI 助手**，所有凭据本地加密存储，所有操作写入本地审计日志。

---

## 一、环境要求

| 项目 | 要求 |
| --- | --- |
| Node.js | 20 LTS 及以上（已在 Node 22 + npm 10 验证） |
| 操作系统 | macOS 12+ / Windows 10+ / Linux（Ubuntu 22.04 已验证） |
| 内存 | 建议 4GB 以上 |

```bash
npm install          # 安装依赖
npm run rebuild      # 为 Electron 重新编译原生模块（better-sqlite3 / node-pty / cpu-features）
npm run dev          # 开发模式运行（热更新）
```

> `npm run rebuild` 等价于 `electron-builder install-app-deps`，会按 Electron 的 ABI 重新编译原生模块。
> 若下载 Electron 头文件失败，可手动将头文件缓存到 `~/.cache/node-gyp/<electron版本>`（详见 electron-builder / node-gyp 文档）。

## 二、构建与打包

```bash
npm run typecheck    # 主进程 + 渲染进程类型检查
npm run build        # 产物输出到 out/（main / preload / renderer）
npm start            # 以生产构建启动
npm run dist         # 打包当前平台安装包（输出到 dist/）
npm run dist:win     # 在 Windows 上打包 Windows 安装包
npm run dist:mac     # 在 macOS 上打包 macOS 安装包（dmg / zip）
npm run dist:linux   # 在 Linux 上打包 AppImage / deb
```

说明：

- **macOS / Windows 安装包需在对应操作系统上执行打包**（或在 CI 的对应 runner 上），跨平台交叉打包受原生模块（node-pty、better-sqlite3）与代码签名限制。
- macOS 未签名时首次打开需在「系统设置 → 隐私与安全性」中允许，或使用 `xattr -cr "/Applications/Developer Workbench.app"` 去掉隔离标记；若仍提示「已损坏，无法打开」，再执行 `codesign --force --deep --sign - "/Applications/Developer Workbench.app"` 做一次本机临时签名（ad-hoc，不出网）。正式分发请配置 Apple Developer ID 签名与公证（`electron-builder.yml` 中可补充证书配置）。
- Windows 正式分发建议配置代码签名证书，避免 SmartScreen 误报。

## 三、功能模块

| 模块 | 说明 |
| --- | --- |
| Dashboard | 最近连接、最近操作、环境概览、快捷入口 |
| 数据库 | 支持 SQLite / MySQL / PostgreSQL / SQL Server / Oracle；SQL 编辑器（Monaco，方言高亮、自动补全）、多语句分号拆分、结果表格（分页/排序/筛选/编辑/导出 CSV·JSON·Excel）、表结构查看与 DDL、表数据增删改、执行计划（原生 EXPLAIN，与 AI 分析严格区分） |
| SQL 安全策略 | 三种执行模式：手动确认 / 自动执行只读 / AI 辅助；按风险分级（安全 / 需确认 / 高危双确认）；生产环境额外保护、AI 自动执行默认关闭；危险 DDL/DML 需二次确认；被拦截操作有明确提示 |
| AI 助手 | 多模型 Provider 管理（OpenAI 兼容接口，API Key 加密保存）、流式对话、上下文显式授权（当前 SQL / 表结构 / 结果 / 连接信息）、模块级 AI 能力（Text2SQL、SQL 解释与优化、SQL 修复、Redis 命令生成与解释、ES DSL 生成与修复、API 请求/测试/类型生成等）、AI 生成结果执行前必须经用户确认 |
| SSH 终端 | 多标签终端（xterm + node-pty）、密钥/密码认证、TOFU 首次主机指纹确认（展示 SHA256 指纹并写入 known_hosts）、Shell 危险命令识别、快捷命令历史 |
| SFTP | 双栏本地/远程文件管理、上传下载（进度、取消、大小与耗时）、编辑远程文件（乐观锁 mtime 冲突检测）、搜索、新建文件夹、重命名、删除（递归需确认） |
| Redis | SCAN 分页浏览（pattern / type 过滤）、String / Hash / List / Set / ZSet / Stream 六种类型可视化编辑、TTL 设置与倒计时、重命名、新建 Key；命令控制台（历史、危险命令确认机制、AI 生成/解释），禁止默认 KEYS * |
| Elasticsearch | 连接与集群信息、索引列表；索引管理（文档查询/新增/编辑/删除、mappings / settings / stats）；DSL 查询编辑器（Monaco JSON、模板、历史、聚合结果可视化、原始响应）；兼容 ES 7.14+（已针对 7.17 验证） |
| API Client | HTTP 全部方法、Params / Headers / Auth（None / Bearer / Basic / API Key / OAuth2 client_credentials）/ Body（JSON / urlencoded / form-data / binary / raw）、前置脚本与测试脚本沙箱（`pm.*`、`pm.test`、`pm.expect`）、响应查看（Pretty / Raw / Headers / Tests / Console）、环境变量 `{{var}}` 插值与多级优先级（全局 < Collection < 环境 < 局部）、API 环境与变量管理（API Client 顶部「环境」按钮：新建 / 编辑 / 删除环境，维护 `base_url`、`token` 等变量，切换环境与生产标识）、集合/文件夹/请求认证继承、历史记录、Postman Collection 导入导出、OpenAPI 3 导入 |
| 连接管理 | 连接表格（搜索 / 类型 / 环境筛选）、测试连接、复制、收藏、编辑、删除确认；连接配置导入导出 |
| 环境管理 | 开发 / 测试 / 预发 / 生产环境，颜色标识，生产环境全局明显警示；环境变量管理 |
| 全局搜索 / 命令面板 | 搜索连接、SSH 终端、数据表、API 请求、命令；`>` 进入命令模式 |
| 导航与标签 | 首页 / 连接管理 / 环境管理 / 操作日志 / 设置均为整页，不占标签页；设置入口只保留标题栏右上角齿轮。标签栏只出现在数据库 / 服务器 / Redis / Elasticsearch / API 五个工作区大分类内，且每个分类只显示自己的标签页 |
| 多窗口 | 标题栏按钮 / `Ctrl/Cmd + Shift + N` / 命令面板可新建独立窗口；标签页右键菜单支持「在新窗口中打开（副本）」「移到新窗口」「关闭其他 / 右侧标签」；所有窗口共享同一份连接、设置、日志与 AI 配置，且设置 / 连接 / 环境的改动实时同步到其它窗口 |
| 操作日志 | 记录时间、模块、目标连接、环境、操作类型、结果、是否 AI 生成、用户是否确认；**不记录密码 / Token 等敏感凭证**；按模块 / 结果 / 时间 / 仅 AI 筛选、实时追加、分页、导出 CSV·JSON |
| 设置 | 外观（Light / Dark / 跟随系统、编辑器字体字号、UI 缩放、动效开关、面板布局）、AI 提供商管理、SQL 执行模式、快捷键自定义与恢复默认、数据备份（全量 / 连接 / 集合 / 环境变量 / 布局，导出与恢复）、关于与恢复默认设置 |

## 四、多窗口

- **新建窗口**：点击标题栏右上角「新建窗口」按钮、按 `Ctrl/Cmd + Shift + N`，或在命令面板（`Ctrl/Cmd + Shift + P`）中执行「新建窗口」。
- **标签页分窗**：在任意标签页上右键：
  - 「在新窗口中打开」：把该标签页复制一份到新窗口，当前窗口保留；
  - 「移到新窗口」：把该标签页移到新窗口，当前窗口关闭它（适合把 SSH 终端 / SQL 编辑器 / API 调试并排到不同显示器）；
  - 另含「关闭标签页 / 关闭其他标签 / 关闭右侧标签」。
- **共享与隔离**：所有窗口共用同一个主进程数据上下文（SQLite 本地库、连接池、SSH 会话、AI 配置、操作日志）；窗口间设置（主题、缩放、快捷键、SQL 模式）、连接、环境的修改会实时广播同步；各窗口拥有独立的标签栏与界面布局。
- **窗口位置**：新窗口以当前聚焦窗口为基准层叠偏移 32px，自动收拢在所在显示器工作区内；主窗口位置、尺寸与最大化状态退出时保存，下次启动恢复（外接屏移除导致位置失效时自动回到主屏可见区域）。
- **关闭**：关闭任意窗口不影响其它窗口与正在运行的任务；关闭全部窗口后按平台策略退出（macOS 保留应用，其它平台退出应用）。再次启动应用时聚焦已有窗口（单实例）。

## 五、AI 配置

1. 打开「设置 → AI」或 AI 助手面板右上角设置。
2. 新增提供商：类型（OpenAI 兼容 / DeepSeek / 通义千问 / 智谱 / Ollama / 自定义）、Base URL、模型名（如 `gpt-4o-mini`、`deepseek-chat`、`qwen-plus`）、API Key。
3. 点击「测试连接」验证后启用。API Key 使用系统安全存储（Electron `safeStorage`，不可用时回退为本地 AES 加密）保存，列表中不回显明文。
4. 未配置 AI 提供商时，所有非 AI 功能均可正常使用。

## 六、安全设计

- **凭据加密**：连接密码 / 私钥 / API Key 等敏感字段加密后存入本地 SQLite，列表与 IPC 返回值仅含 `secretKeys` 字段名，不含明文。
- **含凭据导出**：勾选「包含凭据」时仅导出**加密密文**（不导出明文），仅能在同一设备 / 同一数据目录下恢复。
- **本地数据**：全部数据保存在应用数据目录（`app.getPath('userData')`）下的 `workbench.db`（SQLite），可整目录备份迁移。
- **SSH 主机指纹**：首次连接采用 TOFU（Trust On First Use），展示指纹供人工确认；后续指纹变化会拒绝连接并提示。
- **操作审计**：所有写操作、危险操作、AI 生成操作写入操作日志，不记录敏感凭证。

## 七、各数据源说明

- **SQLite**：无需外部服务，本地文件直连。
- **MySQL / MariaDB**：已针对 MariaDB 10.6 验证；支持 SSH 隧道。
- **PostgreSQL**：已针对 PostgreSQL 14 验证；支持 SSH 隧道。
- **SQL Server**：基于 `mssql`（tedious）驱动，已完成类型检查与适配器实现；本地未搭真实实例联调，首次使用请先「测试连接」。
- **Oracle**：使用 `oracledb` **Thin 模式**（无需安装 Instant Client）；已完成类型检查与适配器实现，本地未搭真实实例联调，首次使用请先「测试连接」。
- **Redis**：单人 / 哨兵 / 集群模式；已针对 Redis 6.0 验证。
- **Elasticsearch**：兼容 ES 7.14+（已针对 7.17 验证，关闭安全认证或使用 Basic 认证）。
- **SSH / SFTP**：基于 `ssh2`，密码或私钥认证，支持跳板场景的 SSH 隧道。

## 八、测试

```bash
# 1）类型检查
npm run typecheck

# 2）单元测试（纯逻辑：SQL 分类器、权限模型、脚本沙箱、Postman/OpenAPI 转换、变量插值）
npx vitest run tests/unit.test.ts

# 3）真实服务联调（需先准备并启动下列服务）
#    - 原生模块须先切到 Node ABI： npm rebuild better-sqlite3 node-pty
#    - 联调完成后切回 Electron ABI： npm run rebuild
WB_INTEGRATION=1 npx vitest run tests/integration.test.ts
```

联调测试覆盖：SQLite、MySQL/MariaDB、PostgreSQL、Redis（全类型 + 命令确认）、SSH/SFTP（首次指纹信任、exec、SFTP 全套操作）、Elasticsearch 7.17（索引/文档/搜索/聚合 DSL）、API Client（真实 HTTP 服务、脚本沙箱、认证、导入导出）、AI（本地 OpenAI 兼容 Mock：技能调用与结果解析、Key 加密）、操作日志、备份恢复。

联调环境默认连接参数（在 `tests/integration.test.ts` 顶部可改）：

| 服务 | 地址 | 凭据 |
| --- | --- | --- |
| MySQL/MariaDB | 127.0.0.1:3306，库 `wb_test` | `wb` / `wbpass` |
| PostgreSQL | 127.0.0.1:5432，库 `wb_test` | `wb` / `wbpass` |
| Redis | 127.0.0.1:6379 | 密码 `wbpass` |
| SSH/SFTP | 127.0.0.1:2222 | `wbssh` / `wbpass` |
| Elasticsearch | 127.0.0.1:9200（http，无认证） | — |

## 九、目录结构

```
developer-workbench/
├─ src/
│  ├─ main/                 # 主进程
│  │  ├─ index.ts           # 应用入口、单实例、生命周期
│  │  ├─ windowManager.ts   # 多窗口管理（层叠定位、位置持久化、启动载荷）
│  │  ├─ ipc.ts             # 全部 IPC 处理器
│  │  ├─ infrastructure/    # 本地 SQLite、加密存储、文件工具
│  │  └─ services/          # 数据库适配器、SQL 分类/权限、SSH/SFTP、Redis、ES、HTTP/API、AI、备份、日志
│  ├─ preload/              # contextBridge 安全桥接（window.api）
│  ├─ renderer/             # 渲染进程（React + Zustand + Monaco + xterm + Tailwind）
│  │  ├─ modules/           # Dashboard / SqlEditor / TableData / SshTerminal / SftpBrowser / Redis* / Es* / ApiClient / Connections / Environments / Logs / Settings / AiAssistant …
│  │  ├─ components/        # 布局、侧边栏、命令面板、UI 组件库
│  │  └─ store/             # 应用状态（标签页、连接、AI 等）
│  └─ shared/               # 主进程与渲染进程共享类型
├─ tests/                   # unit.test.ts / integration.test.ts
├─ smoke/                   # 无头冒烟测试产物（smoke.json / smoke.png）
├─ electron-builder.yml
└─ electron.vite.config.ts
```

## 十、已知限制

- SQL Server / Oracle 仅完成适配器代码与类型检查，未在真实实例上联调。
- 团队协作 / 云同步不在 V1.0 范围内（多窗口已支持）。
- 多窗口会话不跨重启恢复：次窗口及其标签页仅在本次运行期间存在，重启后只恢复主窗口。
- 含凭据的备份文件依赖本机加密密钥，换机恢复后需重新填写凭据。
## 十一、常见问题（macOS / Windows 本机构建）

**1. `npm install` 很久没结束？**

项目约 800 个依赖 + Electron 二进制（约 110MB），首次安装通常需要 1–5 分钟。若超过 10 分钟没有进展，多半是卡在下载 Electron 二进制（默认从 GitHub 下载）。项目根目录的 `.npmrc` 已配置国内 npmmirror 镜像，正常情况下无需额外设置；若仍卡住，可先 `Ctrl + C`，在终端设置环境变量后再重试：

```bash
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_CUSTOM_DIR="{{ version }}"
npm install --loglevel=http     # 可以看到每个请求停在哪一步
```

判断是否在正常推进：另开一个终端执行 `ls node_modules | wc -l`，数字持续增长即仍在安装；或 `ps aux | grep -E "electron|prebuild|node-gyp"` 看当前是哪个下载脚本。

**2. `npm run rebuild` 报错 / 很慢？**

`npm run rebuild` 会把 better-sqlite3、node-pty、cpu-features 按 Electron 35 的 ABI 重新编译，过程中需要下载 Electron 头文件（artifacts.electronjs.org）。网络不佳时先设置：

```bash
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
npm run rebuild
```

若提示某个原生模块「was compiled against a different Node.js version」，删除对应构建目录后重来：

```bash
rm -rf node_modules/better-sqlite3/build node_modules/node-pty/build
npm run rebuild
```

**3. 正确的本地启动顺序（macOS / Windows）**

```bash
npm install          # 1) 安装依赖（只做一次）
npm run rebuild      # 2) 按 Electron ABI 重建原生模块（只做一次，升级 Electron 后需重做）
npm run dev          # 3) 开发模式启动，看到界面即成功
npm run dist:mac     # 或：在 macOS 上打 dmg / zip 安装包（Windows 用 npm run dist:win）
```

**4. 解压后的 macOS 包提示「“Developer Workbench.app”已损坏，无法打开」？**

这是未签名包被浏览器打了隔离标记后 Gatekeeper 的拦截提示，文件本身没有损坏。在终端执行（路径换成 App 实际位置）：

```bash
xattr -cr "/Applications/Developer Workbench.app"
codesign --force --deep --sign - "/Applications/Developer Workbench.app"
open "/Applications/Developer Workbench.app"
```

**5. `npm run dev` 启动后白屏？**

查看终端里的主进程日志；常见原因是第 2 步 `npm run rebuild` 未成功（better-sqlite3 ABI 不匹配）。重新执行 `npm run rebuild` 即可。也可 `npm run build && npm start` 用生产构建验证。
