import {
	CANONICAL_PG_LAB_STATUSES,
	formatDateRu,
	generateUuidV7,
	isValidUuid,
	kopecksToRubles,
	mapStageToCanonicalPgStatus,
	normalizeVitaShade,
	rublesToKopecks,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { LabOrderStatus } from "../../../db/labQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	appointments,
	dentalLabPartners,
	labItems,
	labOrderEvents,
	labOrders,
	users,
} from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	generateLabGuestPortalToken,
	type LabPortalTokenSecurityDeps,
} from "../portalModules/labPortalTokenSecurity.js";
import { mapStageOrStatusToMilestone, mapStageToLabOrderStatus } from "../types.js";
import {
	parseStrictLabDueDate,
	parseStrictNonNegativeKopecks,
} from "./labOrderInsertDb.js";
import { isPermittedLabStatusTransition } from "./labOrderStatusTransitions.js";

/**
 * Единый SSOT allowlist полей, разрешённых к изменению после фиксации конструкции во рту (isLockedInstalled).
 * Все денежные, составные, FK и статусные поля строго запрещены на обоих путях (PUT и PATCH).
 */
export const LAB_LOCKED_INSTALLED_ALLOWED_KEYS: ReadonlySet<string> = new Set<string>([
	"clinicalNotes",
	"doctorNotes",
	"notes",
	"labComments",
	"attachedImageUrl",
	"frameworkTrialDate",
	"ceramicTrialDate",
]);

const VALID_LAB_ORDER_STATUSES: ReadonlyMap<string, LabOrderStatus> = new Map(
	CANONICAL_PG_LAB_STATUSES.map((status) => [status, status]),
);

export function toCanonicalLabOrderStatus(status: string): LabOrderStatus | null {
	const canonical = mapStageToCanonicalPgStatus(status);
	return VALID_LAB_ORDER_STATUSES.get(canonical) ?? null;
}

export function resolveStrictLabOrderStatus(status: string): LabOrderStatus | null {
	return (
		mapStageToLabOrderStatus(status) ??
		VALID_LAB_ORDER_STATUSES.get(status.trim().toLowerCase()) ??
		null
	);
}

export interface LabOrderMutationActor {
	readonly userId?: string | null | undefined;
	readonly fullName?: string | null | undefined;
}

export interface NormalizedLabOrderMutationInput {
	readonly providedKeys: readonly string[];
	readonly rawTargetStatus?: string | undefined;
	readonly rawStatusField?: string | undefined;
	readonly stage?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly parentLabOrderId?: string | null | undefined;
	readonly fittingAppointmentId?: string | null | undefined;
	readonly laboratoryId?: string | null | undefined;
	readonly orderNumber?: string | null | undefined;
	readonly toothFdi?: string | null | undefined;
	readonly material?: string | null | undefined;
	readonly colorVitaRaw?: string | null | undefined;
	readonly dueDateRaw?: string | null | undefined;
	readonly replaceClinicalNotes?: string | null | undefined;
	readonly appendNoteText?: string | null | undefined;
	readonly frameworkTrialDate?: string | null | undefined;
	readonly ceramicTrialDate?: string | null | undefined;
	readonly labComments?: string | null | undefined;
	readonly attachedImageUrl?: string | null | undefined;
	readonly hasPriceUpdate?: boolean | undefined;
	readonly rawPriceKopecks?: unknown;
	readonly priceRub?: number | null | undefined;
	readonly hasLabCostUpdate?: boolean | undefined;
	readonly rawLabCostKopecks?: unknown;
	readonly labCostRub?: number | null | undefined;
	readonly isWarrantyFlag?: boolean | undefined;
	readonly explicitIsWarranty?: boolean | undefined;
	readonly warrantyLiabilityType?: string | null | undefined;
	readonly remakeReason?: string | null | undefined;
	readonly expressMode?: boolean | undefined;
	readonly defaultEventNotes?: string | undefined;
}

export type LabOrderMutationResult =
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
			updated: typeof labOrders.$inferSelect;
			satelliteOrder?: typeof labOrders.$inferSelect | undefined;
	  };

