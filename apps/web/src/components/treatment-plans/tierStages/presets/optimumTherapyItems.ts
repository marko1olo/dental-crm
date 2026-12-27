import type { TreatmentPlanItem } from "../../types";
import type { CatalogServiceLookupItem } from "../../treatmentPlanPricingEngine";
import { ORDER_804N_DICTIONARY } from "../../treatmentPlanProcedures";
import { createPlanItem } from "../../treatmentPlanItemFactory";

export function getOptimumTherapyItems(
	catalog?: readonly CatalogServiceLookupItem[],
	validDiscountPct: number = 0,
	isDemo: boolean = false,
): TreatmentPlanItem[] {
	return [
		createPlanItem(
			"prem-diag-ct-preset",
			1,
			"stage_1_therapy",
			ORDER_804N_DICTIONARY.DiagnosticsCT ?? {
				code: "A06.07.013",
				title: "КЛКТ 3D-диагностика + цифровой анализ височно-нижнечелюстного сустава (ВНЧС)",
				category: "Диагностика",
				defaultPriceRub: 9000,
				stageKind: "stage_1_therapy",
				stageNumber: 1,
				keywords: ["клкт", "внчс"],
				materialsDefault: "Цифровой 3D-томограф, электронный аксиограф",
			},
			undefined,
			catalog,
			validDiscountPct,
			{ customTitle: "КЛКТ 3D-диагностика + цифровой анализ височно-нижнечелюстного сустава (ВНЧС)", customPriceRub: 9000, isDemoMode: isDemo },
		),
		createPlanItem(
			"prem-hyg-spa-preset",
			1,
			"stage_1_therapy",
			ORDER_804N_DICTIONARY.HygieneComplex ?? {
				code: "A16.07.051",
				title: "Расширенная профилактическая гигиена с фотопротоколом и полировкой пастами",
				category: "Гигиена",
				defaultPriceRub: 11000,
				stageKind: "stage_1_therapy",
				stageNumber: 1,
				keywords: ["гигиена", "полировка"],
				materialsDefault: "Профилактический порошок, полировочная паста",
			},
			undefined,
			catalog,
			validDiscountPct,
			{ customTitle: "Расширенная профилактическая гигиена, фотопротокол и полировка", customPriceRub: 11000, isDemoMode: isDemo },
		),
		createPlanItem(
			"prem-endo-zeiss-preset",
			1,
			"stage_1_therapy",
			ORDER_804N_DICTIONARY.EndoObturation3Canal ?? {
				code: "A16.07.008",
				title: "Эндодонтическое перелечивание каналов под операционным микроскопом",
				category: "Терапия",
				defaultPriceRub: 35000,
				stageKind: "stage_1_therapy",
				stageNumber: 1,
				keywords: ["эндодонтия", "микроскоп"],
				materialsDefault: "Операционный микроскоп, биокерамический силер",
			},
			16,
			catalog,
			validDiscountPct,
			{ customTitle: "Эндодонтическое лечение под операционным микроскопом (зуб 16)", customPriceRub: 35000, isDemoMode: isDemo },
		),
	];
}
