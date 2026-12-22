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
npm run dist         # 打包当前平台安装包（输出到 release/）
npm run dist:win     # 在 Windows 上打包 Windows 安装包
npm run dist:mac     # 在 macOS 上打包 macOS 安装包（dmg / zip）
npm run dist:linux   # 在 Linux 上打包 AppImage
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
| AI 助手 | 多模型 Provider 管理（OpenAI 兼容接口，API Key 加密保存）、流式对话、**显式授权上下文**（SQL 编辑器/选区 + 结果区报错或结果集/执行计划/选中行单元格、表结构 + 筛选/排序/分页/当前页数据、Redis 当前 Key/命令结果/Lua 脚本、ES 索引 Mapping/DSL/结果、终端输出与连接信息）、上下文快照「内容已更新」提示与一键刷新；模块级 AI 能力（Text2SQL、SQL 解释/优化/修复/错误一键修复、SQL 方言转换与等价重写、执行计划解读、结果集解释与对比、数据库对象解释、Redis 命令生成/解释、ES DSL 生成/解释/修复、API 请求/测试/类型生成等）；受限 Agent 支持 SSH 运维（SFTP + 远程命令）与**本地终端**（`local_exec` 在当前工作目录执行命令，最多 5 步、每次执行前弹「允许执行 / 拒绝」确认）；AI 生成结果先回填或展示，**执行前必须经用户确认** |
| 本地 / SSH 终端 | 多标签终端（xterm + node-pty）：本地 Shell 与 SSH 终端；SSH 支持密钥/密码认证、TOFU 首次主机指纹确认（展示 SHA256 指纹并写入 known_hosts）；Shell 危险命令识别、快捷命令历史；本地终端支持 AI Agent 受控执行命令（当前工作目录跟随终端实时 cwd） |
| SFTP | 双栏本地/远程文件管理、上传下载（进度、取消、大小与耗时）、编辑远程文件（乐观锁 mtime 冲突检测）、搜索、新建文件夹、重命名、删除（递归需确认） |
| Redis | SCAN 分页浏览（pattern / type 过滤）、String / Hash / List / Set / ZSet / Stream 六种类型可视化编辑、TTL 设置与倒计时、重命名、新建 Key；命令控制台（历史、危险命令确认机制、AI 生成/解释，可结合最近执行结果与报错）、Lua 脚本弹窗（AI 生成/解释/修复、KEYS/ARGV、执行确认）；当前 Key / 命令结果+Lua 脚本可显式授权给 AI 助手，禁止默认 KEYS * |
| Elasticsearch | 连接与集群信息、索引列表；索引管理（文档查询/新增/编辑/删除、mappings / settings / stats）；DSL 查询编辑器（Monaco JSON、模板、历史、聚合结果可视化、原始响应）；索引页（Mapping + 当前搜索/结果/当前查看文档）与 DSL 控制台（DSL + 结果/聚合/报错）均可显式授权给 AI 助手，并支持 AI 解释 DSL；兼容 ES 7.14+（已针对 7.17 验证） |
| API Client | HTTP 全部方法、Params / Headers / Auth（None / Bearer / Basic / API Key / OAuth2 client_credentials）/ Body（JSON / urlencoded / form-data / binary / raw）、前置脚本与测试脚本沙箱（`pm.*`、`pm.test`、`pm.expect`）、响应查看（Pretty / Raw / Headers / Tests / Console）、环境变量 `{{var}}` 插值与多级优先级（全局 < Collection < 环境 < 局部）、API 环境与变量管理（API Client 顶部「环境」按钮：新建 / 编辑 / 删除环境，维护 `base_url`、`token` 等变量，切换环境与生产标识）、集合/文件夹/请求认证继承、历史记录、Postman Collection 导入导出、OpenAPI 3 导入 |
| 连接管理 | 连接表格（搜索 / 类型 / 环境筛选）、测试连接、复制、收藏、编辑、删除确认；连接配置导入导出 |
| 环境管理 | 开发 / 测试 / 预发 / 生产环境，颜色标识，生产环境全局明显警示；环境变量管理 |
| 全局搜索 / 命令面板 | 搜索连接、SSH 终端、已缓存的数据表、API 请求和命令。打开面板不自动连接数据库，可选择指定连接加载表名。`>` 进入命令模式 |
| 导航与标签 | 首页 / 连接管理 / 环境管理 / 操作日志 / 设置均为整页，不占标签页；设置入口只保留标题栏右上角齿轮。标签栏只出现在数据库 / 服务器 / Redis / Elasticsearch / API 五个工作区大分类内，且每个分类只显示自己的标签页 |
| 多窗口 | 标题栏按钮 / `Ctrl/Cmd + Shift + N` / 命令面板可新建独立窗口；标签页右键菜单支持「在新窗口中打开（副本）」「移到新窗口」「关闭其他 / 右侧标签」；所有窗口共享同一份连接、设置、日志与 AI 配置，且设置 / 连接 / 环境的改动实时同步到其它窗口 |
| 操作日志 | 记录时间、模块、目标连接、环境、操作类型、结果、是否 AI 生成、用户是否确认；**不记录密码 / Token 等敏感凭证**；按模块 / 结果 / 时间 / 仅 AI 筛选、实时追加、分页、导出 CSV·JSON |
| 设置 | 外观（Light / Dark / 跟随系统、编辑器字体字号、UI 缩放、动效开关、面板布局）、AI 提供商管理、SQL 执行模式、快捷键自定义与恢复默认、数据备份（全量 / 连接 / 集合 / 环境变量 / 布局，导出与恢复）、关于与恢复默认设置 |

