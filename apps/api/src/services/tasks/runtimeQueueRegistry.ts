import { registerSyncTaskHandlers } from "../../routes/sync/syncQueueManager.js";
import { registerBookingHubTaskHandlers } from "../bookingHub/slotLeaseAndBookingService.js";
import { registerRevenueTaskHandlers } from "../daemons/revenueTaskHandlers.js";
import {
	OPEN_PLATFORM_WEBHOOK_TASK_NAME,
	registerOpenPlatformTaskHandlers,
} from "../openPlatform/index.js";
import { registerSupplyEdoTaskHandlers } from "../supplyEdo/unitEconomicsMaterializer.js";
import { registerV3B6TaskHandlers } from "../v3b6/taskHandlers.js";
import { TaskQueueService } from "./TaskQueueService.js";
import {
	registerWarehouseTaskHandlers,
	WAREHOUSE_MANUAL_RECONCILIATION_TASK,
	WAREHOUSE_QUEUE_NAME,
} from "./warehouseReconciliationHandler.js";

/**
 * Canonical queues processed by the main background TaskQueueService worker.
 * Every queue where production code calls `TaskQueueService.enqueue({ queueName })`
 * MUST be listed here or in `CANONICAL_DEDICATED_WORKER_QUEUES`.
 */
export const CANONICAL_MAIN_WORKER_QUEUES = [
	"default",
	"system",
	"communications",
	"sync",
	"revenue_autopilot",
	WAREHOUSE_QUEUE_NAME,
	"analytics",
	"booking_hub",
] as const;

export const CANONICAL_DEDICATED_WORKER_QUEUES = [
	"telephony_stt",
] as const;

export const ALL_CANONICAL_WORKER_QUEUES = [
	...CANONICAL_MAIN_WORKER_QUEUES,
	...CANONICAL_DEDICATED_WORKER_QUEUES,
] as const;

/**
 * Required task handlers that MUST be registered at server boot before workers start.
 */
export const REQUIRED_RUNTIME_TASK_HANDLERS: readonly {
	readonly queueName: (typeof ALL_CANONICAL_WORKER_QUEUES)[number];
	readonly taskName: string;
}[] = [
	{ queueName: "sync", taskName: "sync.process_push_batch" },
	{ queueName: "communications", taskName: OPEN_PLATFORM_WEBHOOK_TASK_NAME },
	{ queueName: "revenue_autopilot", taskName: "revenue.plan_followup_candidate" },
	{ queueName: "revenue_autopilot", taskName: "revenue.nps_prompt_dispatch" },
	{ queueName: "revenue_autopilot", taskName: "revenue.gap_filler_wave" },
	{ queueName: "revenue_autopilot", taskName: "gap_filler.dispatch_wave" },
	{ queueName: "revenue_autopilot", taskName: "revenue.nps_sla_escalation" },
	{ queueName: "revenue_autopilot", taskName: "revenue.noshow_cascade_check" },
	{ queueName: "revenue_autopilot", taskName: "post_op.care_d1" },
	{ queueName: "revenue_autopilot", taskName: "post_op.suture_d7" },
	{ queueName: "revenue_autopilot", taskName: "revenue.missed_call_intercept" },
	{ queueName: "revenue_autopilot", taskName: "revenue.attribute_payment" },
	{ queueName: "revenue_autopilot", taskName: "revenue.growth_loops_tick" },
	{ queueName: "telephony_stt", taskName: "telephony.transcribe_recording" },
	{ queueName: WAREHOUSE_QUEUE_NAME, taskName: WAREHOUSE_MANUAL_RECONCILIATION_TASK },
	{ queueName: "analytics", taskName: "recompute_visit_unit_margin" },
	{ queueName: "booking_hub", taskName: "booking_hub.push_slot_delta" },
	{ queueName: "default", taskName: "v3b6.warehouse_recompute" },
	{ queueName: "default", taskName: "v3b6.fraud_audit_scan" },
];

/**
 * Registers all production TaskQueueService handlers deterministically at boot.
 */
export function registerAllRuntimeTaskHandlers(): void {
	registerRevenueTaskHandlers();
	registerOpenPlatformTaskHandlers();
	registerV3B6TaskHandlers();
	registerSupplyEdoTaskHandlers();
	registerBookingHubTaskHandlers();
	registerWarehouseTaskHandlers();
	registerSyncTaskHandlers();
}

export interface RuntimeTaskQueueAuditResult {
	readonly ok: boolean;
	readonly missingQueues: readonly string[];
	readonly missingHandlers: readonly string[];
}

/**
 * Boot-time and test-time invariant verifying that every canonical queue has a worker
 * and every required task name has a registered handler.
 */
export function auditRuntimeTaskQueuesAndHandlers(
	activeQueues: readonly string[],
): RuntimeTaskQueueAuditResult {
	const activeSet = new Set(activeQueues);
	const missingQueues: string[] = [];
	const missingHandlers: string[] = [];

	for (const requiredQueue of ALL_CANONICAL_WORKER_QUEUES) {
		if (!activeSet.has(requiredQueue)) {
			missingQueues.push(requiredQueue);
		}
	}

	for (const req of REQUIRED_RUNTIME_TASK_HANDLERS) {
		if (!activeSet.has(req.queueName) && !missingQueues.includes(req.queueName)) {
			missingQueues.push(req.queueName);
		}
		if (!TaskQueueService.hasHandler(req.taskName)) {
			missingHandlers.push(req.taskName);
		}
	}

	return {
		ok: missingQueues.length === 0 && missingHandlers.length === 0,
		missingQueues,
		missingHandlers,
	};
}

export function assertRuntimeTaskQueuesAndHandlersReady(
	activeQueues: readonly string[],
): void {
	const audit = auditRuntimeTaskQueuesAndHandlers(activeQueues);
	if (!audit.ok) {
		throw new Error(
			`[TaskQueueBootInvariant] Unwired background queues/handlers detected — missingQueues=[${audit.missingQueues.join(", ")}], missingHandlers=[${audit.missingHandlers.join(", ")}]`,
		);
	}
}
