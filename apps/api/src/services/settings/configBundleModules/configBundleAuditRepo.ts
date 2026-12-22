import { and, desc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import {
	clinicalAuditLogs,
	clinics,
	organizations,
	settingsAuditLog,
} from "../../../db/schema.js";
import type { SettingsAuditRowProjection } from "./configBundleTypes.js";

export async function loadOrgNameAndBranchMap(
	tx: TenantDb,
	organizationId: string,
): Promise<{
	readonly orgName: string;
	readonly branchNamesById: Map<string, string>;
}> {
	const [orgRow] = await tx
		.select({ name: organizations.name })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const branchRows = await tx
		.select({ id: clinics.id, name: clinics.name })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId));
	return {
		orgName: orgRow?.name ?? "Организация",
		branchNamesById: new Map<string, string>(
			branchRows.map((b) => [b.id, b.name]),
		),
	};
}

export async function loadClinicalConfigBundleAuditRows(
	tx: TenantDb,
	organizationId: string,
	limitCount: number,
): Promise<ReadonlyArray<{ meta: unknown }>> {
	return tx
		.select({ meta: clinicalAuditLogs.meta })
		.from(clinicalAuditLogs)
		.where(
			and(
				eq(clinicalAuditLogs.organizationId, organizationId),
				eq(clinicalAuditLogs.entityType, "config_bundle"),
				eq(clinicalAuditLogs.action, "CONFIG_BUNDLE_APPLY"),
			),
		)
		.orderBy(desc(clinicalAuditLogs.createdAt), desc(clinicalAuditLogs.id))
		.limit(limitCount);
}

export async function loadSettingsAuditStatusesByBatchIds(
	tx: TenantDb,
	organizationId: string,
	batchIds: readonly string[],
): Promise<
	ReadonlyArray<{
		batchId: string;
		revertedAt: Date | null;
		revertBatchId: string | null;
	}>
> {
	return tx
		.select({
			batchId: settingsAuditLog.batchId,
			revertedAt: settingsAuditLog.revertedAt,
			revertBatchId: settingsAuditLog.revertBatchId,
		})
		.from(settingsAuditLog)
		.where(
			and(
				eq(settingsAuditLog.organizationId, organizationId),
				inArray(settingsAuditLog.batchId, [...batchIds]),
			),
		);
}

export async function loadLegacyBranchCloneAuditRows(
	tx: TenantDb,
	organizationId: string,
	limitCount: number,
): Promise<ReadonlyArray<SettingsAuditRowProjection>> {
	return tx
		.select()
		.from(settingsAuditLog)
		.where(
			and(
				eq(settingsAuditLog.organizationId, organizationId),
				eq(settingsAuditLog.changeSource, "branch_clone"),
			),
		)
		.orderBy(desc(settingsAuditLog.createdAt), desc(settingsAuditLog.id))
		.limit(limitCount);
}

export async function loadSingleBatchClinicalAndSettingsAuditRows(
	tx: TenantDb,
	organizationId: string,
	batchId: string,
): Promise<{
	readonly clinicalRow: { meta: unknown } | undefined;
	readonly auditRows: ReadonlyArray<SettingsAuditRowProjection>;
}> {
	const [clinicalRow] = await tx
		.select({ meta: clinicalAuditLogs.meta })
		.from(clinicalAuditLogs)
		.where(
			and(
				eq(clinicalAuditLogs.organizationId, organizationId),
				eq(clinicalAuditLogs.entityType, "config_bundle"),
				eq(clinicalAuditLogs.action, "CONFIG_BUNDLE_APPLY"),
				eq(clinicalAuditLogs.entityId, batchId),
			),
		)
		.orderBy(desc(clinicalAuditLogs.createdAt), desc(clinicalAuditLogs.id))
		.limit(1);

	const auditRows = await tx
		.select()
		.from(settingsAuditLog)
		.where(
			and(
				eq(settingsAuditLog.organizationId, organizationId),
				eq(settingsAuditLog.batchId, batchId),
			),
		)
		.orderBy(desc(settingsAuditLog.createdAt), desc(settingsAuditLog.id));

	return { clinicalRow, auditRows };
}