### 工作区字体与演示模式

在「设置 → 通用与外观 → 字体与显示」调整全局字体，或分别设置 SQL、Redis、ES、SSH、本地终端、文件编辑器和结果表格。未单独修改的选项跟随全局默认值。字号范围为 10–32 px，支持字重、行高和字体家族。编程连字需所选字体支持，终端和结果表格保持固定字符间距。

- 点击模块名称查看实时预览。点击「保存设置」后同步到所有窗口。单项恢复与重置全部字体也需保存后生效。
- 聚焦编辑器、终端或结果表格后，按 `⌘/Ctrl` 配合 `=`、`-` 或滚轮调整当前模块字号，按 `⌘/Ctrl + 0` 恢复跟随全局字号，保留其他字体选项。快捷调整即时保存。
- 点击底部状态栏的投影图标或设置页的「演示模式」开关，将工作区字体增大 4 px。关闭后恢复基础字号。界面缩放独立控制整个应用的比例。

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

## 五之二、AI 上下文授权说明

AI 助手**不会自动读取任何页面或数据库内容**，只有你点击「授权当前上下文」或页面里的「AI 解释 / 发送选中给 AI」按钮时，当前快照才会加入上下文列表（可逐项移除或清空）。

| 来源 | 授权内容 | 说明 / 限制 |
| --- | --- | --- |
| SQL 编辑器 | 当前 SQL（有文本选区时只发送选区）、连接 / 方言 / 数据库 / 环境、最近一次执行的 SQL 与错误（消息、错误码、行列/偏移、失败语句）、结果集（列名、行数、前 50 行样本、截断标记、耗时）、写操作影响行数、EXPLAIN 执行计划、AI 生成来源标记 | 结果区可固定多个结果让 AI 对比；可只选中若干行或单元格发送（最多 200 行）；存储过程/函数/视图/触发器 DDL 结果会完整保留正文（单单元格上限 24000 字符）而非按普通表格截断 |
| 表结构 / 表数据 | 表结构（列、类型、非空、主键、默认值、注释、索引、外键、DDL）；表数据页的筛选条件、排序、分页、实际查询 SQL、当前页样本（前 100 行）和当前选中行 | 表数据与表结构按标签页关联；修改筛选/翻页/选中行后旧上下文会提示「内容已更新」 |
| 数据库对象 | 左侧对象树中存储过程 / 函数 / 视图 / 触发器的定义正文（通过各数据库方言接口读取：MySQL `SHOW CREATE`、PostgreSQL `pg_get_*def`、SQL Server `sys.sql_modules`、Oracle `DBMS_METADATA.GET_DDL`、SQLite `sqlite_master`） | 权限不足或方言不支持时提示读取失败；不会在后台自动上传 |
| Redis | 当前筛选与 Key 摘要，或选中 Key 的类型 / TTL / 内存占用 / 值；命令输入 + 最近 5 条执行结果（含报错/拦截/确认）；Lua 脚本 + KEYS/ARGV + 最近执行报错 | Redis 值/结果单块上限 12000 字符；大 Key 页面已截断时会显式标记 |
| Elasticsearch | 索引 Mapping / Settings / Stats、当前搜索条件与命中样本（前 20 条）、聚合结果、报错；或 DSL 控制台中的 DSL + 结果摘要/聚合/报错；当前查看的文档 | Mapping 上限 14000 字符、命中 `_source` 单条上限 1500 字符；`raw` 原始响应不会整体发送 |
| 终端 | 本地 / SSH 终端最近 6000 字符输出（只读快照） | 处于 SSH 终端标签页时显示「SSH 运维 Agent」，处于本地终端标签页时显示「本地终端 Agent」；两者均走独立白名单工具（本地为 `local_exec`）与逐步确认机制，最多 5 步；本地命令在终端当前工作目录执行 |

