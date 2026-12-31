/**
 * Periodontogram Clinical Indices Calculator (ADR 0013)
 * Calculates SEPA indices (BOP %, Plaque %, CAL Mean, Deep Pockets),
 * Green-Vermillion OHI-S, Schiller-Pisarev PMA, and PSR sextant screening.
 */

import {
	calculateIndexPercentTenths,
	calculateOhiSScore,
	calculatePmaScore,
	type HygieneToothAssessment,
} from "@dental/shared";

export interface ToothRow {
	id: string;
	snapshotId: string;
	toothNumber: number;
	isPresent: boolean;
	isImplant: boolean;
	mobility: number | null;
	prognosis: string | null;
	furcationBuccal: string | null;
	furcationLingual: string | null;
	keratinizedGingivaMm: number | null;
}

export interface SiteRow {
	id: string;
	snapshotId: string;
	toothId: string | null;
	toothNumber: number;
	siteCode: string;
	probingDepthMm: number | null;
	gingivalMarginMm: number | null;
	bleedingOnProbing: boolean;
	plaque: boolean;
	suppuration: boolean;
	calculus: boolean;
}

export interface ComputedPeriodontogramIndices {
	bop_pct: number;
	pi_pct: number;
	cal_mean_mm: number;
	probed_cal_mean_mm: number;
	actual_probed_sites_count: number;
	deep_pockets_count: number;
	ohi_s: number | null;
	pma: number | null;
	psr: number;
	total_teeth_examined: number;
	total_sites_probed: number;
	psrData?: Record<string, unknown> | undefined;
	[key: string]: unknown;
}

export type PeriodontogramSnapshotIndices = Partial<ComputedPeriodontogramIndices> & {
	psrData?: Record<string, unknown> | undefined;
	[key: string]: unknown;
};

export const GREEN_VERMILLION_INDEX_TEETH = [16, 11, 26, 36, 31, 46] as const;

export const PSR_SEXTANTS = [
	[17, 16, 15, 14],
	[13, 12, 11, 21, 22, 23],
	[24, 25, 26, 27],
	[37, 36, 35, 34],
	[33, 32, 31, 41, 42, 43],
	[44, 45, 46, 47],
] as const;

