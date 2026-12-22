/**
 * @file index.ts
 * @description Сборка и экспорт системных десктопных инструментов рабочей станции DENTE CRM.
 */

import type { AnyDentalToolEntry } from "../types.js";
import { launchWorkstationAppTool } from "./appLauncherTools.js";
import { desktopClipboardTool } from "./clipboardTools.js";
import {
	listPatientStudyDirectoryTool,
	openPatientDropzoneFolderTool,
	readClinicalFileTool,
	readLocalClinicalFileTool,
	replaceFileContentTool,
	searchWorkstationFilesTool,
	writeClinicalFileTool,
} from "./fileIoTools.js";
import { desktopInputTool } from "./guiInputTools.js";
import {
	callLocalMcpToolTool,
	listLocalMcpToolsTool,
	readLocalMcpResourceTool,
} from "./hardwareMcpBridgeTools.js";
import { runWorkstationCommandTool } from "./processExecutionTools.js";
import { desktopProcessesTool } from "./processListTools.js";
import { scheduleTool } from "./scheduleEngineTools.js";
import { captureWorkstationScreenTool } from "./screenCaptureTools.js";
import { desktopSystemStatusTool } from "./systemStatusTools.js";
import { manageTaskTool } from "./taskEngineTools.js";
import { desktopUiTreeTool } from "./uiAutomationTools.js";
import { desktopWindowsTool } from "./windowControlTools.js";

export * from "./appLauncherPaths.js";
export * from "./appLauncherTools.js";
export * from "./clipboardTools.js";
export * from "./cronScheduleParser.js";
export * from "./desktopSecurity.js";
export * from "./desktopTypes.js";
export * from "./fileIoTools.js";
export * from "./guiInputTools.js";
export * from "./hardwareMcpBridge.js";
export * from "./hardwareMcpBridgeTools.js";
export * from "./hwAgentClient.js";
export * from "./mcpFiscalHandlers.js";
export * from "./mcpRegistry.js";
export * from "./mcpSensorHandlers.js";
export * from "./processExecutionHelper.js";
export * from "./processExecutionTools.js";
export * from "./processListTools.js";
export * from "./scheduleEngineTools.js";
export * from "./scheduleManager.js";
export * from "./screenCaptureHelper.js";
export * from "./screenCaptureTools.js";
export * from "./securityConstants.js";
export * from "./systemStatusTools.js";
export * from "./taskEngineTools.js";
export * from "./taskManager.js";
export * from "./taskProcessActions.js";
export * from "./uiAutomationTools.js";
export * from "./windowControlTools.js";

/**
 * Полный реестр инструментов рабочей станции врача DENTE Desktop (.EXE / Native)
 */
export const desktopSystemTools: readonly AnyDentalToolEntry[] = [
	readClinicalFileTool,
	readLocalClinicalFileTool,
	writeClinicalFileTool,
	replaceFileContentTool,
	searchWorkstationFilesTool,
	listPatientStudyDirectoryTool,
	openPatientDropzoneFolderTool,
	runWorkstationCommandTool,
	manageTaskTool,
	scheduleTool,
	launchWorkstationAppTool,
	captureWorkstationScreenTool,
	callLocalMcpToolTool,
	listLocalMcpToolsTool,
	readLocalMcpResourceTool,
	desktopWindowsTool,
	desktopClipboardTool,
	desktopInputTool,
	desktopUiTreeTool,
	desktopProcessesTool,
	desktopSystemStatusTool,
] as const;