export type EnrichedLabOrderRow = Omit<
	typeof labOrders.$inferSelect,
	"priceKopecks" | "labCostKopecks"
> & {
	priceKopecks: number;
	amountKopecks: number;
	patientPriceKopecks: number;
	priceRub: number;
	labCostKopecks: number;
	costKopecks: number;
	labCostRub: number;
};

export function enrichLabOrderRow(
	row: typeof labOrders.$inferSelect,
): EnrichedLabOrderRow {
	const enrichedPriceKopecks = requireSafeKopecksNumber(
		row.priceKopecks ?? 0n,
		"priceKopecks",
	);
	const enrichedLabCostKopecks = requireSafeKopecksNumber(
		row.labCostKopecks ?? 0n,
		"labCostKopecks",
	);

	return {
		...row,
		priceKopecks: enrichedPriceKopecks,
		amountKopecks: enrichedPriceKopecks,
		patientPriceKopecks: enrichedPriceKopecks,
		priceRub: kopecksToRubles(enrichedPriceKopecks),
		labCostKopecks: enrichedLabCostKopecks,
		costKopecks: enrichedLabCostKopecks,
		labCostRub: kopecksToRubles(enrichedLabCostKopecks),
	};
}

export function isWarrantyLabMutationRequest(
	input: Pick<
		NormalizedLabOrderMutationInput,
		"isWarrantyFlag" | "stage" | "rawTargetStatus"
	>,
	resolvedTargetStatus: LabOrderStatus | undefined,
): boolean {
	return (
		Boolean(input.isWarrantyFlag) ||
		input.stage === "warranty_rework" ||
		input.stage === "correction_remake" ||
		input.stage === "correction_required" ||
		input.stage === "refitting" ||
		resolvedTargetStatus === "refitting" ||
		input.rawTargetStatus === "refitting"
	);
}

export function buildWarrantyLiabilityNote(
	liabilityType: string | null | undefined,
	remakeReason: string | null | undefined,
): { readonly noteHeader: string; readonly liabilityLabel: string; readonly line: string } {
	const isPatientFault = liabilityType === "patient_fault";
	const liabilityLabel =
		liabilityType === "lab_defect"
			? "Брак лаборатории (0 ₽ ЗТЛ, 0 ₽ пациенту)"
			: isPatientFault
				? "Повторное изготовление по вине пациента"
				: "Гарантия клиники (оплата ЗТЛ клиникой, 0 ₽ пациенту)";
	const noteHeader = isPatientFault
		? "[Повторное изготовление по вине пациента]"
		: "[Гарантийная рекламация]";
	const remakeNote = remakeReason ? ` Причина: ${remakeReason}` : "";
	return {
		noteHeader,
		liabilityLabel,
		line: `${noteHeader}: ${liabilityLabel}.${remakeNote}`,
	};
}

