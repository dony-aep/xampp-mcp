import path from "node:path";

import { ToolExecutionError } from "../runtime/errors.js";

const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const USERNAME_PATTERN = /^[A-Za-z0-9._$-]+$/;
const HOST_PATTERN = /^[A-Za-z0-9.%_-]+$/;

const READ_ONLY_PREFIX_PATTERN = /^(SELECT|SHOW|DESCRIBE|EXPLAIN)\b/;
const FILE_WRITE_PATTERN = /\bINTO\s+(OUTFILE|DUMPFILE)\b/;
const EXPLAIN_ANALYZE_PATTERN = /^EXPLAIN\s+ANALYZE\b/;
const EXPLAIN_ANALYZE_READONLY_PATTERN = /^EXPLAIN\s+ANALYZE\s+SELECT\b/;

/**
 * MySQL static privileges accepted by `grant_manage`. Anything outside this set
 * is rejected instead of being interpolated into a GRANT statement.
 */
const MYSQL_PRIVILEGES = new Set([
  "ALL PRIVILEGES",
  "ALTER",
  "ALTER ROUTINE",
  "CREATE",
  "CREATE ROLE",
  "CREATE ROUTINE",
  "CREATE TABLESPACE",
  "CREATE TEMPORARY TABLES",
  "CREATE USER",
  "CREATE VIEW",
  "DELETE",
  "DROP",
  "DROP ROLE",
  "EVENT",
  "EXECUTE",
  "FILE",
  "GRANT OPTION",
  "INDEX",
  "INSERT",
  "LOCK TABLES",
  "PROCESS",
  "REFERENCES",
  "RELOAD",
  "REPLICATION CLIENT",
  "REPLICATION SLAVE",
  "SELECT",
  "SHOW DATABASES",
  "SHOW VIEW",
  "SHUTDOWN",
  "SUPER",
  "TRIGGER",
  "UPDATE",
  "USAGE",
]);

function buildIdentifierErrorMessage(value: string, fieldName: string): string {
  const base = `Invalid ${fieldName}. Use snake_case with letters, numbers and underscore only; it must start with a letter or underscore.`;

  if (!value.includes("-")) {
    return base;
  }

  const suggested = value.replace(/-/g, "_");
  return `${base} Hyphen (-) is not allowed by policy. Suggested ${fieldName}: "${suggested}".`;
}

/**
 * Replaces every string literal, quoted identifier and comment with a single
 * space so the remaining text contains only SQL code. Statement separators and
 * keywords can then be inspected without being fooled by a `;` or a keyword
 * that merely appears inside quotes or a comment.
 */
export function stripLiteralsAndComments(sql: string, options?: { keepQuotedIdentifiers?: boolean }): string {
  const keepQuotedIdentifiers = options?.keepQuotedIdentifiers === true;
  let out = "";
  let index = 0;

  while (index < sql.length) {
    const char = sql[index]!;
    const next = sql[index + 1];

    const isLineComment =
      char === "#" || (char === "-" && next === "-" && (sql[index + 2] === undefined || /\s/.test(sql[index + 2]!)));

    if (isLineComment) {
      while (index < sql.length && sql[index] !== "\n") {
        index += 1;
      }

      out += " ";
      continue;
    }

    if (char === "/" && next === "*") {
      index += 2;
      while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) {
        index += 1;
      }

      index += 2;
      out += " ";
      continue;
    }

    if (char === "'" || char === "\"" || char === "`") {
      const quote = char;
      const honorsBackslash = quote !== "`";
      const start = index;
      index += 1;

      while (index < sql.length) {
        const inner = sql[index]!;

        if (honorsBackslash && inner === "\\") {
          index += 2;
          continue;
        }

        if (inner === quote) {
          if (sql[index + 1] === quote) {
            index += 2;
            continue;
          }

          index += 1;
          break;
        }

        index += 1;
      }

      out += keepQuotedIdentifiers && quote === "`" ? sql.slice(start, index) : " ";
      continue;
    }

    out += char;
    index += 1;
  }

  return out;
}

const USE_PATTERN = /\bUSE\s+`?([A-Za-z0-9_$]+)`?/gi;
const CREATE_DATABASE_PATTERN = /\bCREATE\s+DATABASE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_$]+)`?/gi;

/**
 * Databases a dump switches to on its own, via `USE` or `CREATE DATABASE`.
 * Comments are stripped first so mysqldump's `/*!32312 IF NOT EXISTS*` + `/` guards
 * do not hide them.
 */
export function extractDumpDatabases(sql: string): string[] {
  const code = stripLiteralsAndComments(sql, { keepQuotedIdentifiers: true });
  const names = new Set<string>();

  for (const match of code.matchAll(USE_PATTERN)) {
    if (match[1]) {
      names.add(match[1]);
    }
  }

  for (const match of code.matchAll(CREATE_DATABASE_PATTERN)) {
    if (match[1]) {
      names.add(match[1]);
    }
  }

  return [...names];
}

/**
 * Refuses a dump that redirects itself to a different database than the import
 * target. A dump taken with `includeCreateDatabase` carries `USE <source>`, so
 * importing it "into" another database silently writes to the source instead —
 * and mysqldump's `DROP TABLE IF EXISTS` means that overwrites it.
 */
export function assertDumpTargetsDatabase(sql: string, database: string): void {
  const foreign = extractDumpDatabases(sql).filter((name) => name.toLowerCase() !== database.toLowerCase());

  if (foreign.length === 0) {
    return;
  }

  throw new ToolExecutionError(
    `This dump switches to ${foreign.map((name) => `"${name}"`).join(", ")} with its own USE/CREATE DATABASE statements, so importing it into "${database}" would write to ${foreign.length === 1 ? "that database" : "those databases"} instead — overwriting it. Re-export with "includeCreateDatabase": false to get a portable dump, or import it into ${foreign.map((name) => `"${name}"`).join(" / ")}.`,
    "DUMP_TARGET_MISMATCH",
  );
}

