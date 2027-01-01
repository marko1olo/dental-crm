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
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { mapStageToLabOrderStatus } from "../types.js";
import { parseStrictLabDueDate, parseStrictNonNegativeKopecks } from "./labOrderInsertDb.js";
import type { UpdateLabOrderInput } from "./labOrderValidationSchemas.js";
import { isPermittedLabStatusTransition } from "./labOrderStatusTransitions.js";

const PUT_CLINICAL_NOTES_ONLY_ALLOWED_KEYS = new Set<string>([
	"clinicalNotes",
	"doctorNotes",
	"labComments",
	"attachedImageUrl",
]);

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

	const isWarrantyRequest =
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
		if (isWarrantyRequest || isConflictingStatus || isConflictingStage) {
			return {
				kind: "invalid_transition" as const,
				currentStatus: "cancelled" as const,
				targetStatus: targetStatus ?? updateData.stage ?? "refitting",
			};
		}
	}

	// Автономия врача у кресла (Мандаты 8e, 8n): после фиксации конструкции разрешено обновлять
	// СТРОГО явный allowlist клинических заметок/вложений (никакие денежные, составные, FK или иные поля).
	const providedUpdateKeys = Object.entries(updateData)
		.filter(([, value]) => value !== undefined)
		.map(([key]) => key);
	const isOnlyClinicalNotesOrScan =
		providedUpdateKeys.length > 0 &&
		providedUpdateKeys.every((key) => PUT_CLINICAL_NOTES_ONLY_ALLOWED_KEYS.has(key)) &&
		(targetStatus === undefined || targetStatus === currentOrder.status);

	if (currentOrder.isLockedInstalled && !isWarrantyRequest && !isOnlyClinicalNotesOrScan) {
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
	const effectiveDueDateInput =
		updateData.dueDate !== undefined ? updateData.dueDate : updateData.expectedLabDate;
	let parsedDueDate: Date | null | undefined = undefined;
	if (effectiveDueDateInput !== undefined) {
		if (typeof effectiveDueDateInput === "string" && effectiveDueDateInput.trim().length > 0) {
			const strictDueDate = parseStrictLabDueDate(effectiveDueDateInput);
			if (!strictDueDate) {
				return { kind: "invalid_due_date" as const };
			}
			parsedDueDate = strictDueDate;
		} else {
			parsedDueDate = null;
		}
	}

	const effectiveMaterial = updateData.material ?? updateData.materialName ?? updateData.construction ?? updateData.materialId;
	const effectiveNotes = updateData.clinicalNotes ?? updateData.doctorNotes;
	const effectiveTooth = updateData.toothFdi ?? updateData.teethFdi;
	const effectiveLiability =
		(updateData.warrantyLiabilityType !== undefined
			? updateData.warrantyLiabilityType
			: currentOrder.warrantyLiabilityType) ?? null;
	const isPatientFault = effectiveLiability === "patient_fault";

	const updatePayload: Record<string, unknown> = { ...auditFields, updatedAt: now };
	if (isWarrantyRequest) {
		updatePayload.isWarranty = !isPatientFault;
		updatePayload.isLockedInstalled = false;
	} else if (updateData.isWarranty !== undefined) {
		updatePayload.isWarranty = Boolean(updateData.isWarranty) && !isPatientFault;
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
				.where(
					and(
						eq(appointments.id, updateData.fittingAppointmentId),
						eq(appointments.organizationId, orgId),
						eq(appointments.patientId, currentOrder.patientId),
					),
				)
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
				.where(
					and(
						eq(users.id, updateData.doctorId),
						eq(users.organizationId, orgId),
						eq(users.isActive, true),
					),
				)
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
		let effectivePriceKopecks: number;
		if (rawUpdatePatientKopecks !== undefined) {
			if (rawUpdatePatientKopecks === null) {
				effectivePriceKopecks = 0;
			} else {
				const parsedPrice = parseStrictNonNegativeKopecks(rawUpdatePatientKopecks, "priceKopecks");
				if (parsedPrice === null) return { kind: "invalid_amount" as const };
				effectivePriceKopecks = parsedPrice;
			}
		} else if (updateData.patientPriceRub !== undefined) {
			if (updateData.patientPriceRub === null) {
				effectivePriceKopecks = 0;
			} else if (typeof updateData.patientPriceRub !== "number" || !Number.isFinite(updateData.patientPriceRub) || updateData.patientPriceRub < 0) {
				return { kind: "invalid_amount" as const };
			} else {
				effectivePriceKopecks = rublesToKopecks(updateData.patientPriceRub);
			}
		} else if (updateData.priceRub == null) {
			effectivePriceKopecks = 0;
		} else if (typeof updateData.priceRub !== "number" || !Number.isFinite(updateData.priceRub) || updateData.priceRub < 0) {
			return { kind: "invalid_amount" as const };
		} else {
			effectivePriceKopecks = rublesToKopecks(updateData.priceRub);
		}

		updatePayload.priceKopecks = BigInt(effectivePriceKopecks);
	}

	const rawUpdateLabCostKopecks = updateData.labCostKopecks !== undefined
		? updateData.labCostKopecks
		: updateData.costKopecks;

	if (rawUpdateLabCostKopecks !== undefined || updateData.labCostRub !== undefined || updateData.costRub !== undefined) {
		let effectiveCostKopecks: number;
		if (rawUpdateLabCostKopecks !== undefined) {
			if (rawUpdateLabCostKopecks === null) {
				effectiveCostKopecks = 0;
			} else {
				const parsedCost = parseStrictNonNegativeKopecks(rawUpdateLabCostKopecks, "labCostKopecks");
				if (parsedCost === null) return { kind: "invalid_amount" as const };
				effectiveCostKopecks = parsedCost;
			}
		} else if (updateData.labCostRub !== undefined) {
			if (updateData.labCostRub === null) {
				effectiveCostKopecks = 0;
			} else if (typeof updateData.labCostRub !== "number" || !Number.isFinite(updateData.labCostRub) || updateData.labCostRub < 0) {
				return { kind: "invalid_amount" as const };
			} else {
				effectiveCostKopecks = rublesToKopecks(updateData.labCostRub);
			}
		} else if (updateData.costRub == null) {
			effectiveCostKopecks = 0;
		} else if (typeof updateData.costRub !== "number" || !Number.isFinite(updateData.costRub) || updateData.costRub < 0) {
			return { kind: "invalid_amount" as const };
		} else {
			effectiveCostKopecks = rublesToKopecks(updateData.costRub);
		}

		updatePayload.labCostKopecks = BigInt(effectiveCostKopecks);
	}

	if (targetStatus !== undefined) updatePayload.status = toLabOrderStatus(targetStatus);
	if (targetStatus === "completed" && !isWarrantyRequest) {
		updatePayload.isLockedInstalled = true;
		if (!currentOrder.installedAt) {
			updatePayload.installedAt = now;
		}
	}
	if (updateData.stage !== undefined) updatePayload.stage = updateData.stage;
	else if (updateData.techStage !== undefined) updatePayload.stage = updateData.techStage;
	if (updateData.labComments !== undefined) updatePayload.labComments = updateData.labComments;
	if (updateData.attachedImageUrl !== undefined) updatePayload.attachedImageUrl = updateData.attachedImageUrl;

	if (isWarrantyRequest) {
		const liabilityLabel = effectiveLiability === "lab_defect"
			? "Брак лаборатории (0 ₽ ЗТЛ, 0 ₽ пациенту)"
			: isPatientFault
				? "Повторное изготовление по вине пациента"
				: "Гарантия клиники (оплата ЗТЛ клиникой, 0 ₽ пациенту)";
		const remakeNote = updateData.remakeReason ? ` Причина: ${updateData.remakeReason}` : "";
		const noteHeader = isPatientFault
			? "[Повторное изготовление по вине пациента]"
			: "[Гарантийная рекламация]";
		const warrantyNotePrefix = `${noteHeader}: ${liabilityLabel}.${remakeNote}`;
		const baseNotes =
			typeof updatePayload.clinicalNotes === "string"
				? updatePayload.clinicalNotes
				: currentOrder.clinicalNotes;
		if (!baseNotes?.includes(noteHeader)) {
			updatePayload.clinicalNotes = baseNotes
				? `${baseNotes}\n${warrantyNotePrefix}`
				: warrantyNotePrefix;
		}
	}

	// Гарантийная переделка (кроме вины пациента): пациент платит 0 ₽; при lab_defect себестоимость ЗТЛ = 0 ₽
	const effectiveWarranty = Boolean(updatePayload.isWarranty ?? currentOrder.isWarranty) && !isPatientFault;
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

	const enrichedPriceKopecks = requireSafeKopecksNumber(updated.priceKopecks ?? 0n, "priceKopecks");
	const enrichedLabCostKopecks = requireSafeKopecksNumber(updated.labCostKopecks ?? 0n, "labCostKopecks");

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
