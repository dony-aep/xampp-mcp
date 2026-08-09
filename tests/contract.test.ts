import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { loadEnvironment } from "../src/config/env.js";
import { requiresConfirmation } from "../src/runtime/confirmation.js";
import { parseJsonRows } from "../src/runtime/mysqlClient.js";
import { svgFromRenderResponse } from "../src/tools/diagramRender.js";
import { createToolRegistry } from "../src/tools/registry.js";
import { parseGrants } from "../src/tools/grantsInspect.js";
import { parseListeningPorts } from "../src/tools/stackStatus.js";
import { SERVER_NAME, SERVER_VERSION } from "../src/version.js";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
};

const registry = createToolRegistry(loadEnvironment());
const tools = registry.list();

describe("server identity stays in sync with the package", () => {
  it("reports the package version", () => {
    assert.equal(SERVER_VERSION, packageJson.version);
  });

  it("reports the package name", () => {
    assert.equal(SERVER_NAME, packageJson.name);
  });
});

describe("tool registry contract", () => {
  it("registers a stable, unique set of tool names", () => {
    const names = tools.map((tool) => tool.name);
    assert.deepEqual(names, [...new Set(names)], "tool names must be unique");
    assert.ok(names.length > 0);
  });

  it("returns tools in a deterministic order across calls", () => {
    const first = createToolRegistry(loadEnvironment())
      .list()
      .map((tool) => tool.name);
    const second = createToolRegistry(loadEnvironment())
      .list()
      .map((tool) => tool.name);

    assert.deepEqual(first, second);
  });

  it("declares an outputSchema wherever structured content is returned", () => {
    const missing = tools.filter((tool) => !tool.outputSchema).map((tool) => tool.name);
    assert.deepEqual(missing, [], `tools without outputSchema: ${missing.join(", ")}`);
  });

  it("gives every tool an object input schema and a description", () => {
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, "object", `${tool.name} inputSchema.type`);
      assert.ok(tool.description.length > 10, `${tool.name} needs a real description`);
    }
  });

  it("makes every tool resolvable by name", () => {
    for (const tool of tools) {
      assert.equal(registry.get(tool.name)?.name, tool.name);
    }

    assert.equal(registry.get("does_not_exist"), undefined);
  });

  it("never marks a write-capable tool as read-only", () => {
    const writeTools = ["query_execute", "db_create", "user_create", "grant_manage", "db_import", "php_cli_run"];

    for (const name of writeTools) {
      const tool = registry.get(name);
      assert.ok(tool, `${name} should exist`);
      assert.notEqual(tool?.annotations?.readOnlyHint, true, `${name} must not claim readOnlyHint`);
    }
  });

  it("marks the tool that reaches the network as open-world", () => {
    assert.equal(registry.get("diagram_render")?.annotations?.openWorldHint, true);
  });

  it("gates every destructive tool behind confirmation", () => {
    const destructive = tools.filter((tool) => tool.annotations?.destructiveHint === true);
    assert.ok(destructive.length > 0);

    for (const tool of destructive) {
      // php_cli_run is gated by its scripts root rather than a confirmed flag.
      if (tool.name === "php_cli_run") {
        continue;
      }

      assert.ok(requiresConfirmation(tool), `${tool.name} is destructive and must be confirmation-gated`);
    }
  });

  it("keeps `confirmed` optional so the user can be asked instead", () => {
    // If the schema forced `confirmed`, an agent would always supply it and the
    // elicitation prompt would never reach the user.
    for (const tool of tools.filter(requiresConfirmation)) {
      assert.ok(
        !tool.inputSchema.required?.includes("confirmed"),
        `${tool.name} must not mark "confirmed" as required`,
      );
    }
  });
});

describe("stack_status port detection", () => {
  const netstat = [
    "Active Connections",
    "",
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    0.0.0.0:3306           0.0.0.0:0              LISTENING       4321",
    "  TCP    192.168.1.10:52344     93.184.216.34:80       ESTABLISHED     9876",
    "  TCP    127.0.0.1:52345        127.0.0.1:445          TIME_WAIT       0",
    "  UDP    0.0.0.0:5353           *:*                                    1234",
  ].join("\n");

  const ports = parseListeningPorts(netstat);

  it("detects a genuinely listening port", () => {
    assert.ok(ports.has(3306));
  });

  it("does not report a remote port of an outbound connection as in use", () => {
    assert.ok(!ports.has(80), "port 80 is the remote end of an ESTABLISHED connection, not a local listener");
  });

  it("ignores non-listening TCP states", () => {
    assert.ok(!ports.has(445));
  });

  it("counts UDP bindings", () => {
    assert.ok(ports.has(5353));
  });
});

