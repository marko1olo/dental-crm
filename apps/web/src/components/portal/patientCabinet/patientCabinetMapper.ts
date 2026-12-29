import { formatShortEntityCode, kopecksMul, kopecksSub, kopecksToRubles, rublesToKopecks, toExactKopecks } from "@dental/shared";
import type { Kopecks } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { formatBookingDoctorSpecialtyRu } from "../../../lib/doctorSpecialtyLabels";
import { clientLogger } from "../../../services/logging/clientLogger";
import { buildImagingStudyFileUrl } from "../../../services/imagingApi";
import {
	formatPortalCalendarDate,
	getPortalClinicTodayYmd,
	resolvePortalClinicTimeZone,
} from "./engine/patientCabinetFormatters";
import type {
	ConsentSignatureAudit,
	GeneratedDocumentSummary,
	PatientAppointment,
	PatientCabinetFamilyMember,
	PatientDiagnosticScan,
	PatientInvoiceItem,
	PatientPersonalCabinetData,
	PatientPrescriptionItem,
	PatientStatutoryConsent,
	PatientTreatmentPlan,
	TreatmentPlanStage,
} from "./patientCabinetEngine";

interface PrescriptionDocPayload {
	readonly prescriptionMedicationOrder?: {
		readonly drugNameRu?: string | undefined;
		readonly dosageFormRu?: string | undefined;
		readonly dosageAndAdministrationRu?: string | undefined;
		readonly treatmentDurationRu?: string | undefined;
		readonly prescribingDoctorFullName?: string | undefined;
		readonly validityDays?: number | undefined;
		readonly prescriptionSeriesAndNumber?: string | undefined;
	} | undefined;
}

function getStr(rec: Record<string, unknown>, ...keys: string[]): string | undefined {
	for (const key of keys) {
		const val = Reflect.get(rec, key);
		if (typeof val === "string" && val.length > 0) return val;
	}
	return undefined;
}

function getRawStr(rec: Record<string, unknown>, key: string): string | undefined {
	const val = Reflect.get(rec, key);
	return typeof val === "string" ? val : undefined;
}

function getStrArray(val: unknown): string[] {
	if (!Array.isArray(val)) return [];
	return val.filter((item): item is string => typeof item === "string");
}

/** Копеечное поле *Kopecks (number | numeric-string | bigint после сериализации); 0 при отсутствии/невалидности. */
function kopecksFromField(value: unknown): Kopecks {
	if (typeof value === "bigint") {
		return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
			? toExactKopecks(value)
			: toExactKopecks(0);
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!/^-?\d+$/.test(trimmed)) return toExactKopecks(0);
		const parsed = Number(trimmed);
		return Number.isSafeInteger(parsed) ? toExactKopecks(parsed) : toExactKopecks(0);
	}
	return typeof value === "number" && Number.isSafeInteger(value) ? toExactKopecks(value) : toExactKopecks(0);
}

/** Рублёвое поле *Rub (number | numeric-string); 0 при отсутствии/невалидности. */
function kopecksFromRublesField(value: unknown): Kopecks {
	const num = typeof value === "string" ? Number(value.trim()) : value;
	return typeof num === "number" && Number.isFinite(num) ? rublesToKopecks(num) : toExactKopecks(0);
}

/** Первое ненулевое копеечное значение из цепочки: *Kopecks приоритетнее *Rub. */
function firstKopecks(...candidates: readonly Kopecks[]): Kopecks {
	for (const candidate of candidates) {
		if (candidate !== 0) return candidate;
	}
	return toExactKopecks(0);
}

function remainingKopecks(total: Kopecks, paid: Kopecks): Kopecks {
	return total > paid ? kopecksSub(total, paid) : toExactKopecks(0);
}

function parseDateSafe(raw: unknown): Date {
	if (typeof raw === "string" || typeof raw === "number" || raw instanceof Date) {
		return new Date(raw);
	}
	return new Date();
}

