/**
 * treatmentEstimatorStagesAndConflicts.ts — Клинические этапы, СтАР-гарантии, экспорт в кассу 54-ФЗ, конфликты зубов-призраков и коллизии.
 * Мандат 8e: Автономия врача — мягкие предупреждения без блокировок. Совместные назначения пломбы и коронки разрешены.
 * Мандат 8b: Строго <= 500 строк (Sweet spot 300–400 строк).
 */

import {
	type Kopecks,
	kopecksAdd,
	kopecksToRubles,
	parseKopecks,
	percentageOfKopecks,
	rublesToKopecks,
	toExactKopecks,
} from "@dental/shared";
import { basisPointsFromPercent } from "../treatment-plans/planInsuranceCoverage";
import { PLAN_SERVICE_RULES, type PlanPriceCatalogItem } from "../treatment-plans/planPricing";
import type { TreatmentPlanItem, TreatmentPlanStageKind } from "../treatment-plans/types";
import { type EstimatorRule, type EstimatorSuggestionKey, isDeciduousFdiToothNumber } from "./treatmentEstimatorRules";
import { type EstimatorToothInput, type PlanItem, planItemFromRule } from "./treatmentEstimatorCatalogMatching";
import { type EstimatorContract, estimatorRowMoney, safeKopecks } from "./treatmentEstimatorMoney";
import { getWarrantyPreset, type WarrantyCategory } from "../warranty/warrantyPresets";
import { calculateWarrantyTerms } from "../warranty/warrantyCalculation";

export type TreatmentStageId =
	| "stage_1_therapy"
	| "stage_2_endo"
	| "stage_3_surgery"
	| "stage_4_orthopedics"
	| "stage_5_hygiene";

export interface TreatmentStageSummary {
	readonly stageId: TreatmentStageId;
	readonly titleRu: string;
	readonly descriptionRu: string;
	readonly phase: number;
	readonly items: readonly PlanItem[];
	readonly grossKopecks: Kopecks;
	readonly discountKopecks: Kopecks;
	readonly payableKopecks: Kopecks;
	readonly dmsCoveredKopecks: Kopecks;
	readonly grossRub: number;
	readonly payableRub: number;
	readonly incompleteRowsCount: number;
}

export function resolveStageIdForItem(item: PlanItem): TreatmentStageId {
	const name = (item.name || "").toLowerCase();
	const cat = (item.category || "").toLowerCase();

	if (name.includes("гигиен") || name.includes("чистк") || name.includes("airflow") || cat === "hygiene") {
		return "stage_5_hygiene";
	}
	if (
		name.includes("коронк") || name.includes("протез") || name.includes("e.max") ||
		name.includes("циркон") || name.includes("вкладк") || name.includes("винир") ||
		name.includes("абатмент") || cat === "prosthetics" || item.suggestion === "crown" || item.phase === 3
	) {
		return "stage_4_orthopedics";
	}
	if (
		name.includes("имплант") || name.includes("шаблон") || name.includes("удален") ||
		name.includes("синус") || name.includes("хирург") || cat === "surgery" ||
		item.suggestion === "implant" || item.suggestion === "implantGuide" || item.phase === 2
	) {
		return "stage_3_surgery";
	}
	if (
		name.includes("пульпит") || name.includes("периодонтит") || name.includes("канал") ||
		name.includes("обтурац") || name.includes("эндодонт") || item.suggestion === "pulpitis" || item.suggestion === "periodontitis"
	) {
		return "stage_2_endo";
	}
	return "stage_1_therapy";
}

export const STAGE_DEFINITIONS: Record<TreatmentStageId, { titleRu: string; descriptionRu: string; phase: number }> = {
	stage_1_therapy: {
		titleRu: "Этап I: Терапевтическая санация (кариес, реставрации)",
		descriptionRu: "Лечение кариозных поражений, эстетическая реставрация композитами светового отверждения",
		phase: 1,
	},
	stage_2_endo: {
		titleRu: "Этап II: Эндодонтическое лечение (каналы)",
		descriptionRu: "Инструментальная и антисептическая обработка каналов, 3D-обтурация гуттаперчей",
		phase: 1,
	},
	stage_3_surgery: {
		titleRu: "Этап III: Хирургический этап (имплантация и костная пластика)",
		descriptionRu: "Атравматичное удаление, установка дентальных имплантатов по навигационному шаблону",
		phase: 2,
	},
	stage_4_orthopedics: {
		titleRu: "Этап IV: Ортопедическая реабилитация (протезирование)",
		descriptionRu: "Восстановление анатомии и функции коронками из диоксида циркония и стеклокерамики",
		phase: 3,
	},
	stage_5_hygiene: {
		titleRu: "Этап V: Профессиональная гигиена и пародонтология",
		descriptionRu: "Снятие над- и поддесневых зубных отложений ультразвуком и воздушно-абразивной чисткой, реминерализация",
		phase: 1,
	},
};