function toInspectableSql(sql: string): string {
  return stripLiteralsAndComments(sql).replace(/\s+/g, " ").trim().toUpperCase();
}

/**
 * Rejects SQL that carries more than one statement. The MySQL CLI executes
 * every statement it reads from stdin, so a prefix-only check on a multi
 * statement string is not a guarantee of anything.
 */
export function assertSingleStatement(sql: string, context: string): void {
  const code = stripLiteralsAndComments(sql).replace(/;\s*$/, "");

  if (code.includes(";")) {
    throw new ToolExecutionError(
      `${context} accepts a single SQL statement. Remove the extra ";"-separated statements and run them one at a time.`,
      "MULTIPLE_STATEMENTS",
    );
  }
}

/**
 * Enforces that a query is genuinely read-only: one statement, a read-only
 * leading keyword, no `INTO OUTFILE`/`INTO DUMPFILE` (which write files as the
 * MySQL service account) and no `EXPLAIN ANALYZE` over a writing statement
 * (which executes it).
 */
export function assertReadonlyQuery(sql: string): void {
  assertSingleStatement(sql, "query_readonly");

  const code = toInspectableSql(sql);

  if (!READ_ONLY_PREFIX_PATTERN.test(code)) {
    throw new ToolExecutionError(
      "query_readonly only accepts SELECT/SHOW/DESCRIBE/EXPLAIN statements. Use query_execute for writes.",
      "NOT_READ_ONLY",
    );
  }

  if (FILE_WRITE_PATTERN.test(code)) {
    throw new ToolExecutionError(
      "query_readonly rejects INTO OUTFILE / INTO DUMPFILE because they write files on the MySQL host.",
      "NOT_READ_ONLY",
    );
  }

  if (EXPLAIN_ANALYZE_PATTERN.test(code) && !EXPLAIN_ANALYZE_READONLY_PATTERN.test(code)) {
    throw new ToolExecutionError(
      "query_readonly only allows EXPLAIN ANALYZE over SELECT, because EXPLAIN ANALYZE executes the statement it analyzes.",
      "NOT_READ_ONLY",
    );
  }
}

/**
 * Validates each requested privilege against the MySQL privilege allowlist.
 * The result is interpolated into a GRANT statement, so an unknown token is
 * rejected rather than passed through.
 */
export function normalizePrivileges(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length === 0) {
    throw new ToolExecutionError("privileges cannot be empty", "INVALID_INPUT");
  }

  if (trimmed === "*") {
    return "ALL PRIVILEGES";
  }

  const items = trimmed
    .split(",")
    .map((item) => item.trim().replace(/\s+/g, " ").toUpperCase())
    .filter((item) => item.length > 0)
    .map((item) => (item === "ALL" ? "ALL PRIVILEGES" : item));

  if (items.length === 0) {
    throw new ToolExecutionError("privileges cannot be empty", "INVALID_INPUT");
  }

  for (const item of items) {
    if (!MYSQL_PRIVILEGES.has(item)) {
      throw new ToolExecutionError(
        `Unsupported privilege "${item}". Use "*" for all privileges or a comma-separated list of MySQL privileges (for example: SELECT, INSERT, UPDATE).`,
        "INVALID_PRIVILEGE",
      );
    }
  }

  return items.join(", ");
}

export function requireConfirmation(confirmed: boolean | undefined, action: string): void {
  if (confirmed) {
    return;
  }

  throw new ToolExecutionError(
    `${action} requires explicit confirmation. Set "confirmed": true to proceed.`,
    "CONFIRMATION_REQUIRED",
  );
}

export function assertIdentifier(value: string, fieldName: string): void {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw new ToolExecutionError(buildIdentifierErrorMessage(value, fieldName), "INVALID_IDENTIFIER");
  }
}

export function assertUsername(value: string): void {
  if (!USERNAME_PATTERN.test(value)) {
    throw new ToolExecutionError("Invalid username. Allowed chars: letters, numbers, . _ $ -", "INVALID_USERNAME");
  }
}

export function assertHost(value: string): void {
  if (!HOST_PATTERN.test(value)) {
    throw new ToolExecutionError("Invalid host. Allowed chars: letters, numbers, %, ., _, -", "INVALID_HOST");
  }
}

export function escapeSqlIdentifier(identifier: string): string {
  return `\`${identifier.replace(/`/g, "``")}\``;
}

/**
 * MySQL honors backslash escapes inside string literals unless
 * NO_BACKSLASH_ESCAPES is set, so a lone trailing backslash would otherwise
 * escape the closing quote and let the rest of the value run as SQL.
 */
export function escapeSqlLiteral(value: string): string {
  const escaped = value.replace(/\\/g, "\\\\").replace(/'/g, "''");
  return `'${escaped}'`;
}

/**
 * Resolves a user-supplied path and asserts it stays inside `root`. Every file
 * a tool reads or writes goes through here so a path argument cannot reach
 * arbitrary locations on disk.
 */
export function resolveContainedPath(candidate: string, root: string, fieldName: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, candidate);
  const relative = path.relative(resolvedRoot, resolved);

  const escapesRoot = relative.startsWith("..") || path.isAbsolute(relative);

  if (escapesRoot) {
    throw new ToolExecutionError(
      `${fieldName} must stay inside ${resolvedRoot}. Received a path that resolves outside it: ${resolved}`,
      "PATH_NOT_ALLOWED",
    );
  }

  return resolved;
}