- **快照刷新**：每个上下文分区记录授权时的快照 revision；当对应标签页的 SQL、结果或页面数据变化后，上下文卡片会显示「内容已更新」，点击刷新按钮即可用最新内容替换旧快照，避免 AI 拿到过期结果。
- **总长度保护**：单条上下文超过 36000 字符时会截断并标注原长度；普通结果单元格上限 800 字符、DDL 正文上限 24000 字符。
- **敏感数据提醒**：授权内容会发送给你配置的 AI 模型服务商；请勿把生产环境密钥、身份证号、客户隐私等敏感数据放入上下文。上下文只包含你当前显式授权的标签页快照，不会自动附带其它标签页。

## 六、安全设计

- **凭据加密**：连接密码 / 私钥 / API Key 等敏感字段加密后存入本地 SQLite，列表与 IPC 返回值仅含 `secretKeys` 字段名，不含明文。
- **含凭据导出**：勾选「包含凭据」时仅导出**加密密文**（不导出明文），仅能在同一设备 / 同一数据目录下恢复。
- **本地数据**：全部数据保存在应用数据目录（`app.getPath('userData')`）下的 `workbench.db`（SQLite），可整目录备份迁移。
- **SSH 主机指纹**：首次连接采用 TOFU（Trust On First Use），展示指纹供人工确认；后续指纹变化会拒绝连接并提示。
- **SSH 命令审批与审计**。主进程在非交互式 SSH 命令执行前重新检查环境和风险规则，并显示系统确认框。新命令的审计记录仅包含连接、风险级别、执行状态、退出码和耗时等信息，不保存命令或输出原文。既有日志不变。交互式终端输入不经过这条审批流程。

## 七、各数据源说明

- **SQLite**：无需外部服务，本地文件直连。
- **MySQL / MariaDB**：已针对 MariaDB 10.6 验证；支持 SSH 隧道。
- **PostgreSQL**：已针对 PostgreSQL 14 验证；支持 SSH 隧道。
- **SQL Server**：基于 `mssql`（tedious）驱动，已完成类型检查与适配器实现；本地未搭真实实例联调，首次使用请先「测试连接」。
- **Oracle**：使用 `oracledb` **Thin 模式**（无需安装 Instant Client）；已完成类型检查与适配器实现，本地未搭真实实例联调，首次使用请先「测试连接」。
- **Redis**：单人 / 哨兵 / 集群模式；已针对 Redis 6.0 验证。
- **Elasticsearch**：兼容 ES 7.14+（已针对 7.17 验证，关闭安全认证或使用 Basic 认证）。
- **SSH / SFTP**：基于 `ssh2`，密码或私钥认证，支持跳板场景的 SSH 隧道。

