import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface AppEnvironment {
  xamppDir: string;
  apacheServiceName: string;
  mysqlServiceName: string;
  mysqlDefaultHost: string;
  mysqlDefaultPort: number;
  mysqlDefaultUser: string;
  mysqlDefaultPassword?: string;
  /** Root every tool-supplied file path is confined to. */
  dataDir: string;
  /** Root `php_cli_run` is allowed to execute scripts from. */
  phpScriptsDir: string;
  /** Whether diagram_render may POST diagram source to the remote renderer. */
  allowRemoteRender: boolean;
  paths: {
    apacheExe: string;
    mysqldExe: string;
    mysqlIni: string;
    mysqlExe: string;
    mysqldumpExe: string;
    phpExe: string;
  };
}

function env(name: string): string | undefined {
  const value = process.env[name];
  if (!value) {
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const startsWithDouble = trimmed.startsWith("\"") && trimmed.endsWith("\"");
  const startsWithSingle = trimmed.startsWith("'") && trimmed.endsWith("'");

  if ((startsWithDouble || startsWithSingle) && trimmed.length >= 2) {
    const unwrapped = trimmed.slice(1, -1).trim();
    return unwrapped.length > 0 ? unwrapped : undefined;
  }

  return trimmed;
}

function normalizePathValue(value: string): string {
  if (!value.toLowerCase().startsWith("file://")) {
    return value;
  }

  try {
    return fileURLToPath(value);
  } catch {
    return value;
  }
}

function resolveXamppPath(xamppDir: string, ...segments: string[]): string {
  return path.join(xamppDir, ...segments);
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 65535) {
    return parsed;
  }

  return fallback;
}

function parseFlag(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const normalized = value.toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export interface PathAvailability {
  path: string;
  exists: boolean;
}

export function loadEnvironment(): AppEnvironment {
  const xamppDir = normalizePathValue(env("XAMPP_DIR") ?? "C:\\xampp");
  const dataDir = path.resolve(normalizePathValue(env("XAMPP_MCP_DATA_DIR") ?? process.cwd()));
  const phpScriptsDir = path.resolve(
    normalizePathValue(env("XAMPP_PHP_SCRIPTS_DIR") ?? resolveXamppPath(xamppDir, "htdocs")),
  );

  return {
    xamppDir,
    apacheServiceName: env("XAMPP_APACHE_SERVICE") ?? "Apache2.4",
    mysqlServiceName: env("XAMPP_MYSQL_SERVICE") ?? "mysql",
    mysqlDefaultHost: env("MYSQL_HOST") ?? "127.0.0.1",
    mysqlDefaultPort: parsePort(env("MYSQL_PORT"), 3306),
    mysqlDefaultUser: env("MYSQL_USER") ?? "root",
    mysqlDefaultPassword: env("MYSQL_PASSWORD"),
    dataDir,
    phpScriptsDir,
    allowRemoteRender: parseFlag(env("XAMPP_MCP_REMOTE_RENDER")),
    paths: {
      apacheExe: resolveXamppPath(xamppDir, "apache", "bin", "httpd.exe"),
      mysqldExe: resolveXamppPath(xamppDir, "mysql", "bin", "mysqld.exe"),
      mysqlIni: resolveXamppPath(xamppDir, "mysql", "bin", "my.ini"),
      mysqlExe: resolveXamppPath(xamppDir, "mysql", "bin", "mysql.exe"),
      mysqldumpExe: resolveXamppPath(xamppDir, "mysql", "bin", "mysqldump.exe"),
      phpExe: resolveXamppPath(xamppDir, "php", "php.exe"),
    },
  };
}

export function getPathAvailability(environment: AppEnvironment): Record<string, PathAvailability> {
  return Object.fromEntries(
    Object.entries(environment.paths).map(([key, value]) => [key, { path: value, exists: existsSync(value) }]),
  );
}
