# Developer Workbench

**简体中文** · [English](README.en.md)

Developer Workbench 是一款面向开发和运维的跨平台桌面应用。你可以在同一窗口里查询数据库、排查 Kafka 消息积压、检查 Redis 缓存、搜索 Elasticsearch、调试 API，或打开本地和 SSH 终端。AI 助手按需配置。

基于 Electron、React 和 TypeScript 开发，支持 macOS、Windows 和 Linux。

[快速开始](#快速开始) · [功能概览](#功能概览) · [Kafka](#kafka) · [Java DTO](#java-dto) · [AI 助手](#ai-助手) · [测试](#测试) · [构建与打包](#构建与打包) · [常见问题](#常见问题)

## 快速开始

在项目根目录执行以下命令。推荐 Node.js 22 和 npm 10，最低 Node.js 版本为 20.19.4。建议至少 4 GB 内存。项目支持 macOS 12+、Windows 10+ 和 Linux，Linux 参考环境为 Ubuntu 22.04。

```bash
npm install
npm run rebuild
npm run dev
```

`npm run rebuild` 会为 Electron 重建 `better-sqlite3`、`node-pty` 等原生模块。首次安装或升级 Electron 后执行一次即可。开发模式支持热更新。

### 用示例库体验

1. 在首页点击 **创建示例 SQLite 数据库**。应用会创建本地示例库，打开关联 `orders`、`users` 和 `products` 的 SQL 查询。
2. 点击 **执行**，查看最近 20 笔订单。也可以在 SQL 编辑器里运行下面的只读查询，按状态汇总订单。
3. 在数据库侧栏将鼠标悬停在 `orders` 上，点击右侧的 **查看表结构** 图标，再点击 **Java DTO**，预览生成的 Java 代码。

```sql
SELECT status, COUNT(*) AS order_count, ROUND(SUM(total_amount), 2) AS total
FROM orders
GROUP BY status
ORDER BY order_count DESC;
```

首次创建的示例库中有 40 笔订单，汇总查询会返回 4 行。以上步骤无需外部数据库、JDK 或 AI 模型。可在 **设置 → 通用与外观** 切换简体中文和 English。部分后端错误、操作日志和 AI 上下文保留原文。

## 功能概览

| 工作区 | 主要功能 |
| --- | --- |
| 首页与连接 | 继续打开的工作、最近连接、收藏、搜索和环境筛选。支持测试、复制、编辑、导入导出连接，以及从 `.env` 识别数据库、Redis 和 Elasticsearch 配置。 |
| 数据库 | SQLite、MySQL、PostgreSQL、SQL Server 和 Oracle。Monaco SQL 编辑器支持补全、多语句执行、收藏、片段和原生执行计划。结果表格支持虚拟滚动、分页、排序、筛选、编辑和 CSV、JSON、Excel 导出。 |
| 表与数据迁移 | 查看 DDL、生成 Java DTO、创建表、修改列和索引、绘制 ER 图、比较 Schema、导入 CSV / JSON / SQL、跨连接传输数据、导出和恢复 SQL 文件。 |
| 消息队列 | Kafka 集群与分区概览、消息筛选、实时查看、单条发送、消费组成员和积压分析。 |
| Redis | 用 `SCAN` 分页浏览，按模式和类型筛选。编辑 String、Hash、List、Set、ZSet 和 Stream，设置 TTL，运行命令和 Lua 脚本。提供 INFO、Slowlog、大 Key 采样、集群节点和 Pub/Sub。 |
| Elasticsearch | 管理索引、文档、Mapping、模板、别名、快照和 Reindex。JSON DSL 编辑器支持字段补全、模板、历史、收藏、聚合可视化和原始响应。 |
| 本地与 SSH 终端 | 多标签、左右分屏、输出搜索、命令历史和片段。SSH 支持密码或私钥认证、主机指纹确认、多级跳板、本地和远程端口转发、SOCKS5 动态代理。 |
| SFTP | 双栏浏览本地与远程文件。支持批量传输、进度、取消、失败重试、搜索、重命名和递归删除确认。远程编辑时通过修改时间检测冲突。 |
| API 调试 | HTTP、WebSocket 和 SSE。支持认证继承、变量、Cookie、代理、前置脚本、测试断言、集合运行报告、Postman 集合导入导出，以及从 cURL 和 OpenAPI 3 导入。 |
| AI 助手 | 按需添加上下文，生成或解释 SQL、Java DTO、Redis 命令、Lua、ES DSL 和 API 测试。支持对话历史、提示词模板、自定义技能、用量统计和 MCP 工具。 |
| 环境与操作日志 | 为开发、测试、预发和生产环境设置标识。按模块、结果、时间和 AI 来源筛选日志，导出 CSV 或 JSON。 |

### 数据源与兼容性

- SQLite 直接打开本地文件。MySQL 和 PostgreSQL 支持 SSH 隧道，项目已在 MariaDB 10.6、PostgreSQL 14 上验证相关连接。
- SQL Server（`mssql` / `tedious`）与 Oracle（`oracledb` Thin 模式，无需 Instant Client）仍为 Beta。适配器已通过类型检查，尚未在真实实例上完成联调。
- Redis 支持单机、哨兵和集群模式，已在 Redis 6.0 上验证。Elasticsearch 支持 7.14+，已在 7.17 上验证。Kafka 使用 3.9.1 做本地集成测试。
- SQL 编辑器支持取消 MySQL、PostgreSQL、SQL Server 和 Oracle 查询。SQLite 同步查询开始后无法中断。

### SQL 编辑与数据库工具

打开 SQL 标签后，可用示例库试跑 `SELECT o.id, o.user_id, o.status FROM orders o;`。悬停在表名、别名或字段上可查看定义。按住 `Ctrl`（macOS 用 `⌘`）点击 `o.user_id` 可打开表结构并高亮字段。右键菜单提供查看数据、定位对象、复制 DDL、生成 Java DTO、格式化和 AI 操作。结构按需加载，解析结果不唯一时请从对象树选择。PostgreSQL 和 SQL Server 支持在侧栏切换 Schema，跨 Schema 查询请写出限定名。

**执行与结果**

- 默认执行选区或当前语句。用 `:userId` 等命名参数输入文本、数字或 NULL。SQL 工具的「编辑与草稿」可恢复旧的整页执行方式，设置关键字大小写和缩进，恢复最近 25 份本机草稿（单份最多 50 万字符，受本机存储空间限制）。SQL、脚本和手动勾选记住的参数会明文保存在本机，请勿填入密钥。
- 点击错误信息跳到错误位置，缺少定位信息时高亮语句。EXPLAIN 使用当前所选数据库。连续查看两次执行计划后，可在结果视图中选择「对比上次」。原生计划中的估算值不代表实际耗时。
- 结果区可筛选、排序、查看单行、JSON、文本或图表，按唯一列对比两次结果。Shift 连选区域，右键复制为 IN 条件、INSERT、JSON、CSV、TSV 或 Markdown。右键也能按外键打开查询，或将值带入其他工具。确认后 Redis 会扫描键，API 创建未发送的 GET 请求，Kafka 和 Elasticsearch 预填查询。
- 包含完整主键的简单单表查询可双击非主键列暂存修改。提交前可查看 SQL 和绑定值、逐项撤销。提交使用独立事务并校验主键和所编辑字段的原值。变更冲突会回滚本批次，提交后重新查询以确认数据库实际存储的值。暂存内容不跨应用重启保存。
- 「开启事务」为当前标签独占数据库会话，允许查询和数据修改。请使用工具栏提交或回滚，关闭标签时未提交的事务会回滚。事务期间结果集单元格编辑停用。生产连接默认只读，在「SQL 工具 → 写入保护」可临时授权 5 分钟。简单 UPDATE 和 DELETE 确认前会尝试估算匹配行数。编辑器的单条 DML 行数上限依赖数据库事务，无法保护非事务表或外部副作用。请用数据库账户权限落实访问控制。

**SQL 工具**

- 查询构建器支持选列、外键关联、筛选、排序和条数限制。按表生成 Java、MyBatis、Spring、TypeScript、Go、Python、Kotlin 和 SQL 模板、模拟 INSERT 以及 Markdown、HTML、Word、Excel 数据字典。生成结果需复核类型和约束。
- 在「数据对比与同步」按唯一列对比同名表，每侧最多 5000 行。目标单列主键匹配、数据类型可用时可打开 INSERT / UPDATE 草稿，需在目标库审查后执行。不会自动同步删除。变更脚本支持本地版本快照、逐行对比和导出。
- 「会话与性能」可查看本地慢查询和引擎提供的会话、锁等待、死锁统计、性能与慢查询信息。部分视图需要服务器权限或扩展。SQLite 提供文件页统计和忙等待超时设置值。支持终止会话的引擎会先生成待审查的语句。
- 定时查询仅在应用运行时执行受限的单条 SELECT，失败自动暂停。刷新任务列表后可下载本次运行期间的最近结果（最多 100 行、50 万字符，仅保留最近 10 个任务的报告）。任务 SQL 保存在本机，建议使用只读账号。
- 在 AI 知识库维护业务词汇、字段说明及逻辑外键，可本地预览 Text2SQL 使用的上下文。逻辑关联也用于 JOIN 补全和结果跳转。

### SSH 端口转发

打开 **服务器 → 端口转发管理**，或右键点击 SSH 连接并选择 **新建转发规则**。按访问方向选择模式。监听端口填 `0` 可自动分配，启动后从列表复制实际地址。

| 模式 | 监听位置 | 使用方式 |
| --- | --- | --- |
| 本地转发 `-L` | 本机回环地址 | 例如将本机 `15432` 转至 SSH 服务器可访问的 `127.0.0.1:5432`，本地 PostgreSQL 客户端连接 `127.0.0.1:15432`。 |
| 远程转发 `-R` | 请求在 SSH 服务器回环地址监听 | 服务器上的程序可通过该端口访问本机回环服务。只接受来自服务器回环地址的连接。实际绑定取决于服务端转发策略。 |
| 动态代理 `-D` | 本机回环地址 | 客户端使用 SOCKS5 TCP CONNECT，可由 SSH 服务器解析域名。不支持 UDP、BIND 或代理认证，本机其他用户也可使用该端口。 |

- **连接路径**。先保存所需 SSH 连接，在规则中按顺序添加最多 5 个跳板机。点击测试，逐跳核对首次连接的主机指纹。指纹变化会中止连接。远程转发测试检查 SSH 和本机服务，实际监听权限在启动时验证。动态模式测试只检查 SSH。
- **启停与监控**。勾选多条规则批量启停。点击名称打开网络拓扑，查看累计上传、下载和每秒速率。停止或重启会关闭当前连接。编辑或删除前先停止。删除 SSH 连接会同时删除使用它作为服务器或跳板机的规则。
- **自动化与通知**。自动启动和断线重连默认关闭，可按规则独立开启。重试间隔依次为 1、2、4、8、16、30 秒。手动停止会取消重试。异常会在应用内提示，后台系统通知取决于平台权限，可按规则关闭。
- **快捷关联**。运行中的本地转发可预填数据库、Redis 和 Elasticsearch 连接，或在 API 客户端创建未发送的 GET 请求。使用自动端口时重启后地址可能改变，长期使用建议指定固定端口。
- **规则迁移**。配置保存在本机 SQLite。JSON 导出包含主机地址、端口和 SSH 连接引用，不含 SSH 密钥、密码和运行状态。导入会按 ID 或唯一同名连接匹配，每次最多 500 条，追加为停止状态并禁用自动启动。
- **AI 诊断**。在详情中点击开始诊断后，所选模型会收到模式、状态、错误类别、跳数、自动端口标记、连接与重试信息、是否已有双向流量。请求不含主机名、地址、凭据、原始错误和传输内容。建议仅供参考，应用不会自动执行。

### API 请求与变量

在 API 调试页顶部的环境菜单中维护 `base_url`、`token` 等变量，在请求中使用 `{{base_url}}/orders`。同名变量按 **局部 → 环境 → 集合 → 全局** 的顺序取值，优先使用第一个匹配项。

认证方式包括 Bearer、Basic、API Key 和 OAuth 2.0 客户端凭据。请求体支持 JSON、表单、文件、二进制和原始文本。脚本沙箱提供 `pm.test` 和 `pm.expect`。集合运行器按顺序执行请求并汇总断言、状态和耗时。

## 个人开发中心

点击左侧扳手图标，或按 `Mod+Shift+U`。在「设置 → 快捷键」中可以选择允许后台唤起。双击 Shift 打开搜索，使用 `@` 查连接、`#` 查表、`:` 查字段、`/` 查 API、`$` 查 Redis、`◉` 查 Kafka、`!` 查工具、`~` 查片段、`>` 查命令。资源建议使用本地记录和已浏览的缓存，加载未访问过的表需要主动选择连接。

- **项目与环境**。在「我的项目」关联连接和 API 集合，填写字符串变量、AI 草稿上下文、布局及环境映射。底部切换器影响新操作，已打开的标签继续使用原连接。项目筛选方便组织资源，实际权限取决于连接和目标服务。标签栏支持拖动排序、颜色标记、固定、跨模块分屏及 `Mod+Shift+T` 恢复关闭的标签。
- **工具箱**。选中文本按 `Mod+Shift+J`，或按住 Alt 双击数据网格单元格，送到 JSON 工具。支持保留长整数的格式化、树和表格、复制路径、JSONPath 路径选择、展开字符串、Java 与 TypeScript 字段草稿、编码、时间、Cron、正则、二维码和文本对比。JWT 仅解码。DNS 需要联网。脱敏针对常见字段，导出或发送给 AI 前请检查原文。
- **片段与笔记**。用 `{{name}}` 引用变量，`{{uuid}}` 和 `{{now}}` 生成动态值。支持标签、收藏、历史版本、JSON 导入导出。片段插入编辑器，Shell 复制到剪贴板。片段文件以明文导出。AI 草稿需自行核对并发送。模型路由应用于普通对话，美元预算依赖已配置的模型价格。
- **HTTP**。从 API 集合生成 Mock 规则，或直接启动后请求 `http://127.0.0.1:9081/ping`。规则支持 `method`、`path`、`query`、`contains`、`delay`、`status` 和 JSON `body`。调试代理向指定目标转发未匹配的 HTTP 请求，包括 Authorization 头。两者仅监听本机，任务中心可停止。场景按数组顺序执行，使用 `"extract":{"id":"$.data.id"}` 和 `{{id}}` 串联请求，状态或断言失败即停止。「接口文档」可搜索集合、打开请求和导出 OpenAPI。
- **排障与运维**。SFTP 选中文件后点 Tail 跟随日志，最多同时读取 8 个路径。服务器监控通过 SSH 手动采样 Linux 指标。批量 SSH 逐台确认。ES 日志搜索使用 `@timestamp`。Redis 支持前缀浏览、收藏、修改前对比、原子旧值校验、批量 TTL 和 Stream 消费组查看与创建。跨连接复制仅支持 String，拒绝生产目标和已有 Key。
- **本地服务与计划**。本地进程使用绝对工作目录、可执行文件和参数数组，启动前检查依赖和端口。任务中心可查看日志和停止进程。Git 使用本地命令行只读查看，Docker 需要本地或 SSH 目标的 Docker CLI。Nacos 使用 v1 HTTP 接口，发布需核对配置变化并确认。定时任务仅在应用运行时执行，支持五段 Cron 的加密快照、端口检查、更新检查，并可查看现有 SQL 计划。
- **恢复与更新**。快照保存到用户数据目录下的 `snapshots`，保留最近 10 份，包含连接凭证和个人库，依赖原设备密钥。恢复时按 ID 补回缺失记录，替换个人库及设置，保留现有主机信任记录。手动导出文件与自动快照的内容不同。打包版可用 `WORKBENCH_UPDATE_URL` 配置可信 HTTPS generic 发布源，需配套平台更新元数据和安装包。安装更新前会确认重启。

## Kafka

### 连接和查看集群

1. 打开 **消息队列 → +**，输入连接名称和一个或多个 `host:port`，用逗号或换行分隔，最多 32 个地址。
2. 按集群配置启用 TLS，可填入自定义 CA 证书。支持 SASL PLAIN、SCRAM-SHA-256 和 SCRAM-SHA-512。使用 PLAIN 时请启用 TLS。为生产连接选择标记为生产的环境。
3. 测试并保存连接。在 **集群概览** 中搜索 Topic，查看 Broker 和异常分区数量。选择 Topic 后可查看分区 Leader、副本、ISR、起止位点，或进入消息查询。

### 查询消息

可视化查询支持分区、时间范围、起始 Offset、Key、Header、正文包含和 JSON 顶层字段匹配。切换到 **高级 JSON** 时会以当前表单为起点。示例从 `orders.events` 的分区 0、位点 42 开始，最多返回 50 条已付款订单消息。

```json
{
  "topic": "orders.events",
  "partitions": [0],
  "offset": "42",
  "headers": { "type": "order" },
  "filter": { "status": "PAID" },
  "limit": 50
}
```

- `topic` 必须与页面选中的 Topic 一致。`offset` 使用十进制字符串保留 64 位精度。数字 ID 超出 JavaScript 安全整数范围时，可用 `contains` 搜索正文。`headers` 的值须为字符串，`filter` 按顶层字段精确匹配。
- `from` 和 `to` 可使用带时区的 ISO 8601 时间。`latest: true` 与时间范围、起始位点互斥。「最近消息」先读取每个分区末尾 N 个位点，再过滤并按消息时间倒序取前 N 条。筛选后可能不足 N 条。
- 历史查询默认返回上限为 100 条，可设为 1–1,000 条。扫描达到 10,000 条、16 MiB 或 30 秒中的任一上限即停止，结果可能不完整。可随时停止查询。
- 点击结果行查看格式化 JSON、原文和 Headers。大消息可能只显示截断预览。格式化保留原始数字文本，包括长整型 ID 和小数尾零。

### 实时查看、消费组和发送

- **实时查看** 从当前末尾开始。暂停显示时仍接收消息，最多保留最近 1,000 条或 4 MiB。点击停止或离开查询页即结束读取。
- **消费组** 可查看成员、分区分配、已提交位点、末尾位点和 Lag。浏览消息直接读取分区，不加入业务消费组，也不提交位点。当前仅支持查看消费组。
- **发送消息** 每次发送一条 JSON 或文本消息，可指定分区、Key 和 Headers。应用对正文、Key 和序列化 Headers 合计设置 1 MiB 上限。确认后可查看分区、Offset 和耗时。

> 发送前请核对系统确认框中的环境、连接和 Topic。主进程禁止向生产环境和名称以 `__` 开头的 Topic 发送消息。**未关联环境的连接仍可确认发送。** 查询和发送审计记录目标与结果，省略消息正文、Key 和 Headers。

开发中心提供 RabbitMQ Management 与 RocketMQ Dashboard 的只读 HTTP 入口，实际可用接口取决于服务版本和权限。Kafka 的重发操作将完整正文放入新草稿，需重新确认 Key、Headers、分区和目标。勾选保存历史后才会把发送正文写入本地加密个人库。消费组 Lag 趋势基于本次运行中已读取的样本。详见[消息队列路线图](docs/messaging-roadmap.md)。

## Java DTO

在 **数据库 → 查看表结构 → Java DTO** 中输入类名，选择代码风格。打开面板时会在本地生成可编辑的预览，支持复制代码和重新生成。

| 风格 | 生成内容 |
| --- | --- |
| JavaBean | 私有字段与 getter、setter，无需额外依赖 |
| Lombok | 带 `@Data` 的类，目标项目需配置 Lombok |
| Record | Java 16 及以上版本可用的 `record` |

本地生成会转换下划线命名，处理 Java 关键字和重名字段，按需添加导入。例如 `DECIMAL` 映射为 `BigDecimal`，`BIGINT UNSIGNED` 映射为 `BigInteger`。请核对数据库特有类型。修改类名、切换风格或重新生成会替换预览中的手动编辑。

仅点击 **AI 生成** 时，才会把表名、列名、字段类型、可空性、类名和风格发给所选模型。此功能不附带数据行、默认值、注释或完整 DDL。

## 工作区与快捷键

各工作区分别显示自己的标签页。首页、连接管理、环境管理、日志和设置为独立页面。全局搜索可查找连接、SSH 终端、缓存的表名和 API 请求，打开搜索不会自动连接数据库。需要时可为指定连接加载表名。

下表使用 `Mod` 表示 macOS 的 `⌘` 或 Windows / Linux 的 `Ctrl`。

| 默认快捷键 | 操作 |
| --- | --- |
| `Mod+P` / `Mod+Shift+P` | 打开搜索 / 命令面板。在搜索框输入 `>` 也可切换到命令模式。 |
| `Mod+Shift+N` | 新建独立窗口 |
| `Mod+T` / `Mod+W` | 新建 SQL 标签页（在 Kafka 工作区新建 Kafka 标签页）/ 关闭当前未固定的标签页 |
| `Mod+Enter` / `Mod+Shift+Enter` | 执行选区或当前语句 / 执行全部 |
| `Mod+点击` 或 `F12` / `Alt+F12` | 跳到定义 / 预览表结构 |
| `Alt+←` | 从表结构返回 SQL 编辑位置 |
| `Mod+Alt+L` | 格式化选区或全部 SQL |
| `Mod+S` / `Mod+Shift+S` | 保存 SQL 文件 / 另存为 |
| `Mod+,` / `Mod+Shift+A` | 打开设置 / 切换 AI 助手面板 |
| `Mod+=`、`Mod+-` 或 `Mod` 加滚轮 | 调整当前编辑器、终端或结果表格的字号 |
| `Mod+0` | 让当前模块的字号重新跟随全局设置，保留其他字体选项 |

### 多窗口与会话

通过标题栏、命令面板或快捷键新建窗口。右键点击标签页可将它复制或移动到新窗口，也可关闭其他标签页或右侧标签页。各窗口独立管理标签页，共享连接、环境、设置、AI 配置和日志。

应用重启后恢复主窗口的位置、标签页、当前模块和 SQL 草稿。次窗口仅在本次运行期间保留。应用当前不提供团队协作或云同步。

### 字体与演示模式

打开 **设置 → 通用与外观 → 字体与显示**。全局字号范围为 10–32 px，可为 SQL、Redis、Elasticsearch、Kafka、SSH、本地终端、文件编辑器和结果表格分别设置字体、字号、字重和行高。未覆盖的选项继承全局值。

- 选择模块可预览效果。编辑器可使用支持连字的字体。终端和结果表格保持固定字符间距。
- 设置页中的调整和重置需点击 **保存设置** 后同步到其他窗口。快捷键调整即时保存。
- 状态栏的投影按钮或设置中的演示模式可临时将工作区字号增加 4 px。关闭后恢复原值。界面缩放单独控制整个应用的比例。

## AI 助手

### 配置模型

1. 打开 **设置 → AI**，添加 OpenAI 兼容服务、Ollama 本地模型或自定义服务。可使用 DeepSeek、通义千问、智谱等兼容服务的配置。
2. 填写服务地址、模型名和服务要求的 API Key，测试连接后保存。
3. 可设置每百万输入和输出 Token 的美元单价，查看用量、请求数和估算费用。达到月度 Token 预算上限后，应用会阻止新的 AI 调用。

### 发送给模型的内容

在助手里授权当前上下文，或点击页面上的 AI 操作。聊天上下文卡片可逐项移除或清空。源内容变化时可手动刷新快照。单个上下文分区超过 36,000 字符会截断。

| 来源 | 可包含的内容与限制 |
| --- | --- |
| SQL 编辑器 | 选中片段或当前 SQL、连接和方言、执行记录、错误、影响行数、执行计划和结果样本。普通结果最多 50 行，手动选中最多 200 行。普通单元格上限 800 字符，DDL 正文可达 24,000 字符。可固定多个结果对比。 |
| 表结构、表数据与对象 | 列、约束、注释、索引、DDL、筛选、排序、分页、实际 SQL、当前页样本和选中行。查看存储过程、函数、视图和触发器定义需要数据库权限。Java DTO 仅使用上文列出的字段。 |
| Redis | Key 摘要、类型、TTL、值、最近的命令及结果、Lua 脚本、KEYS / ARGV 和错误。大值会截断。 |
| Elasticsearch | Mapping、设置、统计、搜索或 DSL、最多 20 条命中样本、聚合、当前文档和错误。仅提取所需片段。 |
| 本地或 SSH 终端 | 最近 6,000 个字符的输出快照。执行命令需另行使用 Agent。 |

启用脱敏后，请求发送前会按内置和自定义规则处理敏感字段。可预览上下文的脱敏效果。请在发送前检查样本、日志和脚本，移除密钥、生产数据和个人信息。

### Agent 与 MCP

- 本地终端和 SSH Agent 各使用受限工具，最多执行 5 步。本地命令通过 `local_exec` 在终端当前工作目录执行，每次执行前均需确认。
- 全局 Agent 最多执行 8 步，可调用数据库、Redis、Elasticsearch、HTTP、SSH 和 MCP 工具。批准前请检查目标环境与参数。
- 在 **设置 → AI → MCP 集成** 中，可通过 stdio 或 Streamable HTTP 连接外部 MCP 服务。内置 MCP 服务监听 `127.0.0.1`，使用 Bearer Token，提供连接列表、Schema、只读 SQL、Redis 查询、ES 搜索、日志和 HTTP GET 等工具。

## 数据与操作保护

- 主要数据保存在 Electron 用户数据目录 `app.getPath('userData')` 下的 `workbench.db`。连接密码、私钥和模型 API Key 优先通过 Electron `safeStorage` 加密，不可用时使用本地密钥和 AES-256-GCM。
- 在设置中导出或恢复连接、环境、AI 配置、API 集合、变量和设置。勾选包含凭据时，连接密钥以密文导出。换机后可能需要重新填写凭据。请妥善保管备份，其中的请求内容、脚本和环境变量可能含有敏感信息。
- SQL 编辑器提供手动、自动和混合执行模式。执行策略按语句风险、环境和 AI 来源决定是否需要确认或拦截。高风险 DDL 或 DML 可能需要二次确认。
- 首次连接 SSH 时请核对 SHA256 主机指纹，后续指纹变化会阻止连接。非交互式 SSH 命令执行前，主进程重新检查环境和风险规则并请求确认。新审计记录保留状态、退出码和耗时等元数据。交互式终端输入不经过这一审批流程。

## 测试

```bash
npm run typecheck
npm test
npm run test:e2e
```

`npm test` 包括单元测试及本机回环集成测试，默认无需外部服务。`npm run test:e2e` 会先构建，再用临时用户目录启动 Electron，需要桌面环境和已重建的原生模块。

| 测试 | 覆盖范围 |
| --- | --- |
| [单元测试](tests/unit.test.ts) 与 [工作台回归](tests/workbench.test.ts) | SQL 和命令风险、权限、API 脚本、导入转换、脱敏、操作归属、Cookie、虚拟表格及语言占位符 |
| [本地集成](tests/integration.test.ts) | SSH 指纹和命令、模型请求、SSE 隔离、重定向 Cookie，可选 PostgreSQL 并发取消 |
| [字体](tests/fonts.test.ts)、[Java DTO](tests/javaDto.test.ts)、[Kafka](tests/kafka.test.ts) | 字体继承、Java 命名与类型映射、模型输入范围、查询校验、生产保护，可选真实 Broker 读写与 Lag |
| [Electron 端到端](scripts/test-electron.cjs) | SQLite 示例、5,000 行虚拟滚动、窗口会话、字体、终端、语言切换、DTO 本地预览与模拟模型调用，可选 Kafka 界面操作 |

### 可选集成测试

以下命令使用 Bash / Zsh 语法。PostgreSQL 测试使用 `postgres` 用户和同名数据库，需要密码时请配置 `WB_TEST_PG_PASSWORD`。macOS / Linux 上可为 Electron 测试将 `WB_TEST_PG_HOST` 设为免密测试实例的 Unix 套接字目录绝对路径。

```bash
WB_TEST_PG_HOST=127.0.0.1 WB_TEST_PG_PORT=5432 npm test
```

**仅在独立的本地 Kafka 测试集群运行以下命令。** 测试会创建和删除临时 Topic 和消费组，写入消息并设置测试组位点。使用无需认证的明文测试监听器。

```bash
WB_TEST_KAFKA=127.0.0.1:9092 npm test
WB_TEST_KAFKA=127.0.0.1:9092 npm run test:e2e
```

[GitHub Actions](.github/workflows/ci.yml) 在 Ubuntu、macOS 和 Windows 上使用 Node.js 22，执行 `npm ci`、类型检查、默认测试和构建。桌面端和外部服务测试需单独运行。

## 构建与打包

```bash
npm run build
npm start
```

构建产物写入 `out/main`、`out/preload` 和 `out/renderer`。`npm start` 启动已构建的应用。

| 命令 | 产物 |
| --- | --- |
| `npm run dist` | 当前平台的安装包，输出到 `release/` |
| `npm run dist:win` | Windows NSIS 安装程序 |
| `npm run dist:mac` | macOS DMG 和 ZIP |
| `npm run dist:linux` | Linux AppImage |

原生模块和代码签名依赖目标平台，建议在对应操作系统或 CI 运行器中打包。正式分发前请配置签名，macOS 还需公证。详见 [electron-builder.yml](electron-builder.yml)。

### 代码目录

| 路径 | 内容 |
| --- | --- |
| [src/main](src/main/) | 应用生命周期、窗口管理、IPC、本地 SQLite 与凭据存储 |
| [src/main/services](src/main/services/) | 数据库适配器、SSH、SFTP、Redis、Kafka、Elasticsearch、API、AI 和备份 |
| [src/preload](src/preload/) | 通过 `contextBridge` 暴露 `window.api` |
| [src/renderer/src](src/renderer/src/) | React 工作区、组件、Zustand 状态、Monaco 和 xterm 集成、语言资源 |
| [src/shared](src/shared/) | 跨进程类型、字体规则、Kafka 查询校验和 Java DTO 生成 |
| [tests](tests/) 与 [scripts](scripts/) | 自动化测试、Electron 验证和打包脚本 |

## 常见问题

**安装长时间没有进展怎么办？**

运行 `npm install --loglevel=http` 定位卡住的请求。项目的 [.npmrc](.npmrc) 为 npm 和 Electron 配置了 npmmirror。若当前网络无法访问该镜像，请按本地网络策略调整 registry 和 Electron 下载地址。原生模块重建还需要下载匹配 Electron 版本的头文件。

**出现原生模块版本不匹配或启动白屏怎么办？**

查看终端里的主进程错误。若日志提到 `better-sqlite3`、`node-pty` 或不同的 Node.js ABI，先运行 `npm run rebuild`，再运行 `npm run dev`。也可用 `npm run build && npm start` 检查生产构建。

**macOS 提示应用已损坏或无法打开怎么办？**

先核实安装包来源和完整性。对于自己构建的应用，检查打包与签名日志，必要时在本机重新打包。分发给其他用户时请使用已签名和公证的版本。

## 项目文档与许可

[变更记录](CHANGELOG.md) · [消息队列路线图](docs/messaging-roadmap.md) · [MIT 许可证](LICENSE)
