import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, getClinicDayBoundsUtc } from "../time/clinicTime.js";
/**
 * preventiveInspectionEngine.ts — Сервисный контроль осмотров по гарантии и профгигиены.
 * Mandate 8x & Human Clinical UX Invariant.
 *
 * БЕЗ ПТИЧЬЕГО ЯЗЫКА: советские бюрократические термины («диспансеризация», «диспансерный учёт»,
 * «диспансеризуемый контингент») строго исключены.
 * Только уважительный человеческий язык частной медицины:
 * - «Плановый профосмотр каждые 6 месяцев»
 * - «Осмотр по гарантии (имплантация)»
 * - «Осмотр по гарантии (коронки и протезирование)»
 * - «Контрольный осмотр ортодонта»
 */

export type PreventiveInspectionCategory =
	| "hygiene_6m"
	| "implant_warranty"
	| "orthopedic_warranty"
	| "ortho_retention";

export interface PreventiveInspectionCandidate {
	patientId: string;
	patientFullName: string;
	patientPhone?: string | null | undefined;
	category: PreventiveInspectionCategory;
	categoryTitle: string;
	lastVisitDate: string; // YYYY-MM-DD
	daysSinceLastVisit: number;
	monthsSinceLastVisit: number;
	lastDoctorId?: string | null | undefined;
	lastDoctorName?: string | null | undefined;
	recommendedProcedureName: string;
	warrantyNotice?: string | null | undefined;
	suggestedChannelMessage: string;
}

export interface PreventiveInspectionPatient {
	readonly id: string;
	readonly fullName?: string | null | undefined;
	readonly name?: string | null | undefined;
	readonly phone?: string | null | undefined;
}

export interface PreventiveInspectionAppointment {
	readonly id?: string | undefined;
	readonly patientId?: string | null | undefined;
	readonly doctorUserId?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly status?: string | undefined;
	readonly startsAt?: string | Date | undefined;
	readonly startTime?: string | Date | undefined;
	readonly reason?: string | null | undefined;
	readonly notes?: string | null | undefined;
	readonly comment?: string | null | undefined;
}

export interface FindPreventiveInspectionCandidatesParams {
	patients: readonly PreventiveInspectionPatient[];
	appointments: readonly PreventiveInspectionAppointment[];
	doctors?: readonly { id: string; fullName: string }[] | undefined;
	referenceDate?: Date | string | undefined;
	minDaysSinceVisit?: number | undefined; // default 150 (approx 5 months)
	maxDaysSinceVisit?: number | undefined; // default 365 (1 year)
	clinicName?: string | undefined;
}

function extractPoliteFirstName(fullName?: string | null): string {
	const raw = (fullName || "").trim();
	if (!raw) return "";
	const parts = raw.split(/\s+/).filter(Boolean);
	if (parts.length >= 2) {
		// Return name + patronymic if 3 parts, or first name
		return parts.length === 3 ? `${parts[1]} ${parts[2]}` : (parts[1] ?? parts[0] ?? "");
	}
	return parts[0] ?? "";
}

const IMPLANT_WARRANTY_RE = /имплант|синус|остео|straumann|osstem|dentium/;
const ORTHOPEDIC_WARRANTY_RE = /коронк|винир|мост|протез|вкладк/;
const ORTHO_RETENTION_RE = /брекет|элайнер|ретейнер|активац/;

/**
 * Finds patients due for 6-month preventive checkup or warranty inspection.
 */
