import { withTenantWriteCtx } from "../../db/rls.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { TaskQueueService } from "../tasks/TaskQueueService.js";
import { recomputeDailyFactsInTx } from "./dailyFactsWarehouseService.js";
import { runFraudAuditScanInTx } from "./fraudDetectionEngine.js";

let handlersRegistered = false;

export function registerV3B6TaskHandlers(): void {
	if (handlersRegistered) return;
	handlersRegistered = true;

	TaskQueueService.registerHandler(
		"v3b6.warehouse_recompute",
		async ({ job }) => {
			const orgId = job.organizationId;
			if (!orgId) return { skipped: "missing_organization_id" };
			const payload = isPlainRecord(job.payload) ? job.payload : {};
			const fromDate =
				typeof payload.fromDate === "string" ? payload.fromDate : undefined;
			const toDate =
				typeof payload.toDate === "string" ? payload.toDate : undefined;
			const clinicId =
				typeof payload.clinicId === "string" ? payload.clinicId : undefined;
			return withTenantWriteCtx(orgId, (tx) =>
				recomputeDailyFactsInTx(tx, orgId, { fromDate, toDate, clinicId }),
			);
		},
	);

	TaskQueueService.registerHandler("v3b6.fraud_audit_scan", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId) return { skipped: "missing_organization_id" };
		const payload = isPlainRecord(job.payload) ? job.payload : {};
		const clinicId =
			typeof payload.clinicId === "string" ? payload.clinicId : undefined;
		const lookbackDays =
			typeof payload.lookbackDays === "number" &&
			Number.isInteger(payload.lookbackDays) &&
			payload.lookbackDays >= 1 &&
			payload.lookbackDays <= 90
				? payload.lookbackDays
				: 30;
		return withTenantWriteCtx(orgId, (tx) =>
			runFraudAuditScanInTx(tx, orgId, { clinicId, lookbackDays }),
		);
	});
}