## 八、测试与持续集成

```bash
# 1）类型检查（主进程 + 渲染进程）
npm run typecheck

# 2）单元测试和本机回环集成测试，无需配置外部服务
npm test

# 3）构建并启动 Electron，使用临时用户目录，需桌面环境和 Electron 版本的原生依赖
npm run test:e2e

# 4）可选，额外验证本机专用 PostgreSQL 测试库的并发取消
# 使用 postgres 用户和同名数据库。需要密码时通过 WB_TEST_PG_PASSWORD 提供
WB_TEST_PG_HOST=127.0.0.1 WB_TEST_PG_PORT=5432 npm test
```

单元测试覆盖（`tests/unit.test.ts`）：
- SQL 语句拆分、分类与风险分析（无 WHERE 写操作、DDL、EXPLAIN ANALYZE、跨库、AI 生成强制确认、生产环境策略）
- Redis / Shell 命令风险分级、可配置危险规则、生产环境高危拦截、AI 工具权限层
- API 脚本沙箱（pm.test / pm.expect / 环境变量 / 无 require 权限）
- Postman Collection 与 OpenAPI 3 导入导出、cURL 命令解析
- AI 上下文格式化 / 截断 / 过期判定、敏感信息脱敏、Token 用量归一化
- `.env` 连接导入解析

- `tests/workbench.test.ts` 验证模型请求脱敏、SSH 执行审批、查询与流的归属、Cookie、虚拟表格及中英文占位符。
- `tests/integration.test.ts` 在本地启动临时 SSH 和 HTTP 服务，验证主机指纹、SSH 命令往返、模型请求内容、双窗口 SSE 隔离和重定向时的 Cookie。SSH 测试服务只回显测试内容。设置 `WB_TEST_PG_HOST` 后会额外在同一连接池并发执行两条只读查询，取消其中一条并检查另一条的结果。
- `scripts/test-electron.cjs` 使用真实 SQLite 示例库及 Electron IPC，验证延迟加载、主窗口会话保护、5,000 行虚拟滚动、表名缓存和英文界面。在 macOS / Linux 上，将 `WB_TEST_PG_HOST` 设为测试库的 Unix 套接字目录绝对路径，可同时验证两个 SQL 标签页并发查询和取消。此用例使用本地免密测试实例。首次运行前如遇原生模块 ABI 不匹配，可运行 `npm run rebuild`。

CI（`.github/workflows/ci.yml`）在 Ubuntu / macOS / Windows 三端执行 `npm ci`、`npm run typecheck`、`npm test` 与 `npm run build`。

联调参考环境（可按需在集成测试中配置）：

