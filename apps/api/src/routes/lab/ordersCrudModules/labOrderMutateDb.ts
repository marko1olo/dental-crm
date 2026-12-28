import {
	CANONICAL_PG_LAB_STATUSES,
	isValidUuid,
	kopecksToRubles,
	mapStageToCanonicalPgStatus,
	normalizeVitaShade,
	rublesToKopecks,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { LabOrderStatus } from "../../../db/labQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	appointments,
	dentalLabPartners,
	intraoralScanSessions,
	labItems,
	labOrderEvents,
	labOrders,
	users,
} from "../../../db/schema.js";
import { mapStageToLabOrderStatus } from "../types.js";
import type { UpdateLabOrderInput } from "./labOrderValidationSchemas.js";
import { isPermittedLabStatusTransition } from "./labOrderStatusTransitions.js";

function toLabOrderStatus(status: string): LabOrderStatus {
	const canonical = mapStageToCanonicalPgStatus(status);
	return CANONICAL_PG_LAB_STATUSES.find((candidate) => candidate === canonical) ?? "draft";
}

/**
 * DB query helper: Update lab order in database with state transition checks.
 */
export async function updateLabOrderInDb(
	tx: TenantDb,
	orgId: string,
	id: string,
	updateData: UpdateLabOrderInput,
) {
	const [currentOrder] = await tx
		.select()
		.from(labOrders)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.orderBy(asc(labOrders.id))
		.for("update")
		.limit(1);

	if (!currentOrder) return { kind: "not_found" as const };

	let targetStatus: LabOrderStatus | undefined = undefined;
	if (updateData.status !== undefined && updateData.status.trim().length > 0) {
		const mapped =
			mapStageToLabOrderStatus(updateData.status) ??
			CANONICAL_PG_LAB_STATUSES.find((candidate) => candidate === updateData.status);
		if (!mapped) {
			return {
				kind: "invalid_transition" as const,
				currentStatus: toLabOrderStatus(currentOrder.status),
				targetStatus: updateData.status,
			};
		}
		targetStatus = mapped;
	}
	if (!targetStatus && updateData.stage) {
		const mapped = mapStageToLabOrderStatus(updateData.stage);
		if (mapped) targetStatus = mapped;
	}

	const isWarranty =
		Boolean(updateData.isWarranty || updateData.isWarrantyRemake || updateData.isWarrantyRework) ||
		updateData.stage === "warranty_rework" ||
		updateData.stage === "correction_remake" ||
		updateData.stage === "correction_required" ||
		updateData.stage === "refitting" ||
		targetStatus === "refitting";

	if (currentOrder.status === "cancelled") {
		const requestedStageStatus =
			typeof updateData.stage === "string" && updateData.stage.trim().length > 0
				? toLabOrderStatus(updateData.stage)
				: undefined;
		const isConflictingStatus = targetStatus !== undefined && targetStatus !== "cancelled";
		const isConflictingStage =
			requestedStageStatus !== undefined && requestedStageStatus !== "cancelled";
		if (isWarranty || isConflictingStatus || isConflictingStage) {
			return {
				kind: "invalid_transition" as const,
				currentStatus: "cancelled" as const,
				targetStatus: targetStatus ?? updateData.stage ?? "refitting",
			};
		}
	}

	// Автономия врача у кресла (Мандаты 8e, 8n): после фиксации конструкции блокируется изменение
	// критических параметров (номера наряда, зубов, материала, стоимости), но разрешено вносить
	// клинические примечания (clinicalNotes/doctorNotes), прикреплять снимки (attachedImageUrl) и гарантийный ремонт.
	const isOnlyClinicalNotesOrScan =
		updateData.orderNumber === undefined &&
		updateData.toothFdi === undefined &&
		updateData.teethFdi === undefined &&
		updateData.material === undefined &&
		updateData.materialId === undefined &&
		updateData.materialName === undefined &&
		updateData.priceRub === undefined &&
		updateData.priceKopecks === undefined &&
		updateData.costRub === undefined &&
		updateData.costKopecks === undefined &&
		updateData.labCostRub === undefined &&
		updateData.labCostKopecks === undefined &&
		(targetStatus === undefined || targetStatus === currentOrder.status);

	if (currentOrder.isLockedInstalled && !isWarranty && !isOnlyClinicalNotesOrScan) {
		return { kind: "locked_installed" as const };
	}

	if (targetStatus && targetStatus !== currentOrder.status) {
		const currentStatus = toLabOrderStatus(currentOrder.status);
		if (!isPermittedLabStatusTransition(currentStatus, targetStatus)) {
			return { kind: "invalid_transition" as const, currentStatus, targetStatus };
		}
	}

	const now = new Date();
	const auditFields: Partial<{ sentAt: Date; completedAt: Date; cancelledAt: Date }> = {};
	if (targetStatus === "sent" && !currentOrder.sentAt) auditFields.sentAt = now;
	else if (targetStatus === "completed" && !currentOrder.completedAt) auditFields.completedAt = now;
	else if (targetStatus === "cancelled" && !currentOrder.cancelledAt) auditFields.cancelledAt = now;

	const rawColor = updateData.colorVita || updateData.shadeCode;
	const normalizedColor = rawColor ? normalizeVitaShade(rawColor) : undefined;
	const rawDueDate = updateData.dueDate
		? new Date(updateData.dueDate)
		: updateData.expectedLabDate
			? new Date(updateData.expectedLabDate)
			: updateData.dueDate === null
				? null
				: undefined;
	const parsedDueDate =
		rawDueDate instanceof Date && Number.isNaN(rawDueDate.getTime()) ? undefined : rawDueDate;

	const effectiveMaterial = updateData.material ?? updateData.materialName ?? updateData.construction ?? updateData.materialId;
	const effectiveNotes = updateData.clinicalNotes ?? updateData.doctorNotes;
	const effectiveTooth = updateData.toothFdi ?? updateData.teethFdi;

	const updatePayload: Record<string, unknown> = { ...auditFields, updatedAt: now };
	if (isWarranty) {
		updatePayload.isWarranty = true;
		updatePayload.isLockedInstalled = false;
	} else if (updateData.isWarranty !== undefined) {
		updatePayload.isWarranty = updateData.isWarranty;
	}
	if (updateData.warrantyLiabilityType !== undefined) updatePayload.warrantyLiabilityType = updateData.warrantyLiabilityType;
	if (updateData.remakeReason !== undefined) updatePayload.remakeReason = updateData.remakeReason;
	if (updateData.parentLabOrderId !== undefined) {
		if (updateData.parentLabOrderId) {
			const [parentOrder] = await tx
				.select({ id: labOrders.id })
				.from(labOrders)
				.where(and(eq(labOrders.id, updateData.parentLabOrderId), eq(labOrders.organizationId, orgId)))
				.limit(1);
			if (!parentOrder) return { kind: "parent_order_not_found" as const };
		}
		updatePayload.parentLabOrderId = updateData.parentLabOrderId;
	}
	if (updateData.fittingAppointmentId !== undefined) {
		if (updateData.fittingAppointmentId) {
			const [appt] = await tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(and(eq(appointments.id, updateData.fittingAppointmentId), eq(appointments.organizationId, orgId)))
				.limit(1);
			if (!appt) return { kind: "appointment_not_found" as const };
		}
		updatePayload.fittingAppointmentId = updateData.fittingAppointmentId;
	}
	if (updateData.laboratoryId !== undefined) {
		const candidateLabId = updateData.laboratoryId && isValidUuid(updateData.laboratoryId) ? updateData.laboratoryId : null;
		if (candidateLabId) {
			const [lab] = await tx
				.select({ id: dentalLabPartners.id })
				.from(dentalLabPartners)
				.where(and(eq(dentalLabPartners.id, candidateLabId), eq(dentalLabPartners.organizationId, orgId)))
				.limit(1);
			if (!lab) return { kind: "laboratory_not_found" as const };
		}
		updatePayload.laboratoryId = candidateLabId;
	}
	if (updateData.orderNumber !== undefined) updatePayload.orderNumber = updateData.orderNumber;
	if (updateData.doctorId !== undefined) {
		if (updateData.doctorId) {
			const [doc] = await tx
				.select({ id: users.id })
				.from(users)
				.where(and(eq(users.id, updateData.doctorId), eq(users.organizationId, orgId)))
				.limit(1);
			if (!doc) return { kind: "doctor_not_found" as const };
		}
		updatePayload.doctorId = updateData.doctorId;
	}
	if (effectiveTooth !== undefined) updatePayload.toothFdi = effectiveTooth;
	if (effectiveMaterial !== undefined) updatePayload.material = effectiveMaterial;
	if (normalizedColor !== undefined) updatePayload.colorVita = normalizedColor;
	if (parsedDueDate !== undefined) updatePayload.dueDate = parsedDueDate;
	if (effectiveNotes !== undefined) updatePayload.clinicalNotes = effectiveNotes;
	const rawUpdatePatientKopecks = updateData.patientPriceKopecks !== undefined
		? updateData.patientPriceKopecks
		: updateData.amountKopecks !== undefined
			? updateData.amountKopecks
			: updateData.priceKopecks;

	if (rawUpdatePatientKopecks !== undefined || updateData.patientPriceRub !== undefined || updateData.priceRub !== undefined) {
		const effectivePriceKopecks: number = rawUpdatePatientKopecks !== undefined
			? (rawUpdatePatientKopecks === null ? 0 : Math.round(Number(rawUpdatePatientKopecks)))
			: updateData.patientPriceRub !== undefined
				? (updateData.patientPriceRub === null ? 0 : rublesToKopecks(Number(updateData.patientPriceRub)))
				: (updateData.priceRub == null ? 0 : rublesToKopecks(Number(updateData.priceRub)));

		updatePayload.priceKopecks = BigInt(effectivePriceKopecks);
	}

	const rawUpdateLabCostKopecks = updateData.labCostKopecks !== undefined
		? updateData.labCostKopecks
		: updateData.costKopecks;

	if (rawUpdateLabCostKopecks !== undefined || updateData.labCostRub !== undefined || updateData.costRub !== undefined) {
		const effectiveCostKopecks: number = rawUpdateLabCostKopecks !== undefined
			? (rawUpdateLabCostKopecks === null ? 0 : Math.round(Number(rawUpdateLabCostKopecks)))
			: updateData.labCostRub !== undefined
				? (updateData.labCostRub === null ? 0 : rublesToKopecks(Number(updateData.labCostRub)))
				: (updateData.costRub == null ? 0 : rublesToKopecks(Number(updateData.costRub)));

		updatePayload.labCostKopecks = BigInt(effectiveCostKopecks);
	}

	if (targetStatus !== undefined) updatePayload.status = toLabOrderStatus(targetStatus);
	if (targetStatus === "completed" && !isWarranty) {
		updatePayload.isLockedInstalled = true;
		if (!currentOrder.installedAt) {
			updatePayload.installedAt = now;
		}
	}
	if (updateData.stage !== undefined) updatePayload.stage = updateData.stage;
	else if (updateData.techStage !== undefined) updatePayload.stage = updateData.techStage;
	if (updateData.labComments !== undefined) updatePayload.labComments = updateData.labComments;
	if (updateData.attachedImageUrl !== undefined) updatePayload.attachedImageUrl = updateData.attachedImageUrl;

	// Гарантийная переделка: пациент всегда платит 0 ₽; при браке лаборатории (lab_defect) себестоимость ЗТЛ = 0 ₽
	const effectiveWarranty = Boolean(updatePayload.isWarranty ?? currentOrder.isWarranty);
	const effectiveLiability =
		(typeof updatePayload.warrantyLiabilityType === "string"
			? updatePayload.warrantyLiabilityType
			: currentOrder.warrantyLiabilityType) ?? null;
	if (effectiveWarranty && !currentOrder.paidFromCashOperationId) {
		updatePayload.priceKopecks = 0n;
		if (effectiveLiability === "lab_defect") {
			updatePayload.labCostKopecks = 0n;
		}
	}

	const [updated] = await tx
		.update(labOrders)
		.set(updatePayload)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.returning();

	if (!updated) {
		return { kind: "not_found" as const };
	}

	const enrichedPriceKopecks = Number(updated.priceKopecks ?? 0);
	const enrichedLabCostKopecks = Number(updated.labCostKopecks ?? 0);

	const enriched = {
		...updated,
		priceKopecks: enrichedPriceKopecks,
		amountKopecks: enrichedPriceKopecks,
		patientPriceKopecks: enrichedPriceKopecks,
		priceRub: kopecksToRubles(enrichedPriceKopecks),
		labCostKopecks: enrichedLabCostKopecks,
		costKopecks: enrichedLabCostKopecks,
		labCostRub: kopecksToRubles(enrichedLabCostKopecks),
	};

	return { kind: "ok" as const, updated: enriched };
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

	// 1. Отвязка сессий 3D интраоральных сканов от удаляемого наряда ЗТЛ
	await tx
		.update(intraoralScanSessions)
		.set({ labOrderId: null })
		.where(
			and(
				eq(intraoralScanSessions.labOrderId, id),
				eq(intraoralScanSessions.organizationId, orgId),
			),
		);

	// 2. Удаление истории событий наряда ЗТЛ
	await tx
		.delete(labOrderEvents)
		.where(
			and(
				eq(labOrderEvents.labOrderId, id),
				eq(labOrderEvents.organizationId, orgId),
			),
		);

	// 3. Удаление позиций конструкций наряда ЗТЛ
	await tx
		.delete(labItems)
		.where(
			and(
				eq(labItems.labOrderId, id),
				eq(labItems.organizationId, orgId),
			),
		);

	// 4. Удаление самого наряда ЗТЛ
	const [deleted] = await tx
		.delete(labOrders)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.returning();

	return { kind: "ok" as const, deleted };
}
