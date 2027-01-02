import { and, asc, eq } from "drizzle-orm";
import type { LabOrderStatus } from "../../../db/labQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	intraoralScanSessions,
	labItems,
	labOrderEvents,
	labOrders,
} from "../../../db/schema.js";
import type { LabPortalTokenSecurityDeps } from "../portalModules/labPortalTokenSecurity.js";
import { mapStageToLabOrderStatus } from "../types.js";
import {
	applyLabOrderMutationTx,
	enrichLabOrderRow,
	type EnrichedLabOrderRow,
	type LabOrderMutationActor,
	type NormalizedLabOrderMutationInput,
} from "./labOrderMutationCore.js";
import type { UpdateLabOrderInput } from "./labOrderValidationSchemas.js";

export type UpdateLabOrderDbResult =
	| { kind: "not_found" }
	| { kind: "parent_order_not_found" }
	| { kind: "appointment_not_found" }
	| { kind: "laboratory_not_found" }
	| { kind: "doctor_not_found" }
	| { kind: "locked_installed" }
	| { kind: "invalid_due_date" }
	| { kind: "invalid_amount" }
	| { kind: "invalid_transition"; currentStatus: LabOrderStatus; targetStatus: string }
	| {
			kind: "ok";
			updated: EnrichedLabOrderRow;
			satelliteOrder?: EnrichedLabOrderRow | undefined;
	  };

function toNormalizedPutInput(updateData: UpdateLabOrderInput): NormalizedLabOrderMutationInput {
	const providedKeys = Object.entries(updateData)
		.filter(([, value]) => value !== undefined)
		.map(([key]) => key);

	const rawTargetStatus =
		updateData.status !== undefined && updateData.status.trim().length > 0
			? updateData.status
			: updateData.stage
				? (mapStageToLabOrderStatus(updateData.stage) ?? undefined)
				: undefined;

	const effectiveDueDate =
		updateData.dueDate !== undefined ? updateData.dueDate : updateData.expectedLabDate;
	const effectiveMaterial =
		updateData.material ??
		updateData.materialName ??
		updateData.construction ??
		updateData.materialId;
	const effectiveNotes =
		updateData.clinicalNotes !== undefined
			? updateData.clinicalNotes
			: updateData.doctorNotes;
	const effectiveTooth = updateData.toothFdi ?? updateData.teethFdi;
	const effectiveStage =
		updateData.stage !== undefined ? updateData.stage : updateData.techStage;
	const rawUpdatePatientKopecks =
		updateData.patientPriceKopecks !== undefined
			? updateData.patientPriceKopecks
			: updateData.amountKopecks !== undefined
				? updateData.amountKopecks
				: updateData.priceKopecks;
	const rawUpdateLabCostKopecks =
		updateData.labCostKopecks !== undefined
			? updateData.labCostKopecks
			: updateData.costKopecks;

	return {
		providedKeys,
		rawTargetStatus,
		rawStatusField: updateData.status,
		stage: effectiveStage,
		doctorId: updateData.doctorId,
		parentLabOrderId: updateData.parentLabOrderId,
		fittingAppointmentId: updateData.fittingAppointmentId,
		laboratoryId:
			updateData.laboratoryId !== undefined
				? updateData.laboratoryId && updateData.laboratoryId.trim().length > 0
					? updateData.laboratoryId
					: null
				: undefined,
		orderNumber: updateData.orderNumber,
		toothFdi: effectiveTooth,
		material: effectiveMaterial,
		colorVitaRaw: updateData.colorVita || updateData.shadeCode || undefined,
		dueDateRaw: effectiveDueDate,
		replaceClinicalNotes: effectiveNotes,
		labComments: updateData.labComments,
		attachedImageUrl: updateData.attachedImageUrl,
		hasPriceUpdate:
			rawUpdatePatientKopecks !== undefined ||
			updateData.patientPriceRub !== undefined ||
			updateData.priceRub !== undefined,
		rawPriceKopecks: rawUpdatePatientKopecks,
		priceRub:
			updateData.patientPriceRub !== undefined
				? updateData.patientPriceRub
				: updateData.priceRub,
		hasLabCostUpdate:
			rawUpdateLabCostKopecks !== undefined ||
			updateData.labCostRub !== undefined ||
			updateData.costRub !== undefined,
		rawLabCostKopecks: rawUpdateLabCostKopecks,
		labCostRub:
			updateData.labCostRub !== undefined ? updateData.labCostRub : updateData.costRub,
		isWarrantyFlag: Boolean(
			updateData.isWarranty ||
				updateData.isWarrantyRemake ||
				updateData.isWarrantyRework,
		),
		explicitIsWarranty:
			updateData.isWarranty !== undefined ? Boolean(updateData.isWarranty) : undefined,
		warrantyLiabilityType: updateData.warrantyLiabilityType,
		remakeReason: updateData.remakeReason,
		defaultEventNotes:
			rawTargetStatus !== undefined || effectiveStage !== undefined
				? `Обновление наряда ЗТЛ: ${effectiveStage || rawTargetStatus || ""}`
				: "Обновление параметров наряда ЗТЛ",
	};
}

/**
 * DB query helper: Update lab order in database via unified `applyLabOrderMutationTx`.
 */
export async function updateLabOrderInDb(
	tx: TenantDb,
	orgId: string,
	id: string,
	updateData: UpdateLabOrderInput,
	securityDeps?: LabPortalTokenSecurityDeps,
	actor?: LabOrderMutationActor,
): Promise<UpdateLabOrderDbResult> {
	const result = await applyLabOrderMutationTx(
		tx,
		orgId,
		id,
		toNormalizedPutInput(updateData),
		securityDeps,
		actor,
	);
	if (result.kind !== "ok") {
		return result;
	}
	const enriched = enrichLabOrderRow(result.updated);
	const enrichedSatellite = result.satelliteOrder
		? enrichLabOrderRow(result.satelliteOrder)
		: undefined;
	return {
		kind: "ok",
		updated: enriched,
		...(enrichedSatellite ? { satelliteOrder: enrichedSatellite } : {}),
	};
}

/**
 * DB query helper: Delete lab order in database (only drafts or cancelled).
 * Атомарная каскадная очистка связанных таблиц (labItems, labOrderEvents, отвязка сканов) в единой tx (Мандат 8bo).
 */
export async function deleteLabOrderInDb(tx: TenantDb, orgId: string, id: string) {
	const [existing] = await tx
		.select()
		.from(labOrders)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.orderBy(asc(labOrders.id))
		.for("update")
		.limit(1);

	if (!existing) return { kind: "not_found" as const };
	if (existing.status !== "draft" && existing.status !== "cancelled") {
		return { kind: "cannot_delete" as const, status: existing.status };
	}

	await tx
		.update(intraoralScanSessions)
		.set({ labOrderId: null })
		.where(
			and(
				eq(intraoralScanSessions.labOrderId, id),
				eq(intraoralScanSessions.organizationId, orgId),
			),
		);

	await tx
		.delete(labOrderEvents)
		.where(
			and(
				eq(labOrderEvents.labOrderId, id),
				eq(labOrderEvents.organizationId, orgId),
			),
		);

	await tx
		.delete(labItems)
		.where(
			and(
				eq(labItems.labOrderId, id),
				eq(labItems.organizationId, orgId),
			),
		);

	const [deleted] = await tx
		.delete(labOrders)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.returning();

	return { kind: "ok" as const, deleted };
}
