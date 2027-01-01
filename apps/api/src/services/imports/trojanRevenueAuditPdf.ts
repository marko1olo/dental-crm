/**
 * trojanRevenueAuditPdf.ts — 1-page "Trojan Revenue Audit" executive PDF & BIGINT analyzer
 * for clinic owners evaluating migration from legacy MIS (W56 + H-27).
 *
 * Strictly computes all financial totals in BIGINT kopecks without invented constants
 * and masks all patient identifiers in compliance with 152-FZ.
 */

import crypto from "node:crypto";
import { formatKopecksRu, todayDateKeyInTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	buildCyrillicSinglePagePdf,
	type PdfDrawOperation,
	truncatePdfText,
} from "./cyrillicPdfWriter.js";
import {
	type DirtyMisRawDataset,
	type SanitizedMisDataset,
	sanitizeDirtyMisExport,
} from "./dirtyDataSanitizer.js";

export interface TrojanAuditCaseItem {
	patientMasked: string;
	category:
		| "unclosed_plan"
		| "frozen_advance"
		| "lost_patient_recall"
		| "empty_slots";
	amountKopecks: bigint;
	summary: string;
}

export interface TrojanRevenueAuditResult {
	clinicName: string;
	sourceSystem: string;
	generatedDateIso: string;
	unclosedPlansCount: number;
	unclosedPlansPotentialKopecks: bigint;
	frozenAdvancesCount: number;
	frozenAdvancesKopecks: bigint;
	lostPatientsOver6MonthsCount: number;
	lostPatientsOver12MonthsCount: number;
	lostPatientsPotentialKopecks: bigint;
	emptySlotsEstimate: number;
	emptySlotsPotentialKopecks: bigint;
	averageVisitCheckKopecks: bigint;
	totalRecoverableRevenueKopecks: bigint;
	anonymizedCases: TrojanAuditCaseItem[];
	dataCompletenessNotes: string[];
}

export interface TrojanRevenueAuditJson {
	clinicName: string;
	sourceSystem: string;
	generatedDateIso: string;
	unclosedPlansCount: number;
	unclosedPlansPotentialKopecks: string;
	unclosedPlansPotentialFormatted: string;
	frozenAdvancesCount: number;
	frozenAdvancesKopecks: string;
	frozenAdvancesFormatted: string;
	lostPatientsOver6MonthsCount: number;
	lostPatientsOver12MonthsCount: number;
	lostPatientsPotentialKopecks: string;
	lostPatientsPotentialFormatted: string;
	emptySlotsEstimate: number;
	emptySlotsPotentialKopecks: string;
	emptySlotsPotentialFormatted: string;
	averageVisitCheckKopecks: string;
	totalRecoverableRevenueKopecks: string;
	totalRecoverableRevenueFormatted: string;
	anonymizedCases: Array<{
		patientMasked: string;
		category: TrojanAuditCaseItem["category"];
		amountKopecks: string;
		amountFormatted: string;
		summary: string;
	}>;
	dataCompletenessNotes: string[];
}

function maskPatientName152Fz(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed || trimmed === "Не указано") {
		return "Пациент ****";
	}
	const digest = crypto.createHash("sha256").update(trimmed).digest("hex").slice(0, 4);
	const initial = trimmed.charAt(0).toUpperCase();
	return `${initial}*** (${digest})`;
}

function isoDateToUtcDayNumber(isoDate: string): number | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
	if (!match) return null;
	const y = Number.parseInt(match[1] ?? "0", 10);
	const m = Number.parseInt(match[2] ?? "0", 10);
	const d = Number.parseInt(match[3] ?? "0", 10);
	return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Рассчитывает «Троянский» аудит упущенной выручки строго в BIGINT на базе санированного экспорта.
 */
