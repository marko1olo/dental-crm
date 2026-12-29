/**
 * implantBridgeTypes.ts — типы, константы и прейскуранты для КЛКТ-имплантологического моста.
 * Mandate 8b: Модульность, строго < 120 строк.
 * Mandate 8d: Ноль мультяшных эмодзи.
 */

import type {
	ImplantBrandKey,
	VirtualImplantSpec,
	CrossSectionImplantPose,
	MandibularCanalCrossSection,
	NerveSafetyAuditResult,
	AlveolarRidgeEnvelope,
} from "../implantSafetyEngine";
import type { AlveolarRidgeCaliperMeasurement } from "../cbctCaliperNerveMath";
import type { HUZoneSampling, MischClassificationResult } from "../boneDensityMischMath";
import type { RadiologyStudy } from "../types";
import type { CbctReportGalleryShot } from "../cbctExportEngine";
import { resolveRadiologyPrice } from "../radiologyPriceSource";
import { getFallbackCbctRub } from "../radiologyPriceFallback";

export type {
	ImplantBrandKey,
	VirtualImplantSpec,
	CrossSectionImplantPose,
	MandibularCanalCrossSection,
	NerveSafetyAuditResult,
	AlveolarRidgeEnvelope,
};

export interface CtImplantBridgeParams {
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly toothFdi: number;
	readonly implantSpec: VirtualImplantSpec;
	readonly angulationDeg: number;
	readonly ridgeHeightMm?: number | null | undefined;
	readonly ridgeWidthMm?: number | null | undefined;
	readonly ridgeW2Mm?: number | null | undefined;
	readonly ridgeW6Mm?: number | null | undefined;
	readonly mischClass?: string | null | undefined;
	readonly meanHU: number | null;
	readonly nerveClearanceMm: number | null;
	readonly recommendedTorqueNcm: string;
	readonly drillingProtocol: string;
	readonly isNerveWarning?: boolean | undefined;
	readonly isNerveDanger?: boolean | undefined;
	readonly customPriceRub?: number | undefined;
}

export interface ImplantDiarySoapPayload {
	readonly statusLocalis: string;
	readonly treatmentDescription: string;
	readonly diagnosisIcd10: string;
	readonly diagnosisTooth: string;
}

export interface QuickScheduleDraftPayload {
	readonly toothNumber: number;
	readonly title: string;
	readonly procedureName: string;
	readonly durationMinutes: number;
	readonly stageKind: "stage_2_surgery";
	readonly notes: string;
}

export interface ExportPdfReportParams {
	readonly targetTooth: number;
	readonly currentImplantPose: CrossSectionImplantPose;
	readonly currentCanal: MandibularCanalCrossSection | null;
	readonly huSamplingResult: HUZoneSampling;
	readonly patientDisplayName: string;
	readonly study?: RadiologyStudy | null | undefined;
	readonly mischClassification: MischClassificationResult;
	readonly nerveAuditResult: NerveSafetyAuditResult;
	readonly activeCaliper?: AlveolarRidgeCaliperMeasurement | null | undefined;
	readonly ridgeHeightMm?: number | null | undefined;
	readonly ridgeWidthMm?: number | null | undefined;
	readonly envelope?: AlveolarRidgeEnvelope | null | undefined;
	readonly galleryShots?: readonly CbctReportGalleryShot[] | undefined;
	readonly isAnonymized?: boolean | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly clinicName?: string | undefined;
}

export interface AddCbctToFinanceParams {
	readonly patientId?: string | undefined;
	readonly toothFdi?: number | undefined;
	readonly priceRub?: number | undefined;
	readonly priceKopecks?: number | undefined;
	readonly amountKopecks?: bigint | undefined;
	readonly doctorName?: string | undefined;
}

export interface AddCbctSurgicalToFinanceParams {
	readonly patientId?: string | undefined;
	readonly toothFdi: number;
	readonly implantSpec: VirtualImplantSpec;
	readonly ridgeHeightMm?: number | null | undefined;
	readonly ridgeWidthMm?: number | null | undefined;
	readonly doctorName?: string | undefined;
}

export interface SurgicalFinanceExportResult {
	readonly services: ReadonlyArray<{
		code: string;
		title: string;
		priceRub: number | null;
		priceKopecks?: number | null;
		amountKopecks?: bigint | null;
	}>;
	readonly totalRub: number | null;
	readonly totalKopecks?: bigint | null;
	readonly hasUnpricedServices?: boolean;
}

export const BRAND_LABELS: Record<ImplantBrandKey, string> = {
	straumann: "Straumann (Швейцария)",
	nobel_biocare: "Nobel Biocare (Швеция/США)",
	osstem: "Osstem TS III (Южная Корея)",
	dentium: "Dentium SuperLine (Южная Корея)",
	mis: "MIS V3/Seven (Израиль)",
};

// FALLBACK_UNTIL_PRICEBOOK: брендовые цены имплантации вынесены в
// radiologyPriceFallback.ts и подключаются через resolveRadiologyPrice() в мостах.

export const STORAGE_PREFIX = "dente_custom_plan_items_";

export function getImplantBrandTitle(brand: ImplantBrandKey): string {
	return BRAND_LABELS[brand] || brand.toUpperCase();
}

export const STATUTORY_CBCT_804N = {
	code804n: "A06.07.013",
	statutoryTitle804n: "Компьютерная томография челюстно-лицевой области",
	commercialTitle: "3D Компьютерная томография (КЛКТ) челюстно-лицевой области (обе челюсти)",
	category: "radiology",
	// Цена разрешается динамически из прайс-листа PG18; демо-фолбэк — только в isDemoShowcaseMode().
	get basePriceRub(): number | null {
		return resolveRadiologyPrice("A06.07.013", getFallbackCbctRub()).priceRub;
	},
	get basePriceKopecks(): number | null {
		return resolveRadiologyPrice("A06.07.013", getFallbackCbctRub()).priceKopecks;
	},
	stageKind: "stage_1_therapy" as const,
	vatRate: 0 as const,
	vatExemptionArticle: "пп. 2 п. 2 ст. 149 НК РФ",
};
