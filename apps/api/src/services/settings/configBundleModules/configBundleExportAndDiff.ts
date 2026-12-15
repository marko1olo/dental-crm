import {
	clinicConfigBundleV2Schema,
	SETTINGS_REGISTRY,
	type ClinicConfigBundleV2,
	type SettingScopeType,
} from "@dental/shared";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { resolveEffectiveSettings } from "../clinicSettingsEngine.js";
import {
	assertBranchInOrg,
	loadExplicitTargetSettingKeys,
	loadOrgExportRows,
	loadOrgWorkspaceFeatureFlags,
} from "./configBundleRepo.js";
import {
	computeConfigBundleDiffEntries,
	isProtectedSettingKey,
	readSanitizedRoleMatrixOverrides,
	stableValuesEqual,
} from "./configBundleSecurity.pure.js";
import type { ConfigBundleDiffReport } from "./configBundleTypes.js";

export async function exportClinicConfigBundle(input: {
	readonly organizationId: string;
	readonly clinicId?: string | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ClinicConfigBundleV2> {
	const run = async (tx: TenantDb): Promise<ClinicConfigBundleV2> => {
		const { org, secretKeyRows, chairRows } = await loadOrgExportRows(
			tx,
			input.organizationId,
			input.clinicId,
		);

		let branchName: string | null = null;
		if (input.clinicId) {
			const branch = await assertBranchInOrg(
				tx,
				input.organizationId,
				input.clinicId,
			);
			branchName = branch.name;
		}

		const resolved = await resolveEffectiveSettings(input.organizationId, {
			branchId: input.clinicId,
			tx,
		});

		const exportedSettings: Record<string, unknown> = {};
		const requiredSecretKeysSet = new Set<string>();

		for (const def of SETTINGS_REGISTRY) {
			if (def.isSecret) {
				requiredSecretKeysSet.add(def.key);
				continue;
			}
			if (isProtectedSettingKey(def.key, def)) {
				continue;
			}
			const entry = resolved[def.key];
			exportedSettings[def.key] = entry ? entry.value : def.defaultValue;
		}

		// Собираем ТОЛЬКО имена секретных ключей из сейфа (без ciphertext, maskedHint и значений).
		for (const row of secretKeyRows) {
			if (row.secretKey.trim().length > 0) {
				requiredSecretKeysSet.add(row.secretKey);
			}
		}

		const exportedChairs = chairRows.map((row) => ({
			name: row.name,
			...(row.specializations ? { specialty: row.specializations } : {}),
			...(row.workingHours !== null && row.workingHours !== undefined
				? { workingHours: row.workingHours }
				: {}),
		}));

		const roleMatrixOverrides = readSanitizedRoleMatrixOverrides(
			org.workspaceFeatureFlags,
		);

		return clinicConfigBundleV2Schema.parse({
			schemaVersion: 2,
			exportedAt: new Date().toISOString(),
			sourceOrganizationName: org.name,
			sourceBranchName: branchName,
			scope: input.clinicId ? "branch" : "org",
			settings: exportedSettings,
			...(roleMatrixOverrides ? { roleMatrixOverrides } : {}),
			...(exportedChairs.length > 0 ? { chairs: exportedChairs } : {}),
			requiredSecretKeys: Array.from(requiredSecretKeysSet).sort(),
		});
	};

	return input.tx
		? run(input.tx)
		: withTenantReadCtx(input.organizationId, run);
}

export async function previewConfigBundleDiff(input: {
	readonly organizationId: string;
	readonly sourceClinicId?: string | undefined;
	readonly sourceBundle?: ClinicConfigBundleV2 | undefined;
	readonly targetClinicId?: string | null | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigBundleDiffReport> {
	const run = async (tx: TenantDb): Promise<ConfigBundleDiffReport> => {
		let sourceBundle: ClinicConfigBundleV2;
		if (input.sourceBundle) {
			sourceBundle = input.sourceBundle;
		} else if (input.sourceClinicId) {
			sourceBundle = await exportClinicConfigBundle({
				organizationId: input.organizationId,
				clinicId: input.sourceClinicId,
				tx,
			});
		} else {
			sourceBundle = await exportClinicConfigBundle({
				organizationId: input.organizationId,
				tx,
			});
		}

		const targetClinicId = input.targetClinicId ?? null;
		const targetScope: SettingScopeType = targetClinicId ? "branch" : "org";
		let targetBranchName: string | null = null;
		if (targetClinicId) {
			const branch = await assertBranchInOrg(
				tx,
				input.organizationId,
				targetClinicId,
			);
			targetBranchName = branch.name;
		}

		const targetScopeId = targetClinicId ?? input.organizationId;
		const targetOrgFlags = await loadOrgWorkspaceFeatureFlags(
			tx,
			input.organizationId,
		);
		const targetResolved = await resolveEffectiveSettings(input.organizationId, {
			branchId: targetClinicId ?? undefined,
			tx,
		});
		const explicitTargetKeys = await loadExplicitTargetSettingKeys(
			tx,
			input.organizationId,
			targetScope,
			targetScopeId,
		);

		const { added, changed, unchanged, skippedProtectedKeys } =
			computeConfigBundleDiffEntries({
				bundleSettings: sourceBundle.settings,
				targetScope,
				targetResolved,
				explicitTargetKeys,
			});

		const currentRoleMatrix = readSanitizedRoleMatrixOverrides(targetOrgFlags);
		const roleMatrixChanged =
			targetScope === "org" &&
			Boolean(sourceBundle.roleMatrixOverrides) &&
			!stableValuesEqual(
				currentRoleMatrix ?? {},
				sourceBundle.roleMatrixOverrides ?? {},
			);

		return {
			targetScope,
			targetClinicId,
			targetBranchName,
			sourceBundle,
			added,
			changed,
			unchanged,
			skippedProtectedKeys,
			requiredSecretKeys: sourceBundle.requiredSecretKeys,
			roleMatrixChanged,
		};
	};

	return input.tx
		? run(input.tx)
		: withTenantReadCtx(input.organizationId, run);
}