export async function resolveLabEventActor(
	tx: TenantDb,
	orgId: string,
	actor?: LabOrderMutationActor,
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

function parseKopecksOrRubUpdate(
	rawKopecks: unknown,
	rawRub: number | null | undefined,
	field: string,
): { ok: true; value: bigint } | { ok: false } {
	if (rawKopecks !== undefined) {
		if (rawKopecks === null) {
			return { ok: true, value: 0n };
		}
		const parsed = parseStrictNonNegativeKopecks(rawKopecks, field);
		if (parsed === null) return { ok: false };
		return { ok: true, value: BigInt(parsed) };
	}
	if (rawRub === null || rawRub === undefined) {
		return { ok: true, value: 0n };
	}
	if (typeof rawRub !== "number" || !Number.isFinite(rawRub) || rawRub < 0) {
		return { ok: false };
	}
	return { ok: true, value: BigInt(rublesToKopecks(rawRub)) };
}

type FkValidationOutcome =
	| { ok: true; doctorName?: string | null | undefined }
	| {
			ok: false;
			kind:
				| "parent_order_not_found"
				| "appointment_not_found"
				| "laboratory_not_found"
				| "doctor_not_found";
	  };

async function validateLabOrderForeignKeysInTx(
	tx: TenantDb,
	orgId: string,
	patientId: string,
	fks: {
		parentLabOrderId?: string | null | undefined;
		fittingAppointmentId?: string | null | undefined;
		laboratoryId?: string | null | undefined;
		doctorId?: string | null | undefined;
	},
	options?: {
		readonly currentLaboratoryId?: string | null | undefined;
	},
): Promise<FkValidationOutcome> {
	if (fks.parentLabOrderId) {
		if (!isValidUuid(fks.parentLabOrderId)) {
			return { ok: false, kind: "parent_order_not_found" };
		}
		const [parentOrder] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(
				and(
					eq(labOrders.id, fks.parentLabOrderId),
					eq(labOrders.organizationId, orgId),
					eq(labOrders.patientId, patientId),
				),
			)
			.limit(1);
		if (!parentOrder) return { ok: false, kind: "parent_order_not_found" };
	}

	if (fks.fittingAppointmentId) {
		if (!isValidUuid(fks.fittingAppointmentId)) {
			return { ok: false, kind: "appointment_not_found" };
		}
		const [appt] = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(
				and(
					eq(appointments.id, fks.fittingAppointmentId),
					eq(appointments.organizationId, orgId),
					eq(appointments.patientId, patientId),
				),
			)
			.limit(1);
		if (!appt) return { ok: false, kind: "appointment_not_found" };
	}

	if (fks.laboratoryId) {
		if (!isValidUuid(fks.laboratoryId)) {
			return { ok: false, kind: "laboratory_not_found" };
		}
		const isChangingLab =
			!options?.currentLaboratoryId ||
			options.currentLaboratoryId !== fks.laboratoryId;
		const [lab] = await tx
			.select({ id: dentalLabPartners.id })
			.from(dentalLabPartners)
			.where(
				isChangingLab
					? and(
							eq(dentalLabPartners.id, fks.laboratoryId),
							eq(dentalLabPartners.organizationId, orgId),
							eq(dentalLabPartners.status, "active"),
						)
					: and(
							eq(dentalLabPartners.id, fks.laboratoryId),
							eq(dentalLabPartners.organizationId, orgId),
						),
			)
			.limit(1);
		if (!lab) return { ok: false, kind: "laboratory_not_found" };
	}

	let resolvedDoctorName: string | null | undefined = undefined;
	if (fks.doctorId) {
		if (!isValidUuid(fks.doctorId)) {
			return { ok: false, kind: "doctor_not_found" };
		}
		const [doc] = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.id, fks.doctorId),
					eq(users.organizationId, orgId),
					eq(users.isActive, true),
				),
			)
			.limit(1);
		if (!doc) return { ok: false, kind: "doctor_not_found" };
		resolvedDoctorName = doc.fullName;
	}

	return { ok: true, doctorName: resolvedDoctorName };
}

/**
 * Единый SSOT создания сателлитного наряда-переделки при гарантийной рекламации
 * на уже завершённом (completed) или зафиксированном во рту (isLockedInstalled) наряде.
 * Сохраняет историческую выручку клиники и базу ЗП врача на исходном наряде.
 */