export function buildTrojanRevenueAuditFromSanitized(params: {
	clinicName: string;
	sourceSystem: string;
	clinicTimezone?: string | undefined;
	referenceDateIso?: string | undefined;
	sanitized: SanitizedMisDataset;
}): TrojanRevenueAuditResult {
	const clinicTz = params.clinicTimezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const referenceDateIso = params.referenceDateIso ?? todayDateKeyInTimeZone(clinicTz);
	const refDayNumber = isoDateToUtcDayNumber(referenceDateIso) ?? 0;

	const { sanitized } = params;
	const notes: string[] = [];
	const caseItems: TrojanAuditCaseItem[] = [];

	const patientNameByRef = new Map<string, string>();
	for (const p of sanitized.patients) {
		patientNameByRef.set(p.externalId, p.fullName);
		for (const mergedId of p.mergedExternalIds) {
			patientNameByRef.set(mergedId, p.fullName);
		}
	}

	let unclosedPlansCount = 0;
	let unclosedPlansPotentialKopecks = 0n;
	for (const plan of sanitized.treatmentPlans) {
		if (plan.status === "completed" || plan.status === "cancelled") {
			continue;
		}
		if (plan.remainingKopecks > 0n) {
			unclosedPlansCount += 1;
			unclosedPlansPotentialKopecks += plan.remainingKopecks;
			const patName = patientNameByRef.get(plan.patientRef) ?? plan.patientRef;
			caseItems.push({
				patientMasked: maskPatientName152Fz(patName),
				category: "unclosed_plan",
				amountKopecks: plan.remainingKopecks,
				summary: `Незакрытый план: ${plan.title}`,
			});
		}
	}
	if (sanitized.treatmentPlans.length === 0) {
		notes.push("Планы лечения в выгрузке не представлены — оценка по планам равна 0 руб.");
	}

	let frozenAdvancesCount = 0;
	let frozenAdvancesKopecks = 0n;
	for (const p of sanitized.patients) {
		if (p.advanceKopecks > 0n) {
			frozenAdvancesCount += 1;
			frozenAdvancesKopecks += p.advanceKopecks;
			caseItems.push({
				patientMasked: maskPatientName152Fz(p.fullName),
				category: "frozen_advance",
				amountKopecks: p.advanceKopecks,
				summary: p.migrated_advance_already_fiscalized
					? "Неизрасходованный аванс (подлежит зачёту без повторного налога)"
					: "Неизрасходованный аванс пациента",
			});
		}
	}

	let paidVisitsSumKopecks = 0n;
	let paidVisitsCount = 0n;
	const lastVisitDayByPatient = new Map<string, number>();

	for (const v of sanitized.visits) {
		if (v.status === "completed" || v.amountKopecks > 0n) {
			const effectiveAmount = v.amountKopecks > 0n ? v.amountKopecks : v.paidKopecks;
			if (effectiveAmount > 0n) {
				paidVisitsSumKopecks += effectiveAmount;
				paidVisitsCount += 1n;
			}
			if (v.date && v.patientRef) {
				const dayNum = isoDateToUtcDayNumber(v.date);
				if (dayNum !== null) {
					const prev = lastVisitDayByPatient.get(v.patientRef);
					if (prev === undefined || dayNum > prev) {
						lastVisitDayByPatient.set(v.patientRef, dayNum);
					}
				}
			}
		}
	}

	const averageVisitCheckKopecks =
		paidVisitsCount > 0n ? paidVisitsSumKopecks / paidVisitsCount : 0n;

	let lostPatientsOver6MonthsCount = 0;
	let lostPatientsOver12MonthsCount = 0;
	for (const p of sanitized.patients) {
		let latestDay = lastVisitDayByPatient.get(p.externalId);
		for (const mergedId of p.mergedExternalIds) {
			const mergedDay = lastVisitDayByPatient.get(mergedId);
			if (mergedDay !== undefined && (latestDay === undefined || mergedDay > latestDay)) {
				latestDay = mergedDay;
			}
		}
		if (latestDay === undefined) continue;
		const daysAgo = refDayNumber - latestDay;
		if (daysAgo > 365) {
			lostPatientsOver12MonthsCount += 1;
			lostPatientsOver6MonthsCount += 1;
		} else if (daysAgo > 180) {
			lostPatientsOver6MonthsCount += 1;
		}
	}

	const lostPatientsPotentialKopecks =
		BigInt(lostPatientsOver6MonthsCount) * averageVisitCheckKopecks;
	if (lostPatientsOver6MonthsCount > 0 && averageVisitCheckKopecks === 0n) {
		notes.push("В истории визитов отсутствуют суммы приёмов — потенциал возврата потерянных пациентов не оценивался.");
	}

	let cancelledOrNoShowSlots = 0;
	for (const v of sanitized.visits) {
		if (v.status === "cancelled" || v.status === "no_show") {
			cancelledOrNoShowSlots += 1;
		}
	}
	const emptySlotsEstimate =
		sanitized.emptySlotsEstimate > 0
			? sanitized.emptySlotsEstimate
			: cancelledOrNoShowSlots;
	const emptySlotsPotentialKopecks =
		BigInt(emptySlotsEstimate) * averageVisitCheckKopecks;

	if (sanitized.visits.length === 0 && sanitized.emptySlotsEstimate === 0) {
		notes.push("Расписание и история визитов не выгружены — загрузка кресел и отток не оценивались.");
	}

	const totalRecoverableRevenueKopecks =
		unclosedPlansPotentialKopecks +
		frozenAdvancesKopecks +
		lostPatientsPotentialKopecks +
		emptySlotsPotentialKopecks;

	const anonymizedCases = caseItems
		.sort((a, b) => (b.amountKopecks > a.amountKopecks ? 1 : b.amountKopecks < a.amountKopecks ? -1 : 0))
		.slice(0, 6);

	return {
		clinicName: params.clinicName,
		sourceSystem: params.sourceSystem,
		generatedDateIso: referenceDateIso,
		unclosedPlansCount,
		unclosedPlansPotentialKopecks,
		frozenAdvancesCount,
		frozenAdvancesKopecks,
		lostPatientsOver6MonthsCount,
		lostPatientsOver12MonthsCount,
		lostPatientsPotentialKopecks,
		emptySlotsEstimate,
		emptySlotsPotentialKopecks,
		averageVisitCheckKopecks,
		totalRecoverableRevenueKopecks,
		anonymizedCases,
		dataCompletenessNotes: notes,
	};
}

