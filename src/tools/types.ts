import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/server";

import type { AppEnvironment } from "../config/env.js";

export interface ToolContext {
  environment: AppEnvironment;
}

export interface JsonSchemaObject {
  type: "object";
  properties?: Record<string, object>;
  required?: string[];
  additionalProperties?: boolean;
  description?: string;
}

export interface RegisteredTool {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
  /**
   * Shape of `structuredContent`. Required by the 2026-07-28 revision for any
   * tool that returns structured output, and used by clients to validate it.
   */
  outputSchema?: JsonSchemaObject;
  annotations?: ToolAnnotations;
  handler: (args: Record<string, unknown>) => Promise<CallToolResult>;
}

export interface ToolRegistry {
  list: () => RegisteredTool[];
  get: (name: string) => RegisteredTool | undefined;
}
