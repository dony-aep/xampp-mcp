import type { AppEnvironment } from "../config/env.js";

import { createDbCreateTool } from "./dbCreate.js";
import { createDbExportTool } from "./dbExport.js";
import { createDbImportTool } from "./dbImport.js";
import { createDbInspectTool } from "./dbInspect.js";
import { createDiagramErTool } from "./diagramEr.js";
import { createDiagramRenderTool } from "./diagramRender.js";
import { createGrantManageTool } from "./grantManage.js";
import { createGrantsInspectTool } from "./grantsInspect.js";
import { createPhpCliRunTool } from "./phpCliRun.js";
import { createQueryExecuteTool } from "./queryExecute.js";
import { createQueryReadonlyTool } from "./queryReadonly.js";
import { createStackStatusTool } from "./stackStatus.js";
import { createUserCreateTool } from "./userCreate.js";
import type { RegisteredTool, ToolRegistry } from "./types.js";

export function createToolRegistry(environment: AppEnvironment): ToolRegistry {
  // Order is stable and deterministic: the 2026-07-28 revision asks servers to
  // return tools in a deterministic order so clients can cache tools/list.
  const tools: RegisteredTool[] = [
    createStackStatusTool(environment),
    createQueryReadonlyTool(environment),
    createQueryExecuteTool(environment),
    createDbInspectTool(environment),
    createDbCreateTool(environment),
    createUserCreateTool(environment),
    createGrantManageTool(environment),
    createGrantsInspectTool(environment),
    createDbExportTool(environment),
    createDbImportTool(environment),
    createPhpCliRunTool(environment),
    createDiagramErTool(environment),
    createDiagramRenderTool(environment),
  ];

  const toolMap = new Map<string, RegisteredTool>();
  for (const tool of tools) {
    toolMap.set(tool.name, tool);
  }

  return {
    list: () => tools,
    get: (name: string) => toolMap.get(name),
  };
}