function parseStageCategory(raw: unknown): TreatmentPlanStage["categoryRu"] {
	if (
		raw === "Диагностика" ||
		raw === "Терапия" ||
		raw === "Хирургия" ||
		raw === "Ортопедия" ||
		raw === "Ортодонтия" ||
		raw === "Гигиена"
	) {
		return raw;
	}
	return "Терапия";
}

function parseStageStatus(raw: unknown): TreatmentPlanStage["status"] {
	if (raw === "completed" || raw === "in_progress") return raw;
	return "planned";
}

function parseTreatmentPlanStages(raw: unknown): TreatmentPlanStage[] {
	if (!Array.isArray(raw)) return [];
	const result: TreatmentPlanStage[] = [];
	for (const [idx, item] of raw.entries()) {
		if (!isPlainRecord(item)) continue;
		const orderRaw = Reflect.get(item, "orderIndex");
		const costKop = firstKopecks(kopecksFromField(Reflect.get(item, "costKopecks")), kopecksFromRublesField(Reflect.get(item, "costRub")));
		const estVisitsRaw = Reflect.get(item, "estimatedVisitsCount");
		result.push({
			id: getStr(item, "id") || `stage-${idx}`,
			orderIndex: typeof orderRaw === "number" ? orderRaw : idx + 1,
			titleRu: getStr(item, "titleRu", "title") || "Этап лечения",
			categoryRu: parseStageCategory(Reflect.get(item, "categoryRu")),
			teethFdi: getStrArray(Reflect.get(item, "teethFdi")),
			costRub: kopecksToRubles(costKop),
			status: parseStageStatus(Reflect.get(item, "status")),
			procedures: getStrArray(Reflect.get(item, "procedures")),
			targetDateRu: getStr(item, "targetDateRu"),
			estimatedVisitsCount: typeof estVisitsRaw === "number" ? estVisitsRaw : undefined,
		});
	}
	return result;
}

function parseVerificationMethod(raw: unknown): ConsentSignatureAudit["verificationMethod"] {
	if (
		raw === "sms_otp" ||
		raw === "portal_pep" ||
		raw === "paper_physical" ||
		raw === "tablet_stylus" ||
		raw === "touch_screen"
	) {
		return raw;
	}
	return "portal_pep";
}

function parseConsentSignatureAudit(raw: unknown): ConsentSignatureAudit | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const tsRaw = Reflect.get(raw, "timestamp");
	return {
		verificationMethod: parseVerificationMethod(Reflect.get(raw, "verificationMethod")),
		phone: getRawStr(raw, "phone") ?? "",
		smsOtpCode: getStr(raw, "smsOtpCode"),
		integrityHash: getRawStr(raw, "integrityHash") ?? "",
		timestamp: typeof tsRaw === "number" ? tsRaw : Number(tsRaw || 0),
		signedAtIso: getRawStr(raw, "signedAtIso") ?? "",
		legalBasis: getStr(raw, "legalBasis") || "63-ФЗ ПЭП",
		signatureSvg: getStr(raw, "signatureSvg"),
		ipAddress: getStr(raw, "ipAddress"),
	};
}

function parsePrescriptionDocPayload(raw: unknown): PrescriptionDocPayload | null {
	if (!isPlainRecord(raw)) return null;
	const orderRaw = Reflect.get(raw, "prescriptionMedicationOrder");
	if (!isPlainRecord(orderRaw)) return {};
	const validityRaw = Reflect.get(orderRaw, "validityDays");
	return {
		prescriptionMedicationOrder: {
			drugNameRu: getStr(orderRaw, "drugNameRu"),
			dosageFormRu: getStr(orderRaw, "dosageFormRu"),
			dosageAndAdministrationRu: getStr(orderRaw, "dosageAndAdministrationRu"),
			treatmentDurationRu: getStr(orderRaw, "treatmentDurationRu"),
			prescribingDoctorFullName: getStr(orderRaw, "prescribingDoctorFullName"),
			validityDays: typeof validityRaw === "number" ? validityRaw : undefined,
			prescriptionSeriesAndNumber: getStr(orderRaw, "prescriptionSeriesAndNumber"),
		},
	};
}

