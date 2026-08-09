import { queryJsonRows } from "../runtime/mysqlClient.js";
import { toToolTextResult } from "../runtime/errors.js";
import { getString } from "../runtime/validators.js";
import { assertIdentifier, escapeSqlLiteral } from "../security/policy.js";
import { mysqlConnectionFromArgs } from "./shared.js";
import type { AppEnvironment } from "../config/env.js";
import type { RegisteredTool } from "./types.js";

interface TableRow {
  name: string;
  engine: string | null;
  rows: number | null;
  sizeMb: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

interface SchemaRow {
  characterSet: string | null;
  collation: string | null;
}

function formatTables(tables: TableRow[]): string {
  if (tables.length === 0) {
    return "No tables found";
  }

  return tables
    .map(
      (table) =>
        `  ${table.name} — ${table.engine ?? "unknown engine"}, ~${table.rows ?? 0} rows, ${table.sizeMb ?? 0} MB`,
    )
    .join("\n");
}

export function createDbInspectTool(environment: AppEnvironment): RegisteredTool {
  return {
    name: "db_inspect",
    description: "Shows database status summary with table-level information",
    inputSchema: {
      type: "object",
      properties: {
        database: { type: "string" },
        host: { type: "string" },
        port: { type: "number" },
        user: { type: "string" },
        password: { type: "string" },
      },
      required: ["database"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        database: { type: "string" },
        exists: { type: "boolean" },
        characterSet: { type: ["string", "null"] },
        collation: { type: ["string", "null"] },
        tableCount: { type: "number" },
        totalSizeMb: { type: "number" },
        estimatedRows: { type: "number" },
        tables: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              engine: { type: ["string", "null"] },
              rows: { type: ["number", "null"] },
              sizeMb: { type: ["number", "null"] },
              createdAt: { type: ["string", "null"] },
              updatedAt: { type: ["string", "null"] },
            },
            required: ["name"],
          },
        },
      },
      required: ["database", "exists", "tableCount", "tables"],
      additionalProperties: false,
    },
    annotations: {
      title: "Inspect Database",
      readOnlyHint: true,
      openWorldHint: false,
    },
    handler: async (args) => {
      const database = getString(args.database, "database");
      assertIdentifier(database, "database");

      const connection = mysqlConnectionFromArgs(args);
      const literalDb = escapeSqlLiteral(database);

      // One round trip instead of three: the schema row and the table rows come
      // back on the same connection, distinguished by their "kind" field.
      const rows = await queryJsonRows<({ kind: "schema" } & SchemaRow) | ({ kind: "table" } & TableRow)>(
        environment,
        {
          ...connection,
          sql: `
SELECT JSON_OBJECT(
  'kind', 'schema',
  'characterSet', DEFAULT_CHARACTER_SET_NAME,
  'collation', DEFAULT_COLLATION_NAME
)
FROM information_schema.SCHEMATA
WHERE SCHEMA_NAME = ${literalDb}
UNION ALL
SELECT JSON_OBJECT(
  'kind', 'table',
  'name', TABLE_NAME,
  'engine', ENGINE,
  'rows', TABLE_ROWS,
  'sizeMb', ROUND((DATA_LENGTH + INDEX_LENGTH) / 1024 / 1024, 2),
  'createdAt', CREATE_TIME,
  'updatedAt', UPDATE_TIME
)
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = ${literalDb}
ORDER BY 1
          `,
        },
      );

      const schema = rows.find((row) => row.kind === "schema") as ({ kind: "schema" } & SchemaRow) | undefined;
      const tables = rows.filter((row): row is { kind: "table" } & TableRow => row.kind === "table");

      const totalSizeMb = Number(tables.reduce((sum, table) => sum + (table.sizeMb ?? 0), 0).toFixed(2));
      const estimatedRows = tables.reduce((sum, table) => sum + (table.rows ?? 0), 0);

      const text = schema
        ? [
            `Database: ${database}`,
            `Charset: ${schema.characterSet ?? "unknown"} / ${schema.collation ?? "unknown"}`,
            `Tables: ${tables.length} — ~${estimatedRows} rows, ${totalSizeMb} MB total`,
            "",
            formatTables(tables),
          ].join("\n")
        : `Database ${database} does not exist.`;

      return toToolTextResult(text, {
        database,
        exists: schema !== undefined,
        characterSet: schema?.characterSet ?? null,
        collation: schema?.collation ?? null,
        tableCount: tables.length,
        totalSizeMb,
        estimatedRows,
        tables: tables.map(({ kind: _kind, ...table }) => table),
      });
    },
  };
}
