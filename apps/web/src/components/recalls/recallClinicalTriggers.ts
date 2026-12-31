/**
 * apps/web/src/components/recalls/recallClinicalTriggers.ts
 *
 * Единый канонический SSOT-модуль клинических триггеров и алгоритмов повторного вызова (Recalls Clinical Engine).
 * Мандаты: 8b/8zi (Консолидация микро-шреддера, целевой размер 250-350 строк), 8x/8ap (Чистый клинический язык СтАР/ITI).
 *
 * Объединяет:
 * - Типы триггеров и многоканальной оценки (ранее clinicalTriggerTypes.ts)
 * - Детекторы процедур номенклатуры (ранее clinicalProcedureCheckers.ts)
 * - Расчет интервалов по специальностям (ранее clinicalSpecialtyCalculators.ts & clinicalTriggerCalculators.ts)
 * - Оценщик многоканальных триггеров и сопоставление кандидатов (ранее clinicalTriggerEvaluators.ts)
 */

import type {
	ClinicalRecallTriggerInfo,
	ClinicalRecallTriggerType,
	RecallCycleType,
} from "./recallCycleTypes";
import type { PatientRecallRecord } from "./recallRecordTypes";
import { addCalendarMonthsSafe, addWeeksSafe, formatIsoDateOnly } from "./recallDateMath";

// ============================================================================
// 1. КЛИНИЧЕСКИЕ ТИПЫ И ИНТЕРФЕЙСЫ
// ============================================================================

export type ClinicalRecallChannelId =
	| "hygiene_periodontal"
	| "implant_monitoring"
	| "orthodontic_activation"
	| "pediatric_prophylaxis";

