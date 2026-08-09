import { executeMysqlSql } from "../runtime/mysqlClient.js";
import { toToolTextResult } from "../runtime/errors.js";
import { getBoolean, getString } from "../runtime/validators.js";
import {
  assertHost,
  assertIdentifier,
  assertUsername,
  escapeSqlIdentifier,
  escapeSqlLiteral,
  normalizePrivileges,
  requireConfirmation,
} from "../security/policy.js";
import { mysqlConnectionFromArgs } from "./shared.js";
import type { AppEnvironment } from "../config/env.js";
import type { RegisteredTool } from "./types.js";

export function createGrantManageTool(environment: AppEnvironment): RegisteredTool {
  return {
    name: "grant_manage",
    description: "Grants privileges to a MySQL user on a database",
    inputSchema: {
      type: "object",
      properties: {
        database: { type: "string" },
        username: { type: "string" },
        hostScope: { type: "string" },
        privileges: { type: "string", description: "Comma-separated list or * for all" },
        withGrantOption: { type: "boolean" },
        confirmed: { type: "boolean", description: "Set to true to proceed. May be omitted: clients that support elicitation will ask the user instead." },
        host: { type: "string" },
        port: { type: "number" },
        user: { type: "string" },
        password: { type: "string" },
      },
      required: ["database", "username", "privileges"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        database: { type: "string" },
        username: { type: "string" },
        hostScope: { type: "string" },
        privileges: { type: "string" },
        withGrantOption: { type: "boolean" },
      },
      required: ["database", "username", "hostScope", "privileges"],
      additionalProperties: true,
    },
    annotations: {
      title: "Grant Privileges",
      destructiveHint: true,
      openWorldHint: false,
    },
    handler: async (args) => {
      const database = getString(args.database, "database");
      const username = getString(args.username, "username");
      const hostScope = getString(args.hostScope, "hostScope", { optional: true }) || "%";
      const privileges = normalizePrivileges(getString(args.privileges, "privileges"));
      const withGrantOption = getBoolean(args.withGrantOption, "withGrantOption", false);
      const confirmed = getBoolean(args.confirmed, "confirmed");

      requireConfirmation(confirmed, "grant_manage");
      assertIdentifier(database, "database");
      assertUsername(username);
      assertHost(hostScope);

      const sql = [
        `GRANT ${privileges} ON ${escapeSqlIdentifier(database)}.* TO ${escapeSqlLiteral(username)}@${escapeSqlLiteral(hostScope)}`,
        withGrantOption ? "WITH GRANT OPTION" : "",
      ]
        .filter((part) => part.length > 0)
        .join(" ");

      await executeMysqlSql(environment, {
        ...mysqlConnectionFromArgs(args),
        sql,
      });

      return toToolTextResult(`Granted ${privileges} on ${database} to ${username}@${hostScope}`, {
        database,
        username,
        hostScope,
        privileges,
        withGrantOption,
      });
    },
  };
}
