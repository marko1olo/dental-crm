/**
 * configBundleService.ts — Thin facade for Config-as-Code & Branch Clone (S6 / W23-E).
 *
 * Preserves 100% backward compatibility of all public exports by re-exporting from `./configBundleModules/*`.
 */

export {
	type ConfigBundleApplyResult,
	type ConfigBundleDiffReport,
	ConfigBundleNotFoundError,
	ConfigBundleValidationError,
	type ConfigDiffEntry,
	type ConfigDiffRiskLevel,
	type ConfigDiffSkippedEntry,
	type ConfigDiffUnchangedEntry,
} from "./configBundleModules/configBundleTypes.js";
export {
	exportClinicConfigBundle,
	previewConfigBundleDiff,
} from "./configBundleModules/configBundleExportAndDiff.js";
export { applyConfigBundleInTx } from "./configBundleModules/configBundleApplyAndAudit.js";
export {
	getConfigBundleAuditSnapshotByBatchId,
	listConfigBundleAuditSnapshots,
} from "./configBundleModules/configBundleAuditHistory.js";