export interface PatientClinicalStatusInput {
	readonly lastVisitDate?: (Date | string) | undefined;
	readonly lastCleaningDate?: (Date | string) | undefined;
	readonly implantSurgeryDate?: (Date | string) | undefined;
	readonly lastOrthoAdjustmentDate?: (Date | string) | undefined;
	readonly lastPediatricVisitDate?: (Date | string) | undefined;
	readonly isChildUnder14?: boolean | undefined;
	readonly age?: number | undefined;
	readonly hasBraces?: boolean | undefined;
	readonly hasAligners?: boolean | undefined;
	readonly hasOrthodonticAppliance?: boolean | undefined;
	readonly hasImplants?: boolean | undefined;
	readonly implantsCount?: number | undefined;
	readonly hasCrownsOrVeneers?: boolean | undefined;
	readonly hasProsthetics?: boolean | undefined;
	readonly maxPocketDepthMm?: number | undefined;
	readonly hasBleedingOnProbing?: boolean | undefined;
	readonly customHygieneMonths?: number | undefined;
	readonly customOrthoWeeks?: number | undefined;
	readonly customPediatricMonths?: number | undefined;
	readonly customImplantMonths?: number | undefined;
	readonly referenceDate?: (Date | string) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export interface MultiRecallEvaluationResult {
	readonly triggers: readonly (ClinicalRecallTriggerInfo & { readonly channelId: ClinicalRecallChannelId })[];
	readonly activeChannels: readonly ClinicalRecallChannelId[];
	readonly hasMultipleRecalls: boolean;
	readonly primaryTrigger: ClinicalRecallTriggerInfo;
}

export interface ClinicalProcedureIdentifier {
	readonly code?: string | undefined;
	readonly code804n?: string | undefined;
	readonly serviceCode?: string | undefined;
	readonly nomenclatureCode?: string | undefined;
	readonly category?: string | undefined;
	readonly name?: string | undefined;
	readonly serviceName?: string | undefined;
}

// ============================================================================
// 2. ДЕТЕКТОРЫ ПРОЦЕДУР И СБРОС ТАЙМЕРА РЕКОЛЛА
// ============================================================================

function normalizeCode(proc: ClinicalProcedureIdentifier): string {
	return (proc.code804n || proc.serviceCode || proc.nomenclatureCode || proc.code || "").trim().replace(/\s+/g, "").toUpperCase();
}

function normalizeName(proc: ClinicalProcedureIdentifier): string {
	return (proc.serviceName || proc.name || "").toLowerCase();
}

export function isProfessionalHygieneProcedure(proc: ClinicalProcedureIdentifier): boolean {
	const cat = (proc.category || "").toLowerCase();
	if (cat === "hygiene" || cat === "prophylaxis" || cat === "periodontics") return true;

	const code = normalizeCode(proc);
	if (code.startsWith("A16.07.051") || code.startsWith("A16.07.020") || code.startsWith("A16.07.039") || code.startsWith("A22.07.001") || code.startsWith("A22.07.002")) {
		return true;
	}
	const name = normalizeName(proc);
	if (!name) return false;
	const keywords = ["профессиональная гигиена", "профгигиен", "снятие зубных отложений", "удаление зубных отложений", "ультразвуковой скейлинг", "поддесневой скейлинг", "кюретаж пародонтальных карманов"];
	return keywords.some((kw) => name.includes(kw));
}

export function isOrthodonticAdjustmentProcedure(proc: ClinicalProcedureIdentifier): boolean {
	const cat = (proc.category || "").toLowerCase();
	if (cat === "orthodontics" || cat === "orthodontic") return true;

	const code = normalizeCode(proc);
	if (code.startsWith("A16.07.048") || code.startsWith("A16.07.047") || code.startsWith("A16.07.046")) return true;
	const name = normalizeName(proc);
	return name.includes("ортодонтическая коррекция") || name.includes("контрольный осмотр ортодонт") || name.includes("коррекция элайнер") || name.includes("активация ортодонтического аппарата");
}

export function isImplantMonitoringProcedure(proc: ClinicalProcedureIdentifier): boolean {
	const cat = (proc.category || "").toLowerCase();
	if (cat === "implantology" || cat === "implants") return true;

	const code = normalizeCode(proc);
	if (code.startsWith("A16.07.054") || code.startsWith("A06.07")) {
		const name = normalizeName(proc);
		if (name.includes("имплант") || name.includes("остеоинтеграц")) return true;
	}
	const name = normalizeName(proc);
	return name.includes("контроль остеоинтеграции") || name.includes("осмотр имплант") || name.includes("рентген-контроль имплант") || name.includes("ревизия имплант");
}

export function isPediatricProphylaxisProcedure(proc: ClinicalProcedureIdentifier): boolean {
	const cat = (proc.category || "").toLowerCase();
	if (cat === "pediatric" || cat === "children") return true;

	const code = normalizeCode(proc);
	if (code.startsWith("A16.07.057") || code.startsWith("A11.07.012") || code.startsWith("A11.07.024")) return true;
	const name = normalizeName(proc);
	return name.includes("фторирование") || name.includes("герметизация фиссур") || name.includes("ремотерапия") || name.includes("детская гигиена");
}

export function isEndodonticCheckProcedure(proc: ClinicalProcedureIdentifier): boolean {
	const cat = (proc.category || "").toLowerCase();
	if (cat === "endodontics" || cat === "radiology") return true;

	const code = normalizeCode(proc);
	if (code.startsWith("A06.07.003") || code.startsWith("A06.07.004") || code.startsWith("A06.07.012")) return true;
	const name = normalizeName(proc);
	return name.includes("контрольный снимок") || name.includes("визиография") || name.includes("рентген") || name.includes("эндо");
}

export function shouldResetRecallTimer(
	recall: { readonly cycleType: string; readonly clinicalTriggerType?: string | undefined },
	visitProcedures: readonly ClinicalProcedureIdentifier[],
): boolean {
	if (!visitProcedures || visitProcedures.length === 0) return false;
	if (recall.cycleType === "standard_prophylaxis" || recall.cycleType === "periodontal_maintenance" || recall.clinicalTriggerType === "hygiene_6m") {
		return visitProcedures.some(isProfessionalHygieneProcedure);
	}
	if (recall.cycleType === "orthodontic_braces" || recall.cycleType === "orthodontic_aligners" || recall.clinicalTriggerType === "ortho_activation_1m") {
		return visitProcedures.some(isOrthodonticAdjustmentProcedure);
	}
	if (recall.cycleType === "implant_monitoring" || recall.clinicalTriggerType === "implant_prosthetic_12m" || recall.clinicalTriggerType === "implant_monitoring_6m") {
		return visitProcedures.some(isImplantMonitoringProcedure);
	}
	if (recall.cycleType === "pediatric_fluoridation" || recall.clinicalTriggerType === "pediatric_3_4m") {
		return visitProcedures.some((p) => isPediatricProphylaxisProcedure(p) || isProfessionalHygieneProcedure(p));
	}
	if (recall.cycleType === "endodontic_check" || recall.clinicalTriggerType === "endodontic_1m") {
		return visitProcedures.some(isEndodonticCheckProcedure);
	}
	return false;
}

// ============================================================================
// 3. РАСЧЕТ КЛИНИЧЕСКИХ ТРИГГЕРОВ ПО СПЕЦИАЛЬНОСТЯМ
// ============================================================================

export function calculateEndodonticRecallTrigger(lastProcedureDate: Date | string, customMonths = 1): ClinicalRecallTriggerInfo {
	const months = customMonths > 0 ? customMonths : 1;
	const nextDueDate = addCalendarMonthsSafe(lastProcedureDate, months);
	return {
		triggerType: "endodontic_1m",
		title: "Контрольный осмотр и визиография после эндодонтии (1 мес.)",
		shortTitle: "Эндодонтия 1 мес.",
		intervalMonths: months,
		nextDueDate,
		formattedDueDate: formatIsoDateOnly(nextDueDate),
		clinicalRationale: "Прицельный рентген-контроль через 1 месяц после пломбирования корневых каналов для оценки репарации костной ткани.",
		mappedCycleType: "endodontic_check",
	};
}

export function calculatePeriodontalRecallTrigger(
	lastProcedureDate: Date | string,
	customMonths = 3,
	clinicTimezone?: string | null | undefined,
): ClinicalRecallTriggerInfo {
	const months = customMonths > 0 ? customMonths : 3;
	const nextDueDate = addCalendarMonthsSafe(lastProcedureDate, months, clinicTimezone);
	return {
		triggerType: "periodontal_3m",
		title: `Поддерживающая пародонтальная терапия (SPT) и контроль карманов (${months} мес.)`,
		shortTitle: `Пародонтология ${months} мес.`,
		intervalMonths: months,
		nextDueDate,
		formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone),
		clinicalRationale: "Хронический пародонтит, глубина карманов >= 4 мм, кровоточивость BOP. Поддерживающая терапия каждые 3–4 месяца.",
		mappedCycleType: "periodontal_maintenance",
	};
}

