# Changelog

**English** | [Español](CHANGELOG.es.md)

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog,
and this project adheres to Semantic Versioning.

## [Unreleased]

## [2.0.0] - 2026-08-08

Major release: adopts MCP protocol revision `2026-07-28` and closes a set of
security defects. See [SECURITY.md](SECURITY.md) for the resulting model.

### Security
- Fixed `query_readonly` accepting multi-statement input. It validated only the
  leading keyword, so `SELECT 1; DROP DATABASE x;` passed while the tool was
  annotated `readOnlyHint: true` — which lets a client auto-approve it.
- Fixed SQL injection in `grant_manage.privileges`, which was interpolated into
  the `GRANT` statement without validation, allowing privilege escalation to
  `*.*`. Privileges are now checked against an allowlist.
- Fixed `escapeSqlLiteral` not escaping backslashes. `user_create.userPassword`
  was the one value reaching it without a regex allowlist, so a password ending
  in `\` escaped the closing quote and broke out of the literal.
- Fixed passwords being passed as `--password=` in `argv`, where any local
  process could read them. Credentials now go through a short-lived
  `--defaults-extra-file` option file; newline and NUL values are rejected.
- Fixed `query_readonly` accepting `INTO OUTFILE`/`INTO DUMPFILE` and
  `EXPLAIN ANALYZE` over writing statements.
- Fixed `php_cli_run` executing any `.php` file on disk while declaring
  `destructiveHint: false, openWorldHint: false`. It is now confined to
  `XAMPP_PHP_SCRIPTS_DIR` and annotated honestly.
- Fixed unrestricted file paths in `db_export`, `db_import` and
  `diagram_render`, which could read or overwrite anywhere on disk. All paths
  are now confined to `XAMPP_MCP_DATA_DIR`.
- Changed `diagram_render` to require `XAMPP_MCP_REMOTE_RENDER=1` before
  uploading diagram source — including real table and column names — to the
  remote Kroki service. Previously on by default.
- Fixed `db_export` declaring `destructiveHint: false` while overwriting files.
- Fixed `db_import` silently writing to the wrong database. A dump taken with
  `includeCreateDatabase: true` carries `USE <source>`, so importing it "into"
  another database redirected every statement back to the source — and
  mysqldump's `DROP TABLE IF EXISTS` meant restoring a backup into a scratch
  copy overwrote the original instead, while the tool reported success. Such a
  dump is now rejected with instructions to re-export portable.

### Added
- Added multi-round-trip (MRTR) confirmation: instead of failing with "set
  confirmed: true" and hoping the agent retries, the server now asks the user
  through the client and continues when they accept. `MYSQL_UNREACHABLE` becomes
  a "start MySQL, then confirm" prompt for every database tool at once.
  Clients that do not support elicitation keep the previous error verbatim, and
  passing `confirmed: true` still short-circuits the prompt.
- Added `grants_inspect`: read-only audit of MySQL accounts and their
  privileges, closing the loop left open by `user_create` and `grant_manage`.
- Added `outputSchema` to all 13 tools, so `structuredContent` is declared and
  client-validatable as the 2026-07-28 revision expects.
- Added `server/discover` support and cache hints (`ttlMs`, `cacheScope`) on
  `tools/list`.
- Added a test suite (`npm test`, `node:test`, no new dependencies) covering the
  security fixes, the tool-registry contract and server identity.
- Added `SECURITY.md`.
- Added Spanish counterparts for the README and the changelog (`README.es.md`,
  `CHANGELOG.es.md`), with English as the primary language. `README.es.md` ships
  in the package alongside `README.md`.

### Changed
- **Breaking:** migrated from `@modelcontextprotocol/sdk` v1 to
  `@modelcontextprotocol/server` v2. The server now speaks both the legacy
  `initialize` era and `2026-07-28`; existing clients keep working unchanged.
- **Breaking:** merged `preflight_check` into `stack_status`, which now also
  reports port state via optional `apachePort`/`mysqlPort`.
- **Breaking:** `php_cli_run.args` is now a string array instead of a
  space-separated string, so arguments containing spaces work.
- Fixed port detection, which matched the port anywhere in `netstat` output and
  so reported the *remote* port of an outbound connection as in use.
- Reduced `db_inspect` and `stack_status` to a single pass over their inputs.
- Changed `diagram_er` to `openWorldHint: false`; it never leaves the machine.
- Fixed `db_export` failing with a raw `ENOENT` when the output directory did
  not exist; it now creates it, matching `diagram_render`.
- Fixed `grants_inspect` reporting the MySQL CLI's "Grants for user@host" header
  row as if it were a grant.
- Fixed result parsing that split the MySQL CLI's tabular output on tabs, which
  silently misaligned columns whenever a value contained a tab or a newline, and
  could not tell `NULL` from an empty string. `db_inspect`, `diagram_er` and
  `grants_inspect` now ask the server for `JSON_OBJECT(...)` and parse real JSON.
  (`--raw` is required for this: without it the CLI escapes backslashes on the
  way out and corrupts JSON's own escape sequences.)
- Changed `db_inspect` to return genuinely structured output — `tableCount`,
  `totalSizeMb`, `estimatedRows` and a typed `tables` array — instead of three
  blobs of raw CLI text.
- **Breaking:** `confirmed` is no longer a required argument on the tools that
  accept it. While it was required, an agent always supplied it and the
  confirmation prompt could never reach the user. It is still honored, and the
  handlers still refuse to act without it.
- **Breaking:** raised the minimum Node version from 20 to 22. Node 20 reached
  end-of-life on 2026-03-24, and `npm test` could not run there at all: the test
  script passes a glob to `node --test`, which Node 20 does not expand. That also
  blocked `prepublishOnly`, so a release could not have been cut from Node 20.

### Removed
- **Breaking:** removed `preflight_check` (folded into `stack_status`).
- **Breaking:** removed `XAMPP_DEFAULT_MODE`. It was documented as a
  configuration option but its only consumer was dead code, so it never had any
  effect.
- Removed dead code: `runDetachedCommand`, `quoteForCmd`, `getEnum`, `getMode`,
  `ensurePathExists`, `runMysqlStatement`, and the unexecuted `.bat` paths.

## [1.1.2] - 2026-02-19

### Fixed
- Fixed MCP server metadata version in `src/server.ts` to match the published package version.
- Fixed documentation to clarify that Mermaid preview via `renderMermaidDiagram` is specific to VS Code chat (introduced in VS Code 1.109).
- Fixed diagram tooling docs with fallback guidance for MCP clients that do not expose `renderMermaidDiagram`.

## [1.1.1] - 2026-02-19

### Fixed
- Fixed installation guidance by prioritizing global (`npm install -g xampp-mcp`) and local (`npm i xampp-mcp`) npm flows.
- Fixed VS Code MCP setup examples to clearly separate global command usage from local project execution.
- Fixed documentation ambiguity that could make `npx` behavior look like a runtime failure when the MCP server is waiting on stdio.

## [1.1.0] - 2026-02-19

### Added
- Added `diagram_er` tool to generate Mermaid ER diagrams from the real MySQL schema.
- Added `diagram_render` tool to validate Mermaid and render SVG output.
- Added preview-first diagram flow metadata (`previewRequest`) for VS Code chat rendering.
- Added SVG export defaults under `diagrams/<database>.svg` with optional `outputPath` override.
- Added Mermaid database hint support (`%% database: <db>`) to infer file naming when only `code` is provided.
- Added repository-level Copilot instructions for diagram flow orchestration.
- Added this `CHANGELOG.md` file.

### Changed
- Changed diagram UX to preview-first (`renderMermaidDiagram`) and SVG as optional follow-up.
- Changed `diagram_er` to provide minimal `renderRequest.args` (`code`) for strict client compatibility.
- Changed SVG follow-up prompt guidance to use the active conversation language.
- Updated documentation in `README.md` and `docs/tools.md` for the current diagram workflow and SVG persistence behavior.

### Removed
- Removed `table_create` tool because `query_execute` already covers `CREATE TABLE` workflows.

### Fixed
- Fixed Mermaid ER type normalization issues that could break visual rendering.
- Fixed cross-client behavior where strict schema validation rejected optional render properties.
- Fixed fallback naming so generated SVG files avoid generic `diagram.svg` when database context is available.

## [1.0.0] - 2026-02-15

### Added
- Initial MCP server release for XAMPP/MySQL administration on Windows via stdio transport.
- Core toolset for diagnostics, SQL execution, database lifecycle, import/export, users/grants, and PHP CLI execution.

### Changed
- Release packaging and metadata finalized for npm distribution.

---

[Unreleased]: https://github.com/dony-aep/xampp-mcp/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/dony-aep/xampp-mcp/compare/v1.1.2...v2.0.0
[1.1.2]: https://github.com/dony-aep/xampp-mcp/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/dony-aep/xampp-mcp/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/dony-aep/xampp-mcp/releases/tag/v1.1.0
[1.0.0]: https://github.com/dony-aep/xampp-mcp/releases/tag/v1.0.0
