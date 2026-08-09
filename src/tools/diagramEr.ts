import { queryJsonRows } from "../runtime/mysqlClient.js";
import { ToolExecutionError, toToolTextResult } from "../runtime/errors.js";
import { getBoolean, getOptionalString, getString } from "../runtime/validators.js";
import { assertIdentifier, escapeSqlLiteral } from "../security/policy.js";
import { mysqlConnectionFromArgs } from "./shared.js";
import type { AppEnvironment } from "../config/env.js";
import type { RegisteredTool } from "./types.js";

interface TableRow {
  TABLE_NAME: string;
}

interface ColumnRow {
  TABLE_NAME: string;
  COLUMN_NAME: string;
  COLUMN_TYPE: string;
  IS_NULLABLE: string;
  COLUMN_KEY: string;
  ORDINAL_POSITION?: number;
}

interface ForeignKeyRow {
  TABLE_NAME: string;
  COLUMN_NAME: string;
  REFERENCED_TABLE_NAME: string;
  REFERENCED_COLUMN_NAME: string;
  ORDINAL_POSITION?: number;
}

function parseTableFilter(tablesCsv: string | undefined): string[] {
  if (!tablesCsv) {
    return [];
  }

  const parsed = tablesCsv
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  for (const table of parsed) {
    assertIdentifier(table, "tables");
  }

  return Array.from(new Set(parsed));
}

function buildInClause(column: string, values: string[]): string {
  if (values.length === 0) {
    return "";
  }

  const literals = values.map((value) => escapeSqlLiteral(value)).join(", ");
  return ` AND ${column} IN (${literals})`;
}

function normalizeType(columnType: string): string {
  const normalized = columnType.trim();
  if (normalized.length === 0) {
    return "string";
  }

  const firstToken = normalized.split(/\s+/)[0] ?? "";
  const safeToken = firstToken.replace(/[^A-Za-z0-9_]/g, "").toLowerCase();

  return safeToken.length > 0 ? safeToken : "string";
}

function relationCardinality(isNullable: string): string {
  return isNullable.toUpperCase() === "YES" ? "|o--o{" : "||--o{";
}