export function calculateHygieneRecallTrigger(
	lastCleaningDate: Date | string,
	customMonths = 6,
	clinicTimezone?: string | null | undefined,
): ClinicalRecallTriggerInfo {
	const months = customMonths > 0 ? customMonths : 6;
	const nextDueDate = addCalendarMonthsSafe(lastCleaningDate, months, clinicTimezone);
	return {
		triggerType: "hygiene_6m",
		title: "Плановый осмотр и профессиональная гигиена полости рта",
		shortTitle: "Профгигиена 6 мес.",
		intervalMonths: months,
		nextDueDate,
		formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone),
		clinicalRationale: "Снятие зубных отложений (ультразвук и воздушно-абразивная чистка), онкоскрининг слизистой и сохранение гарантийных обязательств через 6 месяцев после последней чистки.",
		mappedCycleType: "standard_prophylaxis",
	};
}

export function calculateImplantMonitoringRecallTrigger(
	lastSurgeryDate: Date | string,
	customMonths = 6,
	clinicTimezone?: string | null | undefined,
): ClinicalRecallTriggerInfo {
	const months = customMonths > 0 ? customMonths : 6;
	const nextDueDate = addCalendarMonthsSafe(lastSurgeryDate, months, clinicTimezone);
	return {
		triggerType: "implant_monitoring_6m",
		title: "Контрольный осмотр и приживление имплантатов",
		shortTitle: "Контроль имплантации 6 мес.",
		intervalMonths: months,
		nextDueDate,
		formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone),
		clinicalRationale: "Рентген-контроль остеоинтеграции имплантатов, стабильности десневой манжетки и состояния абатментов через 6 месяцев после операции.",
		mappedCycleType: "implant_monitoring",
	};
}

export function calculateImplantProstheticRecallTrigger(
	lastProcedureDate: Date | string,
	customMonths = 12,
	clinicTimezone?: string | null | undefined,
): ClinicalRecallTriggerInfo {
	const months = customMonths > 0 ? customMonths : 12;
	const nextDueDate = addCalendarMonthsSafe(lastProcedureDate, months, clinicTimezone);
	return {
		triggerType: "implant_prosthetic_12m",
		title: "Годовой контрольный осмотр после имплантации и протезирования",
		shortTitle: "Импланты/Ортопедия 12 мес.",
		intervalMonths: months,
		nextDueDate,
		formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone),
		clinicalRationale: "Годовой рентген-контроль остеоинтеграции имплантатов по клиническому протоколу СтАР/ITI, ревизия окклюзионного баланса и краевого прилегания ортопедии.",
		mappedCycleType: "implant_monitoring",
	};
}

export const calculateProstheticRecallTrigger = calculateImplantProstheticRecallTrigger;

