import {
  McpServer,
  SUPPORTED_PROTOCOL_VERSIONS,
  fromJsonSchema,
  type JsonSchemaType,
} from "@modelcontextprotocol/server";

import { loadEnvironment } from "./config/env.js";
import { createToolRegistry } from "./tools/registry.js";
import { toToolErrorResult } from "./runtime/errors.js";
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
      async (args) => {
        try {
          return await tool.handler((args ?? {}) as Record<string, unknown>);
        } catch (error) {
          return toToolErrorResult(error);
        }
      },
    );
  }

  return server;
}
