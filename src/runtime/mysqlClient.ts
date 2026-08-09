import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { type AppEnvironment } from "../config/env.js";
import { assertDumpTargetsDatabase } from "../security/policy.js";
import { runCommand, type CommandExecutionResult } from "./commandRunner.js";
import { ToolExecutionError } from "./errors.js";

const MYSQL_CHARACTER_SET = "utf8mb4";
const MYSQL_COLLATION = "utf8mb4_unicode_ci";

export interface MysqlConnectionOptions {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
}

export interface MysqlExecutionOptions extends MysqlConnectionOptions {
  sql: string;
  timeoutMs?: number;
}

export interface MysqlDumpOptions extends MysqlConnectionOptions {
  database: string;
  outputPath: string;
  includeCreateDatabase?: boolean;
  addDropTable?: boolean;
  timeoutMs?: number;
}

export interface MysqlImportOptions extends MysqlConnectionOptions {
  database: string;
  inputPath: string;
  timeoutMs?: number;
}

type ResolvedConnection = Required<Omit<MysqlConnectionOptions, "database">>;

function isMysqlUnavailable(detail: string): boolean {
  const normalized = detail.toLowerCase();

  return (
    normalized.includes("can't connect to mysql server") ||
    normalized.includes("cannot connect to mysql server") ||
    normalized.includes("connection refused") ||
    normalized.includes("actively refused") ||
    normalized.includes("error 2002") ||
    normalized.includes("errno 2002")
  );
}

function resolveConnection(environment: AppEnvironment, options: MysqlConnectionOptions): ResolvedConnection {
  return {
    host: options.host ?? environment.mysqlDefaultHost,
    port: options.port ?? environment.mysqlDefaultPort,
    user: options.user ?? environment.mysqlDefaultUser,
    password: options.password ?? environment.mysqlDefaultPassword ?? "",
  };
}

/**
 * MySQL option files accept double-quoted values with backslash escapes, so the
 * password is escaped rather than interpolated raw.
 *
 * Option files are parsed line by line, so a newline inside the value would
 * start a new directive no matter how the value is quoted. Such a value is
 * rejected rather than escaped.
 */
export function escapeOptionFileValue(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new ToolExecutionError(
      "Password must not contain newline or NUL characters; they cannot be represented safely in a MySQL option file.",
      "INVALID_CREDENTIAL",
    );
  }

  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}

/**
 * Runs `action` with the connection arguments for the MySQL CLI tools.
 *
 * The password is never passed on the command line: `--password=...` in argv is
 * readable by any local process (tasklist, Process Explorer, WMI). Instead it is
 * written to a short-lived option file in the per-user temp directory and passed
 * via `--defaults-extra-file`, which MySQL requires to be the first argument.
 */
async function withConnectionArgs<T>(
  connection: ResolvedConnection,
  action: (args: string[]) => Promise<T>,
): Promise<T> {
  const connectionArgs = [
    "--protocol=tcp",
    `--default-character-set=${MYSQL_CHARACTER_SET}`,
    "--host",
    connection.host,
    "--port",
    String(connection.port),
    "--user",
    connection.user,
  ];

  if (connection.password.length === 0) {
    return await action(connectionArgs);
  }

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "xampp-mcp-"));
  const optionFile = path.join(directory, "client.cnf");

  try {
    await fs.writeFile(optionFile, `[client]\npassword=${escapeOptionFileValue(connection.password)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });

    return await action([`--defaults-extra-file=${optionFile}`, ...connectionArgs]);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

function assertSuccess(result: CommandExecutionResult, context: string, connection: ResolvedConnection): void {
  if (result.timedOut) {
    throw new ToolExecutionError(`${context} timed out after ${result.durationMs}ms`, "COMMAND_TIMEOUT");
  }

  if (result.exitCode !== 0) {
    const detail = result.stderr.length > 0 ? result.stderr : result.stdout;

    if (isMysqlUnavailable(detail)) {
      throw new ToolExecutionError(
        `MySQL is not reachable at ${connection.host}:${connection.port}. Ask the user to open XAMPP Control Panel, start MySQL, and confirm when done before retrying this operation. Do not run mysql_start.bat automatically.`,
        "MYSQL_UNREACHABLE",
      );
    }

    throw new ToolExecutionError(`${context} failed (${result.exitCode ?? "unknown"}): ${detail}`, "COMMAND_FAILED");
  }
}

export async function executeMysqlSql(
  environment: AppEnvironment,
  options: MysqlExecutionOptions,
): Promise<CommandExecutionResult> {
  const connection = resolveConnection(environment, options);

  const result = await withConnectionArgs(connection, async (connectionArgs) => {
    const args = [...connectionArgs];

    if (options.database) {
      args.push(options.database);
    }

    const sessionHeader = `SET NAMES ${MYSQL_CHARACTER_SET} COLLATE ${MYSQL_COLLATION};`;
    const sqlStatement = options.sql.endsWith(";") ? options.sql : `${options.sql};`;

    return await runCommand({
      command: environment.paths.mysqlExe,
      args,
      stdin: `${sessionHeader}\n${sqlStatement}\n`,
      timeoutMs: options.timeoutMs ?? 30_000,
    });
  });

  assertSuccess(result, "MySQL query", connection);
  return result;
}

export async function exportDatabase(
  environment: AppEnvironment,
  options: MysqlDumpOptions,
): Promise<CommandExecutionResult> {
  const connection = resolveConnection(environment, options);

  const result = await withConnectionArgs(connection, async (connectionArgs) => {
    const args = [...connectionArgs];

    if (options.includeCreateDatabase) {
      args.push("--databases");
    }

    if (options.addDropTable) {
      args.push("--add-drop-table");
    }

    args.push(options.database);

    return await runCommand({
      command: environment.paths.mysqldumpExe,
      args,
      timeoutMs: options.timeoutMs ?? 120_000,
    });
  });

  assertSuccess(result, "MySQL export", connection);

  // The destination is already confined to the data root; create it so an
  // export into a not-yet-existing subdirectory does not fail with a raw ENOENT.
  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.writeFile(options.outputPath, `${result.stdout}\n`, "utf8");

  return result;
}

export async function importDatabase(
  environment: AppEnvironment,
  options: MysqlImportOptions,
): Promise<CommandExecutionResult> {
  const sql = await fs.readFile(options.inputPath, "utf8");

  assertDumpTargetsDatabase(sql, options.database);

  return await executeMysqlSql(environment, {
    host: options.host,
    port: options.port,
    user: options.user,
    password: options.password,
    database: options.database,
    sql,
    timeoutMs: options.timeoutMs ?? 180_000,
  });
}
