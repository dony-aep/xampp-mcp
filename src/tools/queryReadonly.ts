import { executeMysqlSql } from "../runtime/mysqlClient.js";
import { toToolTextResult } from "../runtime/errors.js";
import { getOptionalString, getString } from "../runtime/validators.js";
import { assertReadonlyQuery } from "../security/policy.js";
import { mysqlConnectionFromArgs } from "./shared.js";
import type { AppEnvironment } from "../config/env.js";
import type { RegisteredTool } from "./types.js";

export function createQueryReadonlyTool(environment: AppEnvironment): RegisteredTool {
  return {
    name: "query_readonly",
    description: "Runs read-only SQL query for diagnostics",
    inputSchema: {
      type: "object",
      properties: {
        sql: { type: "string" },
        database: { type: "string" },
        host: { type: "string" },
        port: { type: "number" },
        user: { type: "string" },
        password: { type: "string" },
      },
      required: ["sql"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        stdout: { type: "string", description: "Tab-separated result rows as returned by the MySQL CLI" },
      },
      required: ["stdout"],
      additionalProperties: true,
    },
    annotations: {
      title: "Read-only Query",
      readOnlyHint: true,
      openWorldHint: false,
    },
    handler: async (args) => {
      const sql = getString(args.sql, "sql");
      const database = getOptionalString(args.database, "database");
      assertReadonlyQuery(sql);

      const result = await executeMysqlSql(environment, {
        ...mysqlConnectionFromArgs(args),
        database,
        sql,
      });

      const text = result.stdout || "Query executed successfully (no rows in output)";
      return toToolTextResult(text, {
        stdout: result.stdout,
      });
    },
  };
}
