# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```powershell
npm install
npm run lint     # typechecks src (tsconfig.json) AND tests (tsconfig.test.json)
npm test         # node:test via tsx, no test framework dependency
npm run build    # tsc -> dist/
npm run dev      # tsx src/server.ts (runs the stdio server directly)
```

Run a single test file or a single test:

```powershell
node --import tsx --test tests/security.test.ts
node --import tsx --test --test-name-pattern "read-only" "tests/**/*.test.ts"
```

`npm run lint` uses two tsconfigs on purpose: `tsconfig.json` has `include: ["src/**/*.ts"]` so tests never end up in `dist/` (which is what ships), and `tsconfig.test.json` extends it to typecheck `tests/` as well.

## Architecture

An MCP server exposing XAMPP/MySQL administration over `stdio`. **There is no MySQL driver** — every database operation shells out to the XAMPP CLI binaries (`mysql.exe`, `mysqldump.exe`, `php.exe`) and parses their tab-separated stdout.

Layering, outermost first:

- `src/server.ts` — thin entry. Calls `serveStdio(buildServer, { legacy: "serve" })`.
- `src/app.ts` — `buildServer()` wires one `McpServer` instance. **`serveStdio` calls this factory per connection**, which is what lets one definition serve both protocol eras.
- `src/tools/registry.ts` — the single list of tools. Order is deliberately stable (2026-07-28 asks for deterministic `tools/list` so clients can cache it).
- `src/tools/*.ts` — one file per tool, each a `create<Name>Tool(environment)` returning a `RegisteredTool` (name, description, JSON Schema in/out, annotations, handler).
- `src/security/policy.ts` — all SQL-safety and path-containment logic. Pure and sync, so it is unit-testable.
- `src/runtime/` — `mysqlClient` (CLI invocation), `commandRunner` (spawn), `validators` (arg coercion), `errors`.
- `src/config/env.ts` — env vars to an `AppEnvironment`, including the security roots.

Tools keep **raw JSON Schema** rather than zod; `app.ts` adapts them at the boundary with `fromJsonSchema`. Handlers validate their own arguments through `src/runtime/validators.ts`.

### Protocol era handling

The server speaks both MCP eras. This is easy to break, so:

- `supportedProtocolVersions` in `app.ts` must keep `MODERN_PROTOCOL_VERSION` ("2026-07-28") in the list. The SDK's default `SUPPORTED_PROTOCOL_VERSIONS` contains **2025-era revisions only**, and a 2026 entry is the opt-in that enables `server/discover`. Drop it and the modern era silently disappears.
- A message without an `_meta` envelope claim (`io.modelcontextprotocol/protocolVersion`) is classified as 2025-era and pins the connection to a legacy instance. When testing `server/discover` by hand, send the envelope or you will get `-32601 Method not found` and think the server is broken.
- `resultType`, `ttlMs` and `cacheScope` are emitted by the SDK only on modern connections; their absence in a legacy response is correct, not a bug.
- MCP logging is deprecated as of 2026-07-28 — log to `stderr`, never via `notifications/message`.

### Multi-round-trip (MRTR) confirmation

The confirmation gate lives in `app.ts`, not in the tools, and returns
`inputRequired(...)` so the client asks the user. Three traps, all found the
hard way:

- **Client capabilities are not on `ctx.mcpReq._meta`.** The SDK lifts the
  envelope keys out of it, leaving it empty. Read `ctx.mcpReq.envelope` indexed
  by `CLIENT_CAPABILITIES_META_KEY`; on a 2025-era connection fall back to
  `server.server.getClientCapabilities()`.
- **Check the capability before asking.** Returning `input_required` to a client
  that never declared `elicitation` is a typed `-32021` error, not a graceful
  degradation. The fallback is the old "set confirmed: true" error.
- **A decline must be an error result.** A plain text result fails output-schema
  validation on any tool that declares an `outputSchema` — which is all of them.

`confirmed` must stay optional in the schemas. If it is required, the agent
always supplies it and the prompt never reaches a human; `tests/contract.test.ts`
asserts this.

## Security invariants

`SECURITY.md` is the full model. These are the ones easy to regress:

- **Never validate SQL by prefix alone.** The MySQL CLI executes every statement it reads from stdin, so `query_readonly` must go through `assertSingleStatement`. A prefix check on a multi-statement string guarantees nothing.
- **Never pass a password in `argv`.** `--password=` is readable by any local process. `mysqlClient.withConnectionArgs` writes a temporary option file and passes `--defaults-extra-file`.
- **`escapeSqlLiteral` must escape backslash as well as quote.** MySQL honors backslash escapes unless `NO_BACKSLASH_ESCAPES` is set.
- **Every tool-supplied path goes through `resolveContainedPath`**, confined to `XAMPP_MCP_DATA_DIR` (or `XAMPP_PHP_SCRIPTS_DIR` for `php_cli_run`).
- **Annotations are a security surface.** They drive the client's confirmation UI, so `readOnlyHint`/`destructiveHint`/`openWorldHint` must be accurate. `tests/contract.test.ts` asserts this.
- `diagram_render` is the only outbound network call and is off unless `XAMPP_MCP_REMOTE_RENDER=1`, because it uploads real table and column names to Kroki.

## Product policies

- **Never start Apache or MySQL automatically.** If MySQL is unreachable, tools return `MYSQL_UNREACHABLE` telling the agent to ask the user to start it from XAMPP Control Panel and wait for confirmation. Do not add a tool that runs `mysql_start.bat`.
- Identifiers are `snake_case`; `-` is rejected with a suggested replacement.
- Everything is `utf8mb4`; `SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci` is forced per session. Do not "detect language" to pick an encoding.
- Destructive tools require `confirmed: true`.

### Diagram flow (from `.github/copilot-instructions.md`)

1. `diagram_er` to generate Mermaid from the real schema (stays local).
2. Preview with `renderMermaidDiagram` using `structuredContent.previewRequest.args.markup`. This is a VS Code chat capability (1.109+), not something this server provides — and it is broken in 1.129.1–1.130.x. On failure, fall back to the Mermaid text block instead of retrying.
3. Ask, in the conversation's language, whether the user also wants SVG.
4. Only on yes, `diagram_render` with `structuredContent.renderRequest.args` — kept minimal (`code` only) for clients that validate schemas strictly.

If `diagram_render` reports rendering disabled, explain the env var and why it is off — it is not a failure.

## Gotchas

- **The README and CHANGELOG are bilingual, and nothing enforces it.** English is primary (`README.md`, `CHANGELOG.md`); Spanish counterparts are `README.es.md` and `CHANGELOG.es.md`. Any edit to one must be mirrored in the other in the same commit — no test catches the drift, so a half-translated release just silently ships. `SECURITY.md` is English-only and `docs/tools.md` is Spanish-only; neither has a counterpart yet.
- `src/version.ts` duplicates the version in `package.json`. A test asserts they match; that drift is what caused the 1.1.2 release.
- **Never parse the MySQL CLI's tabular output by splitting on tabs.** It misaligns silently on any value containing a tab or newline, and cannot tell `NULL` from `""`. Where the server controls the SQL, select `JSON_OBJECT(...)` and use `queryJsonRows`, which passes `--raw` — without it the CLI escapes backslashes and corrupts JSON's own escapes. `query_readonly` / `query_execute` still return raw `stdout` because their SQL is arbitrary, and their `outputSchema` says so.
- MariaDB 10.4 (what XAMPP ships) has `JSON_OBJECT` but **not** `JSON_ARRAYAGG`, so aggregate row-by-row (one JSON document per line) rather than building an array server-side.
