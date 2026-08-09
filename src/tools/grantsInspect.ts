import { executeMysqlSql } from "../runtime/mysqlClient.js";
import { toToolTextResult } from "../runtime/errors.js";
import { getOptionalString } from "../runtime/validators.js";
import { assertHost, assertUsername, escapeSqlLiteral } from "../security/policy.js";
import { mysqlConnectionFromArgs } from "./shared.js";
import type { AppEnvironment } from "../config/env.js";
import type { RegisteredTool } from "./types.js";

interface AccountRow {
  user: string;
  host: string;
}

interface AccountGrants extends AccountRow {
  grants: string[];
  error?: string;
}

function parseAccounts(stdout: string): AccountRow[] {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  // The first row is the header emitted by the MySQL CLI.
  return lines.slice(1).flatMap((line) => {
    const [user, host] = line.split("\t");
    if (user === undefined || host === undefined) {
      return [];
    }

    return [{ user, host }];
  });
}

/**
 * Keeps only real GRANT statements. The MySQL CLI prints a
 * "Grants for user@host" header first, and a bare `startsWith("GRANT")` matches
 * it too, so the separator is required.
 */
export function parseGrants(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^GRANT\s/i.test(line));
}

export function createGrantsInspectTool(environment: AppEnvironment): RegisteredTool {
  return {
    name: "grants_inspect",
    description:
      "Lists MySQL accounts and the privileges granted to them. Read-only counterpart to user_create and grant_manage, for auditing who can do what.",
    inputSchema: {
      type: "object",
      properties: {
        username: { type: "string", description: "Restrict the report to this user; omit to list every account" },
        hostScope: { type: "string", description: "Host scope of the user, used together with username" },
        host: { type: "string" },
        port: { type: "number" },
        user: { type: "string" },
        password: { type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        accounts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              user: { type: "string" },
              host: { type: "string" },
              grants: { type: "array", items: { type: "string" } },
              error: { type: "string" },
            },
            required: ["user", "host", "grants"],
          },
        },
        accountCount: { type: "number" },
      },
      required: ["accounts", "accountCount"],
      additionalProperties: false,
    },
    annotations: {
      title: "Inspect Grants",
      readOnlyHint: true,
      openWorldHint: false,
    },
    handler: async (args) => {
      const username = getOptionalString(args.username, "username");
      const hostScope = getOptionalString(args.hostScope, "hostScope");
      const connection = mysqlConnectionFromArgs(args);

      let accounts: AccountRow[];

      if (username) {
        assertUsername(username);
        if (hostScope) {
          assertHost(hostScope);
        }

        accounts = [{ user: username, host: hostScope ?? "%" }];
      } else {
        const listed = await executeMysqlSql(environment, {
          ...connection,
          sql: "SELECT User AS user, Host AS host FROM mysql.user ORDER BY User, Host",
        });

        accounts = parseAccounts(listed.stdout);
      }

      const reported: AccountGrants[] = [];

      for (const account of accounts) {
        try {
          const result = await executeMysqlSql(environment, {
            ...connection,
            sql: `SHOW GRANTS FOR ${escapeSqlLiteral(account.user)}@${escapeSqlLiteral(account.host)}`,
          });

          reported.push({ ...account, grants: parseGrants(result.stdout) });
        } catch (error) {
          // A missing or inaccessible account should not abort the whole report.
          reported.push({
            ...account,
            grants: [],
            error: error instanceof Error ? error.message : "Could not read grants",
          });
        }
      }

      const text = reported
        .map((account) => {
          const header = `${account.user}@${account.host}`;
          if (account.grants.length === 0) {
            return `${header}\n  (no grants readable)${account.error ? `: ${account.error}` : ""}`;
          }

          return `${header}\n${account.grants.map((grant) => `  ${grant}`).join("\n")}`;
        })
        .join("\n\n");

      return toToolTextResult(text || "No accounts found", {
        accounts: reported,
        accountCount: reported.length,
      });
    },
  };
}