function parsePatientFamilyMembers(raw: unknown): PatientCabinetFamilyMember[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const result: PatientCabinetFamilyMember[] = [];
	for (const [idx, item] of raw.entries()) {
		if (!isPlainRecord(item)) continue;
		const upcomingRaw = Reflect.get(item, "upcomingAppointmentsCount");
		const depositRaw = Reflect.get(item, "depositBalanceRub");
		const isPrimaryRaw = Reflect.get(item, "isPrimaryAccountHolder");
		const allowSpendRaw = Reflect.get(item, "allowSpendFamilyBalance");
		const allowBookRaw = Reflect.get(item, "allowBooking");
		result.push({
			id: getStr(item, "id") || `family-${idx}`,
			fullName: getStr(item, "fullName") || "Член семьи",
			relationshipRu: getStr(item, "relationshipRu") || "Родственник",
			birthDateIso: getStr(item, "birthDateIso"),
			birthDate: getStr(item, "birthDate"),
			cardRef: getStr(item, "cardRef"),
			cardNumber: getStr(item, "cardNumber"),
			avatarUrl: getStr(item, "avatarUrl"),
			avatarInitials: getStr(item, "avatarInitials"),
			upcomingAppointmentsCount: typeof upcomingRaw === "number" ? upcomingRaw : undefined,
			depositBalanceRub: typeof depositRaw === "number" ? depositRaw : undefined,
			isPrimaryAccountHolder: typeof isPrimaryRaw === "boolean" ? isPrimaryRaw : undefined,
			phone: getStr(item, "phone"),
			allowSpendFamilyBalance: typeof allowSpendRaw === "boolean" ? allowSpendRaw : undefined,
			allowBooking: typeof allowBookRaw === "boolean" ? allowBookRaw : undefined,
			nextAppointmentDateIso: getStr(item, "nextAppointmentDateIso"),
			nextAppointmentTimeRu: getStr(item, "nextAppointmentTimeRu"),
			nextAppointmentTitleRu: getStr(item, "nextAppointmentTitleRu"),
			nextAppointmentDoctor: getStr(item, "nextAppointmentDoctor"),
		});
	}
	return result;
}

