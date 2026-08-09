#!/usr/bin/env node

import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { buildServer } from "./app.js";
import { SERVER_NAME } from "./version.js";

// `legacy: "serve"` keeps clients that still open with `initialize` working;
// clients on 2026-07-28 negotiate through `server/discover` instead.
serveStdio(buildServer, {
  legacy: "serve",
  // MCP logging is deprecated as of 2026-07-28; stderr is the prescribed
  // channel for stdio servers.
  onerror: (error) => {
    process.stderr.write(`[${SERVER_NAME}] ${error.stack ?? error.message}\n`);
  },
});