export function calculateOrthoActivationRecallTrigger(
	lastActivationDate: Date | string,
	customWeeks = 4,
	clinicTimezone?: string | null | undefined,
): ClinicalRecallTriggerInfo {
	const weeks = customWeeks > 0 ? customWeeks : 4;
	const nextDueDate = addWeeksSafe(lastActivationDate, weeks, clinicTimezone);
	return {
		triggerType: "ortho_activation_1m",
		title: "Ортодонтический контроль: плановая активация и замена дуг",
		shortTitle: "Орто-активация 1 мес.",
		intervalMonths: 1,
		intervalWeeks: weeks,
		nextDueDate,
		formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone),
		clinicalRationale: "Плановая смена и активация ортодонтических дуг каждые 4 недели (28 дней) для непрерывного перемещения зубов.",
		mappedCycleType: "orthodontic_braces",
	};
}

export function calculatePediatricRecallTrigger(
	lastVisitDate: Date | string,
	intervalMonths: 3 | 4 = 3,
	clinicTimezone?: string | null | undefined,
): ClinicalRecallTriggerInfo {
	const months = intervalMonths === 4 ? 4 : 3;
	const nextDueDate = addCalendarMonthsSafe(lastVisitDate, months, clinicTimezone);
	return {
		triggerType: "pediatric_3_4m",
		title: `Детский профилактический осмотр и минерализация эмали (${months} мес.)`,
		shortTitle: `Детский осмотр ${months} мес.`,
		intervalMonths: months,
		nextDueDate,
		formattedDueDate: formatIsoDateOnly(nextDueDate, clinicTimezone),
		clinicalRationale: "Высокая скорость деминерализации незрелой эмали временных и сменных зубов у детей требует контрольного осмотра гигиены, фторирования и герметизации фиссур каждые 3–4 месяца.",
		mappedCycleType: "pediatric_fluoridation",
	};
}

export function evaluateClinicalRecallTrigger(clinicalData: {
	readonly lastVisitDate?: (Date | string) | undefined;
	readonly isChildUnder14?: boolean | undefined;
	readonly hasBraces?: boolean | undefined;
	readonly hasOrthodonticAppliance?: boolean | undefined;
	readonly hasImplants?: boolean | undefined;
	readonly hasCrownsOrVeneers?: boolean | undefined;
	readonly hasProsthetics?: boolean | undefined;
	readonly maxPocketDepthMm?: number | undefined;
	readonly hasBleedingOnProbing?: boolean | undefined;
	readonly customIntervalMonths?: number | undefined;
}): ClinicalRecallTriggerInfo {
	const lastDate = clinicalData.lastVisitDate ?? new Date();
	if (clinicalData.isChildUnder14) {
		const interval = clinicalData.customIntervalMonths === 4 ? 4 : 3;
		return calculatePediatricRecallTrigger(lastDate, interval);
	}
	if (clinicalData.hasBraces || clinicalData.hasOrthodonticAppliance) {
		return calculateOrthoActivationRecallTrigger(lastDate, 4);
	}
	if (clinicalData.hasImplants || clinicalData.hasCrownsOrVeneers || clinicalData.hasProsthetics) {
		return calculateImplantProstheticRecallTrigger(lastDate, clinicalData.customIntervalMonths ?? 12);
	}
	return calculateHygieneRecallTrigger(lastDate, clinicalData.customIntervalMonths ?? 6);
}

// ============================================================================
// 4. МНОГОКАНАЛЬНАЯ ОЦЕНКА И ОПРЕДЕЛЕНИЕ ТРИГГЕРОВ КАНДИДАТОВ
// ============================================================================