export function computeSnapshotIndices(
	teeth: readonly ToothRow[],
	sites: readonly SiteRow[],
): ComputedPeriodontogramIndices {
	const presentTeeth = teeth.filter((t) => t.isPresent);
	const presentTeethNumbers = new Set(presentTeeth.map((t) => t.toothNumber));
	const denominator = presentTeeth.length * 6; // SEPA standard: 6 sites * present teeth

	const presentSites = sites.filter((s) =>
		presentTeethNumbers.has(s.toothNumber),
	);

	if (denominator === 0) {
		return {
			bop_pct: 0,
			pi_pct: 0,
			cal_mean_mm: 0,
			probed_cal_mean_mm: 0,
			actual_probed_sites_count: 0,
			deep_pockets_count: 0,
			ohi_s: null,
			pma: null,
			psr: 0,
			total_teeth_examined: 0,
			total_sites_probed: 0,
		};
	}

	let bopCount = 0;
	let plaqueCount = 0;
	let calSum = 0;
	let totalProbed = 0;

	// Map sites by toothNumber
	const sitesByTooth = new Map<number, SiteRow[]>();
	for (const s of presentSites) {
		const list = sitesByTooth.get(s.toothNumber) ?? [];
		list.push(s);
		sitesByTooth.set(s.toothNumber, list);

		if (s.bleedingOnProbing) bopCount++;
		if (s.plaque) plaqueCount++;
		if (s.probingDepthMm !== null && Number.isFinite(s.probingDepthMm)) {
			totalProbed++;
			const gm = s.gingivalMarginMm ?? 0;
			calSum += Math.max(0, s.probingDepthMm + gm);
		}
	}

	// Клинический расчет CAL, BOP % и PI % (ADR 0013 / Mandate 8e):
	// Нормализация знаменателя по фактически зондированным сайтам (actualProbedSitesCount),
	// исключая занижение тяжести локализованного пародонтита и маскировку воспаления делением на неисследованные зубы
	const actualProbedSitesCount = totalProbed > 0 ? totalProbed : Math.max(bopCount, plaqueCount);
	const effectiveDenominator = actualProbedSitesCount > 0 ? actualProbedSitesCount : denominator;

	const bop_pct = effectiveDenominator > 0 ? calculateIndexPercentTenths(bopCount, effectiveDenominator) : 0;
	const pi_pct = effectiveDenominator > 0 ? calculateIndexPercentTenths(plaqueCount, effectiveDenominator) : 0;

	const probed_cal_mean_mm = actualProbedSitesCount > 0
		? Math.round((calSum * 100) / actualProbedSitesCount) / 100
		: 0;
	const cal_mean_mm = probed_cal_mean_mm;

	// Deep pockets count: distinct teeth with at least one pocket >= 5 mm
	let deepPocketsCount = 0;
	for (const t of presentTeeth) {
		const tSites = sitesByTooth.get(t.toothNumber) ?? [];
		const hasDeep = tSites.some(
			(s) => s.probingDepthMm !== null && s.probingDepthMm >= 5,
		);
		if (hasDeep) deepPocketsCount++;
	}

	// OHI-S & PMA calculation via canonical @dental/shared standard (Green-Vermillion & Parma)
	const hygieneAssessments: HygieneToothAssessment[] = [];

	for (const toothNum of GREEN_VERMILLION_INDEX_TEETH) {
		if (!presentTeethNumbers.has(toothNum)) continue;
		const tSites = sitesByTooth.get(toothNum) ?? [];
		let toothPlaque = 0;
		let toothCalculus = 0;
		let maxPd = 0;
		let hasBop = false;

		for (const s of tSites) {
			if (s.plaque) toothPlaque++;
			if (s.calculus) toothCalculus++;
			if (s.bleedingOnProbing) hasBop = true;
			if (s.probingDepthMm !== null && s.probingDepthMm > maxPd) {
				maxPd = s.probingDepthMm;
			}
		}

		const debrisScore = toothPlaque > 0 ? (toothPlaque > 2 ? 2 : 1) : 0;
		const calculusScore = toothCalculus > 0 ? (toothCalculus > 2 ? 2 : 1) : 0;
		const pmaScore = maxPd >= 5 ? 3 : maxPd >= 4 ? 2 : hasBop ? 1 : 0;

		hygieneAssessments.push({
			toothNumber: toothNum,
			debrisScore,
			calculusScore,
			pmaScore,
		});
	}

	const ohiResult = calculateOhiSScore(hygieneAssessments);
	const pmaResult = calculatePmaScore(hygieneAssessments);
	const ohi_s = ohiResult.totalScore;
	const pma = pmaResult.pmaPercent;

	// PSR: Sextant assessment (highest code across sextants: 0..4)
	let maxPsr = 0;
	for (const sextant of PSR_SEXTANTS) {
		for (const toothNum of sextant) {
			if (!presentTeethNumbers.has(toothNum)) continue;
			const tSites = sitesByTooth.get(toothNum) ?? [];
			for (const s of tSites) {
				const pd = s.probingDepthMm ?? 0;
				if (pd >= 6) maxPsr = Math.max(maxPsr, 4);
				else if (pd >= 4) maxPsr = Math.max(maxPsr, 3);
				else if (s.calculus) maxPsr = Math.max(maxPsr, 2);
				else if (s.bleedingOnProbing) maxPsr = Math.max(maxPsr, 1);
			}
		}
	}

	return {
		bop_pct,
		pi_pct,
		cal_mean_mm,
		probed_cal_mean_mm,
		actual_probed_sites_count: actualProbedSitesCount,
		deep_pockets_count: deepPocketsCount,
		ohi_s,
		pma,
		psr: maxPsr,
		total_teeth_examined: presentTeeth.length,
		total_sites_probed: actualProbedSitesCount,
	};
}

/**
 * Returns structured clinical hygiene recommendations based on WHO PSR code (0..4).
 */
export function getHygieneRecommendations(psrCode: number, hasAsterisk = false): string[] {
	const recommendations: string[] = [];

	if (psrCode === 0) {
		recommendations.push("Профилактический осмотр через 6 месяцев.");
		recommendations.push("Профессиональная гигиена полости рта по желанию пациента.");
	} else if (psrCode === 1) {
		recommendations.push("Контроль и обучение индивидуальной гигиене полости рта.");
		recommendations.push("Удаление мягкого зубного налёта и полировка эмали пастой / воздушно-абразивной полировкой.");
	} else if (psrCode === 2) {
		recommendations.push("Комплексная профессиональная гигиена: ультразвуковое снятие над- и поддесневого камня.");
		recommendations.push("Воздушно-абразивная полировка поверхностей корней и реминерализующая терапия.");
	} else if (psrCode === 3) {
		recommendations.push("Комплексная гигиена полости рта и закрытый кюретаж карманов (4–5 мм) в пораженных секстантах.");
		recommendations.push("Медикаментозная противовоспалительная обработка пародонтальных карманов.");
	} else {
		recommendations.push("Комплексное пародонтологическое лечение: скейлинг, открытый кюретаж / лоскутная операция.");
		recommendations.push("Консультация хирурга-пародонтолога и системная противовоспалительная терапия.");
	}

	if (hasAsterisk) {
		recommendations.push("Осложнение (*): избирательное пришлифовывание суперконтактов и шинирование подвижных зубов.");
	}

	return recommendations;
}

/**
 * Generates unified clinical hygiene text for EMR / outpatient notes (Медицинская карта приёма — Мандат 8x).
 */
export function getHygienePlanText(psrCode: number, hasAsterisk = false): string {
	return getHygieneRecommendations(psrCode, hasAsterisk).join(" ");
}