export function createDiagramErTool(environment: AppEnvironment): RegisteredTool {
  return {
    name: "diagram_er",
    description: "Generates a Mermaid ER diagram from the real MySQL schema",
    inputSchema: {
      type: "object",
      properties: {
        database: { type: "string" },
        tables: { type: "string", description: "Optional comma-separated table filter" },
        show_columns: { type: "boolean" },
        show_types: { type: "boolean" },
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
        mermaid: { type: "string" },
        tableCount: { type: "number" },
        previewRequest: { type: "object", additionalProperties: true },
        renderRequest: { type: "object", additionalProperties: true },
      },
      required: ["mermaid"],
      additionalProperties: true,
    },
    annotations: {
      title: "Generate ER Diagram",
      readOnlyHint: true,
      // Reads information_schema over the local MySQL connection only; the
      // network hop lives in diagram_render.
      openWorldHint: false,
    },
    handler: async (args) => {
      const database = getString(args.database, "database");
      const tablesCsv = getOptionalString(args.tables, "tables");
      const showColumns = getBoolean(args.show_columns, "show_columns", true);
      const showTypes = getBoolean(args.show_types, "show_types", true);

      assertIdentifier(database, "database");

      const selectedTables = parseTableFilter(tablesCsv);
      const schemaLiteral = escapeSqlLiteral(database);
      const tableFilterForTables = buildInClause("TABLE_NAME", selectedTables);

      const tableRows = await queryJsonRows<TableRow>(environment, {
        ...mysqlConnectionFromArgs(args),
        sql: `
SELECT JSON_OBJECT('TABLE_NAME', IFNULL(TABLE_NAME, ''))
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = ${schemaLiteral}
  AND TABLE_TYPE = 'BASE TABLE'${tableFilterForTables}
ORDER BY TABLE_NAME
        `,
      });

      const tableNames = tableRows
        .map((row) => row.TABLE_NAME)
        .filter((value): value is string => typeof value === "string" && value.length > 0);

      if (tableNames.length === 0) {
        throw new ToolExecutionError(`No tables found in database ${database}`, "NOT_FOUND");
      }

      const tableFilterForColumns = buildInClause("TABLE_NAME", tableNames);

      const fkFilter = buildInClause("kcu.TABLE_NAME", tableNames);

      // Columns and foreign keys share the same table filter, so they travel
      // together and are told apart by their "kind" field.
      const schemaRows = await queryJsonRows<
        ({ kind: "column" } & ColumnRow) | ({ kind: "fk" } & ForeignKeyRow)
      >(environment, {
        ...mysqlConnectionFromArgs(args),
        sql: `
SELECT JSON_OBJECT(
  'kind', 'column',
  'TABLE_NAME', IFNULL(TABLE_NAME, ''),
  'COLUMN_NAME', IFNULL(COLUMN_NAME, ''),
  'COLUMN_TYPE', IFNULL(COLUMN_TYPE, ''),
  'IS_NULLABLE', IFNULL(IS_NULLABLE, ''),
  'COLUMN_KEY', IFNULL(COLUMN_KEY, ''),
  'ORDINAL_POSITION', ORDINAL_POSITION
) AS row_json
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = ${schemaLiteral}${tableFilterForColumns}
UNION ALL
SELECT JSON_OBJECT(
  'kind', 'fk',
  'TABLE_NAME', IFNULL(kcu.TABLE_NAME, ''),
  'COLUMN_NAME', IFNULL(kcu.COLUMN_NAME, ''),
  'REFERENCED_TABLE_NAME', IFNULL(kcu.REFERENCED_TABLE_NAME, ''),
  'REFERENCED_COLUMN_NAME', IFNULL(kcu.REFERENCED_COLUMN_NAME, ''),
  'ORDINAL_POSITION', kcu.ORDINAL_POSITION
) AS row_json
FROM information_schema.KEY_COLUMN_USAGE kcu
WHERE kcu.TABLE_SCHEMA = ${schemaLiteral}
  AND kcu.REFERENCED_TABLE_NAME IS NOT NULL${fkFilter}
ORDER BY 1
        `,
      });

      const columnRows = schemaRows
        .filter((row): row is { kind: "column" } & ColumnRow => row.kind === "column")
        .sort((a, b) =>
          a.TABLE_NAME === b.TABLE_NAME
            ? (a.ORDINAL_POSITION ?? 0) - (b.ORDINAL_POSITION ?? 0)
            : a.TABLE_NAME.localeCompare(b.TABLE_NAME),
        );

      const foreignKeyRows = schemaRows
        .filter((row): row is { kind: "fk" } & ForeignKeyRow => row.kind === "fk")
        .filter(
          (row) =>
            row.TABLE_NAME.length > 0 &&
            row.COLUMN_NAME.length > 0 &&
            row.REFERENCED_TABLE_NAME.length > 0 &&
            row.REFERENCED_COLUMN_NAME.length > 0,
        );

      const columnsByTable = new Map<string, ColumnRow[]>();
      const fkColumns = new Set<string>();
      const nullableByColumn = new Map<string, string>();

      for (const column of columnRows) {
        const tableName = column.TABLE_NAME;
        const columnName = column.COLUMN_NAME;

        if (!tableName || !columnName) {
          continue;
        }

        const current = columnsByTable.get(tableName) ?? [];
        current.push(column);
        columnsByTable.set(tableName, current);
        nullableByColumn.set(`${tableName}.${columnName}`, column.IS_NULLABLE || "NO");
      }

      for (const fk of foreignKeyRows) {
        if (!fk.TABLE_NAME || !fk.COLUMN_NAME) {
          continue;
        }

        fkColumns.add(`${fk.TABLE_NAME}.${fk.COLUMN_NAME}`);
      }

      const diagramLines: string[] = ["erDiagram"];

      if (showColumns) {
        for (const tableName of tableNames) {
          diagramLines.push(`    ${tableName} {`);

          const columns = columnsByTable.get(tableName) ?? [];
          for (const column of columns) {
            const columnName = column.COLUMN_NAME;
            if (!columnName) {
              continue;
            }

            const flags: string[] = [];
            if ((column.COLUMN_KEY ?? "").toUpperCase() === "PRI") {
              flags.push("PK");
            }
            if (fkColumns.has(`${tableName}.${columnName}`)) {
              flags.push("FK");
            }

            const typeToken = showTypes ? normalizeType(column.COLUMN_TYPE ?? "") : "string";
            const suffix = flags.length > 0 ? ` ${flags.join(" ")}` : "";
            diagramLines.push(`        ${typeToken} ${columnName}${suffix}`);
          }

          diagramLines.push("    }");
        }
      }

      for (const fk of foreignKeyRows) {
        const childTable = fk.TABLE_NAME;
        const childColumn = fk.COLUMN_NAME;
        const parentTable = fk.REFERENCED_TABLE_NAME;

        if (!childTable || !childColumn || !parentTable) {
          continue;
        }

        const nullable = nullableByColumn.get(`${childTable}.${childColumn}`) ?? "NO";
        const cardinality = relationCardinality(nullable);
        diagramLines.push(`    ${parentTable} ${cardinality} ${childTable} : \"${childColumn}\"`);
      }

      const mermaid = [`%% database: ${database}`, ...diagramLines].join("\n");
      const text = [
        `ER diagram generated for database: ${database}`,
        "Suggested flow: first preview with renderMermaidDiagram using structuredContent.previewRequest.args.markup.",
        "After preview, ask the user in the current conversation language whether SVG output is needed.",
        "",
        "```mermaid",
        mermaid,
        "```",
      ].join("\n");

      const structured = {
        database,
        tables: tableNames,
        tableCount: tableNames.length,
        relationshipCount: foreignKeyRows.length,
        mermaid,
        previewRequest: {
          tool: "renderMermaidDiagram",
          args: {
            title: `ER Preview - ${database}`,
            markup: mermaid,
          },
        },
        renderRequest: {
          tool: "diagram_render",
          args: {
            code: mermaid,
          },
        },
      };

      return toToolTextResult(text, {
        ...structured,
      });
    },
  };
}