| 服务 | 参考地址 | 参考凭据 |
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
│  │  ├─ lib/               # 工具库（AI 上下文构建 / 动作、终端缓冲等）
│  │  └─ store/             # 应用状态（标签页、连接、AI、工作区快照 contextStore 等）
│  └─ shared/               # 主进程与渲染进程共享类型
├─ tests/                   # 单元测试、功能回归与本地集成测试
├─ .github/workflows/       # CI（三端类型检查 / 单元测试 / 构建）
├─ LICENSE                  # MIT License
├─ CHANGELOG.md             # 变更记录
├─ electron-builder.yml
├─ electron.vite.config.ts
└─ vitest.config.ts
```

## 十、已知限制

- SQL Server / Oracle 仅完成适配器代码与类型检查，未在真实实例上联调。
- 团队协作 / 云同步不在 V1.0 范围内（多窗口已支持）。
- 多窗口会话恢复：主窗口会恢复上次打开的标签页、当前模块与 SQL 草稿；次窗口及其标签页仅在本次运行期间存在，重启后只恢复主窗口。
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

## 十二、2026-12 迭代更新（详见 CHANGELOG.md）

- **会话恢复**：主窗口标签页、当前模块与 SQL 草稿自动保存，重启后恢复。
- **SQL 编辑器**：打开 / 保存 `.sql` 文件（`Ctrl/⌘+S` 保存、`Ctrl/⌘+Shift+S` 另存为）；按窗口和单次执行标识取消查询（MySQL / PostgreSQL / SQL Server / Oracle，SQLite 同步查询不支持中断），大结果集按可视区域渲染；SQL 收藏 / 片段库。
- **AI 安全与用量**：启用脱敏时，普通对话、流式对话、Agent 工具参数及结果在发给模型前统一按规则脱敏（手机号 / 邮箱 / 身份证 / 密钥等，支持自定义正则规则，上下文卡片显示「脱敏 N 处」并可预览原文与遮盖效果）；Token 用量 / 请求数 / 估算费用统计与月度预算上限（超限阻止 AI 调用）；模型可按「美元 / 百万 Token」配置输入、输出单价。
- **AI 能力**：AI 会话历史持久化；Prompt 模板库与自定义技能（System Prompt）；语义层检索增强（按问题匹配业务术语 / 同义词并排序相关表）；**全局多步 Agent**（数据库只读/写操作、Redis、Elasticsearch、HTTP、SSH、MCP 工具，每次工具调用均需确认，最多 8 步）。
- **MCP 集成**：作为 Client 连接外部 MCP Server（stdio / Streamable HTTP）并把工具提供给全局 Agent；作为内置 MCP Server（设置 → AI → MCP 集成）在 `127.0.0.1` 暴露只读工具（连接列表 / Schema / 只读 SQL / Redis 安全命令 / ES 搜索 / 操作日志 / HTTP GET），使用 Bearer Token 鉴权，可复制 MCP 配置 JSON 给 Claude Code / Cursor 等工具使用。
- **数据库管理**：新建表、表结构编辑（加/改/删列与索引，按方言生成 ALTER）、CSV / JSON / SQL 数据导入、Schema 对比、跨连接数据传输（可自动按目标方言建表）、SQL Dump 导出与 SQL 文件恢复、ER 关系图、SQL Server / Oracle 类型标注 Beta。
- **API Client**：Collection Runner（串行运行集合、汇总断言 / 状态 / 耗时）、按窗口隔离的 WebSocket 与 SSE 流调试、按域名、路径、Secure 和有效期自动选择 Cookie（重定向逐跳校验）、HTTP/HTTPS 代理设置、从 cURL 导入。
- **SSH / SFTP**：SSH 端口转发管理（本地转发 -L）；终端左右分屏、输出搜索、命令片段（收藏发送到终端）；SFTP 批量传输失败重试；可配置 Shell 危险命令规则与「生产环境拒绝执行高危命令」。
- **Redis / Elasticsearch**：Redis 运维分析（Info 仪表盘、Slowlog、BigKey 采样分析、集群节点、Pub/Sub 订阅与发布）；Elasticsearch 索引管理（创建 / 删除索引、索引模板、别名、快照仓库 / 快照创建与恢复、Reindex）、DSL 字段补全与查询收藏。
- **首次体验**：首次启动 3 步引导、内置示例 SQLite 数据库（users / products / orders）、从 `.env` 导入连接；首页改版为「继续工作」（已打开标签页、最近使用 / 收藏连接、快速开始）。
- **国际化**：轻量 i18n 框架（`src/renderer/src/lib/i18n.ts`），设置 → 通用与外观可切换简体中文 / English（覆盖导航、首页、各工作模块与设置，部分后端错误、审计日志和 AI 上下文仍保留原文）。

