# Security model

`xampp-mcp` gives an AI agent administrative access to a local MySQL instance and
to the XAMPP PHP runtime. This document states what the server guarantees, what
it does not, and how to report a problem.

## Threat model

The server runs as a local `stdio` child process of the MCP client, with the
privileges of the user who launched it. It has no network listener and no
authentication of its own: **anything that can talk to its stdin can use every
tool.** The boundary being defended is therefore the one between the *agent's
tool calls* and the *host machine* — not between users.

Two properties matter most:

1. A tool must not do more than its name and annotations claim.
2. A value supplied by the agent must not change the *structure* of a SQL
   statement or reach a file outside its allowed root.

## Guarantees

### SQL

- `query_readonly` accepts exactly one statement. Multi-statement input is
  rejected, because the MySQL CLI executes every statement it reads from stdin —
  a prefix check alone guarantees nothing.
- `query_readonly` rejects `INTO OUTFILE` / `INTO DUMPFILE` (which write files as
  the MySQL service account) and rejects `EXPLAIN ANALYZE` over anything but
  `SELECT` (it executes the statement it analyzes).
- Identifiers are validated against `^[A-Za-z_][A-Za-z0-9_]*$` and quoted with
  backticks; embedded backticks are doubled.
- String literals escape backslash *and* single quote. MySQL honors backslash
  escapes unless `NO_BACKSLASH_ESCAPES` is set, so escaping only the quote lets a
  trailing backslash swallow the closing quote.
- `grant_manage` validates every privilege against an allowlist of MySQL static
  privileges instead of interpolating the string into a `GRANT`.

`query_execute` deliberately accepts arbitrary SQL — that is its purpose. It is
annotated `destructiveHint: true` and requires `confirmed: true`.

### Credentials

- Passwords are never passed on the command line. `--password=` in `argv` is
  readable by any local process (`tasklist`, Process Explorer, WMI). Instead the
  password is written to a short-lived MySQL option file in the per-user temp
  directory, passed via `--defaults-extra-file`, and deleted in a `finally`.
- Values containing a newline or NUL are rejected: MySQL option files are parsed
  line by line, so a newline would inject a new directive regardless of quoting.

**Limitation:** the option file is protected by the ACL of the per-user temp
directory. It is created with mode `0600`, but Windows largely ignores POSIX
modes — another process running as the same user can read it during the call.

### Filesystem

- Every tool-supplied path (`db_export.outputPath`, `db_import.inputPath`,
  `diagram_render.outputPath`) is resolved and asserted to stay inside
  `XAMPP_MCP_DATA_DIR` (default: the server's working directory).
- `php_cli_run` only executes scripts inside `XAMPP_PHP_SCRIPTS_DIR` (default:
  `<XAMPP_DIR>\htdocs`). The path is re-checked after symlink resolution, and the
  file must end in `.php`.
- Subprocesses are spawned without a shell and without any `.bat` wrapper, so
  arguments never pass through `cmd.exe` parsing.

### Network

- The only outbound network call in the server is `diagram_render`'s upload to
  the Kroki renderer, and it is **disabled by default**. Enable it with
  `XAMPP_MCP_REMOTE_RENDER=1` only if you accept that your real table and column
  names leave the machine. `diagram_er` never touches the network.

### Confirmation

Write-capable tools are gated on confirmation, and the gate lives in one place
(`app.ts`) rather than being re-implemented per tool.

Where the client supports elicitation the user is asked directly and a decline
leaves nothing changed. Where it does not, the tool refuses and tells the caller
to pass `confirmed: true` — the pre-2.0.0 behavior. The capability is checked
before asking, because returning an unanswerable input request is a typed
protocol error rather than a graceful degradation.

`confirmed` is deliberately **not** a required argument: while it was, an agent
always supplied it and the prompt could never reach a human. The handlers still
call `requireConfirmation` themselves, so the guarantee does not rest on the
central gate alone.

### Annotations

Tool annotations feed the client's confirmation UI, so an inaccurate one
actively degrades the user's safety. `php_cli_run` is annotated
`destructiveHint: true, openWorldHint: true` because running arbitrary PHP can
delete data and open sockets. The test suite asserts that no write-capable tool
claims `readOnlyHint`.

## Non-guarantees

- **`php_cli_run` is still arbitrary code execution** within its root. Point
  `XAMPP_PHP_SCRIPTS_DIR` at a directory you control, or remove the tool.
- **`query_execute` is still arbitrary SQL.** Confirmation is the only gate.
- The server does not sandbox MySQL itself. A user with `FILE` privileges can
  read and write files through MySQL regardless of what this server allows.
- Connecting as `root` with no password — the XAMPP default — means every tool
  runs with full MySQL privileges. Create a scoped user for day-to-day work.

## Hardening checklist

1. Set `XAMPP_MCP_DATA_DIR` to the project directory, not a parent of it.
2. Set `MYSQL_USER` to a scoped account instead of `root`.
3. Point `XAMPP_PHP_SCRIPTS_DIR` at a dedicated scripts folder, or drop
   `php_cli_run` from the registry if you do not need it.
4. Leave `XAMPP_MCP_REMOTE_RENDER` unset unless you need SVG output.

## Reporting

Report suspected vulnerabilities through
[GitHub issues](https://github.com/dony-aep/xampp-mcp/issues). This is a local
development tool, not a networked service, so there is no private disclosure
process.
