import type { FastifyBaseLogger } from "fastify";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { createApiLogger } from "../../observability/logger.js";
import type {
	ToothConnectionLinks,
	ToothConnectionsResult,
	ToothHistoryTimelineEvent,
	ToothTimelineQueryOptions,
} from "./toothConnectionsModules/toothConnections.types.js";
import { fetchToothInvoicesInTx } from "./toothConnectionsModules/toothConnectionsBillingRepo.js";
import { fetchToothStateAndDiariesInTx } from "./toothConnectionsModules/toothConnectionsClinicalRepo.js";
import { fetchToothImagingAndPerioInTx } from "./toothConnectionsModules/toothConnectionsImagingRepo.js";
import { fetchToothLabOrdersInTx } from "./toothConnectionsModules/toothConnectionsLabOrdersRepo.js";
import { fetchToothPlansAndProceduresInTx } from "./toothConnectionsModules/toothConnectionsPlansRepo.js";
import { fetchToothWarrantiesInTx } from "./toothConnectionsModules/toothConnectionsWarrantyRepo.js";

const toothConnectionsLog = createApiLogger("toothConnectionsBuilder");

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
	ToothInvoicePaymentStatus,
	ToothInvoicePaymentStatusRu,
	ToothTimelineLinks,
	ToothTimelineQueryOptions,
	ToothWarrantyCertificateSummary,
} from "./toothConnectionsModules/toothConnections.types.js";

export {
	extractExternalWorkFlag,
	formatPlanStatusRu,
	formatProcedureStatusRu,
	formatToothStateLabel,
	formatToothStateTransition,
	isToothReferenced,
	resolvePlanItemServiceTitle,
} from "./toothConnectionsModules/toothConnectionsFormatters.pure.js";

export async function fetchToothConnectionsAndTimeline(
	orgId: string,
	patientId: string,
	toothNum: number,
	log?: FastifyBaseLogger,
	tx?: TenantDb,
	options?: ToothTimelineQueryOptions,
): Promise<ToothConnectionsResult> {
	const limit = Math.min(200, Math.max(1, Math.trunc(options?.limit ?? 50)));
	const offset = Math.max(0, Math.trunc(options?.offset ?? 0));
	const sqlScanLimit = Math.min(500, Math.max(150, offset + limit * 3));

	const run = async (txDb: TenantDb): Promise<ToothConnectionsResult> => {
		const activeLog = log ?? toothConnectionsLog;

		const stateAndDiaries = await fetchToothStateAndDiariesInTx(
			txDb,
			orgId,
			patientId,
			toothNum,
			sqlScanLimit,
			activeLog,
		);
		const plansAndProcs = await fetchToothPlansAndProceduresInTx(
			txDb,
			orgId,
			patientId,
			toothNum,
			sqlScanLimit,
		);
		const imagingAndPerio = await fetchToothImagingAndPerioInTx(
			txDb,
			orgId,
			patientId,
			toothNum,
			sqlScanLimit,
			log,
		);
		const billing = await fetchToothInvoicesInTx(
			txDb,
			orgId,
			patientId,
			toothNum,
			sqlScanLimit,
			plansAndProcs.procedures,
		);
		const labOrders = await fetchToothLabOrdersInTx(
			txDb,
			orgId,
			patientId,
			toothNum,
			sqlScanLimit,
		);
		const warranties = await fetchToothWarrantiesInTx(
			txDb,
			orgId,
			patientId,
			toothNum,
			sqlScanLimit,
			stateAndDiaries.isExternalWork,
		);

		const events: ToothHistoryTimelineEvent[] = [
			...stateAndDiaries.events,
			...plansAndProcs.events,
			...imagingAndPerio.events,
			...billing.events,
			...labOrders.events,
			...warranties.events,
		];

		// Sort chronologically descending (newest first)
		events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

		const total = events.length;
		const pagedEvents = events.slice(offset, offset + limit);
		const hasMore = offset + pagedEvents.length < total;

		const links: ToothConnectionLinks = {
			latestVisitId:
				stateAndDiaries.connectedDiaries.find((d) => !d.isVoided)?.visitId ??
				stateAndDiaries.connectedDiaries[0]?.visitId ??
				plansAndProcs.procedures.find((p) => Boolean(p.visitId))?.visitId ??
				null,
			latestPlanId: plansAndProcs.connectedPlans[0]?.planId ?? null,
			latestInvoiceId: billing.connectedInvoices[0]?.invoiceId ?? null,
			latestLabOrderId: labOrders.connectedLabOrders[0]?.labOrderId ?? null,
			latestStudyId: imagingAndPerio.connectedScans[0]?.studyId ?? null,
			latestCertificateId: warranties.warrantySummary.certificates[0]?.certificateId ?? null,
		};

		return {
			patientId,
			toothNumber: toothNum,
			toothState: {
				state: stateAndDiaries.currentStateRaw,
				stateRu: stateAndDiaries.currentStateRu,
				surfaces: stateAndDiaries.currentSurfaces,
				isExternalWork: stateAndDiaries.isExternalWork,
				updatedAtIso: stateAndDiaries.currentStateUpdatedAtIso,
			},
			summary: {
				eventsCount: total,
				visitsCount: stateAndDiaries.connectedDiaries.filter((d) => !d.isVoided).length,
				plansCount: plansAndProcs.connectedPlans.length,
				invoicesCount: billing.connectedInvoices.length,
				totalInvoicedKopecks: billing.totalInvoicedKopecks,
				totalPaidKopecks: billing.totalPaidKopecks,
				totalDebtKopecks: billing.totalDebtKopecks,
				labOrdersCount: labOrders.connectedLabOrders.length,
				scansCount: imagingAndPerio.connectedScans.length,
				hasActiveWarranty: warranties.warrantySummary.hasActiveWarranty,
				isExternalWork: stateAndDiaries.isExternalWork,
			},
			events: pagedEvents,
			pagination: {
				total,
				limit,
				offset,
				hasMore,
			},
			connections: {
				diaries: stateAndDiaries.connectedDiaries,
				plans: plansAndProcs.connectedPlans,
				invoices: billing.connectedInvoices,
				labOrders: labOrders.connectedLabOrders,
				scans: imagingAndPerio.connectedScans,
				warranty: warranties.warrantySummary,
				periodontal: imagingAndPerio.connectedPerio,
			},
			links,
		};
	};

	return tx ? run(tx) : withTenantReadCtx(orgId, run);
}
