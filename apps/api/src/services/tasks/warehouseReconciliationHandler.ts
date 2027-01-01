import { eq } from "drizzle-orm";
import { formatShortEntityCode, isValidUuid } from "@dental/shared";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { reverseVisitConsumablesTx } from "../../routes/inventory/storno/stornoOperationHandlers.js";
import { upsertProactiveClinicalAlerts } from "../daemons/proactiveAlertsRepository.js";
import { TaskQueueService, type TaskHandlerContext } from "./TaskQueueService.js";

const logger = createApiLogger("warehouseReconciliationHandler");

export const WAREHOUSE_QUEUE_NAME = "warehouse" as const;
export const WAREHOUSE_MANUAL_RECONCILIATION_TASK = "warehouse_manual_reconciliation" as const;

export const WAREHOUSE_RECONCILIATION_MULTI_CHAIR_ROLES: readonly string[] = [
	"senior_nurse",
	"senior_admin",
	"manager",
	"owner",
];

export const WAREHOUSE_RECONCILIATION_SOLO_ROLES: readonly string[] = ["doctor"];

/**
 * Resolves `targetRoles` for `sanpin_inventory` manual reconciliation alerts.
 * Matches `patientBillingAndClinicOpsTools.ts` `resolveAlertVisibilityPolicy`:
 * in `solo_doctor` mode, `["doctor"]` is visible to both `doctor` and `owner`.
 * Unknown/missing clinicMode fails closed to multi-chair stewardship roles.
 */
export function resolveWarehouseReconciliationTargetRoles(
	clinicMode: string | null | undefined,
): readonly string[] {
	return clinicMode === "solo_doctor"
		? WAREHOUSE_RECONCILIATION_SOLO_ROLES
		: WAREHOUSE_RECONCILIATION_MULTI_CHAIR_ROLES;
}

export interface WarehouseReconciliationResult {
	readonly status: "reconciled" | "already_processed" | "escalated_manual_alert" | "skipped_invalid_payload";
	readonly restoredCount: number;
	readonly visitId: string | null;
	readonly invoiceId: string | null;
	readonly reason?: string | undefined;
}

export async function handleWarehouseManualReconciliationJob(
	ctx: TaskHandlerContext,
): Promise<WarehouseReconciliationResult> {
	const { job } = ctx;
	const orgId = job.organizationId;
	const payload = isPlainRecord(job.payload) ? job.payload : {};
	const visitId = typeof payload.visitId === "string" ? payload.visitId.trim() : null;
	const invoiceId = typeof payload.invoiceId === "string" ? payload.invoiceId.trim() : null;
	const reason =
		typeof payload.reason === "string" && payload.reason.trim().length > 0
			? payload.reason.trim()
			: "full_refund_storno_failed";
	const originalErrorMessage =
		typeof payload.errorMessage === "string" ? payload.errorMessage.trim() : "";

	if (!orgId || !isValidUuid(orgId) || !visitId || !isValidUuid(visitId)) {
		logger.warn(
			{ jobId: job.id, organizationId: orgId, visitId },
			"[WarehouseQueue] Skipping warehouse_manual_reconciliation with invalid orgId or visitId",
		);
		return {
			status: "skipped_invalid_payload",
			restoredCount: 0,
			visitId,
			invoiceId,
			reason: "invalid_organization_or_visit_id",
		};
	}

	const idempotencyKey =
		(typeof job.idempotencyKey === "string" && job.idempotencyKey.trim()) ||
		`warehouse_reconcile:${orgId}:${visitId}`;

	let retryFailure: unknown = null;
	const stornoOutcome = await withTenantWriteCtx(orgId, async (tx) => {
		try {
			return await withSavepoint(tx, async (spTx) =>
				reverseVisitConsumablesTx(spTx, {
					organizationId: orgId,
					visitId,
					userId: null,
					reason: "full_refund",
					notes: "Фоновое авто-сторно расходников после полного возврата оплаты визита",
					idempotencyKey,
				}),
			);
		} catch (err: unknown) {
			logger.warn(
				{
					err: safeLogError(err),
					jobId: job.id,
					organizationId: orgId,
					visitId,
					invoiceId,
				},
				"[WarehouseQueue] Savepoint auto-storno attempt failed",
			);
			retryFailure = err;
			return null;
		}
	});

	if (stornoOutcome) {
		const status = stornoOutcome.alreadyProcessed ? "already_processed" : "reconciled";
		logger.info(
			{
				jobId: job.id,
				organizationId: orgId,
				visitId,
				invoiceId,
				status,
				restoredCount: stornoOutcome.restoredItems.length,
			},
			"[WarehouseQueue] Completed warehouse_manual_reconciliation",
		);
		return {
			status,
			restoredCount: stornoOutcome.restoredItems.length,
			visitId,
			invoiceId,
		};
	}

	const retryErrorText =
		retryFailure instanceof Error ? retryFailure.message : String(retryFailure ?? originalErrorMessage);
	const isFinalAttempt = job.retryCount >= job.maxRetries;

	if (!isFinalAttempt) {
		logger.warn(
			{
				err: safeLogError(retryFailure),
				jobId: job.id,
				organizationId: orgId,
				visitId,
				attempt: job.retryCount,
				maxRetries: job.maxRetries,
			},
			"[WarehouseQueue] Auto-storno retry failed; rethrowing for exponential backoff retry",
		);
		throw retryFailure instanceof Error
			? retryFailure
			: new Error(retryErrorText || "Warehouse reconciliation retry failed");
	}

	// Final attempt exhausted: escalate cleanly into proactive_clinical_alerts scoped by clinicMode roles.
	const [orgRow] = await withTenantReadCtx(orgId, async (tx) =>
		tx
			.select({ clinicMode: organizations.clinicMode })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1),
	);
	const targetRoles = [...resolveWarehouseReconciliationTargetRoles(orgRow?.clinicMode)];

	await upsertProactiveClinicalAlerts(orgId, [
		{
			organizationId: orgId,
			alertDomain: "sanpin_inventory",
			dedupeKey: `warehouse_reconcile:${visitId}`,
			visitId,
			severity: "warning",
			title: "Требуется ручная сверка списания расходников после возврата",
			message: `Не удалось автоматически вернуть расходники по визиту ${formatShortEntityCode(visitId, 8)} (${reason}). ${retryErrorText || originalErrorMessage}`.trim(),
			payloadJson: {
				kind: "warehouse_manual_reconciliation",
				targetRoles,
				canCloseShiftWithoutBlocking: true,
				jobId: job.id,
				visitId,
				invoiceId,
				reason,
				originalErrorMessage,
				lastRetryError: retryErrorText,
				escalatedAt: new Date().toISOString(),
			},
		},
	]);

	logger.warn(
		{
			jobId: job.id,
			organizationId: orgId,
			visitId,
			invoiceId,
			lastRetryError: retryErrorText,
		},
		"[WarehouseQueue] Escalated unresolved warehouse_manual_reconciliation to proactive alerts",
	);

	return {
		status: "escalated_manual_alert",
		restoredCount: 0,
		visitId,
		invoiceId,
		reason: retryErrorText || reason,
	};
}

let warehouseHandlersRegistered = false;

export function registerWarehouseTaskHandlers(): void {
	if (warehouseHandlersRegistered && TaskQueueService.hasHandler(WAREHOUSE_MANUAL_RECONCILIATION_TASK)) {
		return;
	}
	warehouseHandlersRegistered = true;
	TaskQueueService.registerHandler(
		WAREHOUSE_MANUAL_RECONCILIATION_TASK,
		handleWarehouseManualReconciliationJob,
	);
}
