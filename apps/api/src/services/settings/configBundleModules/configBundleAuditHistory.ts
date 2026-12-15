import {
	configAuditSnapshotSchema,
	type ConfigAuditSnapshot,
} from "@dental/shared";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import {
	loadClinicalConfigBundleAuditRows,
	loadLegacyBranchCloneAuditRows,
	loadOrgNameAndBranchMap,
	loadSettingsAuditStatusesByBatchIds,
	loadSingleBatchClinicalAndSettingsAuditRows,
} from "./configBundleAuditRepo.js";
import {
	buildFallbackSnapshotFromSettingsAuditRows,
	cleanAndResummarizeAuditSnapshot,
} from "./configBundleAuditSnapshot.pure.js";
import type { SettingsAuditRowProjection } from "./configBundleTypes.js";

export async function listConfigBundleAuditSnapshots(input: {
	readonly organizationId: string;
	readonly limit?: number | undefined;
	readonly targetClinicId?: string | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigAuditSnapshot[]> {
	const limit = Math.min(Math.max(input.limit ?? 30, 1), 100);

	const run = async (tx: TenantDb): Promise<ConfigAuditSnapshot[]> => {
		const clinicalRows = await loadClinicalConfigBundleAuditRows(
			tx,
			input.organizationId,
			limit * 2,
		);

		const snapshotsByBatch = new Map<string, ConfigAuditSnapshot>();
		const snapshotBatchIds: string[] = [];

		for (const row of clinicalRows) {
			const parsed = configAuditSnapshotSchema.safeParse(row.meta);
			if (!parsed.success) continue;
			const snap = parsed.data;
			if (input.targetClinicId && snap.targetClinicId !== input.targetClinicId) {
				continue;
			}
			const cleaned = cleanAndResummarizeAuditSnapshot(snap);
			snapshotsByBatch.set(cleaned.batchId, cleaned);
			snapshotBatchIds.push(cleaned.batchId);
		}

		if (snapshotBatchIds.length > 0) {
			const auditStatusRows = await loadSettingsAuditStatusesByBatchIds(
				tx,
				input.organizationId,
				snapshotBatchIds,
			);
			for (const statusRow of auditStatusRows) {
				if (!statusRow.revertedAt) continue;
				const currentSnap = snapshotsByBatch.get(statusRow.batchId);
				if (currentSnap && !currentSnap.revertedAt) {
					snapshotsByBatch.set(statusRow.batchId, {
						...currentSnap,
						revertedAt: statusRow.revertedAt.toISOString(),
						revertBatchId: statusRow.revertBatchId ?? null,
					});
				}
			}
		}

		if (snapshotsByBatch.size < limit) {
			const legacyRows = await loadLegacyBranchCloneAuditRows(
				tx,
				input.organizationId,
				limit * 10,
			);
			const missingByBatch = new Map<string, SettingsAuditRowProjection[]>();
			for (const row of legacyRows) {
				if (snapshotsByBatch.has(row.batchId)) continue;
				if (
					input.targetClinicId &&
					(row.scopeType !== "branch" || row.scopeId !== input.targetClinicId)
				) {
					continue;
				}
				const list = missingByBatch.get(row.batchId);
				if (list) {
					list.push(row);
				} else {
					missingByBatch.set(row.batchId, [row]);
				}
			}

			if (missingByBatch.size > 0) {
				const { orgName, branchNamesById } = await loadOrgNameAndBranchMap(
					tx,
					input.organizationId,
				);
				for (const [batchId, rows] of missingByBatch.entries()) {
					const built = buildFallbackSnapshotFromSettingsAuditRows({
						batchId,
						rows,
						orgName,
						branchNamesById,
					});
					if (built) {
						snapshotsByBatch.set(batchId, built);
					}
				}
			}
		}

		return Array.from(snapshotsByBatch.values())
			.sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
			.slice(0, limit);
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

export async function getConfigBundleAuditSnapshotByBatchId(input: {
	readonly organizationId: string;
	readonly batchId: string;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigAuditSnapshot | null> {
	const run = async (tx: TenantDb): Promise<ConfigAuditSnapshot | null> => {
		const { clinicalRow, auditRows } =
			await loadSingleBatchClinicalAndSettingsAuditRows(
				tx,
				input.organizationId,
				input.batchId,
			);

		if (clinicalRow) {
			const parsed = configAuditSnapshotSchema.safeParse(clinicalRow.meta);
			if (parsed.success) {
				const cleaned = cleanAndResummarizeAuditSnapshot(parsed.data);
				const revertedRow = auditRows.find((r) => r.revertedAt !== null);
				return {
					...cleaned,
					revertedAt: revertedRow?.revertedAt
						? revertedRow.revertedAt.toISOString()
						: cleaned.revertedAt,
					revertBatchId: revertedRow?.revertBatchId ?? cleaned.revertBatchId,
				};
			}
		}

		const branchCloneRows = auditRows.filter(
			(r) => r.changeSource === "branch_clone",
		);
		if (branchCloneRows.length === 0) {
			return null;
		}

		const { orgName, branchNamesById } = await loadOrgNameAndBranchMap(
			tx,
			input.organizationId,
		);
		return buildFallbackSnapshotFromSettingsAuditRows({
			batchId: input.batchId,
			rows: branchCloneRows,
			orgName,
			branchNamesById,
		});
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}
