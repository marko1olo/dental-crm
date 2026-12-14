import type { FastifyBaseLogger } from "fastify";
import type { TenantDb } from "../../db/rls.js";
import {
	fetchToothConnectionsAndTimeline,
	formatProcedureStatusRu,
	formatToothStateLabel,
	formatToothStateTransition,
	isToothReferenced,
	resolvePlanItemServiceTitle,
	type ToothConnectionsResult,
	type ToothHistoryTimelineEvent,
	type ToothTimelineQueryOptions,
} from "./toothConnectionsBuilder.js";

export type {
	ToothConnectionDiary,
	ToothConnectionInvoice,
	ToothConnectionInvoiceItem,
	ToothConnectionLabOrder,
	ToothConnectionLinks,
	ToothConnectionPeriodontal,
	ToothConnectionPlanItem,
	ToothConnectionScan,
	ToothConnectionsResult,
	ToothConnectionWarranty,
	ToothHistoryEventType,
	ToothHistoryTimelineEvent,
	ToothTimelineLinks,
	ToothTimelineQueryOptions,
	ToothWarrantyCertificateSummary,
} from "./toothConnectionsBuilder.js";

export {
	fetchToothConnectionsAndTimeline,
	formatProcedureStatusRu,
	formatToothStateLabel,
	formatToothStateTransition,
	isToothReferenced,
	resolvePlanItemServiceTitle,
};

export async function fetchToothHistoryTimeline(
	orgId: string,
	patientId: string,
	toothNum: number,
	log?: FastifyBaseLogger,
	tx?: TenantDb,
	options?: ToothTimelineQueryOptions,
): Promise<ToothHistoryTimelineEvent[]> {
	const result = await fetchToothConnectionsAndTimeline(
		orgId,
		patientId,
		toothNum,
		log,
		tx,
		options,
	);
	return result.events;
}

export async function fetchToothHistoryTimelinePaged(
	orgId: string,
	patientId: string,
	toothNum: number,
	log?: FastifyBaseLogger,
	tx?: TenantDb,
	options?: ToothTimelineQueryOptions,
): Promise<{
	events: ToothHistoryTimelineEvent[];
	pagination: ToothConnectionsResult["pagination"];
}> {
	const result = await fetchToothConnectionsAndTimeline(
		orgId,
		patientId,
		toothNum,
		log,
		tx,
		options,
	);
	return {
		events: result.events,
		pagination: result.pagination,
	};
}
