import { and, desc, eq, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	serviceCatalogItems,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../../../db/schema.js";
import type {
	ToothConnectionPlanItem,
	ToothHistoryTimelineEvent,
	ToothMatchedProcedureRef,
} from "./toothConnections.types.js";
import { buildSqlToothMatch } from "./toothConnectionsClinicalRepo.js";
import {
	formatPlanStatusRu,
	formatProcedureStatusRu,
	isToothReferenced,
	resolvePlanItemServiceTitle,
	toIsoStringSafe,
} from "./toothConnectionsFormatters.pure.js";

export interface ToothPlansAndProceduresResult {
	connectedPlans: ToothConnectionPlanItem[];
	procedures: ToothMatchedProcedureRef[];
	events: ToothHistoryTimelineEvent[];
}

export async function fetchToothPlansAndProceduresInTx(
	txDb: TenantDb,
	orgId: string,
	patientId: string,
	toothNum: number,
	sqlScanLimit: number,
): Promise<ToothPlansAndProceduresResult> {
	const events: ToothHistoryTimelineEvent[] = [];

	// 3. Treatment Plan Items — LEFT JOIN serviceCatalogItems to resolve human Russian name
	const rawPlanItems = await txDb
		.select({
			planId: treatmentPlans.id,
			planName: treatmentPlans.name,
			planStatus: treatmentPlans.status,
			createdAt: treatmentPlans.createdAt,
			itemId: treatmentPlanItemsNew.id,
			itemName: treatmentPlanItemsNew.name,
			priceId: treatmentPlanItemsNew.priceId,
			phase: treatmentPlanItemsNew.phase,
			quantity: treatmentPlanItemsNew.quantity,
			priceKopecks: treatmentPlanItemsNew.priceKopecks,
			catalogTitle: serviceCatalogItems.title,
			doctorName: users.fullName,
		})
		.from(treatmentPlanItemsNew)
		.innerJoin(treatmentPlans, eq(treatmentPlans.id, treatmentPlanItemsNew.planId))
		.leftJoin(
			serviceCatalogItems,
			and(
				eq(serviceCatalogItems.organizationId, orgId),
				or(
					eq(
						sql`${serviceCatalogItems.id}::text`,
						sql`split_part(${treatmentPlanItemsNew.priceId}, '::', 1)`,
					),
					eq(
						serviceCatalogItems.code,
						sql`split_part(${treatmentPlanItemsNew.priceId}, '::', 1)`,
					),
				),
			),
		)
		.leftJoin(
			users,
			and(eq(users.id, treatmentPlanItemsNew.doctorId), eq(users.organizationId, orgId)),
		)
		.where(
			and(
				eq(treatmentPlans.patientId, patientId),
				eq(treatmentPlans.organizationId, orgId),
				eq(treatmentPlanItemsNew.toothNumber, toothNum),
			),
		)
		.orderBy(desc(treatmentPlans.createdAt))
		.limit(sqlScanLimit);

	const seenPlanItemIds = new Set<string>();
	const connectedPlans: ToothConnectionPlanItem[] = [];
	for (const p of rawPlanItems) {
		if (seenPlanItemIds.has(p.itemId)) continue;
		seenPlanItemIds.add(p.itemId);

		const serviceTitle = resolvePlanItemServiceTitle({
			itemName: p.itemName,
			catalogTitle: p.catalogTitle,
			priceId: p.priceId,
		});
		const statusRu = formatPlanStatusRu(p.planStatus);
		const priceKopecks = Number(p.priceKopecks ?? 0);

		connectedPlans.push({
			planId: p.planId,
			itemId: p.itemId,
			planName: p.planName,
			serviceTitle,
			phase: p.phase,
			quantity: p.quantity,
			priceKopecks,
			status: p.planStatus,
			statusRu,
			createdAtIso: toIsoStringSafe(p.createdAt),
		});

		events.push({
			type: "plan",
			date: p.createdAt,
			description: `План лечения «${p.planName}»: ${serviceTitle} (Этап ${p.phase}, кол-во: ${p.quantity}, статус: ${statusRu})`,
			authorId: p.doctorName?.trim() || "План лечения",
			amountKopecks: priceKopecks,
			statusLabel: statusRu,
			links: { planId: p.planId },
		});
	}

	// 4. Clinical Procedures (treatment_items) — Russian status labels
	const procedures = await txDb
		.select({
			id: treatmentItems.id,
			title: treatmentItems.title,
			status: treatmentItems.status,
			visitId: treatmentItems.visitId,
			invoiceId: treatmentItems.invoiceId,
			treatmentPlanId: treatmentItems.treatmentPlanId,
			toothCode: treatmentItems.toothCode,
			priceKopecks: treatmentItems.priceKopecks,
			visitSignedAt: visits.signedAt,
			visitCreatedAt: visits.createdAt,
			doctorName: users.fullName,
		})
		.from(treatmentItems)
		.leftJoin(
			visits,
			and(eq(visits.id, treatmentItems.visitId), eq(visits.organizationId, orgId)),
		)
		.leftJoin(
			users,
			and(eq(users.id, treatmentItems.plannedDoctorUserId), eq(users.organizationId, orgId)),
		)
		.where(
			and(
				eq(treatmentItems.organizationId, orgId),
				eq(treatmentItems.patientId, patientId),
				buildSqlToothMatch(treatmentItems.toothCode, toothNum),
			),
		)
		.orderBy(desc(visits.createdAt), desc(treatmentItems.id))
		.limit(sqlScanLimit);

	for (const proc of procedures) {
		if (!isToothReferenced(proc.toothCode, toothNum)) continue;
		const eventDate = proc.visitSignedAt || proc.visitCreatedAt || new Date();
		const statusRu = formatProcedureStatusRu(proc.status);
		const actionPrefix =
			proc.status === "completed" ? "Выполненная процедура" : "Клиническая процедура";

		events.push({
			type: "treatment_procedure",
			date: eventDate,
			description: `${actionPrefix}: ${proc.title} (${statusRu})`,
			authorId: proc.doctorName?.trim() || "Клинический протокол",
			visitId: proc.visitId,
			amountKopecks: Number(proc.priceKopecks ?? 0),
			statusLabel: statusRu,
			links: {
				visitId: proc.visitId,
				planId: proc.treatmentPlanId,
				invoiceId: proc.invoiceId,
			},
		});
	}

	return {
		connectedPlans,
		procedures: procedures.map((p) => ({
			invoiceId: p.invoiceId,
			toothCode: p.toothCode,
			visitId: p.visitId,
		})),
		events,
	};
}