export function findPreventiveInspectionCandidates(
	params: FindPreventiveInspectionCandidatesParams,
): PreventiveInspectionCandidate[] {
	const {
		patients = [],
		appointments = [],
		doctors = [],
		referenceDate = new Date(),
		minDaysSinceVisit = 150,
		maxDaysSinceVisit = 365,
		clinicName = "",
	} = params;

	const now = typeof referenceDate === "string" ? new Date(referenceDate) : new Date(referenceDate.getTime());
	const nowMs = now.getTime();
	const nowIso = formatDateIsoInTimeZone(now, DEFAULT_CLINIC_TIMEZONE);
	const todayStartUtcMs = getClinicDayBoundsUtc(nowIso, DEFAULT_CLINIC_TIMEZONE).startUtc.getTime();

	const doctorsMap = new Map<string, string>();
	for (const doc of doctors) {
		if (doc.id) doctorsMap.set(doc.id, doc.fullName);
	}

	// Single-pass index: exact clinicTimezone midnight comparison avoids Intl.DateTimeFormat per row.
	const patientsWithFutureAppointments = new Set<string>();
	const lastCompletedByPatient = new Map<string, { appt: PreventiveInspectionAppointment; ms: number }>();
	for (const a of appointments) {
		if (!a.patientId) continue;
		const startRaw = a.startsAt || a.startTime || "";
		const startMs = startRaw instanceof Date ? startRaw.getTime() : Date.parse(startRaw);
		if (Number.isNaN(startMs)) continue;

		if (a.status !== "cancelled" && a.status !== "no_show" && startMs >= todayStartUtcMs) {
			patientsWithFutureAppointments.add(a.patientId);
		}

		if (a.status === "completed" && startMs <= nowMs) {
			const existing = lastCompletedByPatient.get(a.patientId);
			if (!existing || existing.ms < startMs) {
				lastCompletedByPatient.set(a.patientId, { appt: a, ms: startMs });
			}
		}
	}

	const candidates: PreventiveInspectionCandidate[] = [];

	for (const patient of patients) {
		if (!patient?.id) continue;
		// Skip if patient already has a future booking
		if (patientsWithFutureAppointments.has(patient.id)) continue;

		const lastEntry = lastCompletedByPatient.get(patient.id);
		if (!lastEntry) continue;
		const lastAppt = lastEntry.appt;

		const lastDateStr = formatDateIsoInTimeZone(new Date(lastEntry.ms), DEFAULT_CLINIC_TIMEZONE);
		const lastDateObj = new Date(`${lastDateStr}T12:00:00Z`);
		if (Number.isNaN(lastDateObj.getTime())) continue;

		const diffDays = Math.round((nowMs - lastDateObj.getTime()) / 86400000);
		if (diffDays < minDaysSinceVisit || diffDays > maxDaysSinceVisit) {
			continue;
		}

		const months = Math.round(diffDays / 30);
		const reason = (lastAppt.reason || lastAppt.notes || lastAppt.comment || "").toLowerCase();

		let category: PreventiveInspectionCategory = "hygiene_6m";
		let categoryTitle = "Плановый профосмотр каждые 6 месяцев";
		let recommendedProcedureName = "Профгигиена полости рта и осмотр";
		let warrantyNotice: string | null = null;

		if (IMPLANT_WARRANTY_RE.test(reason)) {
			category = "implant_warranty";
			categoryTitle = "Осмотр по гарантии (имплантация)";
			recommendedProcedureName = "Контроль остеоинтеграции и гигиены имплантатов";
			warrantyNotice = "Обязателен для сохранения гарантии на установленный имплантат";
		} else if (ORTHOPEDIC_WARRANTY_RE.test(reason)) {
			category = "orthopedic_warranty";
			categoryTitle = "Осмотр по гарантии (коронки и протезирование)";
			recommendedProcedureName = "Контрольный осмотр ортопедических конструкций";
			warrantyNotice = "Необходим для сохранения заводской гарантии на конструкции";
		} else if (ORTHO_RETENTION_RE.test(reason)) {
			category = "ortho_retention";
			categoryTitle = "Контрольный осмотр ортодонта";
			recommendedProcedureName = "Контроль стабильности прикуса и ретенции";
		}

		const patientName = (patient.fullName || patient.name || "").trim();
		const patientPhone = patient.phone || null;
		const politeName = extractPoliteFirstName(patientName);

		const doctorId = lastAppt.doctorUserId || lastAppt.doctorId || null;
		const doctorName = doctorId ? doctorsMap.get(doctorId) || null : null;

		const greeting = politeName ? `Здравствуйте, ${politeName}!` : "Здравствуйте!";
		const trimmedClinic = clinicName.trim();
		const clinicInPhrase = trimmedClinic ? `В ${trimmedClinic}` : "В нашей клинике";
		const clinicToPhrase = trimmedClinic ? `в ${trimmedClinic}` : "в нашей клинике";
		const suggestedMessage =
			category === "implant_warranty"
				? `${greeting} ${clinicInPhrase} подошёл срок контрольного осмотра по гарантии на имплантацию (прошло ${months} мес.). Осмотр необходим для подтверждения стабильности имплантата. Сможем подобрать удобное время?`
				: category === "orthopedic_warranty"
					? `${greeting} ${clinicInPhrase} подошёл срок контрольного осмотра по гарантии на коронки и конструкции (прошло ${months} мес.). Сможем подобрать удобное время?`
					: `${greeting} Прошло ${months} мес. с вашего последнего визита ${clinicToPhrase}. Напоминаем о плановом профосмотре каждые 6 месяцев и профгигиене для здоровья зубов и дёсен. Сможем подобрать время?`;

		candidates.push({
			patientId: patient.id,
			patientFullName: patientName,
			patientPhone,
			category,
			categoryTitle,
			lastVisitDate: lastDateStr,
			daysSinceLastVisit: diffDays,
			monthsSinceLastVisit: months,
			lastDoctorId: doctorId,
			lastDoctorName: doctorName,
			recommendedProcedureName,
			warrantyNotice,
			suggestedChannelMessage: suggestedMessage,
		});
	}

	// Sort: warranty candidates first, then descending by days since last visit
	return candidates.sort((a, b) => {
		const aIsWarranty = a.category === "implant_warranty" || a.category === "orthopedic_warranty" ? 1 : 0;
		const bIsWarranty = b.category === "implant_warranty" || b.category === "orthopedic_warranty" ? 1 : 0;
		if (aIsWarranty !== bIsWarranty) {
			return bIsWarranty - aIsWarranty;
		}
		return b.daysSinceLastVisit - a.daysSinceLastVisit;
	});
}