const TREATMENT_STAGE_IDS: readonly TreatmentStageId[] = [
	"stage_1_therapy",
	"stage_2_endo",
	"stage_3_surgery",
	"stage_4_orthopedics",
	"stage_5_hygiene",
];

export function estimatorStagesBreakdown(
	items: readonly PlanItem[],
	contract: EstimatorContract,
): readonly TreatmentStageSummary[] {
	const stageMap = new Map<TreatmentStageId, PlanItem[]>();
	for (const id of TREATMENT_STAGE_IDS) {
		stageMap.set(id, []);
	}
	for (const it of items) {
		const stageId = resolveStageIdForItem(it);
		const list = stageMap.get(stageId) ?? [];
		list.push(it);
		stageMap.set(stageId, list);
	}

	return TREATMENT_STAGE_IDS.map((stageId) => {
		const def = STAGE_DEFINITIONS[stageId];
		const stageItems = stageMap.get(stageId) ?? [];
		let grossKopecks: Kopecks = toExactKopecks(0);
		let discountKopecks: Kopecks = toExactKopecks(0);
		let payableKopecks: Kopecks = toExactKopecks(0);
		let incompleteRowsCount = 0;

		for (const it of stageItems) {
			const m = estimatorRowMoney(it, contract);
			if (!m.known) {
				incompleteRowsCount += 1;
				continue;
			}
			grossKopecks = kopecksAdd(grossKopecks, m.lineKopecks);
			discountKopecks = kopecksAdd(discountKopecks, safeKopecks(it.discount) ?? toExactKopecks(0));
			payableKopecks = kopecksAdd(payableKopecks, m.payableKopecks);
		}

		return {
			stageId,
			titleRu: def.titleRu,
			descriptionRu: def.descriptionRu,
			phase: def.phase,
			items: stageItems,
			grossKopecks,
			discountKopecks,
			payableKopecks,
			dmsCoveredKopecks: toExactKopecks(Math.max(0, grossKopecks - payableKopecks)),
			grossRub: kopecksToRubles(grossKopecks),
			payableRub: kopecksToRubles(payableKopecks),
			incompleteRowsCount,
		};
	});
}

export interface TreatmentWarrantyInfo {
	readonly warrantyMonths: number;
	readonly serviceLifeMonths: number;
	readonly categoryRu: string;
	readonly termsDescription: string;
	readonly isManufacturerLifetimeWarranty?: boolean;
}

export function calculateTreatmentWarranty(item: PlanItem): TreatmentWarrantyInfo {
	const name = (item.name || "").toLowerCase();
	const cat = (item.category || "").toLowerCase();
	let category: WarrantyCategory = "composite_restoration";
	if (name.includes("имплант") || item.suggestion === "implant") {
		category = "implant_fixture";
	} else if (
		name.includes("коронк") || name.includes("протез") || name.includes("e.max") ||
		name.includes("циркон") || name.includes("винир") || cat === "prosthetics" || item.suggestion === "crown"
	) {
		category = "ceramic_crown_veneer";
	} else if (
		name.includes("пульпит") || name.includes("периодонтит") || name.includes("канал") ||
		item.suggestion === "pulpitis" || item.suggestion === "periodontitis"
	) {
		category = "endodontic_treatment";
	}

	const preset = getWarrantyPreset(category);
	const terms = calculateWarrantyTerms({ category });
	return {
		warrantyMonths: terms.adjustedWarrantyMonths,
		serviceLifeMonths: terms.adjustedServiceLifeMonths,
		categoryRu: preset.title,
		termsDescription: `Гарантия ${terms.adjustedWarrantyMonths} мес., срок службы ${terms.adjustedServiceLifeMonths} мес. в соответствии с регламентом СтАР.`,
		...(category === "implant_fixture" ? { isManufacturerLifetimeWarranty: true } : {}),
	};
}

export interface CashierExportPayload {
	readonly patientId: string;
	readonly patientName: string;
	readonly items: readonly TreatmentPlanItem[];
	readonly totalRub: number;
	readonly totalKopecks: Kopecks;
	readonly discountPercent: number;
	readonly createdAtIso: string;
}

