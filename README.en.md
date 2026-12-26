# Developer Workbench

[简体中文](README.md) · **English**

Developer Workbench is a desktop app for developing and operating services. Query a database, investigate Kafka consumer lag, inspect Redis keys, search Elasticsearch, test an API, or open a local or SSH terminal in the same window. The AI assistant is optional.

Built with Electron, React, and TypeScript for macOS, Windows, and Linux.

[Quick start](#quick-start) · [Features](#features) · [Diagrams](#diagrams) · [Kafka](#kafka) · [Java DTO](#java-dto) · [AI assistant](#ai-assistant) · [Testing](#testing) · [Build and package](#build-and-package) · [Troubleshooting](#troubleshooting)

![Dark SQL workspace with the sample database tree, an order query, and its results](docs/screenshots/workspace-en.png)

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
4. Select **ER diagram** above the tables to [see how the three tables are related](#diagrams). The screenshots use `Shop` as the name of the demo connection.

```sql
SELECT status, COUNT(*) AS order_count, ROUND(SUM(total_amount), 2) AS total
FROM orders
GROUP BY status
ORDER BY order_count DESC;
```

A fresh demo database contains 40 orders across four statuses. Expect one summary row per status. You can complete these steps without a database server, a JDK, or an AI provider. To switch between Simplified Chinese, Traditional Chinese, English, and Japanese, open **Settings → General & appearance**. Some backend errors, operation logs, and AI context entries retain their original language.

## Features

| Workspace | What you can do |
| --- | --- |
| Home and connections | Resume work, open recent or favorite connections, and filter by environment. Test, duplicate, edit, import, or export connections. Read database, Redis, and Elasticsearch settings from `.env` files. |
| Databases | Work with SQLite, MySQL, PostgreSQL, SQL Server, and Oracle. The Monaco SQL editor supports completion, multiple statements, favorites, snippets, and native execution plans. Page, sort, filter, and edit results in a virtualized grid. Export CSV, JSON, or Excel files. |
| Schema and data migration | Inspect DDL, generate Java DTOs, create tables, edit columns and indexes, view ER diagrams, compare schemas, import CSV / JSON / SQL files, transfer data between connections, and create or restore SQL dumps. |
| [Diagrams](#diagrams) | Build flowcharts and architecture diagrams, generate editable ER diagrams from a database, preview Mermaid, and restore earlier versions. |
| Message queues | Inspect Kafka clusters and partitions, filter messages, follow new records, publish individual messages, and investigate group membership and consumer lag. |
| Redis | Browse with `SCAN` and filter by pattern or type. Edit strings, hashes, lists, sets, sorted sets, and streams. Manage TTLs, run commands and Lua scripts, inspect INFO and Slowlog, sample large keys, view cluster nodes, and use Pub/Sub. |
| Elasticsearch | Manage indexes, documents, mappings, templates, aliases, snapshots, and reindexing. The JSON DSL editor offers field completion, templates, history, favorites, aggregation charts, and raw responses. |
| Local and SSH terminals | Use tabs, split panes, output search, command history, and snippets. SSH supports passwords, private keys, host fingerprint verification, jump chains, local and remote forwarding, and SOCKS5. |
| SFTP | Browse local and remote files side by side. Queue transfers, monitor progress, cancel or retry transfers, search, rename, and confirm recursive deletion. Remote edits check modification times for conflicts. |
| API client | Test HTTP, WebSocket, and SSE endpoints. Use inherited authentication, variables, cookies, proxies, pre-request scripts, assertions, and collection runs. Import and export Postman collections or import cURL and OpenAPI 3 requests. |
| AI assistant | Choose what to share, then generate or explain SQL, Java DTOs, Redis commands, Lua scripts, Elasticsearch queries, and API tests. Save conversations, reuse prompts, define custom skills, track usage, and connect MCP tools. |
| Environments and logs | Label development, test, staging, and production environments. Filter operation logs by module, outcome, time, or AI involvement. Export CSV or JSON. |

### Compatibility

- SQLite opens local files directly. MySQL and PostgreSQL support SSH tunnels. Connection testing has included MariaDB 10.6 and PostgreSQL 14.
- SQL Server (`mssql` / `tedious`) and Oracle (`oracledb` in Thin mode, no Instant Client required) are in beta. Their adapters pass type checking. Integration testing against live instances is still pending.
- Redis supports standalone, Sentinel, and cluster connections. The project has tested Redis 6.0 and Elasticsearch 7.17, with support for Elasticsearch 7.14+. Local Kafka integration tests used 3.9.1.
- The SQL editor supports query cancellation for MySQL, PostgreSQL, SQL Server, and Oracle. Synchronous SQLite queries cannot be interrupted once they start.

### SQL editing and database tools

Try `SELECT o.id, o.user_id, o.status FROM orders o;` in the demo database. Hover over a table, alias or column for metadata. Ctrl-click `o.user_id` (⌘-click on macOS) to open the table definition with the column highlighted. Right-click for data, explorer navigation, DDL, Java DTO, formatting and AI actions. Metadata loads on demand. Use the object tree for ambiguous names. PostgreSQL and SQL Server support a schema selector in the sidebar. Qualify names when working across schemas.

**Execution and results**

- Run the selection or current statement. Named parameters such as `:userId` bind text, numbers or NULL. In **SQL tools → Editor & drafts**, adjust keyword case and indentation, restore the previous run-all behavior, or reopen up to 25 local drafts (500,000 characters each, subject to local storage limits). SQL text, scripts and parameters explicitly marked for reuse are stored locally in plain text. Keep secrets out of them.
- Click an error to jump to its location or the relevant statement. EXPLAIN uses the selected database. Run two plans in succession and choose **Compare last** in the results view. Cost estimates do not measure actual elapsed time.
- Filter and sort results, switch to record, JSON, text or chart views, or compare results using a unique column. Shift-click a range and right-click to copy IN conditions, INSERT, JSON, CSV, TSV or Markdown. Follow a foreign key or pass a value to another tool. After confirmation, Redis scans keys, API saves an unsent GET request, and Kafka or Elasticsearch opens a prefilled query.
- For simple single-table results with a complete primary key, double-click a non-key field to stage edits. Review SQL and bindings or undo changes before submitting. A separate transaction checks the key and original edited values. Conflicts roll back the batch. Rerun the query to see server-side conversions. Staged edits do not survive app restarts.
- **Begin** reserves a session for queries and data changes in this tab. Commit or roll back from the toolbar. Closing the tab rolls back pending work. Grid editing is disabled during manual transactions. Production connections start read-only. **SQL tools → Write protection** allows a five-minute write grant. Simple UPDATE and DELETE statements can show a matching-row estimate before confirmation. The editor's per-statement DML row limit relies on transactional tables and cannot undo external side effects. Enforce access control with database privileges.

**SQL tools**

- Build queries from columns, foreign keys, predicates, sort order and row limits. Generate Java, MyBatis, Spring, TypeScript, Go, Python, Kotlin and SQL templates, mock INSERT statements and Markdown, HTML, Word or Excel dictionaries. Review generated types and constraints before use.
- Compare same-name tables across connections by a unique column, up to 5,000 rows per side. With a compatible single-column target primary key and supported values, review an INSERT / UPDATE draft on the target connection. Deletions are excluded. Save, diff and export local migration snapshots.
- Inspect local slow queries and engine-specific sessions, waits, deadlock statistics, performance counters and slow queries. Server privileges or extensions may be required. SQLite shows page statistics and the busy timeout. Supported engines prepare session termination commands for review.
- Scheduled queries run restricted single SELECT statements while the app is open and pause on failure. Refresh the list to download the latest in-memory report (up to 100 rows and 500,000 characters for the last 10 jobs). Job SQL is stored locally. Use a read-only account.
- Edit business terms, column descriptions and logical foreign keys in the knowledge base. Preview the Text2SQL context locally. Logical relationships also inform JOIN suggestions and related-row navigation.

### Local and SSH terminals

Open **Settings → Terminal** to configure local terminals, SSH defaults, or a specific server. Choose a theme, file colors, cursor, scrollback, log highlighting, selection copying, and long-command notifications. Local projects can override the shell and starting directory.

- **Standard** preserves ANSI colors and adds file-type colors to `ls -l` listings. Directories are blue, executables green, and symbolic links cyan. Entries with no permission bits appear muted. Plain `ls` depends on system colors. Mode bits alone cannot determine effective access through ACLs or group membership. Native mode disables extra highlighting.
- **Deep** requires an idle Bash, Zsh, or PowerShell 7 prompt. Choose **Enable integration → Review & enable**. Initialization applies to this session and may appear in shell history. Startup files stay unchanged. Enable it again after reconnecting. Bash and Zsh support single- and two-line prompts with user, host, directory, and Git branch. PowerShell retains its prompt.
- With shell markers available, press Right Arrow to accept a history suggestion. Search, collapse, copy, rerun, or export command blocks from the toolbar. Each connection or local shell retains up to 60 entries in this window. Snippets support project variables like `{{name}}`. AI completion and analysis prepare a draft for review.
- Ctrl-click or ⌘-click a path, `file:line`, URL, Git commit, or `localhost:port`. SSH ports open the forwarding form. Right-click selected text for file actions. SSH supports confirmed drag-and-drop uploads and SFTP directory tracking. Without integration, the SFTP probe reports the home directory and round-trip time.
- SSH tools include optional reconnect, manual tmux attachment, process and disk views, systemd controls, and inspection templates. Linux metrics require approval and sample every 10 seconds for up to five minutes. Automatic reconnect is off by default and never replays commands.
- Broadcast commands require explicit targets and individual confirmation. Recording is off by default. Replay shows normal-screen text lines, capped at 5,000 lines or about 500,000 characters. Redaction may miss wrapped or unusual secrets. Review exports and AI drafts before sharing. Interactive risk prompts rely on visible echo and cannot cover every input method.

### SSH port forwarding

Open **Servers → Port forwarding**, or right-click an SSH connection and choose **New forwarding rule**. Choose a mode based on where the client runs. Set the listening port to `0` for automatic allocation and copy the assigned address after startup.

| Mode | Listener | Use |
| --- | --- | --- |
| Local forwarding `-L` | Local loopback | Map port `15432` to `127.0.0.1:5432` as seen by the SSH server. Local PostgreSQL clients connect to `127.0.0.1:15432`. |
| Remote forwarding `-R` | Requests loopback on the SSH server | A program on the server can reach a service on your computer’s loopback interface. Only connections originating from server loopback are accepted. Server policy controls the actual binding. |
| Dynamic proxy `-D` | Local loopback | SOCKS5 clients can use TCP CONNECT with remote DNS resolution. UDP, BIND and proxy authentication are unsupported. Other local users can use the port. |

- **Connection path.** Add up to five saved SSH profiles in order as jump hosts. Test the route and verify each new host fingerprint. A changed fingerprint blocks connection. A remote forwarding test checks SSH and the local target. The server validates bind permissions at startup. A dynamic proxy test checks SSH only.
- **Controls and metrics.** Select multiple rules to start or stop them together. Click a rule name for the network topology, traffic totals, and current transfer rates. Stop or restart closes active streams. Stop before editing or deleting. Removing an SSH profile also removes rules that use it as a server or jump host.
- **Automation and alerts.** Enable start with app and automatic reconnection independently per rule. Both default to off. Retry delays are 1, 2, 4, 8, 16, and 30 seconds. A manual stop cancels retries. Alerts appear in the app and, where permitted, as background desktop notifications. You can turn alerts off per rule.
- **Quick connect.** A running local forward can prefill database, Redis or Elasticsearch settings, or create an unsent GET request in the API client. Use a fixed port for long-lived links because automatically assigned ports can change.
- **Moving rules.** Rules are stored in local SQLite. JSON exports contain addresses, ports and SSH profile references. Credentials and runtime state are excluded. Imports match profiles by ID or unique name and append up to 500 stopped rules with startup disabled.
- **AI diagnosis.** When requested, the selected model receives the mode, state, error category, hop count, automatic port flag, connection and retry information, and indicators of bidirectional traffic. Hostnames, addresses, credentials, raw errors and payloads are excluded. Suggestions are never executed automatically.

### API requests and variables

Use the environment menu at the top of the API client to define variables such as `base_url` and `token`. Reference them in requests, for example `{{base_url}}/orders`. The client looks up duplicate names in **local → environment → collection → global** order and uses the first match.

Authentication options include Bearer, Basic, API key, and OAuth 2.0 client credentials. Request bodies can contain JSON, form data, files, binary data, or raw text. The script sandbox provides `pm.test` and `pm.expect`. The collection runner executes requests in sequence and summarizes assertions, status codes, and timings.

## Project semantics

Open **SQL editor → Semantics** to maintain definitions for each connection and database. For example, bind “urgent” to a ticket priority field and check for missing tenant parameters, soft-delete filters or composite join keys.

- Review one SQL statement locally without running it. Adopt reusable filters and joins individually, then save.
- Inspect matching tables, terms and rules before generating SQL. Preview the table name, column names and types before requesting an AI dictionary draft. Accepted suggestions fill blank fields only.
- Hover over columns for business definitions. JOIN completion can follow a relationship in either direction or suggest an intermediate table.
- Review schema changes, restore a draft from the last 20 versions or merge compatible definitions from another environment. Large schemas load on demand.
- Use **Lineage** in a saved API response to map a JSON path to a database column. Save the definitions and generate an editable diagram snapshot from **Lineage & APIs**.
- With the local MCP server enabled, call the read-only `db_semantics` tool with a connection ID, an optional database and a question.

The checker covers simple SQL patterns. Enforce tenant isolation and access controls in your application and database. See the [ticket example and limits (Chinese)](docs/semantic-layer-roadmap.md).

## Diagrams

Open **Diagrams** from the left sidebar or search for it in the developer center. Choose **Templates → Microservices** to start with an API gateway, two services, Redis, MySQL, and Kafka.

![Microservices template with the shape palette on the left and editable services and connections on the canvas](docs/screenshots/architecture-en.png)

Click or drag a shape onto the canvas. Drag between ports to connect two shapes. Double-click a shape or a line to edit its label. Drag the background to pan, hold Shift to select an area, and use Ctrl/⌘ with the scroll wheel to zoom. The toolbar includes grouping, alignment, distribution, and automatic layout.

### Explore a database schema

Expand the [sample database](#try-the-sample-database) and select **ER diagram** above the table list. Follow the two solid lines from `orders` to see how the sample query joins customers and products. Solid lines come from foreign keys. Dashed lines with a question mark show possible relationships inferred from `*_id` columns.

![The orders table links user_id to users.id and product_id to products.id](docs/screenshots/orders-er.png)

The editor reads table definitions and indexes. Generate up to 200 tables at once or drag individual tables from larger databases onto the canvas. Open **Resources** to review schema changes before refreshing the diagram.

### Generate diagrams and preview Mermaid

Select **Generate diagram** and paste Docker Compose, SQL DDL, a Java class, or a Java record. Local parsers handle common declarations without executing the input. AI generation, architecture reviews, and documentation use a configured model. Check the request preview for sensitive content before confirming.

Switch to **Mermaid** to generate flowchart source from the canvas on the first visit. The editor then saves the two versions independently. You can convert simple `flowchart` nodes and `-->` edges into a new editable diagram. Other types, including sequence diagrams, support source editing and preview. Offline previews disable interactive links and custom directives.

<details>
<summary>View the microservices template as Mermaid source and preview</summary>

![Mermaid source on the left and a rendered flowchart on the right](docs/screenshots/mermaid-en.png)

</details>

### Save, monitor, and export

- The app saves diagrams to local SQLite. Filter by project, work in split panes, or open a separate window. Press `Ctrl/⌘ + S` to create a snapshot. Each diagram keeps up to 30 snapshots. Save a copy if another window edits the same version.
- Link nodes to saved connections or API requests. You can choose a different connection for each environment. Portable JSON exports omit these bindings and version history.
- Monitoring starts only after confirmation. It checks linked resources every 30 seconds for up to five minutes. Automatic SSH checks use local connection status. Reading Linux metrics requires separate approval. Switching environments or leaving the diagram stops polling.

| Format | Import | Export |
|---|---|---|
| Workbench JSON | New editable document | Canvas and Mermaid source |
| Mermaid (.mmd) | Source and preview | Source |
| PNG, SVG, PDF | — | Current diagram, rasterized PDF |
| draw.io | Basic first-page nodes and edges | Single-page XML |
| Visio VSDX (experimental) | Basic shapes, text and connectors from the first numbered page | Single-page shapes and connectors |

Files are limited to 8 MiB on import. Each drawing supports up to 600 nodes, 1,600 edges and 4 MiB of stored content. Keep the original file. Complex groups, masters, custom shapes and styling may be lost. Legacy binary VSD is unsupported.

## Personal developer center

Open the wrench icon or press `Mod+Shift+U`. Background activation is optional under Settings → Shortcuts. Press Shift twice to search. Prefix queries with `@` for connections, `#` for tables, `:` for columns, `/` for API requests, `$` for Redis, `◉` for Kafka, `!` for tools, `~` for snippets or `>` for commands. Suggestions use local and previously browsed resources.

Select a group in the sidebar to resume its last view. Use the page header to switch views in the same tab. Search for individual tools such as “Scenarios” or “Batch SSH” to open them directly.

| Group | Views |
| --- | --- |
| Toolbox | Converters and Compare |
| Snippets & notes | One searchable library with filters for all entries, snippets or notes |
| API debugging | Mock server, HTTP proxy, Scenarios and OpenAPI |
| Data diagnostics | Redis tools and ES logs |
| Message queues | RabbitMQ and RocketMQ |
| Server tools | Live logs, Monitoring and Batch SSH |
| Containers & processes | Docker and Local services |
| Task center | Tasks and Schedules |

Use **Settings → AI** to assign models to modules and set token and cost budgets. **Settings → Data & backup** contains local snapshots, manual import and export, and app updates. Searching for “AI routing” or “Recovery” still opens the corresponding settings.

- **Projects** group connections, collections, variables, AI draft context, layout and API environment mappings. Switch scope in the status bar. Open tabs retain their targets. Resource filters do not grant or restrict access. Drag tabs to reorder, mark them with colors, pin, split across modules or reopen with `Mod+Shift+T`.
- **Toolbox** accepts selected text with `Mod+Shift+J` or a grid cell with Alt + double-click. It supports precision-preserving JSON formatting, tree and table views, path copying, JSONPath selection, nested strings, Java and TypeScript drafts, encodings, time, Cron, regex, QR codes and text diffs. JWT decoding does not verify signatures. DNS uses the network. Review sensitive content before exporting or sending an AI draft.
- **Snippets and notes** support tags, favorites, revisions and plain-text JSON exports. Use `{{name}}`, `{{uuid}}` and `{{now}}` in templates. Insert drafts or copy shell commands to the clipboard. Ordinary AI chat supports per-module model routing and estimated monthly costs based on configured prices.
- **HTTP** can generate mock rules from a collection. Try the default rule at `http://127.0.0.1:9081/ping` after starting the server. The local proxy forwards unmatched HTTP requests, including Authorization, to one configured target. Both servers bind to loopback. Scenarios run sequentially, extract values with `"extract":{"id":"$.data.id"}` for later `{{id}}` references and stop on a failed status check or assertion. Search the OpenAPI view, open a request or export documentation.
- **Operations** include SFTP tailing of up to eight paths, manual Linux sampling, individually approved batch SSH commands, Elasticsearch logs by `@timestamp`, Redis prefix browsing, optimistic string updates, batch TTL, Stream group inspection and creation. String copies reject production targets and existing keys. Docker requires a local or remote CLI. Git is read-only.
- **Tasks and recovery** show local services, transfer progress, port forwarding and SQL schedules. Five-field Cron schedules run while the app is open. Schedule backups, local port checks or update checks. The last ten encrypted snapshots in the user data `snapshots` directory require the original local keys and include credentials. Recovery inserts missing IDs and replaces settings and the personal library while retaining trusted host records. Packaged builds support a trusted HTTPS generic update feed via `WORKBENCH_UPDATE_URL`. Publish platform metadata and installers separately. Installing requires confirmation.

### Link services and databases from Nacos

1. Open **Connections → Nacos** and save a profile with its environment and API version (v1 or v3 Admin). Include the context path, for example `http://127.0.0.1:8848/nacos`. Connect directly or through a saved SSH host. Enter an Authorization header value or `accessToken=…` and replace expired tokens manually.
2. Filter by namespace, group and Data ID. Select configurations and choose **Scan selected**. Alternatively, paste YAML, JSON, Properties or a JDBC URL into **Service links**. Discovery covers MySQL, PostgreSQL, standalone Redis and basic Kafka and Elasticsearch configurations. Check the service, account, environment, TLS and route in the preview.
3. MySQL services sharing an environment, host, port, user and TLS settings reuse a direct connection. Two services using the `auth` and `system` databases produce one connection and two links. Select SSH tunnels explicitly. Imports only change local records. Enter new passwords separately. Use the database tree badge to trace a source, or open **Service links** to create a diagram, draft an AI diagnosis or remove a link.
4. Configuration values are masked by default. Read a configuration to edit it, compare changes or load a historical version as a draft. Publishing requires confirmation of the Data ID and target, followed by a fresh read to check for conflicting edits. Rescan after changes and remove obsolete links manually.

![Nacos import preview showing two services and two databases sharing one new MySQL connection](docs/screenshots/service-import-en.png)

### Remote Nginx

Right-click an SSH server and select **Nginx**. Inspect build flags, configuration files, routes, upstreams and the last 100 log lines. Saving uses SSH and SFTP to back up and stage a regular file in its original directory, then checks the contents before replacement. Reload a backup into a draft to restore it. **Validate & reload** runs `nginx -t` before requesting a reload. Commands use the current SSH account. For symbolic links, open the target file.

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

The developer center includes read-only RabbitMQ Management and RocketMQ Dashboard HTTP views. Available endpoints depend on deployment and permissions. Kafka can open an untruncated body as a new draft. Review the key, headers, partition and destination before sending. Saving sent bodies to encrypted history is opt-in. Lag charts use samples collected during the current session. See the [messaging roadmap](docs/messaging-roadmap.md) in Chinese.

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
| `Mod+Enter` / `Mod+Shift+Enter` | Run selection or current statement / run all |
| `Mod+click` or `F12` / `Alt+F12` | Go to definition / peek at schema |
| `Alt+←` | Return from a definition to the SQL editor |
| `Mod+Alt+L` | Format selection or entire script |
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

Click the sparkle icon at the bottom of the left sidebar or press `Mod+Shift+A` to open the conversation panel. You can also open it from Home or global search. Once you enter text, a `{}` button appears next to **Skills**. It opens the draft in the JSON tool without sending it to a model.

![AI input with the JSON tool button next to Templates and Skills](docs/screenshots/composer-en.png)

For a single task, use the action in the editor, such as **Optimize** in SQL, **Generate command** in Redis, or **Generate request** in the API client. Review the changes, copy the result, or regenerate it. Applying the suggestion updates the draft. Running the query or sending the request is a separate step.

The example below uses a simulated model response. It replaces a month filter with a date range. Select a statement before choosing **Optimize** to limit the change to that selection.

![SQL review showing the original date filter in red and the proposed range in green, with Copy, Regenerate, and Apply changes actions](docs/screenshots/sql-review-en.png)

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
| `npm run dist` | Local test package for the current platform |
| `npm run dist:win` | Windows NSIS installer |
| `npm run dist:mac` | Ad-hoc signed macOS app, DMG and ZIP in `release/local/` |
| `npm run release:mac` | Developer ID signing, notarization and ticket verification |
| `npm run release:win` | Authenticode signing, timestamp and publisher checks |
| `npm run dist:linux` | Linux AppImage |

### Distribution

Run the release command on the target operating system. Distribute files from `release/signed/` only after a successful run. Use the system keychain, certificate store or process environment for credentials. Keep private keys, passwords and certificate files out of Git.

- **macOS** requires a [Developer ID Application certificate](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) with its private key in Keychain and `APPLE_TEAM_ID`. Run `xcrun notarytool store-credentials workbench` and set `APPLE_KEYCHAIN_PROFILE=workbench`, or set `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` for App Store Connect. The build submits the app and DMG to Apple for [notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). The ZIP includes the stapled app.
- **Windows** selects a code signing certificate from the system store using `WIN_CSC_SUBJECT_NAME`. If your provider supports PFX files, set `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` instead. The build verifies the app and NSIS installer signatures, timestamps and matching signer. New downloads may still trigger [SmartScreen reputation warnings](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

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

For a local build, run `npm run dist:mac`, quit the old version and open the new app in `release/local/mac-arm64/` or `release/local/mac/` on Intel. The build runs `codesign --verify --deep --strict`. For downloaded software, check the source and obtain a signed and notarized copy.

## Project documents and license

[Changelog](CHANGELOG.md) (Chinese) · [Messaging roadmap](docs/messaging-roadmap.md) (Chinese) · [MIT license](LICENSE)
