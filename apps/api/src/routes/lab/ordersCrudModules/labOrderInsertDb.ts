import crypto from "node:crypto";
import {
	generateLabGuestPortalToken,
	type LabPortalTokenSecurityDeps,
} from "../portalModules/labPortalTokenSecurity.js";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	normalizeVitaShade,
	VALID_FDI_TOOTH_NUMBERS,
	isValidDateParts,
	isValidUuid,
	labOrderStatusSchema,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	kopecksToRubles,
	kopecksToNumericString,
	splitKopecks,
} from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import { appointments, dentalLabPartners, labItems, labOrders, patients, treatmentPlans, users, visits } from "../../../db/schema.js";
import type { LabOrderStatus } from "../../../db/labQuery.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	calculateBusinessDaysDueDate,
	mapStageToLabOrderStatus,
} from "../types.js";
import type { CreateLabOrderInput } from "./labOrderValidationSchemas.js";

const STRICT_YMD_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const STRICT_NONNEG_INT_STR_RE = /^\d+$/;

export function parseStrictLabDueDate(raw: string): Date | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const ymdMatch = STRICT_YMD_PREFIX_RE.exec(trimmed);
	if (ymdMatch) {
		const year = Number(ymdMatch[1]);
		const month = Number(ymdMatch[2]);
		const day = Number(ymdMatch[3]);
		if (!isValidDateParts(year, month, day)) {
			return null;
		}
		if (trimmed.length === 10) {
			return new Date(`${trimmed}T00:00:00.000Z`);
		}
	}
	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function parseStrictNonNegativeKopecks(raw: unknown, field: string): number | null {
	if (typeof raw === "number") {
		if (!Number.isSafeInteger(raw) || raw < 0) return null;
		return raw;
	}
	if (typeof raw === "bigint") {
		if (raw < 0n || raw > MAX_SAFE_BIGINT || raw < MIN_SAFE_BIGINT) return null;
		return requireSafeKopecksNumber(raw, field);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!STRICT_NONNEG_INT_STR_RE.test(trimmed)) return null;
		const parsedBig = BigInt(trimmed);
		if (parsedBig > MAX_SAFE_BIGINT || parsedBig < MIN_SAFE_BIGINT) return null;
		return requireSafeKopecksNumber(parsedBig, field);
	}
	return null;
}

/**
 * DB query helper: Create lab order in database.
 */
export async function insertLabOrderInDb(
	tx: TenantDb,
	orgId: string,
	data: CreateLabOrderInput,
	currentUserId?: string | null,
	securityDeps?: LabPortalTokenSecurityDeps,
): Promise<
	| { kind: "patient_not_found"; order?: never }
	| { kind: "doctor_not_found"; order?: never }
	| { kind: "ambiguous_doctor"; order?: never }
	| { kind: "appointment_not_found"; order?: never }
	| { kind: "treatment_plan_not_found"; order?: never }
	| { kind: "invalid_laboratory_id"; order?: never }
	| { kind: "laboratory_not_found"; order?: never }
	| { kind: "invalid_due_date"; order?: never }
	| { kind: "invalid_amount"; order?: never }
	| { kind: "material_required"; order?: never }
	| { kind: "ok"; order: Omit<typeof labOrders.$inferSelect, "priceKopecks" | "labCostKopecks"> & { priceKopecks: number; labCostKopecks: number } & Record<string, unknown> }
