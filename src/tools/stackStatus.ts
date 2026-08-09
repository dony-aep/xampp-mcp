import { getPathAvailability, type AppEnvironment } from "../config/env.js";
import { runCommand } from "../runtime/commandRunner.js";
import { toToolTextResult } from "../runtime/errors.js";
import { getOptionalNumber } from "../runtime/validators.js";
import type { RegisteredTool } from "./types.js";

const DEFAULT_APACHE_PORT = 80;
const DEFAULT_MYSQL_PORT = 3306;

async function isProcessRunning(imageName: string): Promise<boolean> {
  const result = await runCommand({
    command: "tasklist.exe",
    args: ["/FI", `IMAGENAME eq ${imageName}`],
    timeoutMs: 5_000,
  });

  return result.stdout.toLowerCase().includes(imageName.toLowerCase());
}

async function getServiceState(serviceName: string): Promise<string> {
  const result = await runCommand({
    command: "sc.exe",
    args: ["query", serviceName],
    timeoutMs: 5_000,
  });

  if (result.exitCode !== 0) {
    return "not-found-or-no-access";
  }

  const lines = result.stdout.split(/\r?\n/);
  const stateLine = lines.find((line) => line.includes("STATE"));
  if (!stateLine) {
    return "unknown";
  }

  return stateLine.split(":").at(-1)?.trim() ?? "unknown";
}

/**
 * Collects the ports that something is listening on.
 *
 * Only the local address column of `LISTENING` rows counts: matching the port
 * anywhere in the line also matches the *remote* port of outbound connections,
 * which reports a free port as busy.
 */
export function parseListeningPorts(netstatOutput: string): Set<number> {
  const ports = new Set<number>();

  for (const line of netstatOutput.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    const [protocol, localAddress, , state] = columns;

    if (!protocol || !localAddress) {
      continue;
    }

    const isUdp = protocol.toUpperCase().startsWith("UDP");
    if (!isUdp && state?.toUpperCase() !== "LISTENING") {
      continue;
    }

    const port = Number.parseInt(localAddress.slice(localAddress.lastIndexOf(":") + 1), 10);
    if (Number.isFinite(port)) {
      ports.add(port);
    }
  }

  return ports;
}

export function createStackStatusTool(environment: AppEnvironment): RegisteredTool {
  return {
    name: "stack_status",
    description:
      "Reports XAMPP path checks, Apache/MySQL process and Windows service state, and whether the Apache/MySQL ports are listening",
    inputSchema: {
      type: "object",
      properties: {
        apachePort: { type: "number", description: "Apache port to check (default 80)" },
        mysqlPort: { type: "number", description: "MySQL port to check (default 3306)" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        xamppDir: { type: "string" },
        allPathsAvailable: { type: "boolean" },
        paths: { type: "object", additionalProperties: true },
        processes: {
          type: "object",
          properties: {
            apache: { type: "boolean" },
            mysql: { type: "boolean" },
          },
          required: ["apache", "mysql"],
        },
        services: {
          type: "object",
          properties: {
            apache: { type: "string" },
            mysql: { type: "string" },
          },
          required: ["apache", "mysql"],
        },
        ports: {
          type: "object",
          properties: {
            apache: { type: "object", additionalProperties: true },
            mysql: { type: "object", additionalProperties: true },
          },
          required: ["apache", "mysql"],
        },
        requiresUserAction: { type: "boolean" },
        nextStep: { type: "string" },
        advice: { type: "array", items: { type: "string" } },
      },
      required: ["xamppDir", "allPathsAvailable", "processes", "services", "ports", "requiresUserAction"],
      additionalProperties: false,
    },
    annotations: {
      title: "Stack Status",
      readOnlyHint: true,
      openWorldHint: false,
    },
    handler: async (args) => {
      const apachePort = getOptionalNumber(args.apachePort, "apachePort") ?? DEFAULT_APACHE_PORT;
      const mysqlPort = getOptionalNumber(args.mysqlPort, "mysqlPort") ?? DEFAULT_MYSQL_PORT;

      const [apacheRunning, mysqlRunning, apacheServiceState, mysqlServiceState, netstat] = await Promise.all([
        isProcessRunning("httpd.exe"),
        isProcessRunning("mysqld.exe"),
        getServiceState(environment.apacheServiceName),
        getServiceState(environment.mysqlServiceName),
        runCommand({ command: "netstat.exe", args: ["-ano"], timeoutMs: 10_000 }),
      ]);

      const listening = parseListeningPorts(netstat.stdout);
      const paths = getPathAvailability(environment);
      const allPathsAvailable = Object.values(paths).every((item) => item.exists);

      const advice: string[] = [];
      if (!apacheRunning) {
        advice.push(
          "Apache is stopped. Ask the user to start Apache from XAMPP Control Panel and confirm when ready before continuing. Do not run apache_start.bat automatically.",
        );
      }
      if (!mysqlRunning) {
        advice.push(
          "MySQL is stopped. Ask the user to start MySQL from XAMPP Control Panel and confirm when ready before continuing. Do not run mysql_start.bat automatically.",
        );
      }

      const adviceText = advice.length > 0 ? `\n\nAdvice:\n${advice.join("\n")}` : "";

      const summary =
        [
          `XAMPP dir: ${environment.xamppDir}`,
          `Path checks: ${allPathsAvailable ? "ok" : "missing files"}`,
          `Apache process: ${apacheRunning ? "running" : "stopped"}`,
          `MySQL process: ${mysqlRunning ? "running" : "stopped"}`,
          `Apache service (${environment.apacheServiceName}): ${apacheServiceState}`,
          `MySQL service (${environment.mysqlServiceName}): ${mysqlServiceState}`,
          `Port ${apachePort}: ${listening.has(apachePort) ? "listening" : "free"}`,
          `Port ${mysqlPort}: ${listening.has(mysqlPort) ? "listening" : "free"}`,
        ].join("\n") + adviceText;

      return toToolTextResult(summary, {
        xamppDir: environment.xamppDir,
        allPathsAvailable,
        paths,
        processes: {
          apache: apacheRunning,
          mysql: mysqlRunning,
        },
        services: {
          apache: apacheServiceState,
          mysql: mysqlServiceState,
        },
        ports: {
          apache: { port: apachePort, listening: listening.has(apachePort) },
          mysql: { port: mysqlPort, listening: listening.has(mysqlPort) },
        },
        requiresUserAction: advice.length > 0,
        nextStep:
          advice.length > 0
            ? "Wait for user confirmation after modules are started in XAMPP Control Panel, then retry the requested tool."
            : "No action needed.",
        advice,
      });
    },
  };
}
