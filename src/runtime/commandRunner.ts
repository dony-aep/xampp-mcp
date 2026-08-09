import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export interface CommandExecutionOptions {
  command: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  stdin?: string;
}

export interface CommandExecutionResult {
  command: string;
  args: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

function unwrapQuoted(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 2) {
    return trimmed;
  }

  const startsWithDouble = trimmed.startsWith("\"") && trimmed.endsWith("\"");
  const startsWithSingle = trimmed.startsWith("'") && trimmed.endsWith("'");

  if (startsWithDouble || startsWithSingle) {
    return trimmed.slice(1, -1).trim();
  }

  return trimmed;
}

function normalizeFileUri(value: string): string {
  if (!value.toLowerCase().startsWith("file://")) {
    return value;
  }

  try {
    return fileURLToPath(value);
  } catch {
    return value;
  }
}

function normalizeCommandValue(value: string): string {
  return normalizeFileUri(unwrapQuoted(value));
}

/**
 * Spawns an executable directly. There is deliberately no shell and no `.bat`
 * wrapper: every command this server runs is an `.exe`, so arguments never pass
 * through cmd.exe parsing.
 */
export async function runCommand(options: CommandExecutionOptions): Promise<CommandExecutionResult> {
  const { command, args = [], cwd, env, timeoutMs = 30_000, stdin } = options;

  const start = Date.now();
  const normalizedCommand = normalizeCommandValue(command);

  return await new Promise<CommandExecutionResult>((resolve, reject) => {
    const child = spawn(normalizedCommand, args, {
      cwd,
      env,
      windowsHide: true,
      shell: false,
      stdio: "pipe",
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({
        command: normalizedCommand,
        args,
        exitCode,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        timedOut,
        durationMs: Date.now() - start,
      });
    });

    if (stdin !== undefined) {
      child.stdin.write(stdin);
    }

    child.stdin.end();
  });
}