export function evaluateMultiRecallChannels(clinicalData: PatientClinicalStatusInput): MultiRecallEvaluationResult {
	const tz = clinicalData.clinicTimezone;
	const lastDate = clinicalData.lastVisitDate ?? new Date();
	const triggers: (ReturnType<typeof calculateHygieneRecallTrigger> & { channelId: ClinicalRecallChannelId })[] = [];
	const activeChannels: ClinicalRecallChannelId[] = [];

	const isPeriodontal = (clinicalData.maxPocketDepthMm !== undefined && clinicalData.maxPocketDepthMm >= 4) || clinicalData.hasBleedingOnProbing === true;
	const cleaningDate = clinicalData.lastCleaningDate ?? lastDate;

	const hygieneTrigger: ClinicalRecallTriggerInfo & { channelId: ClinicalRecallChannelId } = isPeriodontal
		? { ...calculatePeriodontalRecallTrigger(cleaningDate, clinicalData.customHygieneMonths ?? 3, tz), channelId: "hygiene_periodontal" }
		: { ...calculateHygieneRecallTrigger(cleaningDate, clinicalData.customHygieneMonths ?? 6, tz), channelId: "hygiene_periodontal" };
	triggers.push(hygieneTrigger);
	activeChannels.push("hygiene_periodontal");

	const hasImplants = clinicalData.hasImplants || (clinicalData.implantsCount !== undefined && clinicalData.implantsCount > 0) || clinicalData.implantSurgeryDate !== undefined;
	let implantTrigger: (ClinicalRecallTriggerInfo & { channelId: ClinicalRecallChannelId }) | undefined;
	if (hasImplants || clinicalData.hasCrownsOrVeneers || clinicalData.hasProsthetics) {
		implantTrigger = {
			...calculateImplantProstheticRecallTrigger(clinicalData.implantSurgeryDate ?? lastDate, clinicalData.customImplantMonths ?? (hasImplants ? 6 : 12), tz),
			channelId: "implant_monitoring",
		};
		triggers.push(implantTrigger);
		activeChannels.push("implant_monitoring");
	}

	const hasOrtho = clinicalData.hasBraces || clinicalData.hasAligners || clinicalData.hasOrthodonticAppliance;
	let orthoTrigger: (ClinicalRecallTriggerInfo & { channelId: ClinicalRecallChannelId }) | undefined;
	if (hasOrtho) {
		orthoTrigger = {
			...calculateOrthoActivationRecallTrigger(clinicalData.lastOrthoAdjustmentDate ?? lastDate, clinicalData.customOrthoWeeks ?? (clinicalData.hasAligners ? 6 : 4), tz),
			channelId: "orthodontic_activation",
		};
		triggers.push(orthoTrigger);
		activeChannels.push("orthodontic_activation");
	}

	const isChild = clinicalData.isChildUnder14 === true || (clinicalData.age !== undefined && clinicalData.age < 14);
	let pediatricTrigger: (ClinicalRecallTriggerInfo & { channelId: ClinicalRecallChannelId }) | undefined;
	if (isChild) {
		const pediatricInterval: 3 | 4 = clinicalData.customPediatricMonths === 4 ? 4 : 3;
		pediatricTrigger = {
			...calculatePediatricRecallTrigger(clinicalData.lastPediatricVisitDate ?? lastDate, pediatricInterval, tz),
			channelId: "pediatric_prophylaxis",
		};
		triggers.push(pediatricTrigger);
		activeChannels.push("pediatric_prophylaxis");
	}

	let primaryTrigger: ClinicalRecallTriggerInfo = hygieneTrigger;
	if (isChild && pediatricTrigger) {
		primaryTrigger = pediatricTrigger;
	} else if (hasOrtho && orthoTrigger) {
		primaryTrigger = orthoTrigger;
	} else if (hasImplants && implantTrigger) {
		primaryTrigger = implantTrigger;
	}

	return { triggers, activeChannels, hasMultipleRecalls: triggers.length > 1, primaryTrigger };
}

export function resolveCandidateTriggerType(candidate: PatientRecallRecord): ClinicalRecallTriggerType {
	if (candidate.clinicalTriggerType) return candidate.clinicalTriggerType;
	const plan = (candidate.treatmentPlanTitle ?? "").toLowerCase();
	const procs = (candidate.lastProcedures ?? []).join(" ").toLowerCase();
	const notes = (candidate.clinicalNotes ?? "").toLowerCase();
	const combined = `${plan} ${procs} ${notes}`;

	if (candidate.isChildUnder14 || (candidate.age !== undefined && candidate.age < 14) || combined.includes("детск") || combined.includes("молочн")) {
		return "pediatric_3_4m";
	}
	if (candidate.hasBraces || candidate.cycleType === "orthodontic_braces" || candidate.cycleType === "orthodontic_aligners" || combined.includes("брекет") || combined.includes("элайнер") || combined.includes("дуг")) {
		return "ortho_activation_1m";
	}
	if ((candidate.implantsCount && candidate.implantsCount > 0) || candidate.cycleType === "implant_monitoring" || candidate.cycleType === "prosthetic_check" || combined.includes("имплант") || combined.includes("коронк") || combined.includes("протез")) {
		return "implant_prosthetic_12m";
	}
	if (candidate.cycleType === "endodontic_check" || combined.includes("эндо") || combined.includes("пульпит") || combined.includes("периодонтит") || combined.includes("канал")) {
		return "endodontic_1m";
	}
	if (candidate.cycleType === "periodontal_maintenance" || combined.includes("пародонт") || combined.includes("вектор") || combined.includes("гингив") || (candidate.periodontalPocketMaxMm !== undefined && candidate.periodontalPocketMaxMm >= 4)) {
		return "periodontal_3m";
	}
	return "hygiene_6m";
}