> {
	const effectiveToothFdi = data.toothFdi || data.teethFdi || null;
	const effectiveMaterial = data.material || data.materialName || data.construction || data.materialId || null;
	const hasExplicitItems = Array.isArray(data.items) && data.items.length > 0;
	const parsedToothFdiList: number[] =
		!hasExplicitItems && effectiveToothFdi != null
			? Array.from(
					new Set(
						(Array.isArray(effectiveToothFdi) ? effectiveToothFdi.join(",") : String(effectiveToothFdi))
							.split(/[\s,;-]+/)
							.filter(Boolean)
							.map((p) => Number.parseInt(p, 10))
							.filter((num) => !Number.isNaN(num) && VALID_FDI_TOOTH_NUMBERS.has(num)),
					),
				)
			: [];

	if (!hasExplicitItems && parsedToothFdiList.length > 0 && !effectiveMaterial) {
		return { kind: "material_required" as const };
	}

	let effectivePatientId: string | null = null;
	if (data.patientId) {
		const [patient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.id, data.patientId),
					eq(patients.organizationId, orgId),
				),
			)
			.limit(1);
		if (patient) {
			effectivePatientId = patient.id;
		}
	}

	// Не создаём тихий дубль пациента по одному ФИО без телефона/ДР (08P).
	if (!effectivePatientId) {
		return { kind: "patient_not_found" as const };
	}

	let effectiveAppointmentId: string | null = null;
	if (data.appointmentId) {
		const [appt] = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(
				and(
					eq(appointments.id, data.appointmentId),
					eq(appointments.organizationId, orgId),
					eq(appointments.patientId, effectivePatientId),
				),
			)
			.limit(1);
		if (!appt) {
			return { kind: "appointment_not_found" as const };
		}
		effectiveAppointmentId = appt.id;
	} else if (data.visitId) {
		const [visit] = await tx
			.select({ id: visits.id, appointmentId: visits.appointmentId })
			.from(visits)
			.where(
				and(
					eq(visits.id, data.visitId),
					eq(visits.organizationId, orgId),
					eq(visits.patientId, effectivePatientId),
				),
			)
			.limit(1);
		if (!visit) {
			return { kind: "appointment_not_found" as const };
		}
		if (visit.appointmentId) {
			effectiveAppointmentId = visit.appointmentId;
		}
	}

	let effectiveFittingAppointmentId: string | null = null;
	if (data.fittingAppointmentId) {
		const [fittingAppt] = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(
				and(
					eq(appointments.id, data.fittingAppointmentId),
					eq(appointments.organizationId, orgId),
					eq(appointments.patientId, effectivePatientId),
				),
			)
			.limit(1);
		if (!fittingAppt) {
			return { kind: "appointment_not_found" as const };
		}
		effectiveFittingAppointmentId = fittingAppt.id;
	}

	let effectiveTreatmentPlanId: string | null = null;
	if (data.treatmentPlanId) {
		const [plan] = await tx
			.select({ id: treatmentPlans.id })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, data.treatmentPlanId),
					eq(treatmentPlans.organizationId, orgId),
					eq(treatmentPlans.patientId, effectivePatientId),
				),
			)
			.limit(1);
		if (!plan) {
			return { kind: "treatment_plan_not_found" as const };
		}
		effectiveTreatmentPlanId = plan.id;
	}

	let doctorName: string | null = null;
	let effectiveDoctorId: string | null = null;

	const rawDoctorId = typeof data.doctorId === "string" ? data.doctorId.trim() : "";
	const explicitDoctorIdProvided = rawDoctorId.length > 0;
	const candidateDoctorId = explicitDoctorIdProvided && isValidUuid(rawDoctorId) ? rawDoctorId : null;
	const fallbackDoctorId = !explicitDoctorIdProvided && currentUserId && isValidUuid(currentUserId) ? currentUserId : null;
	const targetDoctorId = candidateDoctorId || fallbackDoctorId;

	if (targetDoctorId) {
		const [doctor] = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(eq(users.id, targetDoctorId), eq(users.organizationId, orgId)),
			)
			.limit(1);
		if (doctor) {
			effectiveDoctorId = doctor.id;
			doctorName = doctor.fullName;
		}
	}

	// Если явный UUID doctorId передан, но не найден в этой клинике — сразу возвращаем doctor_not_found
	if (explicitDoctorIdProvided && !effectiveDoctorId) {
		return { kind: "doctor_not_found" as const };
	}

	// Если ID не передан и по currentUserId не найден — пробуем найти по ФИО врача (игнорируя заглушку "Врач-ортопед")
	const trimmedDocName = data.doctorName ? data.doctorName.trim() : "";
	const isPlaceholderDoctorName = trimmedDocName === "Врач-ортопед";
	if (!effectiveDoctorId && trimmedDocName && !isPlaceholderDoctorName) {
		const matchedDoctors = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.fullName, trimmedDocName),
					eq(users.organizationId, orgId),
					eq(users.isActive, true),
				),
			)
			.limit(2);
		if (matchedDoctors.length > 1) {
			return { kind: "ambiguous_doctor" as const };
		}
		if (matchedDoctors.length === 1 && matchedDoctors[0]) {
			effectiveDoctorId = matchedDoctors[0].id;
			doctorName = matchedDoctors[0].fullName;
		}
	}

	// Автоподбор врача без explicit doctorId допустим ТОЛЬКО если в клинике ровно 1 активный клиницист
	// (иначе в multi_chair наряд и вычет себестоимости ЗТЛ молча падают на случайного первого сотрудника).
	if (!effectiveDoctorId && !explicitDoctorIdProvided) {
		const activeClinicians = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.organizationId, orgId),
					eq(users.isActive, true),
					inArray(users.role, ["doctor", "head_doctor", "owner"]),
				),
			)
			.orderBy(asc(users.createdAt), asc(users.id))
			.limit(2);
		if (activeClinicians.length === 1 && activeClinicians[0]) {
			effectiveDoctorId = activeClinicians[0].id;
			doctorName = activeClinicians[0].fullName;
		}
	}

	if (!effectiveDoctorId) {
		return { kind: "doctor_not_found" as const };
	}

	let effectiveLaboratoryId: string | null = null;
	const rawLaboratoryId = typeof data.laboratoryId === "string" ? data.laboratoryId.trim() : "";
	if (rawLaboratoryId.length > 0) {
		if (!isValidUuid(rawLaboratoryId)) {
			return { kind: "invalid_laboratory_id" as const };
		}
		const [lab] = await tx
			.select({ id: dentalLabPartners.id })
			.from(dentalLabPartners)
			.where(
				and(
					eq(dentalLabPartners.id, rawLaboratoryId),
					eq(dentalLabPartners.organizationId, orgId),
				),
			)
			.limit(1);
		if (!lab) {
			return { kind: "laboratory_not_found" as const };
		}
		effectiveLaboratoryId = lab.id;
	}

	const generatedOrderId = crypto.randomUUID();
	const secureToken = generateLabGuestPortalToken(generatedOrderId, orgId, securityDeps);

	const rawColor = data.colorVita || data.shadeCode || null;
	const normalizedColor = rawColor ? normalizeVitaShade(rawColor) : null;
	const rawDueDateInput =
		typeof data.dueDate === "string" && data.dueDate.trim().length > 0
			? data.dueDate
			: typeof data.expectedLabDate === "string" && data.expectedLabDate.trim().length > 0
				? data.expectedLabDate
				: null;
	let safeDueDate: Date;
	if (rawDueDateInput !== null) {
		const parsedDue = parseStrictLabDueDate(rawDueDateInput);
		if (!parsedDue) {
			return { kind: "invalid_due_date" as const };
		}
		safeDueDate = parsedDue;
	} else {
		safeDueDate = calculateBusinessDaysDueDate(new Date(), 5);
	}

	const effectiveNotes = data.clinicalNotes || data.doctorNotes || null;
	const effectiveStage = data.stage || data.techStage || null;
	
	const parsedStatus = data.status ? labOrderStatusSchema.safeParse(data.status) : null;
	const effectiveStatus: LabOrderStatus = parsedStatus?.success
		? parsedStatus.data
		: (data.status ? mapStageToLabOrderStatus(data.status) : null) ?? (effectiveStage ? mapStageToLabOrderStatus(effectiveStage) : null) ?? "draft";

	const effectiveLabName = data.laboratoryName || data.labName || null;

	// Канонический расчет себестоимости и цен в целочисленных копейках (Мандат 8bm)
	const rawLabCostKopecks = data.labCostKopecks ?? data.costKopecks;
	let effectiveLabCostKopecks: number;
	if (rawLabCostKopecks != null) {
		const parsedCost = parseStrictNonNegativeKopecks(rawLabCostKopecks, "labCostKopecks");
		if (parsedCost === null) {
			return { kind: "invalid_amount" as const };
		}
		effectiveLabCostKopecks = parsedCost;
	} else if (data.labCostRub != null) {
		if (!Number.isFinite(data.labCostRub) || data.labCostRub < 0) {
			return { kind: "invalid_amount" as const };
		}
		effectiveLabCostKopecks = rublesToKopecks(data.labCostRub);
	} else if (data.costRub != null) {
		if (!Number.isFinite(data.costRub) || data.costRub < 0) {
			return { kind: "invalid_amount" as const };
		}
		effectiveLabCostKopecks = rublesToKopecks(data.costRub);
	} else {
		effectiveLabCostKopecks = 0;
	}

	const rawPatientKopecks = data.patientPriceKopecks ?? data.priceKopecks ?? data.amountKopecks;
	let effectivePriceKopecks: number;
	if (rawPatientKopecks != null) {
		const parsedPrice = parseStrictNonNegativeKopecks(rawPatientKopecks, "priceKopecks");
		if (parsedPrice === null) {
			return { kind: "invalid_amount" as const };
		}
		effectivePriceKopecks = parsedPrice;
	} else if (data.patientPriceRub != null) {
		if (!Number.isFinite(data.patientPriceRub) || data.patientPriceRub < 0) {
			return { kind: "invalid_amount" as const };
		}
		effectivePriceKopecks = rublesToKopecks(data.patientPriceRub);
	} else if (data.priceRub != null) {
		if (!Number.isFinite(data.priceRub) || data.priceRub < 0) {
			return { kind: "invalid_amount" as const };
		}
		effectivePriceKopecks = rublesToKopecks(data.priceRub);
	} else {
		effectivePriceKopecks = 0;
	}

	const normalizedItemKopecks: number[] = [];
	if (Array.isArray(data.items) && data.items.length > 0) {
		for (const item of data.items) {
			if (item.priceKopecks != null) {
				const parsedItem = parseStrictNonNegativeKopecks(item.priceKopecks, "item.priceKopecks");
				if (parsedItem === null) {
					return { kind: "invalid_amount" as const };
				}
				normalizedItemKopecks.push(parsedItem);
			} else if (item.priceRub != null) {
				if (!Number.isFinite(item.priceRub) || item.priceRub < 0) {
					return { kind: "invalid_amount" as const };
				}
				normalizedItemKopecks.push(rublesToKopecks(item.priceRub));
			} else {
				normalizedItemKopecks.push(0);
			}
		}
	}

	// Нормализация гарантийных обязательств (Мандаты 8e, 8n):
	// При браке лаборатории (lab_defect) или гарантии клиники (clinic_warranty) пациент платит 0 ₽.
	// При переделке по вине пациента (patient_fault) цена пациента НЕ обнуляется!
	const isWarranty = Boolean(data.isWarrantyRework || data.isWarranty || data.isWarrantyRemake);
	const isPatientFault = data.warrantyLiabilityType === "patient_fault";
	const finalPriceKopecks = isWarranty && !isPatientFault ? 0 : effectivePriceKopecks;
	const finalLabCostKopecks = isWarranty && data.warrantyLiabilityType === "lab_defect" ? 0 : effectiveLabCostKopecks;

	const finalPriceRub = kopecksToRubles(finalPriceKopecks);
	const finalLabCostRub = kopecksToRubles(finalLabCostKopecks);

	let structuredNotes = effectiveNotes || "";
	const clinicalSpecs: string[] = [];
	if (data.stumpShade) clinicalSpecs.push(`Цвет культи: ${data.stumpShade}`);
	if (data.preparationMargin) clinicalSpecs.push(`Уступ: ${data.preparationMargin}`);
	if (data.fixationType) clinicalSpecs.push(`Фиксация: ${data.fixationType}`);
	if (data.articulatorType) clinicalSpecs.push(`Артикулятор: ${data.articulatorType}`);
	if (data.hasFacebow) clinicalSpecs.push("Лицевая дуга: Да");
	if (data.hasAntagonists != null) clinicalSpecs.push(`Антагонисты: ${data.hasAntagonists ? "Да" : "Нет"}`);
	if (clinicalSpecs.length > 0) {
		const specsPrefix = `* Клинические параметры: ${clinicalSpecs.join("; ")}`;
		structuredNotes = structuredNotes ? `${specsPrefix}\n${structuredNotes}` : specsPrefix;
	}

	if (isWarranty && !structuredNotes.includes("Гарантия")) {
		const liabilityLabel = data.warrantyLiabilityType === "lab_defect"
			? "Брак лаборатории (0 ₽ ЗТЛ, 0 ₽ пациенту)"
			: isPatientFault
				? "Повторное изготовление по вине пациента (стоимость сохранена)"
				: "Гарантия клиники (оплата ЗТЛ клиникой, 0 ₽ пациенту)";
		structuredNotes = `* Гарантия: ${liabilityLabel}\n${structuredNotes}`;
	}

	const effectiveAttachedImage = data.attachedImageUrl || data.attachedXrayUrl || null;

	const now = new Date();
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
	const nowWall = getClinicWallClockParts(now, tz);
	const yy = String(nowWall.year).slice(-2);
	const mm = String(nowWall.month).padStart(2, "0");
	// F41 (R21 P1): короткий суффикс номера наряда теперь CSPRNG (32 бита), а не производная
	// от secureToken/orgId — иначе фолбэк-поиск гарантийного паспорта по `ЛАБ-YYMM-XXXX`
	// перебирается (16 бит = 65536 комбинаций на месяц).
	const shortId = crypto.randomBytes(4).toString("hex");
	const effectiveOrderNumber = data.orderNumber && data.orderNumber.trim()
		? data.orderNumber.trim()
		: `ЛАБ-${yy}${mm}-${shortId}`;

	const [createdOrder] = await tx
		.insert(labOrders)
		.values({
			id: generatedOrderId,
			organizationId: orgId,
			patientId: effectivePatientId,
			treatmentPlanId: effectiveTreatmentPlanId,
			appointmentId: effectiveAppointmentId,
			doctorId: effectiveDoctorId,
			doctorName: doctorName || data.doctorName || null,
			laboratoryName: effectiveLabName,
			orderNumber: effectiveOrderNumber,
			secureToken,
			toothFdi: Array.isArray(effectiveToothFdi)
				? effectiveToothFdi.join(",")
				: effectiveToothFdi != null
					? String(effectiveToothFdi)
					: null,
			material: effectiveMaterial,
			colorVita: normalizedColor,
			dueDate: safeDueDate,
			clinicalNotes: structuredNotes.trim() || null,
			attachedImageUrl: effectiveAttachedImage,
			priceKopecks: BigInt(finalPriceKopecks),
			labCostKopecks: BigInt(finalLabCostKopecks),
			isWarranty,
			parentLabOrderId: data.parentLabOrderId ?? data.originalOrderId ?? null,
			fittingAppointmentId: effectiveFittingAppointmentId,
			laboratoryId: effectiveLaboratoryId,
			warrantyLiabilityType: data.warrantyLiabilityType ?? (isWarranty ? "clinic_warranty" : null),
			remakeReason: data.remakeReason ?? null,
			status: effectiveStatus,
			stage: effectiveStage,
		})
		.returning();

	if (!createdOrder) {
		throw new Error("Не удалось создать заказ в лабораторию");
	}

	// [LAB-04]: Нормализация зубов и пакетная запись в lab_items (без N+1)
	if (Array.isArray(data.items) && data.items.length > 0) {
		await tx.insert(labItems).values(
			data.items.map((item, idx) => {
				const rawItemKopecks = normalizedItemKopecks[idx] ?? 0;
				const itemKopecks = isWarranty && !isPatientFault ? 0 : rawItemKopecks;
				return {
					organizationId: orgId,
					labOrderId: createdOrder.id,
					toothFdi: item.toothFdi,
					restorationType: item.restorationType,
					material: item.material,
					shadeSystem: item.shadeSystem,
					shadeFinal: item.shadeFinal ?? null,
					shadeStump: item.shadeStump ?? null,
					shadeGingiva: item.shadeGingiva ?? null,
					translucencyLevel: item.translucencyLevel ?? null,
					cementGapMicrons: item.cementGapMicrons ?? null,
					extraMarginGapMicrons: item.extraMarginGapMicrons ?? null,
					minimalThicknessMm: item.minimalThicknessMm ?? null,
					implantSystem: item.implantSystem ?? null,
					implantPlatformDiameterMm: item.implantPlatformDiameterMm ?? null,
					tiBaseHeightMm: item.tiBaseHeightMm ?? null,
					priceKopecks: BigInt(itemKopecks),
				};
			}),
		);
	} else if (parsedToothFdiList.length > 0 && effectiveMaterial) {
		const effectiveRestorationType =
			data.restorationType || data.workTypeId || data.constructionType || data.construction || null;
		const effectiveShadeSystem = data.shadeSystem || null;

		if (effectiveRestorationType && effectiveShadeSystem) {
			const splits = splitKopecks(finalPriceKopecks, parsedToothFdiList.length);
			await tx.insert(labItems).values(
				parsedToothFdiList.map((toothNum, i) => ({
					organizationId: orgId,
					labOrderId: createdOrder.id,
					toothFdi: toothNum,
					restorationType: effectiveRestorationType,
					material: effectiveMaterial,
					shadeSystem: effectiveShadeSystem,
					shadeFinal: normalizedColor ?? null,
					shadeStump: data.stumpShade || null,
					priceKopecks: BigInt(splits[i] ?? 0),
				})),
			);
		}
	}

	const enrichedOrder = {
		...createdOrder,
		orderNumber: effectiveOrderNumber,
		stage: createdOrder.stage ?? effectiveStage,
		treatmentPlanId: createdOrder.treatmentPlanId ?? null,
		appointmentId: createdOrder.appointmentId ?? null,
		visitId: data.visitId ?? null,
		isWarranty,
		warrantyLiabilityType: data.warrantyLiabilityType ?? (isWarranty ? "clinic_warranty" : null),
		priceKopecks: finalPriceKopecks,
		amountKopecks: finalPriceKopecks,
		patientPriceKopecks: finalPriceKopecks,
		priceRub: finalPriceRub,
		labCostKopecks: finalLabCostKopecks,
		costKopecks: finalLabCostKopecks,
		labCostRub: finalLabCostRub,
	};

	return { kind: "ok" as const, order: enrichedOrder };
}
