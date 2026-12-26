import crypto from "node:crypto";
import type { ConfigAuditSnapshot, SettingScopeType } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/client.js";
import {
	chairs,
	clinicalAuditLogs,
	clinicEncryptedSecrets,
	clinics,
	clinicSettingsV2,
	organizations,
	settingsAuditLog,
	users,
} from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { ROLE_MATRIX_OVERRIDES_SETTING_KEY } from "../clinicSettingsEngine.js";
import { readSanitizedRoleMatrixOverrides } from "./configBundleSecurity.pure.js";
import { ConfigBundleNotFoundError } from "./configBundleTypes.js";

export async function assertBranchInOrg(
	tx: TenantDb,
	organizationId: string,
	clinicId: string,
): Promise<{ id: string; name: string }> {
	const [branch] = await tx
		.select({ id: clinics.id, name: clinics.name })
		.from(clinics)
		.where(
			and(
				eq(clinics.id, clinicId),
				eq(clinics.organizationId, organizationId),
			),
		)
		.limit(1);

	if (!branch) {
		throw new ConfigBundleNotFoundError(
			"Выбранный филиал не найден в текущей организации.",
		);
	}
	return branch;
}

export async function loadOrgExportRows(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string | undefined,
): Promise<{
	readonly org: {
		id: string;
		name: string;
		workspaceFeatureFlags: unknown;
	};
	readonly secretKeyRows: ReadonlyArray<{ secretKey: string }>;
	readonly chairRows: ReadonlyArray<{
		name: string;
		specializations: unknown;
		workingHours: unknown;
	}>;
}> {
	const [org] = await tx
		.select({
			id: organizations.id,
			name: organizations.name,
			workspaceFeatureFlags: organizations.workspaceFeatureFlags,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	if (!org) {
		throw new ConfigBundleNotFoundError("Организация не найдена.");
	}

	const secretKeyRows = await tx
		.select({ secretKey: clinicEncryptedSecrets.secretKey })
		.from(clinicEncryptedSecrets)
		.where(eq(clinicEncryptedSecrets.organizationId, organizationId));

	const chairConditions = [
		eq(chairs.organizationId, organizationId),
		eq(chairs.isActive, true),
	];
	if (clinicId) {
		chairConditions.push(eq(chairs.clinicId, clinicId));
	}

	const chairRows = await tx
		.select({
			name: chairs.name,
			specializations: chairs.specializations,
			workingHours: chairs.workingHours,
		})
		.from(chairs)
		.where(and(...chairConditions))
		.orderBy(asc(chairs.name));

	return { org, secretKeyRows, chairRows };
}

export async function loadExplicitTargetSettingKeys(
	tx: TenantDb,
	organizationId: string,
	scopeType: SettingScopeType,
	scopeId: string,
): Promise<Set<string>> {
	const rows = await tx
		.select({ settingKey: clinicSettingsV2.settingKey })
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, scopeType),
				eq(clinicSettingsV2.scopeId, scopeId),
			),
		);
	return new Set(rows.map((r) => r.settingKey));
}

export async function loadOrgWorkspaceFeatureFlags(
	tx: TenantDb,
	organizationId: string,
): Promise<unknown> {
	const [targetOrg] = await tx
		.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	return targetOrg?.workspaceFeatureFlags;
}

export async function persistRoleMatrixOverrideInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly batchId: string;
		readonly nextMatrix: Record<string, Record<string, unknown>>;
		readonly actorUserId?: string | null | undefined;
		readonly actorDisplayName?: string | null | undefined;
		readonly reason: string;
	},
): Promise<boolean> {
	const [org] = await tx
		.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.orderBy(asc(organizations.id))
		.for("no key update")
		.limit(1);

	if (!org) return false;

	const existingFlags = isPlainRecord(org.workspaceFeatureFlags)
		? org.workspaceFeatureFlags
		: {};
	const previousRoleMatrix = readSanitizedRoleMatrixOverrides(
		org.workspaceFeatureFlags,
	);
	await tx
		.update(organizations)
		.set({
			workspaceFeatureFlags: {
				...existingFlags,
				roleMatrixOverrides: params.nextMatrix,
			},
			updatedAt: new Date(),
		})
		.where(eq(organizations.id, params.organizationId));

	await tx.insert(settingsAuditLog).values({
		organizationId: params.organizationId,
		batchId: params.batchId,
		scopeType: "org",
		scopeId: params.organizationId,
		settingKey: ROLE_MATRIX_OVERRIDES_SETTING_KEY,
		isSecret: false,
		oldValueJson: previousRoleMatrix ?? null,
		newValueJson: params.nextMatrix,
		changeSource: "branch_clone",
		actorUserId: params.actorUserId ?? null,
		actorDisplayName: params.actorDisplayName ?? null,
		reason: params.reason,
	});

	return true;
}

export async function resolveValidAuditActorId(
	tx: TenantDb,
	organizationId: string,
	actorUserId?: string | null | undefined,
): Promise<string | null> {
	if (!actorUserId) return null;
	const [existingActor] = await tx
		.select({ id: users.id })
		.from(users)
		.where(
			and(
				eq(users.id, actorUserId),
				eq(users.organizationId, organizationId),
			),
		)
		.limit(1);
	return existingActor ? existingActor.id : null;
}

export async function recordConfigBundleApplyAuditInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly effectiveBatchId: string;
		readonly summaryLineRu: string;
		readonly validAuditActorId: string | null;
		readonly actorDisplayName?: string | null | undefined;
		readonly auditSnapshot: ConfigAuditSnapshot;
		readonly appliedAt: Date;
	},
): Promise<void> {
	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "config_bundle",
			entityId: params.effectiveBatchId,
			action: "config_bundle.apply",
			reason: params.summaryLineRu,
			actorUserId: params.validAuditActorId,
		},
		tx,
	);

	await tx.insert(clinicalAuditLogs).values({
		id: crypto.randomUUID(),
		organizationId: params.organizationId,
		actorUserId: params.validAuditActorId,
		userId: params.validAuditActorId,
		actorLogin: params.actorDisplayName ?? null,
		eventType: "CONFIG_BUNDLE_APPLY",
		action: "CONFIG_BUNDLE_APPLY",
		resourceType: "config_bundle",
		entityType: "config_bundle",
		entityId: params.effectiveBatchId,
		meta: params.auditSnapshot,
		createdAt: params.appliedAt,
	});
}