export function mapServerPortalMeToCabinetData(
	payload: {
		organizationId?: string | undefined;
		patient: Record<string, unknown>;
		visits?: Array<Record<string, unknown>>;
		plans?: Array<Record<string, unknown>>;
		invoices?: Array<Record<string, unknown>>;
		documents?: Array<Record<string, unknown>>;
		appointments?: Array<Record<string, unknown>>;
		familyGroup?: {
			id: string;
			name: string | null;
			groupName: string;
			balanceRub: number;
		} | null;
		familyMembers?: Array<PatientCabinetFamilyMember>;
		doctors?: Array<{ id: string; fullName: string; specialties?: string[] | null }>;
		scans?: Array<Record<string, unknown>>;
		prescriptions?: Array<Record<string, unknown>>;
		clinicInfo?: PatientPersonalCabinetData["clinicInfo"];
	},
	serverConsents?: Array<Record<string, unknown>>,
): PatientPersonalCabinetData {
	const p = payload.patient || {};
	const rawAdmin = Reflect.get(p, "administrativeProfile");
	const adminProfile: Record<string, unknown> = isPlainRecord(rawAdmin) ? rawAdmin : {};
	const visits = Array.isArray(payload.visits) ? payload.visits : [];
	const rawAppointments = Array.isArray(payload.appointments) ? payload.appointments : [];
	const plans = Array.isArray(payload.plans) ? payload.plans : [];
	const invoices = Array.isArray(payload.invoices) ? payload.invoices : [];
	const documents = Array.isArray(payload.documents) ? payload.documents : [];
	const rawScans = Array.isArray(payload.scans) ? payload.scans : [];
	const clinicInfo = payload.clinicInfo;
	const clinicTimeZone = resolvePortalClinicTimeZone(clinicInfo?.timezone);
	const todayYmd = getPortalClinicTodayYmd(clinicTimeZone);
	const resolvedClinicName = clinicInfo?.legalName || clinicInfo?.nameRu || "Стоматологическая клиника";
	const resolvedClinicAddress = clinicInfo?.address || "";

	// Map real clinical scans (RVG / OPTG / CT / TRG)
	const mappedScans: PatientDiagnosticScan[] = rawScans.map((s, index) => {
		const capDate = parseDateSafe(Reflect.get(s, "capturedAt"));
		const dateRu = !Number.isNaN(capDate.getTime())
			? capDate.toLocaleDateString("ru-RU", { timeZone: clinicTimeZone })
			: "Недавно";
		const rawMod = (getStr(s, "modality", "kind") || "rvg").toLowerCase();
		const modality: "rvg" | "optg" | "cbct" | "trg" =
			rawMod === "optg" ? "optg" : rawMod === "ct" || rawMod === "cbct" ? "cbct" : rawMod === "trg" ? "trg" : "rvg";
		const modalityRu =
			modality === "optg"
				? "Панорама ОПТГ"
				: modality === "cbct"
					? "3D КТ / КЛКТ"
					: modality === "trg"
						? "ТРГ снимок"
						: "Прицельный снимок RVG";

		const scanId = getStr(s, "id") || `scan-${index}`;
		return {
			id: scanId,
			titleRu: getStr(s, "titleRu", "title") || `Снимок (${modalityRu})`,
			modality,
			modalityRu,
			dateRu,
			toothFdi: getStr(s, "toothCode", "toothFdi"),
			doseMicroSv: Number(Reflect.get(s, "doseMicroSv") || 2.0),
			previewUrl:
				getStr(s, "previewUrl") ||
				(Reflect.get(s, "storagePath") ? buildImagingStudyFileUrl(scanId) : undefined),
			conclusionRu:
				getStr(s, "conclusionRu", "aiSummary") ||
				"Контрольный снимок без признаков патологических изменений.",
		};
	});

	// Map appointments from real schedule (payload.appointments) or fall back to visits
	let appointments: PatientAppointment[] = [];
	if (rawAppointments.length > 0) {
		appointments = rawAppointments.map((apt, index) => {
			const rawDate = Reflect.get(apt, "startsAt") || Reflect.get(apt, "date");
			const aDate = parseDateSafe(rawDate);
			const dateIso = !Number.isNaN(aDate.getTime())
				? formatPortalCalendarDate(aDate, clinicTimeZone)
				: todayYmd;
			const timeRu = !Number.isNaN(aDate.getTime())
				? aDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: clinicTimeZone })
				: "12:00";
			const isPast = aDate < new Date();
			const aptStatus = Reflect.get(apt, "status");
			const priceRubRaw = Reflect.get(apt, "priceRub");
			return {
				id: getStr(apt, "id") || `apt-${index}`,
				dateIso,
				timeRu,
				doctorId: getStr(apt, "doctorUserId", "doctorId") || "doc-main",
				doctorName:
					getStr(apt, "doctorName") ||
					getStr(adminProfile, "curatorFullName") ||
					"",
				doctorSpecialtyRu: formatBookingDoctorSpecialtyRu(getStr(apt, "doctorSpecialtyRu")),
				roomNumber: getStr(apt, "roomNumber") || "Кабинет 1",
				clinicName: resolvedClinicName,
				clinicAddressRu: resolvedClinicAddress,
				titleRu:
					getStr(apt, "reason", "titleRu", "comment") ||
					"Приём стоматолога",
				status:
					aptStatus === "cancelled"
						? "cancelled"
						: aptStatus === "completed"
							? "completed"
							: aptStatus === "confirmed"
								? "confirmed"
								: aptStatus === "planned" || aptStatus === "scheduled"
									? "scheduled"
									: aptStatus === "reschedule_requested"
										? "reschedule_requested"
										: isPast
											? "completed"
											: "scheduled",
				priceRub: priceRubRaw ? Number(priceRubRaw) : undefined,
				reminderSent: true,
				reminderChannel: "sms",
			};
		});
	} else {
		appointments = visits.map((v, index) => {
			const rawDate = Reflect.get(v, "visitDate") || Reflect.get(v, "createdAt");
			const vDate = parseDateSafe(rawDate);
			const dateIso = !Number.isNaN(vDate.getTime())
				? formatPortalCalendarDate(vDate, clinicTimeZone)
				: todayYmd;
			const timeRu = !Number.isNaN(vDate.getTime())
				? vDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: clinicTimeZone })
				: "12:00";
			const isPast = vDate < new Date();
			const vStatus = getRawStr(v, "status");
			const status: PatientAppointment["status"] =
				vStatus === "cancelled"
					? "cancelled"
					: vStatus === "completed"
						? "completed"
						: vStatus === "confirmed"
							? "confirmed"
							: vStatus === "reschedule_requested"
								? "reschedule_requested"
								: isPast
									? "completed"
									: "scheduled";
			const priceRubRaw = Reflect.get(v, "priceRub");
			return {
				id: getStr(v, "id") || `visit-${index}`,
				dateIso,
				timeRu,
				doctorId: getStr(v, "doctorId") || "doc-main",
				doctorName: getStr(v, "doctorName") || getStr(adminProfile, "curatorFullName") || "",
				doctorSpecialtyRu: formatBookingDoctorSpecialtyRu(getStr(v, "doctorSpecialtyRu")),
				roomNumber: getStr(v, "roomNumber") || "Кабинет 3",
				clinicName: resolvedClinicName,
				clinicAddressRu: resolvedClinicAddress,
				titleRu: getStr(v, "treatmentRendered", "complaints") || "Приём стоматолога",
				status,
				priceRub: priceRubRaw ? Number(priceRubRaw) : undefined,
				reminderSent: true,
				reminderChannel: "sms",
			};
		});
	}

	// Map invoices
	const mappedInvoices: PatientInvoiceItem[] = invoices.map((inv, index) => {
		const isPaid = inv.status === "paid";
		const totalKop = firstKopecks(
			kopecksFromField(inv.totalPriceKopecks),
			kopecksFromField(inv.totalAmountKopecks),
			kopecksFromRublesField(inv.totalAmountRub),
			kopecksFromRublesField(inv.totalRub),
		);
		const paidKop = isPaid
			? totalKop
			: firstKopecks(kopecksFromField(inv.paidAmountKopecks), kopecksFromRublesField(inv.paidAmountRub));
		const remainingKop = remainingKopecks(totalKop, paidKop);
		const cDate = parseDateSafe(Reflect.get(inv, "createdAt"));
		const dateIso = !Number.isNaN(cDate.getTime())
			? formatPortalCalendarDate(cDate, clinicTimeZone)
			: todayYmd;
		const rawMethod = typeof inv.paymentMethod === "string" ? inv.paymentMethod : "";
		const paymentMethod: PatientInvoiceItem["paymentMethod"] = isPaid
			? rawMethod === "card_online" || rawMethod === "pos_terminal" || rawMethod === "cash"
				? rawMethod
				: "sbp"
			: undefined;
		const invId = getStr(inv, "id") || `inv-${index}`;
		const rawPaidAt = Reflect.get(inv, "paidAt");
		const rawItems = Reflect.get(inv, "items");
		const invTitle = getStr(inv, "titleRu");
		const invPlanId = getStr(inv, "treatmentPlanId", "planId");

		const invCodeSource = typeof inv.id === "string" || typeof inv.id === "number" ? String(inv.id) : String(index);
		const shortInvCode = formatShortEntityCode(invCodeSource, 8) || String(index);

		return {
			id: invId,
			invoiceNumber: getStr(inv, "number") || `СЧ-${shortInvCode}`,
			dateIso,
			issueDateIso: getStr(inv, "dateIso", "issueDateIso") || new Date().toISOString(),
			titleRu: invTitle || "Стоматологические услуги",
			totalAmountRub: kopecksToRubles(totalKop),
			paidAmountRub: kopecksToRubles(paidKop),
			remainingAmountRub: kopecksToRubles(remainingKop),
			status: isPaid ? "paid" : inv.status === "partially_paid" ? "partially_paid" : "unpaid",
			paymentMethod,
			...(invPlanId ? { treatmentPlanId: invPlanId } : {}),
			paidAtIso: rawPaidAt ? parseDateSafe(rawPaidAt).toISOString() : undefined,
			fiscalReceiptNumber: getStr(inv, "fiscalReceiptNumber") || (isPaid ? `ФД-${invId.slice(-6).toUpperCase()}` : undefined),
			fiscalReceiptUrl: getStr(inv, "fiscalReceiptUrl"),
			items: Array.isArray(rawItems) && rawItems.length > 0
				? rawItems.filter(isPlainRecord).map((it, itIdx) => {
						const qtyRaw = Number(it.qty ?? it.quantity ?? 1);
						const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
						const unitKop = firstKopecks(kopecksFromField(it.priceKopecks), kopecksFromRublesField(it.priceRub ?? it.price));
						const lineKop = firstKopecks(kopecksFromField(it.totalKopecks), kopecksFromRublesField(it.totalRub), kopecksMul(unitKop, qty));
						return {
							id: getStr(it, "id") || `item-${itIdx}`,
							code: getStr(it, "code") || "—",
							titleRu: getStr(it, "titleRu", "name") || "Лечение зуба",
							quantity: qty,
							qty,
							priceRub: kopecksToRubles(unitKop),
							totalRub: kopecksToRubles(lineKop),
							toothNumber: it.toothNumber ? String(it.toothNumber) : undefined,
							categoryGroup: getStr(it, "categoryGroup") || "caries",
						};
					})
				: [
						{
							id: `item-${invId}`,
							code: "—",
							titleRu: invTitle || "Стоматологическое лечение",
							quantity: 1,
							qty: 1,
							priceRub: kopecksToRubles(totalKop),
							totalRub: kopecksToRubles(totalKop),
							categoryGroup: "caries",
						},
					],
		};
	});

	// Map treatment plans
	const mappedPlans: PatientTreatmentPlan[] = plans.map((pl, index) => {
		const totalKop = firstKopecks(
			kopecksFromField(pl.totalPriceKopecks),
			kopecksFromField(pl.totalAmountKopecks),
			kopecksFromRublesField(pl.totalAmountRub),
			kopecksFromRublesField(pl.totalCostRub),
			kopecksFromRublesField(pl.totalPrice),
		);
		const paidKop = firstKopecks(
			kopecksFromField(pl.paidAmountKopecks),
			kopecksFromField(pl.paidCostKopecks),
			kopecksFromRublesField(pl.paidAmountRub),
			kopecksFromRublesField(pl.paidCostRub),
		);
		const remainingKop = remainingKopecks(totalKop, paidKop);
		const progress = totalKop > 0 ? Math.min(100, Math.round((Number(paidKop) / Number(totalKop)) * 100)) : 0;
		const plDate = parseDateSafe(Reflect.get(pl, "createdAt"));

		const planCodeSource = typeof pl.id === "string" || typeof pl.id === "number" ? String(pl.id) : String(index);
		const shortPlanCode = formatShortEntityCode(planCodeSource, 6) || String(index);

		return {
			id: getStr(pl, "id") || `plan-${index}`,
			planNumber: getStr(pl, "planNumber") || `ПЛ-${shortPlanCode}`,
			titleRu: getStr(pl, "title", "titleRu") || "План комплексного лечения",
			curatingDoctor: getStr(pl, "curatingDoctor") || getStr(adminProfile, "curatorFullName") || "",
			createdAtIso: !Number.isNaN(plDate.getTime())
				? formatPortalCalendarDate(plDate, clinicTimeZone)
				: todayYmd,
			totalCostRub: kopecksToRubles(totalKop),
			paidCostRub: kopecksToRubles(paidKop),
			remainingDueRub: kopecksToRubles(remainingKop),
			progressPercent: progress,
			status: pl.status === "completed" ? "completed" : pl.status === "on_hold" ? "on_hold" : "in_progress",
			stages: parseTreatmentPlanStages(Reflect.get(pl, "stages")),
		};
	});

	// Map statutory consents (real consents from server or empty array)
	let mappedConsents: PatientStatutoryConsent[] = [];
	if (Array.isArray(serverConsents) && serverConsents.length > 0) {
		mappedConsents = serverConsents.map((sc) => ({
			id: getStr(sc, "id") || "consent",
			code: getStr(sc, "code", "id") || "ИДС",
			titleRu: getStr(sc, "titleRu", "title") || "Информированное согласие",
			categoryRu: getRawStr(sc, "categoryRu") ?? "Терапия",
			statutoryBasis: getRawStr(sc, "statutoryBasis") ?? "323-ФЗ",
			status: getRawStr(sc, "status") ?? (sc.isSigned ? "signed" : "pending_signature"),
			summaryTextRu: getStr(sc, "summaryTextRu", "summaryRu") || "",
			fullTextContent: getStr(sc, "fullTextContent", "fullTextRu") || "",
			signedAtIso: getRawStr(sc, "signedAtIso"),
			signatureAudit: parseConsentSignatureAudit(Reflect.get(sc, "signatureAudit")),
		}));
	}

	// Map clinical documents from /api/portal/me
	const mappedDocuments: GeneratedDocumentSummary[] = documents.map((doc, index) => {
		const rawDate = Reflect.get(doc, "issuedAt") || Reflect.get(doc, "createdAt");
		const dDate = parseDateSafe(rawDate);
		const dateIso = !Number.isNaN(dDate.getTime())
			? formatPortalCalendarDate(dDate, clinicTimeZone)
			: todayYmd;
		const id = getStr(doc, "id") || `doc-${index}`;

		return {
			id,
			kind: getStr(doc, "kind") || "document",
			title: getStr(doc, "title") || "Медицинский документ",
			status: getStr(doc, "status") || "issued",
			dateIso,
			totalAmountRub:
				doc.totalAmountKopecks !== undefined && doc.totalAmountKopecks !== null
					? kopecksToRubles(kopecksFromField(doc.totalAmountKopecks))
					: doc.totalAmountRub !== undefined && doc.totalAmountRub !== null
						? kopecksToRubles(kopecksFromRublesField(doc.totalAmountRub))
						: undefined,
			visitId: getStr(doc, "visitId"),
			documentNumber: getStr(doc, "documentNumber", "number"),
			sha256: getStr(doc, "issuedSnapshotSha256"),
			storagePath: getStr(doc, "storagePath"),
			htmlUrl: `/api/portal/documents/${encodeURIComponent(id)}/html`,
			payloadJson: getStr(doc, "payloadJson"),
		};
	});

	// Map prescriptions from documents or payload
	const mappedPrescriptions: PatientPrescriptionItem[] = [];
	if (Array.isArray(payload.prescriptions)) {
		for (const rx of payload.prescriptions) {
			mappedPrescriptions.push({
				id: getStr(rx, "id") || `rx-${mappedPrescriptions.length}`,
				medicationName: getStr(rx, "medicationName", "name") || "Лекарственный препарат",
				dosageRu: getStr(rx, "dosageRu", "dosage") || "",
				instructionRu: getStr(rx, "instructionRu", "instructions") || "По назначению врача",
				durationRu: getStr(rx, "durationRu", "duration") || "5–7 дней",
				dateIso: getStr(rx, "dateIso") || todayYmd,
				doctorName:
					getStr(rx, "doctorName") || getStr(adminProfile, "curatorFullName") || "",
				validityDays: rx.validityDays ? Number(rx.validityDays) : 60,
				status: getStr(rx, "status") || "active",
				orderNumber: getRawStr(rx, "orderNumber"),
			});
		}
	}
	for (const doc of documents) {
		if (doc.kind === "prescription_medication_order") {
			let payloadObj: PrescriptionDocPayload | null = null;
			if (typeof doc.payloadJson === "string") {
				try {
					payloadObj = parsePrescriptionDocPayload(JSON.parse(doc.payloadJson));
				} catch (parseErr) {
					clientLogger.warn("[patientCabinetMapper] Failed to parse prescription payloadJson:", parseErr);
					payloadObj = null;
				}
			} else if (doc.payload !== undefined) {
				payloadObj = parsePrescriptionDocPayload(doc.payload);
			}
			if (payloadObj?.prescriptionMedicationOrder) {
				const pmo = payloadObj.prescriptionMedicationOrder;
				const issuedAtStr = getRawStr(doc, "issuedAt");
				mappedPrescriptions.push({
					id: getStr(doc, "id") || `rx-${mappedPrescriptions.length}`,
					medicationName: pmo.drugNameRu || getRawStr(doc, "title") || "Препарат",
					dosageRu: pmo.dosageFormRu || "",
					instructionRu:
						pmo.dosageAndAdministrationRu || "Принимать по назначению врача",
					durationRu: pmo.treatmentDurationRu || "По схеме",
					dateIso: issuedAtStr
						? formatPortalCalendarDate(issuedAtStr, clinicTimeZone)
						: todayYmd,
					doctorName:
						pmo.prescribingDoctorFullName ||
						getStr(adminProfile, "curatorFullName") ||
						"",
					validityDays: pmo.validityDays ? Number(pmo.validityDays) : 60,
					status: doc.status === "issued" ? "active" : "draft",
					orderNumber: pmo.prescriptionSeriesAndNumber || getRawStr(doc, "documentNumber"),
				});
			}
		}
	}

	const loyaltyTierRu =
		adminProfile.loyaltyTier === "platinum"
			? "Платиновый VIP (15%)"
			: adminProfile.loyaltyTier === "gold"
				? "Золотой (10%)"
				: adminProfile.loyaltyTier === "silver"
					? "Серебряный (5%)"
					: "Базовый";

	const bonusPoints = Number(p.bonusPoints || 0);
	const patientFamilyMembers = parsePatientFamilyMembers(Reflect.get(p, "familyMembers"));

	return {
		patientId: getStr(p, "id") || "live-patient",
		organizationId: getStr(p, "organizationId") || payload.organizationId || undefined,
		fullName: getStr(p, "fullName") || "Пациент клиники",
		phone: getStr(p, "phone") || "",
		email: getStr(p, "email"),
		birthDate: p.birthDate
			? p.birthDate instanceof Date
				? formatPortalCalendarDate(p.birthDate, clinicTimeZone)
				: String(p.birthDate).slice(0, 10)
			: undefined,
		inn: getStr(p, "inn") || getStr(adminProfile, "taxpayerInn"),
		cardNumber: getStr(p, "cardNumber") || (() => {
			const patientCodeSource = typeof p.id === "string" || typeof p.id === "number" ? String(p.id) : "";
			const shortCardCode = formatShortEntityCode(patientCodeSource, 6);
			return shortCardCode ? `КРТ-${shortCardCode}` : "КРТ-001";
		})(),
		curatingDoctor: getStr(adminProfile, "curatorFullName") || (appointments[0]?.doctorName) || "",
		loyaltyBonusBalance: bonusPoints,
		loyaltyTierRu,
		cashbackEarnedRub: bonusPoints > 0 ? bonusPoints * 10 : 0,
		dmsInsuranceName: adminProfile.insurancePolicyNumber ? `Полис: ${adminProfile.insurancePolicyNumber}` : undefined,
		familyBalanceRub:
			payload.familyGroup?.balanceRub !== undefined
				? Number(payload.familyGroup.balanceRub)
				: p.familyBalanceRub !== undefined
					? Number(p.familyBalanceRub)
					: undefined,
		familyBonusPool:
			p.familyBonusPool !== undefined ? Number(p.familyBonusPool) : undefined,
		familyMembers: payload.familyMembers ?? patientFamilyMembers ?? undefined,
		familyMembersCount:
			payload.familyMembers?.length ??
			(p.familyMembersCount !== undefined ? Number(p.familyMembersCount) : undefined),
		invoices: mappedInvoices,
		appointments,
		treatmentPlans: mappedPlans,
		warranties: [],
		consents: mappedConsents,
		documents: mappedDocuments,
		prescriptions: mappedPrescriptions.length > 0 ? mappedPrescriptions : undefined,
		scans: mappedScans,
		clinicInfo,
	};
}
