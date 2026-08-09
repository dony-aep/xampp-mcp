import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CLIENT_CAPABILITIES_META_KEY, type ServerContext } from "@modelcontextprotocol/server";

import {
  buildConfirmationRequest,
  buildStartMysqlRequest,
  clientCanElicit,
  readConfirmation,
  requiresConfirmation,
} from "../src/runtime/confirmation.js";
import { loadEnvironment } from "../src/config/env.js";
import { createToolRegistry } from "../src/tools/registry.js";
import type { RegisteredTool } from "../src/tools/types.js";

const registry = createToolRegistry(loadEnvironment());

/** Only the two fields the confirmation gate reads. */
function fakeContext(options: {
  envelope?: Record<string, unknown>;
  inputResponses?: Record<string, unknown>;
}): ServerContext {
  return {
    mcpReq: {
      envelope: options.envelope,
      inputResponses: options.inputResponses,
    },
  } as unknown as ServerContext;
}

function modernEnvelope(capabilities: Record<string, unknown>): Record<string, unknown> {
  return { [CLIENT_CAPABILITIES_META_KEY]: capabilities };
}

interface ConfirmRequest {
  params: { message: string; requestedSchema: Record<string, unknown> };
}

function confirmRequestOf(result: unknown): ConfirmRequest {
  const request = (result as { inputRequests?: Record<string, ConfirmRequest> }).inputRequests?.confirm;
  assert.ok(request, "the result must carry a 'confirm' input request");
  return request;
}

function requestOf(tool: RegisteredTool, args: Record<string, unknown>): ConfirmRequest {
  return confirmRequestOf(buildConfirmationRequest(tool, args));
}

describe("clientCanElicit", () => {
  it("says yes when a 2026-era envelope declares elicitation", () => {
    const ctx = fakeContext({ envelope: modernEnvelope({ elicitation: {} }) });
    assert.equal(clientCanElicit(ctx, undefined), true);
  });

  it("says no when a 2026-era envelope declares capabilities without elicitation", () => {
    const ctx = fakeContext({ envelope: modernEnvelope({ sampling: {} }) });
    assert.equal(clientCanElicit(ctx, undefined), false);
  });

  it("does not fall back to initialize when the envelope already answered", () => {
    // A modern client that declared no elicitation must not be rescued by a
    // stale initialize-era capability set.
    const ctx = fakeContext({ envelope: modernEnvelope({}) });
    assert.equal(clientCanElicit(ctx, { elicitation: {} }), false);
  });

  it("uses the initialize-declared capabilities on a 2025-era connection", () => {
    const ctx = fakeContext({});
    assert.equal(clientCanElicit(ctx, { elicitation: {} }), true);
  });

  it("says no on a 2025-era connection that declared nothing", () => {
    const ctx = fakeContext({});
    assert.equal(clientCanElicit(ctx, undefined), false);
    assert.equal(clientCanElicit(ctx, {}), false);
  });
});

describe("readConfirmation", () => {
  it("returns undefined before the user has been asked", () => {
    assert.equal(readConfirmation(fakeContext({})), undefined);
  });

  it("returns true when the user accepted, with no body to read", () => {
    const ctx = fakeContext({ inputResponses: { confirm: { action: "accept" } } });
    assert.equal(readConfirmation(ctx), true);
  });

  it("returns true on accept even if the client echoes an empty body", () => {
    const ctx = fakeContext({ inputResponses: { confirm: { action: "accept", content: {} } } });
    assert.equal(readConfirmation(ctx), true);
  });

  it("returns false when the user declined", () => {
    const ctx = fakeContext({ inputResponses: { confirm: { action: "decline" } } });
    assert.equal(readConfirmation(ctx), false);
  });

  it("returns false when the user cancelled", () => {
    const ctx = fakeContext({ inputResponses: { confirm: { action: "cancel" } } });
    assert.equal(readConfirmation(ctx), false);
  });

  it("returns undefined when some other input was answered but not ours", () => {
    const ctx = fakeContext({ inputResponses: { somethingElse: { action: "accept", content: {} } } });
    assert.equal(readConfirmation(ctx), undefined);
  });
});

describe("requiresConfirmation", () => {
  it("recognizes the write-capable tools", () => {
    for (const name of ["db_create", "query_execute", "db_import", "db_export", "user_create", "grant_manage"]) {
      const tool = registry.get(name);
      assert.ok(tool, `${name} should exist`);
      assert.equal(requiresConfirmation(tool!), true, `${name} should be gated`);
    }
  });

  it("leaves read-only tools alone", () => {
    for (const name of ["stack_status", "query_readonly", "db_inspect", "grants_inspect"]) {
      const tool = registry.get(name);
      assert.ok(tool, `${name} should exist`);
      assert.equal(requiresConfirmation(tool!), false, `${name} should not be gated`);
    }
  });
});

describe("the prompt the user actually sees", () => {
  const dbCreate = registry.get("db_create")!;

  it("names the database being created", () => {
    const request = requestOf(dbCreate, { database: "ventas_2026" });
    assert.match(request.params.message, /ventas_2026/);
  });

  it("warns that an import may replace existing tables", () => {
    const request = requestOf(registry.get("db_import")!, { database: "ventas", inputPath: "dump.sql" });
    assert.match(request.params.message, /ventas/);
    assert.match(request.params.message, /drop and replace|replace existing/i);
  });

  it("shows the actual SQL for query_execute rather than a generic label", () => {
    const sql = "DELETE FROM usuarios WHERE activo = 0";
    const request = requestOf(registry.get("query_execute")!, { sql, database: "tienda" });
    assert.ok(request.params.message.includes(sql), "the user must see what they are approving");
  });

  it("asks for no fields at all, because accept/decline is the answer", () => {
    // Regression guard. A required field here blocks the client's Accept
    // button until the user also fills it in, which is a dead end: the user
    // cannot approve the operation at all.
    const schema = requestOf(dbCreate, { database: "x" }).params.requestedSchema as {
      type: string;
      properties?: Record<string, unknown>;
      required?: string[];
    };

    assert.equal(schema.type, "object");
    assert.deepEqual(schema.required ?? [], [], "the confirmation prompt must not require any field");
    assert.deepEqual(Object.keys(schema.properties ?? {}), []);
  });

  it("tells the user the server will not start MySQL for them", () => {
    const request = confirmRequestOf(buildStartMysqlRequest("MySQL is not reachable at 127.0.0.1:3306."));

    assert.match(request.params.message, /XAMPP Control Panel/);
    assert.match(request.params.message, /will not start it for you/i);
  });

  it("asks for no fields on the retry prompt either", () => {
    // The same dead end as above, one builder over. `readConfirmation` reads
    // only the accept/decline action and never the response body, so a
    // required field here gates Accept behind a tick nothing consumes.
    const schema = confirmRequestOf(buildStartMysqlRequest("MySQL is not reachable.")).params
      .requestedSchema as {
      properties?: Record<string, unknown>;
      required?: string[];
    };

    assert.deepEqual(schema.required ?? [], [], "the retry prompt must not require any field");
    assert.deepEqual(Object.keys(schema.properties ?? {}), []);
  });
});
