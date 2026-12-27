import crypto from "node:crypto";
import {
	generateLabGuestPortalToken,
	type LabPortalTokenSecurityDeps,
} from "../portalModules/labPortalTokenSecurity.js";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	normalizeVitaShade,
	VALID_FDI_TOOTH_NUMBERS,
	isValidUuid,
	labOrderStatusSchema,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	kopecksToRubles,
	kopecksToNumericString,
	splitKopecks,
} from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { appointments, dentalLabPartners, labItems, labOrders, patients, treatmentPlans, users, visits } from "../../../db/schema.js";
import type { LabOrderStatus } from "../../../db/labQuery.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	calculateBusinessDaysDueDate,
	mapStageToLabOrderStatus,
} from "../types.js";
import type { CreateLabOrderInput } from "./labOrderValidationSchemas.js";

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
	| { kind: "laboratory_not_found"; order?: never }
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

	// Если patientId не указан или не найден, ищем по ФИО в текущей клинике
	if (!effectivePatientId && data.patientName && data.patientName.trim()) {
		const trimmedName = data.patientName.trim();
		const [existingPatient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.fullName, trimmedName),
					eq(patients.organizationId, orgId),
				),
			)
			.limit(1);
		if (existingPatient) {
			effectivePatientId = existingPatient.id;
		} else {
			// Автономия врача у кресла (Мандаты 8e, 8n): если пациент ещё не заведён в клинике,
			// создаём запись пациента по ФИО на лету без блокировок и 404
			const [newPatient] = await tx
				.insert(patients)
				.values({
					organizationId: orgId,
					fullName: trimmedName,
					status: "active",
				})
				.returning({ id: patients.id });
			if (newPatient) {
				effectivePatientId = newPatient.id;
			}
		}
	}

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
		if (appt) {
			effectiveAppointmentId = appt.id;
		}
	} else if (data.visitId) {
		const [visit] = await tx
			.select({ appointmentId: visits.appointmentId })
			.from(visits)
			.where(
				and(
					eq(visits.id, data.visitId),
					eq(visits.organizationId, orgId),
					eq(visits.patientId, effectivePatientId),
				),
			)
			.limit(1);
		if (visit?.appointmentId) {
			effectiveAppointmentId = visit.appointmentId;
		}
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
		if (plan) {
			effectiveTreatmentPlanId = plan.id;
		}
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
		const [matchedDoctor] = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.fullName, trimmedDocName),
					eq(users.organizationId, orgId),
				),
			)
			.limit(1);
		if (matchedDoctor) {
			effectiveDoctorId = matchedDoctor.id;
			doctorName = matchedDoctor.fullName;
		}
	}

	// Для соло-клиники или дефолтной подписи "Врач-ортопед" без explicit doctorId — детерминированно выбираем активного врача клиники
	if (!effectiveDoctorId && !explicitDoctorIdProvided) {
		const [defaultClinicDoctor] = await tx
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
			.limit(1);
		if (defaultClinicDoctor) {
			effectiveDoctorId = defaultClinicDoctor.id;
			doctorName = defaultClinicDoctor.fullName;
		}
	}

	if (!effectiveDoctorId) {
		return { kind: "doctor_not_found" as const };
	}

	let effectiveLaboratoryId: string | null = null;
	if (data.laboratoryId) {
		const candidateLabId = isValidUuid(data.laboratoryId) ? data.laboratoryId : null;
		if (candidateLabId) {
			const [lab] = await tx
				.select({ id: dentalLabPartners.id })
				.from(dentalLabPartners)
				.where(
					and(
						eq(dentalLabPartners.id, candidateLabId),
						eq(dentalLabPartners.organizationId, orgId),
					),
				)
				.limit(1);
			if (!lab) {
				return { kind: "laboratory_not_found" as const };
			}
			effectiveLaboratoryId = lab.id;
		}
	}

	const generatedOrderId = crypto.randomUUID();
	const secureToken = generateLabGuestPortalToken(generatedOrderId, orgId, securityDeps);

	const rawColor = data.colorVita || data.shadeCode || null;
	const normalizedColor = rawColor ? normalizeVitaShade(rawColor) : null;
	const parsedDueDate = data.dueDate
		? new Date(data.dueDate)
		: data.expectedLabDate
			? new Date(data.expectedLabDate)
			: calculateBusinessDaysDueDate(new Date(), 5);
	const safeDueDate = Number.isNaN(parsedDueDate.getTime())
		? calculateBusinessDaysDueDate(new Date(), 5)
		: parsedDueDate;

	const effectiveNotes = data.clinicalNotes || data.doctorNotes || null;
	const effectiveStage = data.stage || data.techStage || null;
	
	const parsedStatus = data.status ? labOrderStatusSchema.safeParse(data.status) : null;
	const effectiveStatus: LabOrderStatus = parsedStatus?.success
		? parsedStatus.data
		: (data.status ? mapStageToLabOrderStatus(data.status) : null) ?? (effectiveStage ? mapStageToLabOrderStatus(effectiveStage) : null) ?? "draft";

	const effectiveLabName = data.laboratoryName || data.labName || null;

	// Канонический расчет себестоимости и цен в целочисленных копейках (Мандат 8bm)
	const effectiveLabCostKopecks: number = data.labCostKopecks != null
		? Math.round(Number(data.labCostKopecks))
		: data.costKopecks != null
			? Math.round(Number(data.costKopecks))
			: data.labCostRub != null
				? rublesToKopecks(data.labCostRub)
				: data.costRub != null
					? rublesToKopecks(data.costRub)
					: 0;

	const rawPatientKopecks = data.patientPriceKopecks ?? data.priceKopecks ?? data.amountKopecks;
	const effectivePriceKopecks: number = rawPatientKopecks != null
		? Math.round(Number(rawPatientKopecks))
		: data.patientPriceRub != null
			? rublesToKopecks(data.patientPriceRub)
			: data.priceRub != null
				? rublesToKopecks(data.priceRub)
				: 0;

	// Нормализация гарантийных обязательств (Мандаты 8e, 8n):
	// При гарантии пациент ВСЕГДА платит 0 ₽.
	// При браке лаборатории (lab_defect) лаборатория переделывает бесплатно (labCostRub = 0).
	// При гарантии клиники (clinic_warranty) клиника оплачивает ЗТЛ (labCostRub сохраняется).
	const isWarranty = Boolean(data.isWarrantyRework || data.isWarranty || data.isWarrantyRemake);
	const finalPriceKopecks = isWarranty ? 0 : effectivePriceKopecks;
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
			fittingAppointmentId: data.fittingAppointmentId ?? null,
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
			data.items.map((item) => {
				const rawItemKopecks = item.priceKopecks != null ? Math.round(Number(item.priceKopecks)) : item.priceRub != null ? rublesToKopecks(item.priceRub) : 0;
				const itemKopecks = isWarranty ? 0 : rawItemKopecks;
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
