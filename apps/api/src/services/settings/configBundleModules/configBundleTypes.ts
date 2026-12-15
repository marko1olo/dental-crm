import type {
	ClinicConfigBundleV2,
	ConfigAuditSnapshot,
	SettingScopeType,
} from "@dental/shared";

export const CONFIG_BUNDLE_ROLE_MATRIX_SETTING_KEY =
	"team.rbac.role_matrix_overrides";

export class ConfigBundleNotFoundError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigBundleNotFoundError";
	}
}

export class ConfigBundleValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigBundleValidationError";
	}
}

export type ConfigDiffRiskLevel = "safe" | "critical";

export interface ConfigDiffEntry {
	readonly key: string;
	readonly titleRu: string;
	readonly section: string;
	readonly subsection: string;
	readonly riskLevel: ConfigDiffRiskLevel;
	readonly currentValue: unknown;
	readonly nextValue: unknown;
}

export interface ConfigDiffUnchangedEntry {
	readonly key: string;
	readonly titleRu: string;
	readonly section: string;
	readonly value: unknown;
}

export interface ConfigDiffSkippedEntry {
	readonly key: string;
	readonly titleRu: string;
	readonly reasonRu: string;
}

export interface ConfigBundleDiffReport {
	readonly targetScope: "org" | "branch";
	readonly targetClinicId: string | null;
	readonly targetBranchName: string | null;
	readonly sourceBundle: ClinicConfigBundleV2;
	readonly added: readonly ConfigDiffEntry[];
	readonly changed: readonly ConfigDiffEntry[];
	readonly unchanged: readonly ConfigDiffUnchangedEntry[];
	readonly skippedProtectedKeys: readonly ConfigDiffSkippedEntry[];
	readonly requiredSecretKeys: readonly string[];
	readonly roleMatrixChanged: boolean;
}

export interface ConfigBundleApplyResult {
	readonly batchId: string | null;
	readonly targetScope: "org" | "branch";
	readonly targetClinicId: string | null;
	readonly appliedCount: number;
	readonly appliedKeys: readonly string[];
	readonly roleMatrixUpdated: boolean;
	readonly skippedProtectedKeys: readonly ConfigDiffSkippedEntry[];
	readonly summaryLineRu: string | null;
	readonly auditSnapshot: ConfigAuditSnapshot | null;
}

export interface SettingsAuditRowProjection {
	readonly batchId: string;
	readonly scopeType: string;
	readonly scopeId: string;
	readonly settingKey: string;
	readonly isSecret: boolean;
	readonly oldValueJson: unknown;
	readonly newValueJson: unknown;
	readonly changeSource: string;
	readonly actorUserId: string | null;
	readonly actorDisplayName: string | null;
	readonly reason: string | null;
	readonly createdAt: Date;
	readonly revertedAt: Date | null;
	readonly revertBatchId: string | null;
}

export interface PlannedSettingBatchItem {
	readonly scopeType: SettingScopeType;
	readonly scopeId: string;
	readonly key: string;
	readonly value: unknown;
}
