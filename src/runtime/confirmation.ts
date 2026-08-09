import {
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  type ClientCapabilities,
  type InputRequiredResult,
  type ServerContext,
} from "@modelcontextprotocol/server";

import type { RegisteredTool } from "../tools/types.js";

/** Key the confirmation answer travels under, in both directions. */
const CONFIRM_KEY = "confirm";

/**
 * A tool is confirmation-gated when it declares a `confirmed` argument.
 *
 * Deliberately keyed on the property's existence rather than on it being
 * `required`: the argument is optional so an agent can omit it and let the user
 * be asked. Where the client cannot be asked, the handler's own
 * `requireConfirmation` still refuses and tells the agent to pass it.
 */
export function requiresConfirmation(tool: RegisteredTool): boolean {
  return tool.inputSchema.properties?.confirmed !== undefined;
}

/**
 * Whether this client can answer an embedded elicitation request.
 *
 * The capability lives in two different places depending on the era: on the
 * per-request envelope for 2026-07-28, and on the `initialize`-declared state
 * for 2025-era connections. Returning `input_required` to a client that
 * declared neither fails with a typed `-32021` instead of degrading, so this
 * must be checked before asking.
 */
export function clientCanElicit(
  ctx: ServerContext,
  initializeCapabilities: ClientCapabilities | undefined,
): boolean {
  // On 2026-07-28 the capabilities ride the per-request envelope. The SDK lifts
  // the envelope keys out of `_meta` (which is then empty), and the envelope's
  // public type is opaque, so index it by the documented meta key.
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  const declared = envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;

  if (declared !== undefined) {
    return declared.elicitation !== undefined;
  }

  // 2025-era connection: whatever `initialize` declared.
  return initializeCapabilities?.elicitation !== undefined;
}

/**
 * Reads the user's answer on a re-entry. `undefined` means "not asked yet".
 *
 * The accept/decline action *is* the answer, so nothing is read from the
 * response body. Asking for a boolean field on top of it would be a second,
 * redundant confirmation — and a required one blocks the Accept button until
 * the user also ticks it, which is a dead end rather than a safeguard.
 */
export function readConfirmation(ctx: ServerContext): boolean | undefined {
  const responses = ctx.mcpReq.inputResponses;
  if (!responses || !(CONFIRM_KEY in responses)) {
    return undefined;
  }

  const response = responses[CONFIRM_KEY] as { action?: string } | undefined;
  return response?.action === "accept";
}

function describeOperation(tool: RegisteredTool, args: Record<string, unknown>): string {
  const database = typeof args.database === "string" ? args.database : undefined;
  const label = tool.annotations?.title ?? tool.name;

  switch (tool.name) {
    case "db_create":
      return `Create the database "${String(args.database)}"?`;
    case "db_import":
      return `Import "${String(args.inputPath)}" into the database "${String(args.database)}"? This runs the file's statements, which may drop and replace existing tables.`;
    case "db_export":
      return `Export the database "${String(args.database)}" to "${String(args.outputPath ?? "the default backup path")}"? An existing file at that path is overwritten.`;
    case "user_create":
      return `Create the MySQL user "${String(args.username)}"@"${String(args.hostScope ?? "%")}"?`;
    case "grant_manage":
      return `Grant ${String(args.privileges)} on "${String(args.database)}" to "${String(args.username)}"@"${String(args.hostScope ?? "%")}"?`;
    case "query_execute":
      return `Run this write-capable SQL${database ? ` on "${database}"` : ""}?\n\n${String(args.sql)}`;
    default:
      return `Run ${label}?`;
  }
}

/** Builds the confirmation prompt the client shows the user. */
export function buildConfirmationRequest(
  tool: RegisteredTool,
  args: Record<string, unknown>,
): InputRequiredResult {
  return inputRequired({
    inputRequests: {
      [CONFIRM_KEY]: inputRequired.elicit({
        message: describeOperation(tool, args),
        // No fields: accepting the request is the confirmation.
        requestedSchema: {
          type: "object",
          properties: {},
        },
      }),
    },
  });
}

/**
 * Builds the prompt shown when MySQL is not reachable. The server never starts
 * MySQL itself, so this asks the user to do it and answers a plain retry.
 */
export function buildStartMysqlRequest(detail: string): InputRequiredResult {
  return inputRequired({
    inputRequests: {
      [CONFIRM_KEY]: inputRequired.elicit({
        message: `${detail}\n\nStart MySQL from the XAMPP Control Panel, then confirm to retry. This server will not start it for you.`,
        requestedSchema: {
          type: "object",
          properties: {
            [CONFIRM_KEY]: {
              type: "boolean",
              title: "MySQL is running",
              description: "Retry the operation now that MySQL has been started",
            },
          },
          required: [CONFIRM_KEY],
        },
      }),
    },
  });
}
