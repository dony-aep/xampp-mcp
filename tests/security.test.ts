import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import {
  assertDumpTargetsDatabase,
  assertReadonlyQuery,
  escapeSqlLiteral,
  extractDumpDatabases,
  normalizePrivileges,
  resolveContainedPath,
} from "../src/security/policy.js";
import { escapeOptionFileValue } from "../src/runtime/mysqlClient.js";

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

describe("S1 - query_readonly must actually be read-only", () => {
  it("accepts a plain SELECT", () => {
    assert.doesNotThrow(() => assertReadonlyQuery("SELECT 1"));
  });

  it("accepts a SELECT with a trailing semicolon", () => {
    assert.doesNotThrow(() => assertReadonlyQuery("SELECT 1;"));
  });

  it("accepts SHOW / DESCRIBE / EXPLAIN", () => {
    assert.doesNotThrow(() => assertReadonlyQuery("SHOW TABLES"));
    assert.doesNotThrow(() => assertReadonlyQuery("DESCRIBE users"));
    assert.doesNotThrow(() => assertReadonlyQuery("EXPLAIN SELECT 1"));
  });

  it("rejects a piggybacked DROP after a valid SELECT", () => {
    assert.ok(throws(() => assertReadonlyQuery("SELECT 1; DROP DATABASE produccion;")));
  });

  it("rejects a piggybacked DELETE", () => {
    assert.ok(throws(() => assertReadonlyQuery("SELECT 1; DELETE FROM users")));
  });

  it("rejects multi-statement hidden behind a comment", () => {
    assert.ok(throws(() => assertReadonlyQuery("SELECT 1 -- x\n; DROP TABLE users")));
  });

  it("rejects SELECT ... INTO OUTFILE (arbitrary file write)", () => {
    assert.ok(
      throws(() => assertReadonlyQuery("SELECT '<?php system($_GET[0]); ?>' INTO OUTFILE 'C:/xampp/htdocs/s.php'")),
    );
  });

  it("rejects SELECT ... INTO DUMPFILE", () => {
    assert.ok(throws(() => assertReadonlyQuery("SELECT data INTO DUMPFILE 'C:/xampp/htdocs/s.php' FROM blobs")));
  });

  it("rejects EXPLAIN ANALYZE on a DML statement", () => {
    assert.ok(throws(() => assertReadonlyQuery("EXPLAIN ANALYZE DELETE FROM users")));
  });

  it("does not mistake a semicolon inside a string literal for a statement separator", () => {
    assert.doesNotThrow(() => assertReadonlyQuery("SELECT 'a;b' AS v"));
  });

  it("does not mistake a semicolon inside a quoted identifier for a separator", () => {
    assert.doesNotThrow(() => assertReadonlyQuery("SELECT `we;ird` FROM t"));
  });
});

describe("S2 - grant_manage privileges must be an allowlist", () => {
  it("maps * to ALL PRIVILEGES", () => {
    assert.equal(normalizePrivileges("*"), "ALL PRIVILEGES");
  });

  it("accepts a normal comma-separated list", () => {
    assert.equal(normalizePrivileges("select, insert"), "SELECT, INSERT");
  });

  it("accepts multi-word privileges", () => {
    assert.equal(normalizePrivileges("create temporary tables"), "CREATE TEMPORARY TABLES");
  });

  it("rejects an injected global GRANT (privilege escalation)", () => {
    assert.ok(throws(() => normalizePrivileges("ALL PRIVILEGES ON *.* TO 'ADMIN'@'%' -- ")));
  });

  it("rejects a trailing statement separator", () => {
    assert.ok(throws(() => normalizePrivileges("SELECT; DROP DATABASE produccion")));
  });

  it("rejects an unknown privilege token", () => {
    assert.ok(throws(() => normalizePrivileges("SELECT, NOT_A_PRIVILEGE")));
  });
});

describe("S3 - escapeSqlLiteral must neutralize backslash escapes", () => {
  it("doubles single quotes", () => {
    assert.equal(escapeSqlLiteral("O'Brien"), "'O''Brien'");
  });

  it("escapes a trailing backslash so it cannot swallow the closing quote", () => {
    const escaped = escapeSqlLiteral("secret\\");
    assert.ok(
      escaped.endsWith("\\\\'"),
      `a trailing backslash must be doubled, got ${JSON.stringify(escaped)}`,
    );
  });

  it("escapes backslash-quote so it cannot break out of the literal", () => {
    const escaped = escapeSqlLiteral("a\\' OR 1=1 -- ");
    assert.ok(
      !/(^|[^\\])\\'/.test(escaped.slice(1, -1)),
      `literal body must not contain an unescaped \\', got ${JSON.stringify(escaped)}`,
    );
  });

  it("preserves ordinary text unchanged", () => {
    assert.equal(escapeSqlLiteral("José Núñez"), "'José Núñez'");
  });
});

