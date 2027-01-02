import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { formatShortEntityCode, isValidUuid, kopecksToNumericString } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import { labOrders, patients, users } from "../../../db/schema.js";

export const DEFAULT_LAB_ORDERS_LIMIT = 100;
export const MAX_LAB_ORDERS_LIMIT = 500;

export interface LabOrdersQueryOptions {
	readonly patientId?: string | undefined;
	readonly limit?: number | undefined;
	readonly cursor?: string | undefined;
}

export interface DecodedLabOrderCursor {
	readonly createdAt: Date;
	readonly id: string;
}

export function encodeLabOrderCursor(createdAt: Date, id: string): string {
	return `${createdAt.toISOString()}|${id}`;
}

export function decodeLabOrderCursor(raw: string): DecodedLabOrderCursor | null {
	const trimmed = raw.trim();
	const sepIdx = trimmed.indexOf("|");
	if (sepIdx <= 0 || sepIdx !== trimmed.lastIndexOf("|")) return null;
	const isoPart = trimmed.slice(0, sepIdx);
	const idPart = trimmed.slice(sepIdx + 1);
	if (!isValidUuid(idPart)) return null;
	const parsedDate = new Date(isoPart);
	if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString() !== isoPart) {
		return null;
	}
	return { createdAt: parsedDate, id: idPart };
}

function clampLabOrdersLimit(raw?: number): number {
	if (raw === undefined || !Number.isFinite(raw)) return DEFAULT_LAB_ORDERS_LIMIT;
	return Math.min(MAX_LAB_ORDERS_LIMIT, Math.max(1, Math.trunc(raw)));
}

/**
 * DB query helper: Keyset-paginated select of lab orders with joined patient and doctor details.
 * Мандат 8bm: строгий requireSafeKopecksNumber вместо сырого Number(...) и единое форматирование через @dental/shared.
 */
export async function selectLabOrdersPageQuery(
	tx: TenantDb,
	orgId: string,
	options?: LabOrdersQueryOptions,
) {
	const effectiveLimit = clampLabOrdersLimit(options?.limit);
	const decodedCursor = options?.cursor ? decodeLabOrderCursor(options.cursor) : null;
	if (options?.cursor && !decodedCursor) {
		return { kind: "invalid_cursor" as const };
	}

	const rows = await tx
		.select({
			id: labOrders.id,
			orderNumber: labOrders.orderNumber,
			patientId: labOrders.patientId,
			patientName: patients.fullName,
			treatmentPlanId: labOrders.treatmentPlanId,
			appointmentId: labOrders.appointmentId,
			doctorId: labOrders.doctorId,
			doctorName: sql<string | null>`coalesce(${users.fullName}, ${labOrders.doctorName})`,
			laboratoryName: labOrders.laboratoryName,
			secureToken: labOrders.secureToken,
			toothFdi: labOrders.toothFdi,
			material: labOrders.material,
			colorVita: labOrders.colorVita,
			status: labOrders.status,
			stage: labOrders.stage,
			dueDate: labOrders.dueDate,
			clinicalNotes: labOrders.clinicalNotes,
			labComments: labOrders.labComments,
			attachedImageUrl: labOrders.attachedImageUrl,
			priceKopecks: labOrders.priceKopecks,
			labCostKopecks: labOrders.labCostKopecks,
			isWarranty: labOrders.isWarranty,
			parentLabOrderId: labOrders.parentLabOrderId,
			warrantyLiabilityType: labOrders.warrantyLiabilityType,
			remakeReason: labOrders.remakeReason,
			fittingAppointmentId: labOrders.fittingAppointmentId,
			laboratoryId: labOrders.laboratoryId,
			paidFromCashOperationId: labOrders.paidFromCashOperationId,
			isLockedInstalled: labOrders.isLockedInstalled,
			installedAt: labOrders.installedAt,
			sentAt: labOrders.sentAt,
			completedAt: labOrders.completedAt,
			cancelledAt: labOrders.cancelledAt,
			createdAt: labOrders.createdAt,
			updatedAt: labOrders.updatedAt,
		})
		.from(labOrders)
		.leftJoin(patients, eq(patients.id, labOrders.patientId))
		.leftJoin(users, eq(users.id, labOrders.doctorId))
		.where(
			and(
				eq(labOrders.organizationId, orgId),
				options?.patientId ? eq(labOrders.patientId, options.patientId) : undefined,
				decodedCursor
					? or(
							lt(labOrders.createdAt, decodedCursor.createdAt),
							and(
								eq(labOrders.createdAt, decodedCursor.createdAt),
								lt(labOrders.id, decodedCursor.id),
							),
						)
					: undefined,
			),
		)
		.orderBy(desc(labOrders.createdAt), desc(labOrders.id))
		.limit(effectiveLimit + 1);

	const hasMore = rows.length > effectiveLimit;
	const pageRows = hasMore ? rows.slice(0, effectiveLimit) : rows;
	const lastRow = hasMore ? pageRows[pageRows.length - 1] : undefined;
	const nextCursor =
		lastRow && lastRow.createdAt instanceof Date
			? encodeLabOrderCursor(lastRow.createdAt, lastRow.id)
			: null;

	const orders = pageRows.map((r) => {
		const finalPriceKopecks = requireSafeKopecksNumber(r.priceKopecks ?? 0n, "priceKopecks");
		const finalLabCostKopecks = requireSafeKopecksNumber(r.labCostKopecks ?? 0n, "labCostKopecks");

		return {
			...r,
			patientName: r.patientName || "",
			orderNumber: r.orderNumber || `ЗТЛ-${formatShortEntityCode(r.id, 6)}`,
			laboratoryName: r.laboratoryName || null,
			priceKopecks: finalPriceKopecks,
			amountKopecks: finalPriceKopecks,
			patientPriceKopecks: finalPriceKopecks,
			labCostKopecks: finalLabCostKopecks,
			costKopecks: finalLabCostKopecks,
			priceRub: kopecksToNumericString(finalPriceKopecks),
			labCostRub: kopecksToNumericString(finalLabCostKopecks),
		};
	});

	return { kind: "ok" as const, orders, hasMore, nextCursor };
}

export async function selectLabOrdersQuery(
	tx: TenantDb,
	orgId: string,
	patientId?: string,
) {
	const page = await selectLabOrdersPageQuery(tx, orgId, { patientId });
	if (page.kind !== "ok") return [];
	return page.orders;
}

export { seedDemoLabOrdersIfEmpty } from "./labOrderSeedDb.js";