/**
 * Сквозной read-only прогон сырого экспорта старой МИС в Trojan Revenue Audit.
 */
export async function analyzeTrojanRevenueAudit(params: {
	clinicName: string;
	sourceSystem: string;
	clinicTimezone?: string | undefined;
	referenceDateIso?: string | undefined;
	dataset: DirtyMisRawDataset;
}): Promise<TrojanRevenueAuditResult> {
	const sanitized = await sanitizeDirtyMisExport({
		kind: "dataset",
		dataset: params.dataset,
	});
	return buildTrojanRevenueAuditFromSanitized({
		clinicName: params.clinicName,
		sourceSystem: params.sourceSystem,
		clinicTimezone: params.clinicTimezone,
		referenceDateIso: params.referenceDateIso,
		sanitized,
	});
}

export function serializeTrojanRevenueAuditJson(
	audit: TrojanRevenueAuditResult,
): TrojanRevenueAuditJson {
	return {
		clinicName: audit.clinicName,
		sourceSystem: audit.sourceSystem,
		generatedDateIso: audit.generatedDateIso,
		unclosedPlansCount: audit.unclosedPlansCount,
		unclosedPlansPotentialKopecks: audit.unclosedPlansPotentialKopecks.toString(),
		unclosedPlansPotentialFormatted: formatKopecksRu(audit.unclosedPlansPotentialKopecks),
		frozenAdvancesCount: audit.frozenAdvancesCount,
		frozenAdvancesKopecks: audit.frozenAdvancesKopecks.toString(),
		frozenAdvancesFormatted: formatKopecksRu(audit.frozenAdvancesKopecks),
		lostPatientsOver6MonthsCount: audit.lostPatientsOver6MonthsCount,
		lostPatientsOver12MonthsCount: audit.lostPatientsOver12MonthsCount,
		lostPatientsPotentialKopecks: audit.lostPatientsPotentialKopecks.toString(),
		lostPatientsPotentialFormatted: formatKopecksRu(audit.lostPatientsPotentialKopecks),
		emptySlotsEstimate: audit.emptySlotsEstimate,
		emptySlotsPotentialKopecks: audit.emptySlotsPotentialKopecks.toString(),
		emptySlotsPotentialFormatted: formatKopecksRu(audit.emptySlotsPotentialKopecks),
		averageVisitCheckKopecks: audit.averageVisitCheckKopecks.toString(),
		totalRecoverableRevenueKopecks: audit.totalRecoverableRevenueKopecks.toString(),
		totalRecoverableRevenueFormatted: formatKopecksRu(audit.totalRecoverableRevenueKopecks),
		anonymizedCases: audit.anonymizedCases.map((c) => ({
			patientMasked: c.patientMasked,
			category: c.category,
			amountKopecks: c.amountKopecks.toString(),
			amountFormatted: formatKopecksRu(c.amountKopecks),
			summary: c.summary,
		})),
		dataCompletenessNotes: audit.dataCompletenessNotes,
	};
}

