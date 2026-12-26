import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { formatShortEntityCode } from "@dental/shared";
import type { TenantDb } from "../../../db/rls.js";
import { labItems, labOrders } from "../../../db/schema.js";
import type {
	ToothConnectionLabOrder,
	ToothHistoryTimelineEvent,
} from "./toothConnections.types.js";
import { isToothReferenced } from "./toothConnectionsFormatters.pure.js";
import {
	formatLabMaterialRu,
	formatLabStatusRu,
	formatLabWorkTypeRu,
} from "./toothConnectionsMediaLabFormatters.pure.js";

export interface ToothLabOrdersFetchResult {
	connectedLabOrders: ToothConnectionLabOrder[];
	events: ToothHistoryTimelineEvent[];
}

export async function fetchToothLabOrdersInTx(
	txDb: TenantDb,
	orgId: string,
	patientId: string,
	toothNum: number,
	sqlScanLimit: number,
): Promise<ToothLabOrdersFetchResult> {
	const events: ToothHistoryTimelineEvent[] = [];
	const toothBoundaryRegex = `(^|[^0-9])${toothNum}([^0-9]|$)`;
	const toothStr = String(toothNum);

	const matchedLabOrderRows = await txDb
		.select({
			id: labOrders.id,
			orderNumber: labOrders.orderNumber,
			toothFdi: labOrders.toothFdi,
			material: labOrders.material,
			colorVita: labOrders.colorVita,
			status: labOrders.status,
			dueDate: labOrders.dueDate,
			laboratoryName: labOrders.laboratoryName,
			doctorName: labOrders.doctorName,
			treatmentPlanId: labOrders.treatmentPlanId,
			priceKopecks: labOrders.priceKopecks,
			isWarranty: labOrders.isWarranty,
			createdAt: labOrders.createdAt,
		})
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, orgId),
				eq(labOrders.patientId, patientId),
				sql`(
					(${labOrders.toothFdi} IS NOT NULL AND (${labOrders.toothFdi} = ${toothStr} OR ${labOrders.toothFdi} ~ ${toothBoundaryRegex} OR ${labOrders.toothFdi} ~ '[-–—]'))
					OR EXISTS (
						SELECT 1 FROM lab_items li
						WHERE li.lab_order_id = "lab_orders"."id"
						  AND li.organization_id = ${orgId}
						  AND li.tooth_fdi = ${toothNum}
					)
				)`,
			),
		)
		.orderBy(desc(labOrders.createdAt))
		.limit(sqlScanLimit);

	const connectedLabOrders: ToothConnectionLabOrder[] = [];
	if (matchedLabOrderRows.length === 0) {
		return { connectedLabOrders, events };
	}

	const orderIds = matchedLabOrderRows.map((o) => o.id);
	const labItemRows = await txDb
		.select({
			labOrderId: labItems.labOrderId,
			toothFdi: labItems.toothFdi,
			restorationType: labItems.restorationType,
			material: labItems.material,
			shadeFinal: labItems.shadeFinal,
			priceKopecks: labItems.priceKopecks,
		})
		.from(labItems)
		.where(
			and(
				eq(labItems.organizationId, orgId),
				inArray(labItems.labOrderId, orderIds),
			),
		);

	const itemsByOrder = new Map<string, typeof labItemRows>();
	for (const li of labItemRows) {
		const list = itemsByOrder.get(li.labOrderId) ?? [];
		list.push(li);
		itemsByOrder.set(li.labOrderId, list);
	}

	for (const ord of matchedLabOrderRows) {
		const ordItems = itemsByOrder.get(ord.id) ?? [];
		const toothItem = ordItems.find((li) => li.toothFdi === toothNum) ?? ordItems[0];
		const matchesTooth =
			ordItems.some((li) => li.toothFdi === toothNum) ||
			isToothReferenced(ord.toothFdi, toothNum);
		if (!matchesTooth) continue;

		const orderNumber = ord.orderNumber?.trim() || `ЗТЛ-${formatShortEntityCode(ord.id, 6)}`;
		const workType = formatLabWorkTypeRu(toothItem?.restorationType);
		const material = formatLabMaterialRu(toothItem?.material || ord.material);
		const colorVita = toothItem?.shadeFinal || ord.colorVita || null;
		const statusRu = formatLabStatusRu(ord.status);
		const priceKopecks = Number(toothItem?.priceKopecks ?? ord.priceKopecks ?? 0);

		connectedLabOrders.push({
			labOrderId: ord.id,
			orderNumber,
			workType,
			material,
			colorVita,
			status: ord.status,
			statusRu,
			laboratoryName: ord.laboratoryName ?? null,
			dueDateIso: ord.dueDate ? ord.dueDate.toISOString() : null,
			createdAtIso: ord.createdAt.toISOString(),
			priceKopecks,
			isWarranty: Boolean(ord.isWarranty),
		});

		const shadeSuffix = colorVita ? `, оттенок ${colorVita}` : "";
		events.push({
			type: "lab_order",
			date: ord.dueDate || ord.createdAt,
			description: `Наряд ЗТЛ ${orderNumber}: ${workType} (${material}${shadeSuffix}) — ${statusRu}`,
			authorId: ord.laboratoryName?.trim() || ord.doctorName?.trim() || "Зуботехническая лаборатория",
			amountKopecks: priceKopecks,
			statusLabel: statusRu,
			links: {
				labOrderId: ord.id,
				planId: ord.treatmentPlanId ?? null,
			},
		});
	}

	return { connectedLabOrders, events };
}
