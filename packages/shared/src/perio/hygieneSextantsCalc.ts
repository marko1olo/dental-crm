/**
 * packages/shared/src/perio/hygieneSextantsCalc.ts
 *
 * Sextant-level hygiene calculations and healthy assessment factory.
 * Mandate 8b: File <= 120 lines.
 */

import type { SepaToothValue } from "../emr/periodontogram.js";
import {
	HYGIENE_INDEX_TEETH_CONFIG,
	WHO_HYGIENE_SEXTANTS,
	type HygieneIndexToothNumber,
	type HygieneSextantAssessment,
	type HygieneSextantKey,
	type HygieneToothAssessment,
} from "./hygieneConfig.js";
import {
	deriveHygieneFromPerioTeeth,
	deriveHygieneFromSepaTeeth,
	formatSextantHygieneSummary,
} from "./hygieneDerive.js";
import { calculateKpiScore, type KpiResult } from "./hygieneKpi.js";
import { calculateOhiSScore, type OhiSResult } from "./hygieneOhis.js";
import { calculatePmaScore, type PmaResult } from "./hygienePma.js";
import type { PerioToothRecord } from "./types.js";

export interface SextantHygieneCalculationResult {
	readonly sextants: Record<HygieneSextantKey, HygieneSextantAssessment>;
	readonly ohiS: OhiSResult;
	readonly pma: PmaResult;
	readonly kpi: KpiResult;
	readonly assessedSextantsCount: number;
	readonly clinicalProtocolSummaryRu: string;
	readonly summaryText043?: string;
}

export function calculateSextantHygieneIndices(
	assessments: Record<number, HygieneToothAssessment> | readonly HygieneToothAssessment[],
): SextantHygieneCalculationResult {
	const teethMap = new Map<number, HygieneToothAssessment>();
	if (Array.isArray(assessments)) {
		for (const a of assessments) teethMap.set(a.toothNumber, a);
	} else {
		for (const [num, a] of Object.entries(assessments)) teethMap.set(Number(num), a);
	}

	const sextantsByKey = new Map<HygieneSextantKey, HygieneSextantAssessment>();
	let assessedCount = 0;

	for (const def of WHO_HYGIENE_SEXTANTS) {
		const a = teethMap.get(def.indexToothNumber);
		const hasDebris = Boolean(a && typeof a.debrisScore === "number" && Number.isFinite(a.debrisScore));
		const hasCalculus = Boolean(a && typeof a.calculusScore === "number" && Number.isFinite(a.calculusScore));
		const hasPma = Boolean(a && typeof a.pmaScore === "number" && Number.isFinite(a.pmaScore));
		const hasKpi = Boolean(a && typeof a.kpiScore === "number" && Number.isFinite(a.kpiScore));
		const hasAnyScore = Boolean(a && !a.isMissing && (hasDebris || hasCalculus || hasPma || hasKpi));

		if (!hasAnyScore || !a) {
			sextantsByKey.set(def.sextant, {
				sextant: def.sextant, indexToothNumber: def.indexToothNumber,
				debrisScore: null, calculusScore: null, totalOhiScore: null,
				pmaScore: null, pmaPercent: null, kpiScore: null, isHealthy: false,
				summaryText: `${def.sextant} (зуб ${def.indexToothNumber}): не измерено`,
			});
			continue;
		}

		const debris = hasDebris && typeof a.debrisScore === "number" ? Math.max(0, Math.min(3, a.debrisScore)) : 0;
		const calculus = hasCalculus && typeof a.calculusScore === "number" ? Math.max(0, Math.min(3, a.calculusScore)) : 0;
		const pma = hasPma && typeof a.pmaScore === "number" ? Math.max(0, Math.min(3, a.pmaScore)) : 0;
		const kpi = hasKpi && typeof a.kpiScore === "number" ? Math.max(0, Math.min(4, a.kpiScore)) : 0;

		const totalOhi = debris + calculus;
		const pmaPercent = Math.round((pma / 3) * 1000) / 10;
		const isHealthy = totalOhi === 0 && pma === 0 && kpi === 0;
		assessedCount++;

		sextantsByKey.set(def.sextant, {
			sextant: def.sextant, indexToothNumber: def.indexToothNumber,
			debrisScore: debris, calculusScore: calculus, totalOhiScore: totalOhi,
			pmaScore: pma, pmaPercent, kpiScore: kpi, isHealthy,
			summaryText: `${def.sextant} (зуб ${def.indexToothNumber}): OHI ${totalOhi} (налёт ${debris}, камень ${calculus}) | PMA ${pmaPercent}% | КПИ ${kpi}`,
		});
	}

	const fallbackAssessment = (
		sextant: HygieneSextantKey,
		indexToothNumber: HygieneIndexToothNumber,
	): HygieneSextantAssessment => ({
		sextant,
		indexToothNumber,
		debrisScore: null,
		calculusScore: null,
		totalOhiScore: null,
		pmaScore: null,
		pmaPercent: null,
		kpiScore: null,
		isHealthy: false,
		summaryText: `${sextant} (зуб ${indexToothNumber}): не измерено`,
	});

	const sextantsMap: Record<HygieneSextantKey, HygieneSextantAssessment> = {
		S1: sextantsByKey.get("S1") ?? fallbackAssessment("S1", 16),
		S2: sextantsByKey.get("S2") ?? fallbackAssessment("S2", 11),
		S3: sextantsByKey.get("S3") ?? fallbackAssessment("S3", 26),
		S4: sextantsByKey.get("S4") ?? fallbackAssessment("S4", 36),
		S5: sextantsByKey.get("S5") ?? fallbackAssessment("S5", 31),
		S6: sextantsByKey.get("S6") ?? fallbackAssessment("S6", 46),
	};

	const ohiS = calculateOhiSScore(assessments);
	const pma = calculatePmaScore(assessments);
	const kpi = calculateKpiScore(assessments);

	const summaryLines = [
		`ЭКСПРЕСС-СКРИНИНГ ГИГИЕНЫ ПО 6 СЕКСТАНТАМ ВОЗ (зубы 16, 11, 26, 36, 31, 46):`,
		formatSextantHygieneSummary({ sextants: sextantsMap }),
		`• Интегральный OHI-S: ${ohiS.ratingText}`,
		`• Интегральный PMA: ${pma.ratingText}`,
		`• Комплексный индекс Леуса (КПИ): ${kpi.ratingText}`,
	];

	const summary = summaryLines.join("\n");
	return {
		sextants: sextantsMap,
		ohiS,
		pma,
		kpi,
		assessedSextantsCount: assessedCount,
		clinicalProtocolSummaryRu: summary,
		summaryText043: summary,
	};
}

export function deriveSextantHygieneFromPerioTeeth(teeth: readonly PerioToothRecord[]): SextantHygieneCalculationResult {
	return calculateSextantHygieneIndices(deriveHygieneFromPerioTeeth(teeth));
}

export function deriveSextantHygieneFromSepaTeeth(teeth: readonly SepaToothValue[]): SextantHygieneCalculationResult {
	return calculateSextantHygieneIndices(deriveHygieneFromSepaTeeth(teeth));
}

export function createHealthyHygieneAssessment(): Record<number, HygieneToothAssessment> {
	const result: Record<number, HygieneToothAssessment> = {};
	for (const cfg of HYGIENE_INDEX_TEETH_CONFIG) {
		result[cfg.toothNumber] = { toothNumber: cfg.toothNumber, debrisScore: 0, calculusScore: 0, pmaScore: 0, kpiScore: 0 };
	}
	return result;
}
