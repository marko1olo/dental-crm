import crypto from "node:crypto";
import {
	buildConfigAuditSummaryLineRu,
	configAuditSnapshotSchema,
	type ClinicConfigBundleV2,
	type ConfigAuditSnapshot,
	type SettingScopeType,
} from "@dental/shared";
import type { TenantDb } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { invalidateStaffSessionCache } from "../../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../../security/permissionsModules/permissionGuards.js";
import {
	applySettingsBatchUpdate,
	resolveEffectiveSettings,
} from "../clinicSettingsEngine.js";
import { prepareConfigBundleApplyPlan } from "./configBundleAuditSnapshot.pure.js";
import {
	assertBranchInOrg,
	loadExplicitTargetSettingKeys,
	persistRoleMatrixOverrideInTx,
	recordConfigBundleApplyAuditInTx,
	resolveValidAuditActorId,
} from "./configBundleRepo.js";
import { roleMatrixOverridesSchema } from "./configBundleSecurity.pure.js";
import {
	type ConfigBundleApplyResult,
	ConfigBundleValidationError,
} from "./configBundleTypes.js";

export async function applyConfigBundleInTx(input: {
	readonly organizationId: string;
	readonly targetClinicId?: string | null | undefined;
	readonly selectedKeys: readonly string[];
	readonly bundle: ClinicConfigBundleV2;
	readonly applyRoleMatrix?: boolean | undefined;
	readonly reason?: string | undefined;
	readonly actorUserId?: string | null | undefined;
	readonly actorDisplayName?: string | null | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigBundleApplyResult> {
	const run = async (tx: TenantDb): Promise<ConfigBundleApplyResult> => {
		const targetClinicId = input.targetClinicId ?? null;
		const targetScope: SettingScopeType = targetClinicId ? "branch" : "org";
		const targetScopeId = targetClinicId ?? input.organizationId;

		let targetBranchName: string | null = null;
		if (targetClinicId) {
			const branch = await assertBranchInOrg(
				tx,
				input.organizationId,
				targetClinicId,
			);
			targetBranchName = branch.name;
		}

		const effectiveBefore = await resolveEffectiveSettings(input.organizationId, {
			branchId: targetClinicId ?? undefined,
			tx,
		});
		const explicitTargetKeys = await loadExplicitTargetSettingKeys(
			tx,
			input.organizationId,
			targetScope,
			targetScopeId,
		);

		const {
			items,
			skippedProtectedKeys,
			addedSnapshotItems,
			changedSnapshotItems,
		} = prepareConfigBundleApplyPlan({
			selectedKeys: input.selectedKeys,
			bundleSettings: input.bundle.settings,
			targetScope,
			targetScopeId,
			effectiveBefore,
			explicitTargetKeys,
		});

		const willAttemptRoleMatrix =
			input.applyRoleMatrix === true &&
			targetScope === "org" &&
			Boolean(input.bundle.roleMatrixOverrides);

		// Phase 1 (defense in depth): validate role matrix BEFORE any DB write in applySettingsBatchUpdate
		let validatedRoleMatrix: Record<string, Record<string, unknown>> | null = null;
		if (willAttemptRoleMatrix) {
			const parsedMatrix = roleMatrixOverridesSchema.safeParse(
				input.bundle.roleMatrixOverrides,
			);
			if (!parsedMatrix.success) {
				throw new ConfigBundleValidationError(
					"Некорректная структура матрицы прав доступа в конфигурационном пакете.",
				);
			}
			validatedRoleMatrix = parsedMatrix.data;
		}

		const batchId =
			items.length > 0 || willAttemptRoleMatrix ? crypto.randomUUID() : null;
		const resolvedReason =
			input.reason ??
			(targetBranchName
				? `Клонирование конфигурации в филиал «${targetBranchName}» (${input.bundle.sourceOrganizationName})`
				: targetClinicId
					? `Клонирование конфигурации в филиал (${input.bundle.sourceOrganizationName})`
					: `Применение конфигурации организации (${input.bundle.sourceOrganizationName})`);

		let appliedKeys: string[] = [];
		if (items.length > 0 && batchId) {
			const batchResult = await applySettingsBatchUpdate({
				organizationId: input.organizationId,
				items: items.map((item) => ({ ...item })),
				changeSource: "branch_clone",
				batchId,
				actorUserId: input.actorUserId,
				actorDisplayName: input.actorDisplayName,
				reason: resolvedReason,
				tx,
			});
			appliedKeys = batchResult.updatedKeys;
		}

		let roleMatrixUpdated = false;
		if (validatedRoleMatrix && batchId) {
			roleMatrixUpdated = await persistRoleMatrixOverrideInTx(tx, {
				organizationId: input.organizationId,
				batchId,
				nextMatrix: validatedRoleMatrix,
				actorUserId: input.actorUserId,
				actorDisplayName: input.actorDisplayName,
				reason: resolvedReason,
			});
		}

		let summaryLineRu: string | null = null;
		let auditSnapshot: ConfigAuditSnapshot | null = null;
		const effectiveBatchId =
			batchId && (appliedKeys.length > 0 || roleMatrixUpdated) ? batchId : null;

		if (effectiveBatchId) {
			const appliedAt = new Date();
			const validAuditActorId = await resolveValidAuditActorId(
				tx,
				input.organizationId,
				input.actorUserId,
			);
			summaryLineRu = buildConfigAuditSummaryLineRu({
				targetScope,
				targetBranchName,
				added: addedSnapshotItems,
				changed: changedSnapshotItems,
				roleMatrixUpdated,
			});

			auditSnapshot = configAuditSnapshotSchema.parse({
				batchId: effectiveBatchId,
				targetScope,
				targetClinicId,
				targetBranchName,
				sourceOrganizationName: input.bundle.sourceOrganizationName,
				sourceBranchName: input.bundle.sourceBranchName ?? null,
				actorUserId: validAuditActorId,
				actorDisplayName: input.actorDisplayName ?? null,
				appliedAt: appliedAt.toISOString(),
				appliedCount: appliedKeys.length,
				roleMatrixUpdated,
				revertedAt: null,
				revertBatchId: null,
				reason: resolvedReason,
				summaryLineRu,
				added: addedSnapshotItems,
				changed: changedSnapshotItems,
				skippedProtectedCount: skippedProtectedKeys.length,
			});

			await recordConfigBundleApplyAuditInTx(tx, {
				organizationId: input.organizationId,
				effectiveBatchId,
				summaryLineRu,
				validAuditActorId,
				actorDisplayName: input.actorDisplayName,
				auditSnapshot,
				appliedAt,
			});
		}

		return {
			batchId: effectiveBatchId,
			targetScope,
			targetClinicId,
			appliedCount: appliedKeys.length,
			appliedKeys,
			roleMatrixUpdated,
			skippedProtectedKeys,
			summaryLineRu,
			auditSnapshot,
		};
	};

	const result = input.tx
		? await run(input.tx)
		: await withTenantWriteCtx(input.organizationId, run);

	if (result.roleMatrixUpdated) {
		invalidateRoleMatrixCache(input.organizationId);
		invalidateStaffSessionCache(undefined, input.organizationId);
	}

	return result;
}
