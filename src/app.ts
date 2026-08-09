import {
  McpServer,
  SUPPORTED_PROTOCOL_VERSIONS,
  fromJsonSchema,
  type JsonSchemaType,
} from "@modelcontextprotocol/server";

import { loadEnvironment } from "./config/env.js";
import { createToolRegistry } from "./tools/registry.js";
import {
  buildConfirmationRequest,
  buildStartMysqlRequest,
  clientCanElicit,
  readConfirmation,
  requiresConfirmation,
} from "./runtime/confirmation.js";
import { ToolExecutionError, toToolErrorResult } from "./runtime/errors.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

/**
 * The tool list is static for the lifetime of the process, so clients on the
 * 2026-07-28 revision can cache it instead of re-listing. `private` keeps it out
 * of shared caches: the list is not secret, but nothing needs it to be shared.
 */
const TOOL_LIST_CACHE_TTL_MS = 300_000;

/** Protocol revision that introduced `server/discover`, MRTR and cacheable lists. */
export const MODERN_PROTOCOL_VERSION = "2026-07-28";

/**
 * The SDK's default list contains 2025-era revisions only, and 2026-era entries
 * are the opt-in that enables `server/discover`. Listing the modern revision
 * first keeps the legacy `initialize` handshake unchanged: it offers and falls
 * back to the first 2025-era entry, which is still the newest one.
 */
const PROTOCOL_VERSIONS = [MODERN_PROTOCOL_VERSION, ...SUPPORTED_PROTOCOL_VERSIONS];

/**
 * Builds one fully wired server instance. `serveStdio` calls this per
 * connection, which is what lets the same definition serve both the legacy and
 * the 2026-07-28 protocol eras.
 */
export function buildServer(): McpServer {
  const environment = loadEnvironment();
  const toolRegistry = createToolRegistry(environment);

  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      supportedProtocolVersions: PROTOCOL_VERSIONS,
      inputRequired: {
        // One confirmation round is all these tools ever need; the default of
        // 8 would let a confused client loop.
        maxRounds: 3,
      },
      cacheHints: {
        "tools/list": { ttlMs: TOOL_LIST_CACHE_TTL_MS, cacheScope: "private" },
        "server/discover": { ttlMs: TOOL_LIST_CACHE_TTL_MS, cacheScope: "private" },
      },
    },
  );

  for (const tool of toolRegistry.list()) {
    server.registerTool(
      tool.name,
      {
        ...(tool.annotations?.title ? { title: tool.annotations.title } : {}),
        description: tool.description,
        inputSchema: fromJsonSchema<Record<string, unknown>>(tool.inputSchema as JsonSchemaType),
        ...(tool.outputSchema
          ? { outputSchema: fromJsonSchema<Record<string, unknown>>(tool.outputSchema as JsonSchemaType) }
          : {}),
        ...(tool.annotations ? { annotations: tool.annotations } : {}),
      },
      async (args, ctx) => {
        const toolArgs = (args ?? {}) as Record<string, unknown>;
        const clientCapabilities = server.server.getClientCapabilities();
        const canElicit = clientCanElicit(ctx, clientCapabilities);

        // Confirmation gate. Asking the user beats failing with "set
        // confirmed: true" and hoping the agent retries — but only where the
        // client can answer, since an unanswerable input_required is a typed
        // protocol error, not a graceful degradation.
        if (canElicit && requiresConfirmation(tool) && toolArgs.confirmed !== true) {
          const answer = readConfirmation(ctx);

          if (answer === undefined) {
            return buildConfirmationRequest(tool, toolArgs);
          }

          if (answer === false) {
            // Must be an error result: the tool declares an outputSchema, and a
            // plain text result without structuredContent fails validation.
            return toToolErrorResult(
              new ToolExecutionError(
                `${tool.name} was declined by the user; nothing was changed.`,
                "USER_DECLINED",
              ),
            );
          }

          toolArgs.confirmed = true;
        }

        try {
          return await tool.handler(toolArgs);
        } catch (error) {
          // The server never starts MySQL itself. Where the client can ask,
          // turn the guidance into a real prompt instead of an error string
          // the agent has to interpret.
          if (canElicit && error instanceof ToolExecutionError && error.code === "MYSQL_UNREACHABLE") {
            if (readConfirmation(ctx) === undefined) {
              return buildStartMysqlRequest(error.message);
            }
          }

          return toToolErrorResult(error);
        }
      },
    );
  }

  return server;
}
