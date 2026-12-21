/**
 * @file apps/web/src/helpers/index.ts
 * @description Layer 5 Barrel export for all decomposed helper modules.
 */

export * from "./types";
export type { SettingsTabGroup } from "./types";
export * from "./guardUtils";
export * from "./workflowErrors";
export * from "./sanpinHelpers";
export * from "./patientFormatters";
export * from "./financialHelpers";
export * from "./clinicalCalculations";
export * from "./dateHelpers";
export * from "./documentFormatters";
export * from "./documentDrafts";
export * from "../appHelpers/imagingHelpers";
export * from "./storageHelpers";
export * from "./telegramHelpers";
export * from "./speechHelpers";
export * from "./uiRenderHelpers";
export * from "./remainingHelpers";
// Explicit re-exports to resolve wildcard collision between barrel modules (TS2308)
export {
	isDocumentIngestionTarget,
	isImportSourceKind,
} from "./documentFormatters";
export {
	imagingViewerLocalStoragePrefix,
	localImagingFolderStorageKey,
} from "./storageHelpers";
export {
	dicomWorkbenchDraftStoreName,
	mprWorkbenchDraftStoreName,
} from "./speechHelpers";