export async function createWarrantySatelliteInTx(
	tx: TenantDb,
	orgId: string,
	currentOrder: typeof labOrders.$inferSelect,
	input: NormalizedLabOrderMutationInput,
	now: Date,
	securityDeps?: LabPortalTokenSecurityDeps,
	actor?: LabOrderMutationActor,
): Promise<LabOrderMutationResult> {
	const fkOutcome = await validateLabOrderForeignKeysInTx(
		tx,
		orgId,
		currentOrder.patientId,
		{
			parentLabOrderId: input.parentLabOrderId,
			fittingAppointmentId: input.fittingAppointmentId,
			laboratoryId: input.laboratoryId,
			doctorId: input.doctorId,
		},
		{ currentLaboratoryId: currentOrder.laboratoryId },
	);
	if (!fkOutcome.ok) {
		return { kind: fkOutcome.kind };
	}

	let parsedDueDate: Date | null = null;
	if (typeof input.dueDateRaw === "string" && input.dueDateRaw.trim().length > 0) {
		const strictDate = parseStrictLabDueDate(input.dueDateRaw);
		if (!strictDate) return { kind: "invalid_due_date" };
		parsedDueDate = strictDate;
	}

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

	const satelliteOrderId = generateUuidV7();
	const liabilityType = input.warrantyLiabilityType || "clinic_warranty";
	const isPatientFault = liabilityType === "patient_fault";
	const remakeReasonText =
		input.remakeReason ||
		input.appendNoteText ||
		(isPatientFault
			? "Повторное изготовление по вине пациента"
			: "Гарантийная рекламация / переделка");
	const { liabilityLabel } = buildWarrantyLiabilityNote(liabilityType, remakeReasonText);

	let satellitePriceKopecks = isPatientFault ? (currentOrder.priceKopecks ?? 0n) : 0n;
	if (isPatientFault && input.hasPriceUpdate) {
		const parsedPrice = parseKopecksOrRubUpdate(
			input.rawPriceKopecks,
			input.priceRub,
			"priceKopecks",
		);
		if (!parsedPrice.ok) return { kind: "invalid_amount" };
		satellitePriceKopecks = parsedPrice.value;
	}
	let satelliteLabCostKopecks =
		liabilityType === "lab_defect" ? 0n : (currentOrder.labCostKopecks ?? 0n);
	if (isPatientFault && input.hasLabCostUpdate) {
		const parsedCost = parseKopecksOrRubUpdate(
			input.rawLabCostKopecks,
			input.labCostRub,
			"labCostKopecks",
		);
		if (!parsedCost.ok) return { kind: "invalid_amount" };
		satelliteLabCostKopecks = parsedCost.value;
	}
	const satelliteOrderNumber = currentOrder.orderNumber
		? `${currentOrder.orderNumber}-РЕМ-${remakeSeq}`
		: `ЗТЛ-${currentOrder.id.slice(-8).toUpperCase()}-РЕМ-${remakeSeq}`;
	const satelliteToken = generateLabGuestPortalToken(
		satelliteOrderId,
		orgId,
		securityDeps,
	);
	const normalizedColor = input.colorVitaRaw
		? normalizeVitaShade(input.colorVitaRaw)
		: currentOrder.colorVita;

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
			appointmentId: input.fittingAppointmentId ?? currentOrder.appointmentId,
			fittingAppointmentId: input.fittingAppointmentId ?? null,
			parentLabOrderId: currentOrder.id,
			doctorId: input.doctorId ?? currentOrder.doctorId,
			doctorName: fkOutcome.doctorName ?? currentOrder.doctorName,
			laboratoryId: input.laboratoryId ?? currentOrder.laboratoryId,
			laboratoryName: currentOrder.laboratoryName,
			orderNumber: satelliteOrderNumber,
			secureToken: satelliteToken,
			toothFdi: input.toothFdi ?? currentOrder.toothFdi,
			material: input.material ?? currentOrder.material,
			colorVita: normalizedColor,
			status: "refitting",
			stage: input.stage || (isPatientFault ? "correction_remake" : "warranty_rework"),
			dueDate: parsedDueDate,
			clinicalNotes: satelliteClinicalNotes,
			labComments: input.labComments ?? currentOrder.labComments,
			attachedImageUrl: input.attachedImageUrl ?? currentOrder.attachedImageUrl,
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
		let allocatedSatellitePrices: bigint[];
		if (!isPatientFault) {
			allocatedSatellitePrices = originalItems.map(() => 0n);
		} else if (!input.hasPriceUpdate) {
			allocatedSatellitePrices = originalItems.map((item) => item.priceKopecks ?? 0n);
		} else if (originalItems.length === 1) {
			allocatedSatellitePrices = [satellitePriceKopecks];
		} else {
			const originalSum = originalItems.reduce(
				(acc, item) => acc + (item.priceKopecks ?? 0n),
				0n,
			);
			if (originalSum <= 0n) {
				allocatedSatellitePrices = originalItems.map((_, idx) =>
					idx === 0 ? satellitePriceKopecks : 0n,
				);
			} else {
				let remaining = satellitePriceKopecks;
				allocatedSatellitePrices = originalItems.map((item, idx) => {
					if (idx === originalItems.length - 1) return remaining;
					const share = (satellitePriceKopecks * (item.priceKopecks ?? 0n)) / originalSum;
					remaining -= share;
					return share;
				});
			}
		}
		await tx.insert(labItems).values(
			originalItems.map((item, idx) => ({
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
				priceKopecks: allocatedSatellitePrices[idx] ?? 0n,
			})),
		);
	}

	const eventActor = await resolveLabEventActor(tx, orgId, actor);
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

