# Changelog

本文件记录 Developer Workbench 的重要变更。

## [Unreleased] — 2026-12

### 新增
- **会话恢复**：主窗口标签页、当前模块与 SQL 草稿自动保存，重启后恢复。
- **SQL 编辑器增强**：打开 / 保存 `.sql` 文件（`Ctrl/⌘+S` 保存、`Ctrl/⌘+Shift+S` 另存为）、取消正在执行的查询（MySQL / PostgreSQL / SQL Server / Oracle）、SQL 收藏 / 片段库。
- **AI 发送前脱敏**：内置手机号、邮箱、身份证号、密钥 / Token、银行卡号规则；支持自定义正则规则，AI 面板上下文卡片显示「脱敏 N 处」并可预览原文与遮盖效果。
- **AI 用量与预算**：统计每月输入 / 输出 Token、请求数与估算费用；模型可配置美元 / 百万 Token 单价；支持月度 Token 预算上限，超限后阻止 AI 调用。
- **测试与 CI**：新增 Vitest 单元测试（SQL 分类、权限模型、脚本沙箱、Postman / OpenAPI 转换、AI 上下文、脱敏等）与三端 GitHub Actions CI；补充 MIT LICENSE 与 CHANGELOG。
- 数据库管理：表结构编辑 / 新建表、CSV / JSON / SQL 数据导入、Schema 对比、跨连接数据传输、SQL Dump / Restore、ER 图、SQL Server / Oracle Beta 标识。
- API Client：Collection Runner 与断言报告、WebSocket / SSE 调试、Cookie 管理、代理设置、从 cURL 导入。
- SSH / SFTP：端口转发管理、终端分屏 / 输出搜索 / 命令片段、SFTP 多选批量传输队列、可配置 Shell 危险命令规则与生产环境高危拒绝。
- Redis：Slowlog、BigKey 分析、Pub/Sub、集群槽位视图、Info 仪表盘。
- Elasticsearch：索引模板、别名、快照、Reindex、字段补全、查询收藏。
- 首次启动引导、内置示例 SQLite 数据库、从 `.env` 导入连接、Dashboard「继续工作」。
- AI：MCP Client / Server、全局多步 Agent、AI 会话持久化、Prompt 模板库、自定义技能、语义层 RAG、国际化框架（中 / 英）。
- 终端 Agent：合并上游「本地终端 Agent」（`local_exec` 在本地终端当前工作目录执行受控命令，每次执行前确认，最多 5 步），与既有 SSH 运维 Agent 并存。

## [1.0.0] — 初始版本
- 数据库（SQLite / MySQL / PostgreSQL / SQL Server / Oracle）、SSH 终端与 SFTP、Redis、Elasticsearch、API 调试、AI 助手、多窗口、操作日志、数据备份、安全策略与显式 AI 上下文授权。
