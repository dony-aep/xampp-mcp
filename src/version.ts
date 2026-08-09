/**
 * Identity this server reports to MCP clients.
 *
 * `SERVER_VERSION` must match the `version` field in package.json; the test
 * suite asserts it, because a stale value here is invisible at runtime and was
 * the reason the 1.1.2 patch release existed.
 */
export const SERVER_NAME = "xampp-mcp";
export const SERVER_VERSION = "2.0.0";
