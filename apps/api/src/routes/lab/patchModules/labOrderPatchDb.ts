import {
	CANONICAL_PG_LAB_STATUSES,
	formatDateRu,
	generateUuidV7,
	mapStageToCanonicalPgStatus,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { LabOrderStatus } from "../../../db/labQuery.js";
import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import { appointments, dentalLabPartners, labItems, labOrderEvents, labOrders, users } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { parseStrictLabDueDate } from "../ordersCrudModules/labOrderInsertDb.js";
import { isPermittedLabStatusTransition } from "../ordersCrudModules/labOrderStatusTransitions.js";
import {
	generateLabGuestPortalToken,
	type LabPortalTokenSecurityDeps,
} from "../portalModules/labPortalTokenSecurity.js";
import { mapStageOrStatusToMilestone, mapStageToLabOrderStatus } from "../types.js";
import type { LabOrderPatchBody } from "./labOrderPatchSchema.js";

const VALID_LAB_ORDER_STATUSES: ReadonlyMap<string, LabOrderStatus> = new Map(
	CANONICAL_PG_LAB_STATUSES.map((status) => [status, status]),
);

function toLabOrderStatus(status: string): LabOrderStatus | null {
	const canonical = mapStageToCanonicalPgStatus(status);
	return VALID_LAB_ORDER_STATUSES.get(canonical) ?? null;
}

function resolveStrictLabOrderStatus(status: string): LabOrderStatus | null {
	return mapStageToLabOrderStatus(status) ?? VALID_LAB_ORDER_STATUSES.get(status.trim().toLowerCase()) ?? null;
}

export type PatchDbResult =
	| { kind: "not_found" }
	| { kind: "locked_installed" }
	| { kind: "invalid_due_date" }
	| { kind: "invalid_transition"; currentStatus: LabOrderStatus; targetStatus: string }
	| { kind: "ok"; updated: typeof labOrders.$inferSelect; satelliteOrder?: typeof labOrders.$inferSelect | undefined };

export interface LabOrderPatchActor {
	readonly userId?: string | null | undefined;
	readonly fullName?: string | null | undefined;
}

async function resolveLabEventActor(
	tx: TenantDb,
	orgId: string,
	actor?: LabOrderPatchActor,
): Promise<{ actorId: string | null; actorName: string }> {
	const actorId = actor?.userId?.trim() || null;
	const explicitName = actor?.fullName?.trim() || "";
	if (explicitName) {
		return { actorId, actorName: explicitName };
	}
	if (actorId) {
		const [userRow] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(and(eq(users.id, actorId), eq(users.organizationId, orgId)))
			.limit(1);
		const dbName = userRow?.fullName?.trim() || "";
		if (dbName) return { actorId, actorName: dbName };
	}
	return { actorId, actorName: "" };
}

export async function executeLabOrderPatchTx(
	tx: TenantDb,
	orgId: string,
	id: string,
	body: LabOrderPatchBody,
	targetStatus: string | undefined,
	securityDeps?: LabPortalTokenSecurityDeps,
	actor?: LabOrderPatchActor,
): Promise<PatchDbResult> {
	const [currentOrder] = await tx
		.select()
		.from(labOrders)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.orderBy(asc(labOrders.id))
		.for("update")
		.limit(1);

	if (!currentOrder) return { kind: "not_found" };

	const isWarrantyRequest =
		targetStatus === "refitting" ||
		body.stage === "warranty_rework" ||
		body.stage === "correction_remake" ||
		body.stage === "correction_required" ||
		body.stage === "refitting" ||
		Boolean(body.isWarranty) ||
		Boolean(body.isRemake);

	if (currentOrder.status === "cancelled") {
		const requestedStatus =
			targetStatus !== undefined ? resolveStrictLabOrderStatus(targetStatus) : undefined;
		const requestedStageStatus =
			body.stage !== undefined && body.stage.trim().length > 0
				? toLabOrderStatus(body.stage)
				: undefined;
		const isConflictingStatus =
			requestedStatus !== undefined && requestedStatus !== "cancelled";
		const isConflictingStage =
			requestedStageStatus !== undefined && requestedStageStatus !== "cancelled";
		if (isWarrantyRequest || isConflictingStatus || isConflictingStage) {
			return {
				kind: "invalid_transition",
				currentStatus: "cancelled",
				targetStatus: targetStatus ?? body.stage ?? "refitting",
			};
		}
	}

	const now = new Date();

	// SEV-1.3 (Сохранение исторической выручки клиники и базы зарплаты врача):
	// Если исходный наряд УЖЕ завершен (completed) или зафиксирован во рту (isLockedInstalled),
	// запрещено деструктивно затирать его стоимость и сбрасывать статус!
	// Исходный наряд остается завершенным, а для гарантийной переделки создается сателлитный наряд-переделка.
	if (isWarrantyRequest && (currentOrder.status === "completed" || currentOrder.isLockedInstalled)) {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${orgId}:lab_remake:${currentOrder.id}`}, 0))`,
		);
		const existingSatellites = await tx
			.select({ orderNumber: labOrders.orderNumber })
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, orgId),
					eq(labOrders.parentLabOrderId, currentOrder.id),
				),
			)
			.orderBy(desc(labOrders.createdAt), desc(labOrders.id));
		let maxRemakeSeq = 0;
		for (const sat of existingSatellites) {
			const match = sat.orderNumber ? /-РЕМ-(\d+)$/.exec(sat.orderNumber) : null;
			if (match) {
				const parsedSeq = Number.parseInt(match[1] ?? "", 10);
				if (Number.isSafeInteger(parsedSeq) && parsedSeq > maxRemakeSeq) {
					maxRemakeSeq = parsedSeq;
				}
			}
		}
		const remakeSeq = maxRemakeSeq + 1;

		if (body.fittingAppointmentId) {
			const [appt] = await tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(
					and(
						eq(appointments.id, body.fittingAppointmentId),
						eq(appointments.organizationId, orgId),
						eq(appointments.patientId, currentOrder.patientId),
					),
				)
				.limit(1);
			if (!appt) return { kind: "not_found" };
		}
		if (body.laboratoryId) {
			const [lab] = await tx
				.select({ id: dentalLabPartners.id })
				.from(dentalLabPartners)
				.where(and(eq(dentalLabPartners.id, body.laboratoryId), eq(dentalLabPartners.organizationId, orgId)))
				.limit(1);
			if (!lab) return { kind: "not_found" };
		}

		const satelliteOrderId = generateUuidV7();
		const liabilityType = body.warrantyLiabilityType || "clinic_warranty";
		const isPatientFault = liabilityType === "patient_fault";
		const remakeReasonText =
			body.remakeReason ||
			body.notes ||
			(isPatientFault ? "Повторное изготовление по вине пациента" : "Гарантийная рекламация / переделка");
		const liabilityLabel = liabilityType === "lab_defect"
			? "Брак лаборатории (0 ₽ ЗТЛ, 0 ₽ пациенту)"
			: isPatientFault
				? "Повторное изготовление по вине пациента"
				: "Гарантия клиники (оплата ЗТЛ клиникой, 0 ₽ пациенту)";

		// Для lab_defect и clinic_warranty переделка бесплатна пациенту (0 ₽).
		// Для patient_fault цена пациента и lab_items сохраняются, а isWarranty остаётся false!
		const satellitePriceKopecks = isPatientFault ? (currentOrder.priceKopecks ?? 0n) : 0n;
		const satelliteLabCostKopecks = liabilityType === "lab_defect" ? 0n : (currentOrder.labCostKopecks ?? 0n);
		const satelliteOrderNumber = currentOrder.orderNumber
			? `${currentOrder.orderNumber}-РЕМ-${remakeSeq}`
			: `ЗТЛ-РЕМ-${remakeSeq}`;
		const satelliteToken = generateLabGuestPortalToken(satelliteOrderId, orgId, securityDeps);

		const effectiveDueDate = body.dueDate !== undefined ? body.dueDate : body.deliveryDate;
		let parsedDueDate: Date | null = null;
		if (typeof effectiveDueDate === "string" && effectiveDueDate.trim().length > 0) {
			const strictDate = parseStrictLabDueDate(effectiveDueDate);
			if (!strictDate) return { kind: "invalid_due_date" };
			parsedDueDate = strictDate;
		}

		const satelliteClinicalNotes = isPatientFault
			? `[Повторное изготовление по вине пациента] (наряд ${currentOrder.orderNumber || currentOrder.id}): ${liabilityLabel}. Причина: ${remakeReasonText}`
			: `[Гарантийная рекламация наряда ${currentOrder.orderNumber || currentOrder.id}]: ${liabilityLabel}. Причина: ${remakeReasonText}`;

		const [satelliteOrder] = await tx
			.insert(labOrders)
			.values({
				id: satelliteOrderId,
				organizationId: orgId,
				patientId: currentOrder.patientId,
				treatmentPlanId: currentOrder.treatmentPlanId,
				appointmentId: body.fittingAppointmentId ?? currentOrder.appointmentId,
				fittingAppointmentId: body.fittingAppointmentId ?? null,
				parentLabOrderId: currentOrder.id,
				doctorId: currentOrder.doctorId,
				doctorName: currentOrder.doctorName,
				laboratoryId: body.laboratoryId ?? currentOrder.laboratoryId,
				laboratoryName: currentOrder.laboratoryName,
				orderNumber: satelliteOrderNumber,
				secureToken: satelliteToken,
				toothFdi: currentOrder.toothFdi,
				material: currentOrder.material,
				colorVita: currentOrder.colorVita,
				status: "refitting",
				stage: body.stage || (isPatientFault ? "correction_remake" : "warranty_rework"),
				dueDate: parsedDueDate,
				clinicalNotes: satelliteClinicalNotes,
				labComments: body.labComments ?? currentOrder.labComments,
				attachedImageUrl: body.attachedImageUrl ?? currentOrder.attachedImageUrl,
				priceKopecks: satellitePriceKopecks,
				labCostKopecks: satelliteLabCostKopecks,
				labPartnerId: currentOrder.labPartnerId,
				isWarranty: !isPatientFault,
				warrantyLiabilityType: liabilityType,
				remakeReason: remakeReasonText,
				isLockedInstalled: false,
				createdAt: now,
				updatedAt: now,
			})
			.returning();

		if (!satelliteOrder) {
			return { kind: "not_found" };
		}

		// Копируем связанные позиции реставрации (labItems) с нулевой ценой для пациента
		const originalItems = await tx
			.select()
			.from(labItems)
			.where(
				and(
					eq(labItems.labOrderId, currentOrder.id),
					eq(labItems.organizationId, orgId),
				),
			);

		if (originalItems.length > 0) {
			await tx.insert(labItems).values(
				originalItems.map((item) => ({
					organizationId: orgId,
					labOrderId: satelliteOrderId,
					toothFdi: item.toothFdi,
					restorationType: item.restorationType,
					material: item.material,
					shadeSystem: item.shadeSystem,
					shadeFinal: item.shadeFinal,
					shadeStump: item.shadeStump,
					shadeGingiva: item.shadeGingiva,
					translucencyLevel: item.translucencyLevel,
					cementGapMicrons: item.cementGapMicrons,
					extraMarginGapMicrons: item.extraMarginGapMicrons,
					minimalThicknessMm: item.minimalThicknessMm,
					implantSystem: item.implantSystem,
					implantPlatformDiameterMm: item.implantPlatformDiameterMm,
					tiBaseHeightMm: item.tiBaseHeightMm,
					priceKopecks: isPatientFault ? (item.priceKopecks ?? 0n) : 0n,
				})),
			);
		}

		const eventActor = await resolveLabEventActor(tx, orgId, actor);
		// Фиксируем события в истории событий для обоих нарядов
		await tx.insert(labOrderEvents).values([
			{
				organizationId: orgId,
				labOrderId: currentOrder.id,
				milestone: "refitting",
				actorType: "clinic_doctor",
				actorId: eventActor.actorId,
				actorName: eventActor.actorName,
				notes: isPatientFault
					? `Оформлено повторное изготовление по вине пациента. Создан сателлитный наряд-переделка ${satelliteOrderNumber}. Исходная выручка клиники и база зарплаты врача сохранены.`
					: `Открыта гарантийная рекламация. Создан сателлитный наряд-переделка ${satelliteOrderNumber}. Исходная выручка клиники и база зарплаты врача сохранены.`,
				photoUrls: [],
			},
			{
				organizationId: orgId,
				labOrderId: satelliteOrderId,
				milestone: "refitting",
				actorType: "clinic_doctor",
				actorId: eventActor.actorId,
				actorName: eventActor.actorName,
				notes: isPatientFault
					? `Повторное изготовление по вине пациента на основании наряда ${currentOrder.orderNumber || currentOrder.id}. ${liabilityLabel}.`
					: `Наряд переделки по гарантии на основании наряда ${currentOrder.orderNumber || currentOrder.id}. ${liabilityLabel}.`,
				photoUrls: [],
			},
		]);

		// В исходном наряде только дописываем в clinicalNotes аудит-запись о переделке, НЕ меняя статус и финансовые суммы
		const resolvedTz = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIMEZONE;
		const origAuditNote = isPatientFault
			? `[Повторное изготовление по вине пациента]: создан наряд ${satelliteOrderNumber} (${formatDateRu(now, resolvedTz)})`
			: `[Гарантия]: создана переделка ${satelliteOrderNumber} (${formatDateRu(now, resolvedTz)})`;
		const updatedOrigNotes = currentOrder.clinicalNotes
			? `${currentOrder.clinicalNotes}\n${origAuditNote}`
			: origAuditNote;
		await tx
			.update(labOrders)
			.set({
				clinicalNotes: updatedOrigNotes,
				updatedAt: now,
			})
			.where(and(eq(labOrders.id, currentOrder.id), eq(labOrders.organizationId, orgId)));

		return { kind: "ok", updated: satelliteOrder, satelliteOrder };
	}

	// Клинический стандарт автономии врача: после сдачи конструкции (isLockedInstalled)
	// разрешено дополнять ТОЛЬКО явный allowlist клинических заметок/дат примерок
	// (никакие денежные, составные, FK или иные поля не проходят даже при обходе Zod).
	const CLINICAL_NOTES_ONLY_ALLOWED_KEYS = new Set<string>([
		"clinicalNotes",
		"labComments",
		"notes",
		"attachedImageUrl",
		"frameworkTrialDate",
		"ceramicTrialDate",
	]);
	const providedKeys = Object.entries(body)
		.filter(([, value]) => value !== undefined)
		.map(([key]) => key);
	const isClinicalNotesOnly =
		!targetStatus &&
		providedKeys.length > 0 &&
		providedKeys.every((key) => CLINICAL_NOTES_ONLY_ALLOWED_KEYS.has(key));

	if (currentOrder.isLockedInstalled && !isWarrantyRequest && !isClinicalNotesOnly) {
		return { kind: "locked_installed" };
	}

	let canonicalTarget: LabOrderStatus | undefined = undefined;
	if (targetStatus) {
		const resolved = resolveStrictLabOrderStatus(targetStatus);
		if (!resolved) {
			const currentStatus = toLabOrderStatus(currentOrder.status) ?? "draft";
			return { kind: "invalid_transition", currentStatus, targetStatus };
		}
		canonicalTarget = resolved;
	}

	if (canonicalTarget && canonicalTarget !== currentOrder.status) {
		const currentStatus = toLabOrderStatus(currentOrder.status) ?? "draft";
		if (!isPermittedLabStatusTransition(currentStatus, canonicalTarget, { expressMode: body.expressMode })) {
			return { kind: "invalid_transition", currentStatus, targetStatus: canonicalTarget };
		}
	}

	const auditFields: Partial<{ sentAt: Date | null; completedAt: Date | null; cancelledAt: Date | null }> = {};
	if (canonicalTarget === "sent" && !currentOrder.sentAt) auditFields.sentAt = now;
	else if (canonicalTarget === "completed" && !currentOrder.completedAt) auditFields.completedAt = now;
	else if (canonicalTarget === "cancelled" && !currentOrder.cancelledAt) auditFields.cancelledAt = now;
	else if (canonicalTarget && canonicalTarget !== "cancelled" && currentOrder.cancelledAt) {
		auditFields.cancelledAt = null; // Сброс метки отмены при реактивации наряда
	}

	let updatedClinicalNotes = currentOrder.clinicalNotes;
	if (body.clinicalNotes !== undefined) {
		updatedClinicalNotes = body.clinicalNotes;
	} else if (body.notes && body.notes.trim()) {
		const resolvedTz = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIMEZONE;
		const notePrefix = `[${formatDateRu(now, resolvedTz)}]: `;
		updatedClinicalNotes = updatedClinicalNotes
			? `${updatedClinicalNotes}\n${notePrefix}${body.notes.trim()}`
			: `${notePrefix}${body.notes.trim()}`;
	}

	const trialNotes: string[] = [];
	if (body.frameworkTrialDate) {
		trialNotes.push(`[Примерка каркаса]: ${body.frameworkTrialDate}`);
	}
	if (body.ceramicTrialDate) {
		trialNotes.push(`[Примерка керамики]: ${body.ceramicTrialDate}`);
	}
	if (trialNotes.length > 0) {
		const trialText = trialNotes.join("; ");
		updatedClinicalNotes = updatedClinicalNotes
			? `${updatedClinicalNotes}\n${trialText}`
			: trialText;
	}

	const updateValues: Record<string, unknown> = { updatedAt: now, ...auditFields };
	if (canonicalTarget) updateValues.status = canonicalTarget;
	if (body.stage !== undefined) updateValues.stage = body.stage;

	// Фиксация конструкции во рту:
	const isInstalledOrCompleted =
		canonicalTarget === "completed" ||
		body.stage === "installed" ||
		body.stage === "fixed" ||
		body.stage === "patient_fixation" ||
		body.status === "installed";

	if (isInstalledOrCompleted && !isWarrantyRequest) {
		updateValues.isLockedInstalled = true;
		if (!currentOrder.installedAt) {
			updateValues.installedAt = now;
		}
	}

	if (body.fittingAppointmentId !== undefined) {
		if (body.fittingAppointmentId) {
			const [appt] = await tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(
					and(
						eq(appointments.id, body.fittingAppointmentId),
						eq(appointments.organizationId, orgId),
						eq(appointments.patientId, currentOrder.patientId),
					),
				)
				.limit(1);
			if (!appt) return { kind: "not_found" };
		}
		updateValues.fittingAppointmentId = body.fittingAppointmentId;
	}
	if (body.laboratoryId !== undefined) {
		if (body.laboratoryId) {
			const [lab] = await tx
				.select({ id: dentalLabPartners.id })
				.from(dentalLabPartners)
				.where(and(eq(dentalLabPartners.id, body.laboratoryId), eq(dentalLabPartners.organizationId, orgId)))
				.limit(1);
			if (!lab) return { kind: "not_found" };
		}
		updateValues.laboratoryId = body.laboratoryId;
	}
	if (body.warrantyLiabilityType !== undefined) updateValues.warrantyLiabilityType = body.warrantyLiabilityType;
	if (body.remakeReason !== undefined) updateValues.remakeReason = body.remakeReason;

	if (isWarrantyRequest) {
		const isPatientFault = body.warrantyLiabilityType === "patient_fault";
		updateValues.isWarranty = !isPatientFault;
		updateValues.isLockedInstalled = false;
		// Не обнуляем историческую стоимость уже оплаченного наряда или переделки по вине пациента
		if (!currentOrder.paidFromCashOperationId && !isPatientFault) {
			updateValues.priceKopecks = 0n;
			if (body.warrantyLiabilityType === "lab_defect") {
				updateValues.labCostKopecks = 0n;
			}
			// [ДЕФЕКТ 6]: Обнуление lab_items при рекламации неоплаченного наряда (кроме patient_fault)
			await tx
				.update(labItems)
				.set({ priceKopecks: 0n })
				.where(and(eq(labItems.labOrderId, id), eq(labItems.organizationId, orgId)));
		}
		const liabilityLabel = body.warrantyLiabilityType === "lab_defect"
			? "Брак лаборатории (0 ₽ ЗТЛ, 0 ₽ пациенту)"
			: isPatientFault
				? "Повторное изготовление по вине пациента"
				: "Гарантия клиники (оплата ЗТЛ клиникой, 0 ₽ пациенту)";
		const remakeNote = body.remakeReason ? ` Причина: ${body.remakeReason}` : "";
		const noteHeader = isPatientFault
			? "[Повторное изготовление по вине пациента]"
			: "[Гарантийная рекламация]";
		const warrantyNotePrefix = `${noteHeader}: ${liabilityLabel}.${remakeNote}`;
		if (!updatedClinicalNotes?.includes(noteHeader)) {
			updatedClinicalNotes = updatedClinicalNotes
				? `${updatedClinicalNotes}\n${warrantyNotePrefix}`
				: warrantyNotePrefix;
		}
	}
	if (updatedClinicalNotes !== undefined) updateValues.clinicalNotes = updatedClinicalNotes;
	if (body.labComments !== undefined) updateValues.labComments = body.labComments;
	if (body.attachedImageUrl !== undefined) updateValues.attachedImageUrl = body.attachedImageUrl;

	const effectiveDueDate = body.dueDate !== undefined ? body.dueDate : body.deliveryDate;
	if (effectiveDueDate !== undefined) {
		if (typeof effectiveDueDate === "string" && effectiveDueDate.trim().length > 0) {
			const parsedDate = parseStrictLabDueDate(effectiveDueDate);
			if (!parsedDate) return { kind: "invalid_due_date" };
			updateValues.dueDate = parsedDate;
		} else {
			updateValues.dueDate = null;
		}
	}

	const [updated] = await tx
		.update(labOrders)
		.set(updateValues)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.returning();

	if (!updated) return { kind: "not_found" };

	const milestone = mapStageOrStatusToMilestone(body.stage || targetStatus || currentOrder.status);
	const isExpressDraftClose =
		currentOrder.status === "draft" &&
		canonicalTarget === "completed" &&
		body.expressMode === true;
	const baseEventNotes =
		body.notes ||
		(trialNotes.length > 0 ? trialNotes.join("; ") : undefined) ||
		`Смена этапа: ${body.stage || targetStatus || ""}`;
	const eventNotes = isExpressDraftClose
		? `Экспресс-закрытие из черновика (минуя промежуточные этапы). ${baseEventNotes}`
		: baseEventNotes;
	const eventActor = await resolveLabEventActor(tx, orgId, actor);
	await tx.insert(labOrderEvents).values({
		organizationId: orgId,
		labOrderId: currentOrder.id,
		milestone,
		actorType: "clinic_doctor",
		actorId: eventActor.actorId,
		actorName: eventActor.actorName,
		notes: eventNotes,
		photoUrls: [],
	});

	return { kind: "ok", updated };
}

export async function executeLabOrderPatch(
	orgId: string,
	id: string,
	body: LabOrderPatchBody,
	targetStatus: string | undefined,
	actor?: LabOrderPatchActor,
): Promise<PatchDbResult> {
	return await withTenantWriteCtx(orgId, async (tx) => {
		return executeLabOrderPatchTx(tx, orgId, id, body, targetStatus, undefined, actor);
	});
}