export type Cashier54FzExportPayload = CashierExportPayload;

export function exportEstimatorToCashier(
	items: readonly PlanItem[],
	patientId: string,
	patientName: string,
	discountPercent = 0,
): CashierExportPayload {
	const validItems = items.filter((it) => it.price !== null && it.price > 0);
	const mapped: TreatmentPlanItem[] = validItems.map((it, idx) => {
		const unitPrice = it.price ?? 0;
		const qty = it.quantity || 1;
		const gross = unitPrice * qty;
		const grossKopecks = rublesToKopecks(gross);
		const bp = discountPercent > 0 ? basisPointsFromPercent(discountPercent) : null;
		const calculatedDiscountKopecks = bp !== null ? percentageOfKopecks(grossKopecks, bp) : 0;
		const disc = it.discount || (calculatedDiscountKopecks > 0 ? kopecksToRubles(calculatedDiscountKopecks) : 0);
		const netPrice = Math.max(0, gross - disc);
		const stageId = resolveStageIdForItem(it);
		const isSurg = stageId === "stage_3_surgery";
		const isOrtho = stageId === "stage_4_orthopedics";

		const stageKind: TreatmentPlanStageKind = isSurg ? "stage_2_surgery" : isOrtho ? "stage_3_orthopedics" : "stage_1_therapy";
		const category = it.category || (isSurg ? "Хирургия" : isOrtho ? "Ортопедия" : "Терапия");
		const code804n = it.category === "surgery" ? "A16.07.054.001" : it.category === "prosthetics" ? "A16.07.004.001" : "A16.07.002.010";

		return {
			id: it.id || `est-item-${idx + 1}`,
			name: it.name,
			category,
			priceRub: netPrice,
			unitPriceRub: unitPrice,
			discountRub: disc,
			quantity: qty,
			phase: it.phase,
			code804n,
			...(it.toothNumber !== undefined ? { toothNumber: it.toothNumber } : {}),
			stageKind,
			...(it.priceId ? { priceId: it.priceId } : {}),
			...(it.isAuto !== undefined ? { isAuto: it.isAuto } : {}),
		};
	});

	const totalRub = mapped.reduce((acc, i) => acc + i.priceRub, 0);
	return {
		patientId,
		patientName,
		items: mapped,
		totalRub,
		totalKopecks: parseKopecks(totalRub),
		discountPercent,
		createdAtIso: new Date().toISOString(),
	};
}

export const exportEstimatorToCashier54Fz = exportEstimatorToCashier;

export function isToothMissingOrExtracted(state?: string | null): boolean {
	if (!state) return false;
	const s = state.trim().toLowerCase();
	return s === "missing" || s === "extracted" || s === "удален" || s === "удалён" || s === "отсутствует";
}

export interface GhostToothConflict {
	readonly toothNumber: number;
	readonly toothState: string;
	readonly itemName: string;
	readonly itemSuggestion?: EstimatorSuggestionKey | undefined;
	readonly warningBadgeText: string;
	readonly message: string;
	readonly replacementKind: "implant" | "bridge_or_prosthesis";
}

export function getGhostToothConflict(
	item: PlanItem,
	teeth: readonly EstimatorToothInput[],
): GhostToothConflict | null {
	if (item.toothNumber === undefined) return null;
	const tooth = teeth.find((t) => t.toothNumber === item.toothNumber);
	if (!tooth || !isToothMissingOrExtracted(tooth.state)) return null;

	if (item.suggestion === "implant" || item.suggestion === "implantGuide") return null;
	const name = (item.name || "").toLowerCase();
	if (name.includes("имплант") || name.includes("шаблон") || name.includes("синус") || name.includes("протез съемн") || name.includes("бюгель") || name.includes("мостовидн")) {
		return null;
	}

	let treatmentKind = "терапии";
	if (item.suggestion === "crown" || name.includes("коронк") || name.includes("вкладк")) {
		treatmentKind = "коронки";
	} else if (item.suggestion === "caries" || name.includes("кариес") || name.includes("пломб")) {
		treatmentKind = "пломбы";
	} else if (item.suggestion === "pulpitis" || item.suggestion === "periodontitis" || name.includes("пульпит") || name.includes("канал") || name.includes("эндодонт")) {
		treatmentKind = "эндодонтии";
	}

	return {
		toothNumber: item.toothNumber,
		toothState: tooth.state,
		itemName: item.name,
		itemSuggestion: item.suggestion,
		warningBadgeText: `Зуб ${item.toothNumber} удален на формуле! Требуется корректировка плана (имплантация/мостовидный протез вместо ${treatmentKind})`,
		message: `На зуб #${item.toothNumber} назначена услуга «${item.name}», однако в зубной формуле этот зуб отмечен как удаленный (${tooth.state}). Требуется корректировка плана (имплантация/мостовидный протез вместо ${treatmentKind}), либо восстановление статуса зуба на формуле (врачебная автономия).`,
		replacementKind: "implant",
	};
}