describe("S6 - file paths must stay inside the allowed root", () => {
  const root = path.resolve("C:/work/project");

  it("accepts a relative path inside the root", () => {
    assert.equal(resolveContainedPath("dump.sql", root, "outputPath"), path.join(root, "dump.sql"));
  });

  it("accepts a nested relative path", () => {
    assert.equal(resolveContainedPath("diagrams/er.svg", root, "outputPath"), path.join(root, "diagrams", "er.svg"));
  });

  it("rejects traversal with ..", () => {
    assert.ok(throws(() => resolveContainedPath("../../windows/system32/evil.bat", root, "outputPath")));
  });

  it("rejects an absolute path outside the root", () => {
    assert.ok(throws(() => resolveContainedPath("C:/windows/system32/evil.bat", root, "outputPath")));
  });

  it("rejects a sibling directory that merely shares a prefix", () => {
    assert.ok(throws(() => resolveContainedPath(path.resolve("C:/work/project-evil/x.sql"), root, "outputPath")));
  });

  it("accepts an absolute path that is inside the root", () => {
    const inside = path.join(root, "sub", "dump.sql");
    assert.equal(resolveContainedPath(inside, root, "outputPath"), inside);
  });
});

describe("S8 - an import must not be silently redirected by the dump", () => {
  // Verbatim head of a mysqldump taken with --databases.
  const dumpWithUse = [
    "-- MariaDB dump 10.19  Distrib 10.4.32-MariaDB, for Win64 (AMD64)",
    "CREATE DATABASE /*!32312 IF NOT EXISTS*/ `origen` /*!40100 DEFAULT CHARACTER SET utf8mb4 */;",
    "USE `origen`;",
    "DROP TABLE IF EXISTS `usuarios`;",
  ].join("\n");

  const portableDump = ["DROP TABLE IF EXISTS `usuarios`;", "CREATE TABLE `usuarios` (id INT);"].join("\n");

  it("finds the database a dump switches to, past mysqldump's version guards", () => {
    assert.deepEqual(extractDumpDatabases(dumpWithUse), ["origen"]);
  });

  it("finds nothing in a portable dump", () => {
    assert.deepEqual(extractDumpDatabases(portableDump), []);
  });

  it("rejects importing a self-redirecting dump into a different database", () => {
    assert.ok(throws(() => assertDumpTargetsDatabase(dumpWithUse, "destino")));
  });

  it("allows importing it back into its own database", () => {
    assert.doesNotThrow(() => assertDumpTargetsDatabase(dumpWithUse, "origen"));
  });

  it("compares database names case-insensitively", () => {
    assert.doesNotThrow(() => assertDumpTargetsDatabase(dumpWithUse, "ORIGEN"));
  });

  it("allows a portable dump into any database", () => {
    assert.doesNotThrow(() => assertDumpTargetsDatabase(portableDump, "cualquiera"));
  });

  it("is not fooled by USE appearing inside a string literal", () => {
    const sql = "INSERT INTO t VALUES ('USE `otra`');";
    assert.deepEqual(extractDumpDatabases(sql), []);
  });

  it("is not fooled by USE inside a plain comment", () => {
    const sql = "-- USE `otra`\nSELECT 1;";
    assert.deepEqual(extractDumpDatabases(sql), []);
  });
});

describe("S4 - credentials must survive the MySQL option file intact", () => {
  it("quotes a plain password", () => {
    assert.equal(escapeOptionFileValue("secret"), "\"secret\"");
  });

  it("escapes embedded double quotes", () => {
    assert.equal(escapeOptionFileValue("se\"cret"), "\"se\\\"cret\"");
  });

  it("escapes backslashes so they are not read as option-file escapes", () => {
    assert.equal(escapeOptionFileValue("se\\cret"), "\"se\\\\cret\"");
  });

  it("rejects a newline, which would inject a new option-file directive", () => {
    assert.ok(throws(() => escapeOptionFileValue("x\nuser=root")));
    assert.ok(throws(() => escapeOptionFileValue("x\r\nuser=root")));
  });

  it("rejects a NUL byte", () => {
    assert.ok(throws(() => escapeOptionFileValue("x\0y")));
  });
});