describe("JSON row parsing survives values that break tab splitting", () => {
  it("keeps a value containing a tab intact", () => {
    const [row] = parseJsonRows<{ name: string }>(String.raw`{"name": "con\ttab"}`);
    assert.equal(row?.name, "con\ttab");
  });

  it("keeps a value containing a newline intact", () => {
    const [row] = parseJsonRows<{ name: string }>(String.raw`{"name": "linea1\nlinea2"}`);
    assert.equal(row?.name, "linea1\nlinea2");
  });

  it("distinguishes NULL from the empty string", () => {
    const [row] = parseJsonRows<{ a: string | null; b: string }>('{"a": null, "b": ""}');
    assert.equal(row?.a, null);
    assert.equal(row?.b, "");
  });

  it("keeps quotes and backslashes intact", () => {
    const [row] = parseJsonRows<{ v: string }>(String.raw`{"v": "com\"illa y \\ barra"}`);
    assert.equal(row?.v, 'com"illa y \\ barra');
  });

  it("preserves accented text", () => {
    const [row] = parseJsonRows<{ v: string }>('{"v": "José Núñez"}');
    assert.equal(row?.v, "José Núñez");
  });

  it("reads one document per line and ignores blank lines", () => {
    const rows = parseJsonRows<{ i: number }>('{"i": 1}\r\n\r\n{"i": 2}\n');
    assert.deepEqual(rows, [{ i: 1 }, { i: 2 }]);
  });

  it("ignores non-JSON noise such as a stray warning line", () => {
    const rows = parseJsonRows<{ i: number }>('Warning: something\n{"i": 1}');
    assert.deepEqual(rows, [{ i: 1 }]);
  });

  it("fails loudly on a truncated document instead of returning wrong data", () => {
    assert.throws(() => parseJsonRows('{"i": 1'));
  });
});

describe("grants_inspect output parsing", () => {
  // Verbatim shape returned by the MySQL CLI for SHOW GRANTS.
  const showGrants = [
    "Grants for mcp_test_user@localhost",
    "GRANT USAGE ON *.* TO `mcp_test_user`@`localhost` IDENTIFIED BY PASSWORD '*959E55D1'",
    "GRANT SELECT, INSERT ON `xampp_mcp_test_2026`.* TO `mcp_test_user`@`localhost`",
  ].join("\r\n");

  const grants = parseGrants(showGrants);

  it("drops the 'Grants for ...' header row", () => {
    assert.ok(
      !grants.some((grant) => grant.startsWith("Grants for")),
      `header leaked into results: ${JSON.stringify(grants)}`,
    );
  });

  it("keeps every real GRANT statement", () => {
    assert.equal(grants.length, 2);
    assert.ok(grants[0]?.startsWith("GRANT USAGE"));
    assert.ok(grants[1]?.startsWith("GRANT SELECT, INSERT"));
  });

  it("ignores blank lines", () => {
    assert.deepEqual(parseGrants("\r\n\r\n"), []);
  });
});

describe("a failed remote render must not be mistaken for a diagram", () => {
  // Verbatim shape Kroki returns on failure: HTTP 500 whose body is a rendered
  // SVG *error image*, not a JSON error. Captured from kroki.io on 2026-08-08.
  const krokiErrorImage = [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="309" height="26" version="1.1">',
    '<rect fill="#fff5f7" width="309" height="26"/>',
    '<text id="text" fill="#cd0930">Error 500: Internal Server Error</text>',
    "</svg>",
  ].join("");

  it("rejects the error image even though it is valid SVG", () => {
    // The regression this guards is dropping the status check as redundant,
    // reasoning that the payload check already proves the response is SVG. It
    // does not: this body is SVG. Without the status check the tool would write
    // Kroki's red error picture to disk and return it as the user's diagram.
    assert.ok(krokiErrorImage.toLowerCase().includes("<svg"), "precondition: the error body is SVG");

    assert.throws(
      () => svgFromRenderResponse(500, krokiErrorImage),
      /Remote Mermaid render failed \(500\)/,
      "an SVG body must not rescue a non-2xx response",
    );
  });

  it("rejects a non-2xx response whatever the body says", () => {
    assert.throws(() => svgFromRenderResponse(404, "<svg></svg>"), /render failed \(404\)/);
    assert.throws(() => svgFromRenderResponse(0, "<svg></svg>"), /render failed \(0\)/);
    assert.throws(() => svgFromRenderResponse(302, "<svg></svg>"), /render failed \(302\)/);
  });

  it("rejects a 200 that is not SVG at all", () => {
    assert.throws(() => svgFromRenderResponse(200, "upstream timeout"), /did not return valid SVG/);
  });

  it("returns the payload on a real success", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><g id="nave"/></svg>';
    assert.equal(svgFromRenderResponse(200, svg), svg);
    assert.equal(svgFromRenderResponse(299, svg), svg, "the whole 2xx range counts as success");
  });
});
