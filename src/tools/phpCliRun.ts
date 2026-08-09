import { promises as fs } from "node:fs";

import { runCommand } from "../runtime/commandRunner.js";
import { toToolTextResult, ToolExecutionError } from "../runtime/errors.js";
import { getString, getStringArray } from "../runtime/validators.js";
import { resolveContainedPath } from "../security/policy.js";
import type { AppEnvironment } from "../config/env.js";
import type { RegisteredTool } from "./types.js";

export function createPhpCliRunTool(environment: AppEnvironment): RegisteredTool {
  return {
    name: "php_cli_run",
    description:
      "Executes a PHP script with the XAMPP PHP CLI. The script must live inside the configured PHP scripts root (XAMPP_PHP_SCRIPTS_DIR, default <XAMPP_DIR>/htdocs). PHP runs with the full privileges of this server: it can read and write files and open network connections.",
    inputSchema: {
      type: "object",
      properties: {
        scriptPath: {
          type: "string",
          description: "Path to the .php script, absolute or relative to the PHP scripts root",
        },
        args: {
          type: "array",
          items: { type: "string" },
          description: "Arguments passed to the script, one array element per argument",
        },
      },
      required: ["scriptPath"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        scriptPath: { type: "string" },
        exitCode: { type: ["number", "null"] },
        stdout: { type: "string" },
        stderr: { type: "string" },
      },
      required: ["scriptPath", "stdout"],
      additionalProperties: true,
    },
    annotations: {
      title: "PHP CLI Run",
      readOnlyHint: false,
      // Running arbitrary PHP can delete data and reach the network. Saying
      // otherwise would suppress the client's confirmation prompt.
      destructiveHint: true,
      openWorldHint: true,
    },
    handler: async (args) => {
      const scriptPath = getString(args.scriptPath, "scriptPath");
      const cliArgs = getStringArray(args.args, "args");

      const contained = resolveContainedPath(scriptPath, environment.phpScriptsDir, "scriptPath");

      let realScriptPath: string;
      try {
        realScriptPath = await fs.realpath(contained);
      } catch {
        throw new ToolExecutionError(`Script not found: ${contained}`, "SCRIPT_NOT_FOUND");
      }

      // Re-check after symlink resolution so a link inside the root cannot
      // point at a script outside it.
      resolveContainedPath(realScriptPath, environment.phpScriptsDir, "scriptPath");

      if (!realScriptPath.toLowerCase().endsWith(".php")) {
        throw new ToolExecutionError("scriptPath must point to a .php file", "INVALID_INPUT");
      }

      const result = await runCommand({
        command: environment.paths.phpExe,
        args: [realScriptPath, ...cliArgs],
        timeoutMs: 60_000,
      });

      if (result.exitCode !== 0) {
        throw new ToolExecutionError(result.stderr || result.stdout || "PHP CLI failed", "PHP_CLI_FAILED");
      }

      const text = result.stdout.length > 0 ? result.stdout : "PHP script executed successfully";
      return toToolTextResult(text, {
        scriptPath: realScriptPath,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
      });
    },
  };
}
