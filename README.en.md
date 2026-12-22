# Developer Workbench

[简体中文](README.md) · **English**

Developer Workbench is a desktop app for developing and operating services. Query a database, investigate Kafka consumer lag, inspect Redis keys, search Elasticsearch, test an API, or open a local or SSH terminal in the same window. The AI assistant is optional.

Built with Electron, React, and TypeScript for macOS, Windows, and Linux.

[Quick start](#quick-start) · [Features](#features) · [Kafka](#kafka) · [Java DTO](#java-dto) · [AI assistant](#ai-assistant) · [Testing](#testing) · [Build and package](#build-and-package) · [Troubleshooting](#troubleshooting)

## Quick start

Run these commands from the project root. We recommend Node.js 22 and npm 10. The minimum Node.js version is 20.19.4. Allow at least 4 GB of RAM. Supported platforms include macOS 12+, Windows 10+, and Linux. Ubuntu 22.04 is the reference Linux environment.

```bash
npm install
npm run rebuild
npm run dev
```

`npm run rebuild` compiles native modules such as `better-sqlite3` and `node-pty` for Electron. Run it after the first install and after upgrading Electron. The development server supports hot reload.

### Try the sample database

1. On **Home**, select **Create Demo SQLite Database**. The app creates a local database and opens a query that joins `orders`, `users`, and `products`.
2. Run the query to see the 20 most recent orders. To see totals by order status, run this read-only query in the SQL editor.
3. In the **Databases** sidebar, hover over `orders` and click the **View schema** icon on the right. Select **Java DTO** to preview the generated Java code.

```sql
SELECT status, COUNT(*) AS order_count, ROUND(SUM(total_amount), 2) AS total
FROM orders
GROUP BY status
ORDER BY order_count DESC;
```

A fresh demo database contains 40 orders across four statuses. Expect one summary row per status. You can complete these steps without a database server, a JDK, or an AI provider. To switch between English and Simplified Chinese, open **Settings → General & appearance**. Some backend errors, operation logs, and AI context entries retain their original language.

## Features

| Workspace | What you can do |
| --- | --- |
| Home and connections | Resume work, open recent or favorite connections, and filter by environment. Test, duplicate, edit, import, or export connections. Read database, Redis, and Elasticsearch settings from `.env` files. |
| Databases | Work with SQLite, MySQL, PostgreSQL, SQL Server, and Oracle. The Monaco SQL editor supports completion, multiple statements, favorites, snippets, and native execution plans. Page, sort, filter, and edit results in a virtualized grid. Export CSV, JSON, or Excel files. |
| Schema and data migration | Inspect DDL, generate Java DTOs, create tables, edit columns and indexes, view ER diagrams, compare schemas, import CSV / JSON / SQL files, transfer data between connections, and create or restore SQL dumps. |
| Message queues | Inspect Kafka clusters and partitions, filter messages, follow new records, publish individual messages, and investigate group membership and consumer lag. |
| Redis | Browse with `SCAN` and filter by pattern or type. Edit strings, hashes, lists, sets, sorted sets, and streams. Manage TTLs, run commands and Lua scripts, inspect INFO and Slowlog, sample large keys, view cluster nodes, and use Pub/Sub. |
| Elasticsearch | Manage indexes, documents, mappings, templates, aliases, snapshots, and reindexing. The JSON DSL editor offers field completion, templates, history, favorites, aggregation charts, and raw responses. |
| Local and SSH terminals | Use tabs, split panes, output search, command history, and snippets. SSH supports passwords, private keys, host fingerprint verification, and local port forwarding. |
| SFTP | Browse local and remote files side by side. Queue transfers, monitor progress, cancel or retry transfers, search, rename, and confirm recursive deletion. Remote edits check modification times for conflicts. |
| API client | Test HTTP, WebSocket, and SSE endpoints. Use inherited authentication, variables, cookies, proxies, pre-request scripts, assertions, and collection runs. Import and export Postman collections or import cURL and OpenAPI 3 requests. |
| AI assistant | Choose what to share, then generate or explain SQL, Java DTOs, Redis commands, Lua scripts, Elasticsearch queries, and API tests. Save conversations, reuse prompts, define custom skills, track usage, and connect MCP tools. |
| Environments and logs | Label development, test, staging, and production environments. Filter operation logs by module, outcome, time, or AI involvement. Export CSV or JSON. |

### Compatibility

- SQLite opens local files directly. MySQL and PostgreSQL support SSH tunnels. Connection testing has included MariaDB 10.6 and PostgreSQL 14.
- SQL Server (`mssql` / `tedious`) and Oracle (`oracledb` in Thin mode, no Instant Client required) are in beta. Their adapters pass type checking. Integration testing against live instances is still pending.
- Redis supports standalone, Sentinel, and cluster connections. The project has tested Redis 6.0 and Elasticsearch 7.17, with support for Elasticsearch 7.14+. Local Kafka integration tests used 3.9.1.
- The SQL editor supports query cancellation for MySQL, PostgreSQL, SQL Server, and Oracle. Synchronous SQLite queries cannot be interrupted once they start.

### Local SSH port forwarding

Open **Servers → Port forwarding**, or right-click an SSH connection and select **New forwarding rule**. Enter a rule name, a local port, and a host and port reachable from the SSH server. Check local port availability and test TCP connectivity to the target independently. On first use, test the SSH connection and verify its host fingerprint in connection settings.

For example, set the local port to `15432`, the target to `127.0.0.1:5432`, and select **Save and start**. Local clients can now connect to `127.0.0.1:15432` to reach PostgreSQL on the SSH server. Use `0` to allocate a local port automatically, then copy the assigned address from the list.

Rules listen on loopback only and are stored in local SQLite. Start them manually after an app restart or SSH disconnect. Stopping or restarting closes active forwarded connections. Stop a rule before editing or deleting it. Deleting an SSH connection also deletes its rules.

### API requests and variables

Use the environment menu at the top of the API client to define variables such as `base_url` and `token`. Reference them in requests, for example `{{base_url}}/orders`. The client looks up duplicate names in **local → environment → collection → global** order and uses the first match.

Authentication options include Bearer, Basic, API key, and OAuth 2.0 client credentials. Request bodies can contain JSON, form data, files, binary data, or raw text. The script sandbox provides `pm.test` and `pm.expect`. The collection runner executes requests in sequence and summarizes assertions, status codes, and timings.

## Kafka

### Connect and inspect a cluster

1. Open **Kafka** in the navigation bar and click **+**. Enter a connection name and up to 32 `host:port` addresses, separated by commas or newlines.
2. Configure TLS and an optional custom CA certificate. Supported SASL mechanisms are PLAIN, SCRAM-SHA-256, and SCRAM-SHA-512. Enable TLS when using PLAIN. Assign production connections to an environment marked as production.
3. Test and save the connection. In **Overview**, search for a topic, inspect brokers, and check the number of unhealthy partitions. Select a topic to browse messages or inspect partition leaders, replicas, in-sync replicas (ISR), and start and end offsets.

### Find messages

The visual form supports partition, time range, starting offset, key, header, substring, and top-level JSON field filters. Switch to **Advanced JSON** to start from the form values. This example looks for up to 50 paid orders in partition 0 of `orders.events`, starting at offset 42.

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

- `topic` must match the selected topic. Specify `offset` as a decimal string to preserve 64-bit precision. For numeric IDs outside JavaScript’s safe integer range, use `contains` to search the message text. Header values must be strings. `filter` matches exact values of top-level JSON fields.
- Use ISO 8601 timestamps with a time zone for `from` and `to`. Use `latest: true` on its own without a starting offset or time range. **Latest** reads the last N offsets from each partition, filters the records, and returns up to N matches in descending timestamp order. Filters can leave fewer than N results.
- Historical queries default to 100 results. Set `limit` to a value from 1 to 1,000. Scanning stops at 10,000 records, 16 MiB, or 30 seconds, whichever comes first. Results may be partial. You can stop a query at any time.
- Select a result to see formatted JSON, raw text, or headers. Large messages may have a truncated preview. Formatting preserves numeric literals, including long integer IDs and trailing decimal zeros.

### Follow, inspect, and publish

- **Live tail** starts at the current end of each selected partition. Pausing the display keeps the reader running. The buffer holds up to 1,000 records or 4 MiB. Stop the reader or leave the query page to end the session.
- **Consumer groups** shows members, partition assignments, committed offsets, end offsets, and lag. Browsing fetches records directly from partitions without joining application consumer groups or committing offsets. Group inspection is read-only.
- **Produce** sends one JSON or text message at a time. You can specify a partition, key, and headers. The combined application limit for the value, key, and serialized headers is 1 MiB. The receipt shows the partition, offset, and elapsed time.

> Check the environment, connection, and topic in the confirmation dialog before publishing. The main process blocks sends to production environments and topics whose names begin with `__`. **Connections without an assigned environment still allow publishing after confirmation.** Query and publish logs include the target and outcome and omit message bodies, keys, and headers.

The [messaging roadmap](docs/messaging-roadmap.md) (in Chinese) tracks planned work such as RabbitMQ, RocketMQ, Schema Registry, and consumer offset resets.

## Java DTO

Open **Databases → View schema → Java DTO**. Enter a class name and choose a style. The initial preview is generated locally. You can edit, copy, or regenerate the source.

| Style | Generated code |
| --- | --- |
| JavaBean | Private fields with getters and setters, with no extra dependencies |
| Lombok | An `@Data` class for projects that have Lombok configured |
| Record | A Java `record` for Java 16 or later |

The local generator converts snake_case names, handles Java keywords and duplicate field names, and adds imports. For example, `DECIMAL` maps to `BigDecimal` and `BIGINT UNSIGNED` to `BigInteger`. Review database-specific types. Changing the class name or style, or regenerating the source, replaces manual edits in the preview.

Only **Generate with AI** sends the table name, column names, data types, nullability, class name, and style to the selected model. The DTO request excludes rows, default values, comments, and full DDL.

## Workspaces and shortcuts

Each workspace has its own tabs. Home, connections, environments, logs, and settings open as separate pages. Global search covers connections, SSH terminals, cached table names, and API requests. Opening search does not initiate a database connection. You can load table names for a specific connection on demand.

In the default shortcuts below, `Mod` means `⌘` on macOS or `Ctrl` on Windows and Linux.

| Shortcut | Action |
| --- | --- |
| `Mod+P` / `Mod+Shift+P` | Open search / the command palette. Type `>` in search to enter command mode. |
| `Mod+Shift+N` | Open a new window |
| `Mod+T` / `Mod+W` | Open a SQL tab (a Kafka tab in the Kafka workspace) / close the active unpinned tab |
| `Mod+Enter` | Run SQL |
| `Mod+S` / `Mod+Shift+S` | Save a SQL file / save as |
| `Mod+,` / `Mod+Shift+A` | Open settings / toggle the AI panel |
| `Mod+=`, `Mod+-`, or `Mod` with the mouse wheel | Adjust the font size in the focused editor, terminal, or results grid |
| `Mod+0` | Restore the global font size for the focused area while keeping its other font preferences |

### Windows and sessions

Open a window from the title bar, command palette, or keyboard. Right-click a tab to copy or move it to another window, close other tabs, or close tabs to its right. Windows have independent tabs and share connections, environments, settings, AI configuration, and logs.

On restart, the app restores the main window’s position, tabs, active workspace, and SQL drafts. Secondary windows last for the current session only. Team collaboration and cloud sync are currently unavailable.

### Fonts and presentation mode

Open **Settings → General & appearance → Fonts and display**. Set a global size of 10–32 px and override the family, size, weight, or line height for SQL, Redis, Elasticsearch, Kafka, SSH, the local terminal, file editors, and result grids. Each property inherits its global value until you override it.

- Select an area to preview your changes. Editors can use ligatures when the font supports them. Terminals and grids use fixed character spacing.
- Save changes and resets in Settings to sync them across windows. Keyboard and mouse wheel adjustments save immediately.
- Use the projector icon in the status bar or turn on presentation mode in Settings to add 4 px temporarily. Turning it off restores the saved sizes. UI zoom scales the entire application independently.

## AI assistant

### Configure a model

1. Open **Settings → AI**. Add an OpenAI-compatible endpoint, a local Ollama model, or a custom provider. You can use compatible endpoints from providers such as DeepSeek, Qwen, and Zhipu.
2. Enter the base URL, model name, and an API key if required. Test the connection and save.
3. Optionally set input and output prices in USD per million tokens to estimate costs. You can review usage and request counts. When the monthly token budget is reached, the app blocks further AI calls.

### What the model receives

Attach the current context in the assistant or choose an AI action in a workspace. You can remove individual chat context cards, clear all cards, or refresh a snapshot when its source changes. Individual context sections are truncated at 36,000 characters.

| Source | Content and limits |
| --- | --- |
| SQL editor | Selected text or the current SQL, connection and dialect, recent execution details, errors, affected rows, plans, and sample results. Up to 50 result rows or 200 selected rows. Ordinary cells are limited to 800 characters and DDL cells to 24,000. Pin multiple results for comparison. |
| Schemas, tables, and objects | Columns, constraints, comments, indexes, DDL, filters, sort order, pagination, executed SQL, samples from the current page, and selected rows. Reading procedure, function, view, and trigger definitions requires database permissions. Java DTO generation uses only the fields listed above. |
| Redis | Key summaries, types, TTLs, values, recent commands and results, Lua scripts, KEYS / ARGV, and errors. Large values are truncated. |
| Elasticsearch | Mappings, settings, stats, search parameters or DSL, up to 20 sample hits, aggregations, the open document, and errors. The assistant extracts relevant parts of the response. |
| Local or SSH terminal | A snapshot of the last 6,000 characters of output. Command execution is a separate agent action. |

With redaction enabled, built-in and custom rules mask matching values before the request goes out. Preview the redacted context and check samples, logs, and scripts for credentials, production data, and personal information before sending.

### Agents and MCP

- Local and SSH terminal agents have restricted tool sets and a five-step limit. The local agent uses `local_exec` in the terminal’s working directory and asks for confirmation before each command.
- The general agent can take up to eight steps using database, Redis, Elasticsearch, HTTP, SSH, and MCP tools. Review the target environment and arguments before approving an action.
- In **Settings → AI → MCP**, connect to external MCP servers over stdio or Streamable HTTP. The built-in server listens on `127.0.0.1` and requires a bearer token. Tools include connection and schema lookup, read-only SQL, Redis queries, Elasticsearch search, operation logs, and HTTP GET.

## Local data and safeguards

- The app stores its main SQLite database in `workbench.db` under Electron’s `app.getPath('userData')` directory. Connection passwords, private keys, and model API keys use Electron `safeStorage` when available, with a local key and AES-256-GCM as a fallback.
- Use Settings to export or restore connections, environments, AI configuration, API collections, variables, and preferences. Including credentials exports encrypted connection secrets. You may need to re-enter them on another machine. Protect backup files because request bodies, scripts, and environment variables may contain sensitive data.
- The SQL editor offers manual, automatic, and mixed execution modes. The policy considers statement risk, environment, and AI origin when deciding whether to allow, prompt for, or block a query. High-risk DDL and DML can require a second confirmation.
- Verify the SHA256 host fingerprint on the first SSH connection. A changed fingerprint blocks subsequent connections. Before a non-interactive SSH command runs, the main process rechecks the environment and risk rules and requests confirmation. New audit entries retain metadata such as status, exit code, and elapsed time. Interactive terminal input is outside this approval flow.

## Testing

```bash
npm run typecheck
npm test
npm run test:e2e
```

`npm test` runs unit tests and local loopback integration tests without external services by default. `npm run test:e2e` builds the app and starts Electron with a disposable profile. It requires a desktop session and native modules rebuilt for Electron.

| Suite | Coverage |
| --- | --- |
| [Unit](tests/unit.test.ts) and [workbench regression](tests/workbench.test.ts) | SQL and command risk, permissions, API scripts, import formats, redaction, operation ownership, cookies, virtual grids, and localization placeholders |
| [Local integration](tests/integration.test.ts) | SSH fingerprints and commands, model requests, SSE isolation, redirect cookies, and optional PostgreSQL query cancellation |
| [Fonts](tests/fonts.test.ts), [Java DTO](tests/javaDto.test.ts), and [Kafka](tests/kafka.test.ts) | Font inheritance, Java naming and type mapping, model inputs, query validation, production safeguards, and optional reads, writes, and lag checks against a live broker |
| [Electron end-to-end](scripts/test-electron.cjs) | Demo SQLite database, scrolling through 5,000 rows, window sessions, fonts, terminals, language switching, local DTO preview, a mock model request, and optional Kafka UI tests |

### Optional integration tests

These examples use Bash or Zsh. The PostgreSQL test uses the `postgres` user and database. Set `WB_TEST_PG_PASSWORD` if required. On macOS or Linux, you can also set `WB_TEST_PG_HOST` to the absolute Unix socket directory of a passwordless test instance for the Electron suite.

```bash
WB_TEST_PG_HOST=127.0.0.1 WB_TEST_PG_PORT=5432 npm test
```

**Run the following commands only against a dedicated local Kafka test cluster.** Tests create and delete temporary topics and consumer groups, write messages, and set offsets for the test group. Use a plaintext test listener without authentication.

```bash
WB_TEST_KAFKA=127.0.0.1:9092 npm test
WB_TEST_KAFKA=127.0.0.1:9092 npm run test:e2e
```

[GitHub Actions](.github/workflows/ci.yml) runs `npm ci`, type checking, default tests, and a build with Node.js 22 on Ubuntu, macOS, and Windows. Run the desktop and external service tests separately.

## Build and package

```bash
npm run build
npm start
```

The build writes to `out/main`, `out/preload`, and `out/renderer`. `npm start` launches the built application.

| Command | Output |
| --- | --- |
| `npm run dist` | A package for the current platform in `release/` |
| `npm run dist:win` | Windows NSIS installer |
| `npm run dist:mac` | macOS DMG and ZIP |
| `npm run dist:linux` | Linux AppImage |

Build on the target operating system or a matching CI runner for native modules and code signing. Configure signing before distribution and notarization for macOS. See [electron-builder.yml](electron-builder.yml).

### Source layout

| Path | Contents |
| --- | --- |
| [src/main](src/main/) | Application lifecycle, window management, IPC, local SQLite database, and credential storage |
| [src/main/services](src/main/services/) | Database adapters, SSH, SFTP, Redis, Kafka, Elasticsearch, API, AI, and backup services |
| [src/preload](src/preload/) | The `window.api` bridge exposed through `contextBridge` |
| [src/renderer/src](src/renderer/src/) | React workspaces, components, Zustand stores, Monaco and xterm integration, and translations |
| [src/shared](src/shared/) | Cross-process types, font rules, Kafka query validation, and Java DTO generation |
| [tests](tests/) and [scripts](scripts/) | Automated tests, Electron checks, and packaging scripts |

## Troubleshooting

**Why does dependency installation appear stuck?**

Run `npm install --loglevel=http` to identify the pending request. The repository’s [.npmrc](.npmrc) uses npmmirror for npm and Electron downloads. If the mirror is unavailable from your network, adjust the registry and Electron download settings to match your environment. Rebuilding native modules also requires matching Electron headers.

**How do I fix a native module version mismatch or a blank window?**

Check the main process output in your terminal. If it mentions `better-sqlite3`, `node-pty`, or a different Node.js ABI, run `npm run rebuild` and then `npm run dev`. To check the production build, run `npm run build && npm start`.

**What if macOS reports that the app is damaged or cannot be opened?**

Verify the package source and integrity first. For a local build, inspect the packaging and code signing logs and rebuild on macOS if needed. Distribute a signed and notarized build to other users.

## Project documents and license

[Changelog](CHANGELOG.md) (Chinese) · [Messaging roadmap](docs/messaging-roadmap.md) (Chinese) · [MIT license](LICENSE)