/**
 * Единое транзакционное ядро обновления наряда ЗТЛ для PUT, PATCH и batch-PATCH.
 */
export async function applyLabOrderMutationTx(
	tx: TenantDb,
	orgId: string,
	id: string,
	input: NormalizedLabOrderMutationInput,
	securityDeps?: LabPortalTokenSecurityDeps,
	actor?: LabOrderMutationActor,
): Promise<LabOrderMutationResult> {
	const [currentOrder] = await tx
		.select()
		.from(labOrders)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.orderBy(asc(labOrders.id))
		.for("update")
		.limit(1);

	if (!currentOrder) return { kind: "not_found" };

	let canonicalTarget: LabOrderStatus | undefined = undefined;
	if (input.rawTargetStatus !== undefined && input.rawTargetStatus.trim().length > 0) {
		const resolved = resolveStrictLabOrderStatus(input.rawTargetStatus);
		if (!resolved) {
			const currentStatus = toCanonicalLabOrderStatus(currentOrder.status) ?? "draft";
			return {
				kind: "invalid_transition",
				currentStatus,
				targetStatus: input.rawTargetStatus,
			};
		}
		canonicalTarget = resolved;
	}

	const isWarrantyRequest = isWarrantyLabMutationRequest(input, canonicalTarget);

	if (currentOrder.status === "cancelled") {
		const requestedStageStatus =
			typeof input.stage === "string" && input.stage.trim().length > 0
				? toCanonicalLabOrderStatus(input.stage)
				: null;
		const isConflictingStatus =
			canonicalTarget !== undefined && canonicalTarget !== "cancelled";
		const isConflictingStage =
			requestedStageStatus !== null && requestedStageStatus !== "cancelled";
		if (isWarrantyRequest || isConflictingStatus || isConflictingStage) {
			return {
				kind: "invalid_transition",
				currentStatus: "cancelled",
				targetStatus: canonicalTarget ?? input.stage ?? "refitting",
			};
		}
	}

	const now = new Date();

	// Единый путь гарантийной переделки на completed/isLockedInstalled:
	// не разблокирует и не обнуляет исходный наряд, а создаёт сателлит с labItems и событиями.
	if (
		isWarrantyRequest &&
		(currentOrder.status === "completed" || currentOrder.isLockedInstalled)
	) {
		return createWarrantySatelliteInTx(
			tx,
			orgId,
			currentOrder,
			input,
			now,
			securityDeps,
			actor,
		);
	}

	const isOnlyAllowlistedNotes =
		input.providedKeys.length > 0 &&
		input.providedKeys.every((key) => LAB_LOCKED_INSTALLED_ALLOWED_KEYS.has(key)) &&
		(canonicalTarget === undefined || canonicalTarget === currentOrder.status);

	if (currentOrder.isLockedInstalled && !isWarrantyRequest && !isOnlyAllowlistedNotes) {
		return { kind: "locked_installed" };
	}

	const isInstalledOrCompleted =
		canonicalTarget === "completed" ||
		input.stage === "installed" ||
		input.stage === "fixed" ||
		input.stage === "patient_fixation" ||
		input.rawStatusField === "installed";

	if (isInstalledOrCompleted && !isWarrantyRequest && canonicalTarget !== "completed") {
		canonicalTarget = "completed";
	}

	if (canonicalTarget && canonicalTarget !== currentOrder.status) {
		const currentStatus = toCanonicalLabOrderStatus(currentOrder.status) ?? "draft";
		if (
			!isPermittedLabStatusTransition(currentStatus, canonicalTarget, {
				expressMode: input.expressMode,
			})
		) {
			return {
				kind: "invalid_transition",
				currentStatus,
				targetStatus: canonicalTarget,
			};
		}
	}

	const fkOutcome = await validateLabOrderForeignKeysInTx(
		tx,
		orgId,
		currentOrder.patientId,
		{
			parentLabOrderId: input.parentLabOrderId,
			fittingAppointmentId: input.fittingAppointmentId,
			laboratoryId: input.laboratoryId,
			doctorId: input.doctorId,
		},
		{ currentLaboratoryId: currentOrder.laboratoryId },
	);
	if (!fkOutcome.ok) {
		return { kind: fkOutcome.kind };
	}

	let parsedDueDate: Date | null | undefined = undefined;
	if (input.dueDateRaw !== undefined) {
		if (typeof input.dueDateRaw === "string" && input.dueDateRaw.trim().length > 0) {
			const strictDue = parseStrictLabDueDate(input.dueDateRaw);
			if (!strictDue) return { kind: "invalid_due_date" };
			parsedDueDate = strictDue;
		} else {
			parsedDueDate = null;
		}
	}

	const auditFields: Partial<{
		sentAt: Date | null;
		completedAt: Date | null;
		cancelledAt: Date | null;
	}> = {};
	if (canonicalTarget === "sent" && !currentOrder.sentAt) auditFields.sentAt = now;
	else if (canonicalTarget === "completed" && !currentOrder.completedAt) {
		auditFields.completedAt = now;
	} else if (canonicalTarget === "cancelled" && !currentOrder.cancelledAt) {
		auditFields.cancelledAt = now;
	} else if (
		canonicalTarget &&
		canonicalTarget !== "cancelled" &&
		currentOrder.cancelledAt
	) {
		auditFields.cancelledAt = null;
	}

	let updatedClinicalNotes = currentOrder.clinicalNotes;
	if (input.replaceClinicalNotes !== undefined) {
		updatedClinicalNotes = input.replaceClinicalNotes;
	} else if (input.appendNoteText && input.appendNoteText.trim().length > 0) {
		const resolvedTz = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIMEZONE;
		const notePrefix = `[${formatDateRu(now, resolvedTz)}]: `;
		updatedClinicalNotes = updatedClinicalNotes
			? `${updatedClinicalNotes}\n${notePrefix}${input.appendNoteText.trim()}`
			: `${notePrefix}${input.appendNoteText.trim()}`;
	}

	const trialNotes: string[] = [];
	if (input.frameworkTrialDate) {
		trialNotes.push(`[Примерка каркаса]: ${input.frameworkTrialDate}`);
	}
	if (input.ceramicTrialDate) {
		trialNotes.push(`[Примерка керамики]: ${input.ceramicTrialDate}`);
	}
	if (trialNotes.length > 0) {
		const trialText = trialNotes.join("; ");
		updatedClinicalNotes = updatedClinicalNotes
			? `${updatedClinicalNotes}\n${trialText}`
			: trialText;
	}

	const effectiveLiability =
		(input.warrantyLiabilityType !== undefined
			? input.warrantyLiabilityType
			: currentOrder.warrantyLiabilityType) ?? null;
	const isPatientFault = effectiveLiability === "patient_fault";

	const updateValues: Partial<typeof labOrders.$inferInsert> = {
		...auditFields,
		updatedAt: now,
	};

	if (isWarrantyRequest) {
		updateValues.isWarranty = !isPatientFault;
		updateValues.isLockedInstalled = false;
	} else if (input.explicitIsWarranty !== undefined) {
		updateValues.isWarranty = input.explicitIsWarranty && !isPatientFault;
	}

	if (input.warrantyLiabilityType !== undefined) {
		updateValues.warrantyLiabilityType = input.warrantyLiabilityType;
	}
	if (input.remakeReason !== undefined) {
		updateValues.remakeReason = input.remakeReason;
	}
	if (input.parentLabOrderId !== undefined) {
		updateValues.parentLabOrderId = input.parentLabOrderId;
	}
	if (input.fittingAppointmentId !== undefined) {
		updateValues.fittingAppointmentId = input.fittingAppointmentId;
	}
	if (input.laboratoryId !== undefined) {
		updateValues.laboratoryId = input.laboratoryId;
	}
	if (input.orderNumber !== undefined) {
		updateValues.orderNumber = input.orderNumber;
	}
	if (input.doctorId !== undefined) {
		updateValues.doctorId = input.doctorId;
		if (fkOutcome.doctorName !== undefined) {
			updateValues.doctorName = fkOutcome.doctorName;
		}
	}
	if (input.toothFdi !== undefined) updateValues.toothFdi = input.toothFdi;
	if (input.material !== undefined) updateValues.material = input.material;
	if (input.colorVitaRaw) {
		updateValues.colorVita = normalizeVitaShade(input.colorVitaRaw);
	}
	if (parsedDueDate !== undefined) updateValues.dueDate = parsedDueDate;

	if (input.hasPriceUpdate) {
		const parsedPrice = parseKopecksOrRubUpdate(
			input.rawPriceKopecks,
			input.priceRub,
			"priceKopecks",
		);
		if (!parsedPrice.ok) return { kind: "invalid_amount" };
		updateValues.priceKopecks = parsedPrice.value;
	}

	if (input.hasLabCostUpdate) {
		const parsedCost = parseKopecksOrRubUpdate(
			input.rawLabCostKopecks,
			input.labCostRub,
			"labCostKopecks",
		);
		if (!parsedCost.ok) return { kind: "invalid_amount" };
		updateValues.labCostKopecks = parsedCost.value;
	}

	if (canonicalTarget !== undefined) {
		updateValues.status = canonicalTarget;
	}
	if (isInstalledOrCompleted && !isWarrantyRequest) {
		updateValues.status = "completed";
		updateValues.isLockedInstalled = true;
		if (!currentOrder.installedAt) {
			updateValues.installedAt = now;
		}
		if (!currentOrder.completedAt) {
			updateValues.completedAt = now;
		}
	}

	if (input.stage !== undefined) {
		updateValues.stage = input.stage;
	}
	if (input.labComments !== undefined) {
		updateValues.labComments = input.labComments;
	}
	if (input.attachedImageUrl !== undefined) {
		updateValues.attachedImageUrl = input.attachedImageUrl;
	}

	if (isWarrantyRequest) {
		const { noteHeader, line } = buildWarrantyLiabilityNote(
			effectiveLiability,
			input.remakeReason,
		);
		if (!updatedClinicalNotes?.includes(noteHeader)) {
			updatedClinicalNotes = updatedClinicalNotes
				? `${updatedClinicalNotes}\n${line}`
				: line;
		}
	}

	const effectiveWarranty =
		Boolean(updateValues.isWarranty ?? currentOrder.isWarranty) && !isPatientFault;
	const shouldZeroItems =
		(isWarrantyRequest || effectiveWarranty) &&
		!currentOrder.paidFromCashOperationId &&
		!isPatientFault;
	if (shouldZeroItems) {
		updateValues.priceKopecks = 0n;
		if (effectiveLiability === "lab_defect") {
			updateValues.labCostKopecks = 0n;
		}
		// Синхронное обнуление позиций lab_items при рекламации неоплаченного наряда (и PUT, и PATCH!)
		await tx
			.update(labItems)
			.set({ priceKopecks: 0n })
			.where(and(eq(labItems.labOrderId, id), eq(labItems.organizationId, orgId)));
	}

	if (updatedClinicalNotes !== undefined) {
		updateValues.clinicalNotes = updatedClinicalNotes;
	}

	const [updated] = await tx
		.update(labOrders)
		.set(updateValues)
		.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
		.returning();

	if (!updated) return { kind: "not_found" };

	const milestone = mapStageOrStatusToMilestone(
		input.stage || canonicalTarget || currentOrder.status,
	);
	const isExpressDraftClose =
		currentOrder.status === "draft" &&
		canonicalTarget === "completed" &&
		input.expressMode === true;
	const baseEventNotes =
		input.appendNoteText?.trim() ||
		(trialNotes.length > 0 ? trialNotes.join("; ") : undefined) ||
		input.defaultEventNotes ||
		(isWarrantyRequest
			? buildWarrantyLiabilityNote(effectiveLiability, input.remakeReason).line
			: `Смена этапа: ${input.stage || canonicalTarget || currentOrder.status}`);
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