export function detectGhostTeethConflicts(
	items: readonly PlanItem[],
	teeth: readonly EstimatorToothInput[],
): readonly GhostToothConflict[] {
	const conflicts: GhostToothConflict[] = [];
	for (const item of items) {
		const conflict = getGhostToothConflict(item, teeth);
		if (conflict) conflicts.push(conflict);
	}
	return conflicts;
}

export type { PlanPriceCatalogItem };

export function convertGhostItemToImplant(
	item: PlanItem,
	catalog: readonly PlanPriceCatalogItem[],
): PlanItem {
	if (item.toothNumber === undefined) return item;
	if (isDeciduousFdiToothNumber(item.toothNumber)) {
		const { suggestion: _removed, ...rest } = item;
		return { ...rest, name: `Удаление корня молочного зуба ${item.toothNumber}`, phase: 2 };
	}
	const implantRule: EstimatorRule = {
		key: "implant",
		phase: 2,
		match: PLAN_SERVICE_RULES.Planned_Implant ?? {
			category: "surgery",
			keywords: ["имплант"],
			humanName: "установка имплантата",
		},
	};
	return planItemFromRule(implantRule, { toothNumber: item.toothNumber, state: "Planned_Implant" }, catalog);
}

export interface PlanItemCollision {
	readonly toothNumber: number;
	readonly items: readonly PlanItem[];
	readonly type: "preservation_vs_replacement" | "duplicate_treatment";
	readonly messageRu: string;
}

export function detectPlanItemCollisions(
	items: readonly PlanItem[],
): readonly PlanItemCollision[] {
	const itemsByTooth = new Map<number, PlanItem[]>();
	for (const item of items) {
		if (item.toothNumber === undefined) continue;
		const list = itemsByTooth.get(item.toothNumber) ?? [];
		list.push(item);
		itemsByTooth.set(item.toothNumber, list);
	}

	const collisions: PlanItemCollision[] = [];
	for (const [toothNumber, toothItems] of itemsByTooth.entries()) {
		if (toothItems.length <= 1) continue;

		const hasPreservation = toothItems.some(
			(i) =>
				i.suggestion === "caries" || i.suggestion === "pulpitis" || i.suggestion === "periodontitis" ||
				i.suggestion === "crown" || (i.name || "").toLowerCase().includes("пломб") ||
				(i.name || "").toLowerCase().includes("вкладк") || (i.name || "").toLowerCase().includes("коронк"),
		);

		const hasReplacementOrExtraction = toothItems.some(
			(i) =>
				i.suggestion === "implant" || i.suggestion === "implantGuide" ||
				(i.name || "").toLowerCase().includes("имплант") || (i.name || "").toLowerCase().includes("удален") ||
				(i.name || "").toLowerCase().includes("съемн") || (i.name || "").toLowerCase().includes("протез"),
		);

		if (hasPreservation && hasReplacementOrExtraction) {
			collisions.push({
				toothNumber,
				items: toothItems,
				type: "preservation_vs_replacement",
				messageRu: `Зуб ${toothNumber}: коллизия альтернативных планов (сохранение или удаление с имплантацией). Проверьте сценарий лечения, чтобы не задвоить смету.`,
			});
		} else {
			const keys = toothItems.map((i) => i.suggestion ?? i.priceId ?? i.name);
			const hasDupes = keys.some((k, idx) => keys.indexOf(k) !== idx);
			if (hasDupes) {
				collisions.push({
					toothNumber,
					items: toothItems,
					type: "duplicate_treatment",
					messageRu: `Зуб ${toothNumber}: задвоение одинаковых услуг в смете.`,
				});
			}
		}
	}

	return collisions;
}

export function resolvePlanItemCollision(
	items: readonly PlanItem[],
	toothNumber: number,
	keepItemIndexOrId: number | string,
): PlanItem[] {
	return items.filter((item, idx) => {
		if (item.toothNumber !== toothNumber) return true;
		return typeof keepItemIndexOrId === "number" ? idx === keepItemIndexOrId : item.id === keepItemIndexOrId;
	});
}