/**
 * Генерирует аккуратный 1-страничный продающий PDF-отчёт аудита выручки для собственника клиники.
 */
export function buildTrojanAuditPdfBuffer(audit: TrojanRevenueAuditResult): Buffer {
	const ops: PdfDrawOperation[] = [];

	ops.push({ type: "rect", x: 0, y: 752, w: 595, h: 90, r: 0.051, g: 0.580, b: 0.533 });
	ops.push({
		type: "text", x: 36, y: 806, font: "F2", size: 16, r: 1, g: 1, b: 1,
		text: "АУДИТ СКРЫТОЙ ВЫРУЧКИ И РЕЗЕРВОВ КЛИНИКИ",
	});
	ops.push({
		type: "text", x: 36, y: 782, font: "F1", size: 10, r: 0.90, g: 0.98, b: 0.96,
		text: `Клиника: ${truncatePdfText(audit.clinicName, 44)}  |  Выгрузка: ${audit.sourceSystem}  |  Дата: ${audit.generatedDateIso}`,
	});
	ops.push({
		type: "text", x: 36, y: 765, font: "F1", size: 8.5, r: 0.85, g: 0.96, b: 0.93,
		text: "Экспресс-оценка недополученной выручки и рисков по текущей базе пациентов",
	});

	ops.push({ type: "rect", x: 36, y: 668, w: 523, h: 68, r: 0.94, g: 0.98, b: 0.97 });
	ops.push({
		type: "text", x: 50, y: 716, font: "F1", size: 10, r: 0.06, g: 0.35, b: 0.32,
		text: "Выявленный резерв возврата выручки без затрат на рекламу:",
	});
	ops.push({
		type: "text", x: 50, y: 688, font: "F2", size: 20, r: 0.051, g: 0.580, b: 0.533,
		text: formatKopecksRu(audit.totalRecoverableRevenueKopecks),
	});
	ops.push({
		type: "text", x: 330, y: 690, font: "F1", size: 9, r: 0.25, g: 0.32, b: 0.40,
		text: `Средний чек визита: ${formatKopecksRu(audit.averageVisitCheckKopecks)}`,
	});

	ops.push({ type: "text", x: 36, y: 642, font: "F2", size: 12, text: "1. Структура финансовых потерь и зависших средств" });
	ops.push({ type: "line", x: 36, y: 634, x2: 559, y2: 634 });

	const rows: Array<[string, string, string]> = [
		["Незакрытые планы лечения", `${audit.unclosedPlansCount} планов`, formatKopecksRu(audit.unclosedPlansPotentialKopecks)],
		["Зависшие авансы пациентов", `${audit.frozenAdvancesCount} карт (зачёт по тегу 1215)`, formatKopecksRu(audit.frozenAdvancesKopecks)],
		["Потерянные пациенты (>6 / >12 мес. без визита)", `${audit.lostPatientsOver6MonthsCount} / ${audit.lostPatientsOver12MonthsCount} чел.`, formatKopecksRu(audit.lostPatientsPotentialKopecks)],
		["Недозагрузка расписания и отменённые окна", `${audit.emptySlotsEstimate} окон`, formatKopecksRu(audit.emptySlotsPotentialKopecks)],
	];

	let y = 610;
	for (const [title, countLabel, sumLabel] of rows) {
		ops.push({ type: "rect", x: 36, y: y - 6, w: 523, h: 24, r: 0.97, g: 0.98, b: 0.99 });
		ops.push({ type: "text", x: 44, y: y + 2, font: "F2", size: 9.5, text: title });
		ops.push({ type: "text", x: 295, y: y + 2, font: "F1", size: 9, text: countLabel });
		ops.push({ type: "text", x: 445, y: y + 2, font: "F2", size: 9.5, text: sumLabel });
		y -= 30;
	}

	y -= 10;
	ops.push({ type: "text", x: 36, y, font: "F2", size: 12, text: "2. Крупнейшие точки возврата (обезличено по 152-ФЗ)" });
	ops.push({ type: "line", x: 36, y: y - 8, x2: 559, y2: y - 8 });
	y -= 24;

	if (audit.anonymizedCases.length === 0) {
		ops.push({ type: "text", x: 40, y, font: "F1", size: 9, text: "• По текущей выгрузке детальные эпизоды потерь не зафиксированы." });
		y -= 18;
	} else {
		for (const item of audit.anonymizedCases.slice(0, 6)) {
			ops.push({ type: "text", x: 40, y, font: "F2", size: 9, text: item.patientMasked });
			ops.push({ type: "text", x: 150, y, font: "F1", size: 9, text: truncatePdfText(item.summary, 52) });
			ops.push({ type: "text", x: 460, y, font: "F2", size: 9, text: formatKopecksRu(item.amountKopecks) });
			y -= 16;
		}
	}

	y -= 12;
	ops.push({ type: "text", x: 36, y, font: "F2", size: 12, text: "3. План возврата выручки и защиты клиники за 14 дней" });
	ops.push({ type: "line", x: 36, y: y - 8, x2: 559, y2: y - 8 });
	y -= 22;

	const recommendations = [
		"1. Запустить автоматический обзвон и напоминания пациентам с незакрытыми планами и давностью > 6 месяцев.",
		"2. Перенести авансы с отметкой зачёта по тегу 1215, чтобы касса не брала налог УСН повторно при закрытии лечения.",
		"3. Включить контроль выгрузки базы и раздельные согласия на обработку персональных данных пациентов.",
	];
	for (const rec of recommendations) {
		ops.push({ type: "text", x: 40, y, font: "F1", size: 8.8, text: truncatePdfText(rec, 94) });
		y -= 15;
	}

	if (audit.dataCompletenessNotes.length > 0 && y > 90) {
		y -= 6;
		ops.push({ type: "text", x: 40, y, font: "F2", size: 8.5, text: "Примечания по полноте выгрузки:" });
		y -= 13;
		for (const note of audit.dataCompletenessNotes.slice(0, 3)) {
			if (y < 64) break;
			ops.push({ type: "text", x: 44, y, font: "F1", size: 8, text: `• ${truncatePdfText(note, 92)}` });
			y -= 12;
		}
	}

	ops.push({ type: "line", x: 36, y: 50, x2: 559, y2: 50 });
	ops.push({
		type: "text", x: 36, y: 34, font: "F1", size: 8.5, r: 0.35, g: 0.40, b: 0.48,
		text: "DENTE CRM — Перенос базы за выходные с копеечной сверкой до 0,00 руб. и гарантией отката.",
	});

	return buildCyrillicSinglePagePdf(ops);
}
