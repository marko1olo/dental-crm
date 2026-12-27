import type { TreatmentPlanItem } from "../../types";
import type { CatalogServiceLookupItem } from "../../treatmentPlanPricingEngine";
import { ORDER_804N_DICTIONARY } from "../../treatmentPlanProcedures";
import { createPlanItem } from "../../treatmentPlanItemFactory";

export function getStandardOrthoItems(
	catalog?: readonly CatalogServiceLookupItem[],
	validDiscountPct: number = 0,
	isDemo: boolean = false,
): TreatmentPlanItem[] {
	return [
		createPlanItem(
			"opt-scan3d-preset",
			3,
			"stage_3_orthopedics",
			ORDER_804N_DICTIONARY.IntraoralScanning ?? {
				code: "A06.07.013",
				title: "Цифровое интраоральное 3D-сканирование зубных рядов",
				category: "Ортопедия",
				defaultPriceRub: 5000,
				stageKind: "stage_3_orthopedics",
				stageNumber: 3,
				keywords: ["сканирование", "3d"],
				materialsDefault: "Цифровой 3D-сканер",
			},
			undefined,
			catalog,
			validDiscountPct,
			{
				customTitle: "Цифровое интраоральное 3D-сканирование зубных рядов",
				customPriceRub: 5000,
				customMaterials: "Цифровой 3D-сканер",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"opt-inlay16-preset",
			3,
			"stage_3_orthopedics",
			ORDER_804N_DICTIONARY.CeramicInlayEmax ?? {
				code: "A16.07.003",
				title: "Керамическая вкладка/накладка из дисиликата лития",
				category: "Ортопедия",
				defaultPriceRub: 30000,
				stageKind: "stage_3_orthopedics",
				stageNumber: 3,
				keywords: ["вкладка", "керамика"],
				materialsDefault: "Стеклокерамика дисиликата лития, адгезивный композитный цемент",
			},
			16,
			catalog,
			validDiscountPct,
			{
				customTitle: "Керамическая вкладка из дисиликата лития (зуб 16)",
				customPriceRub: 30000,
				customMaterials: "Стеклокерамика дисиликата лития, адгезивный композитный цемент",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"opt-crown46-preset",
			3,
			"stage_3_orthopedics",
			ORDER_804N_DICTIONARY.CrownZirconiaPrettau ?? {
				code: "A16.07.004",
				title: "Анатомическая коронка из монолитного диоксида циркония",
				category: "Ортопедия",
				defaultPriceRub: 30000,
				stageKind: "stage_3_orthopedics",
				stageNumber: 3,
				keywords: ["коронка", "цирконий"],
				materialsDefault: "Монолитный диоксид циркония, самоадгезивный композитный цемент",
			},
			46,
			catalog,
			validDiscountPct,
			{
				customTitle: "Анатомическая коронка из монолитного диоксида циркония (зуб 46)",
				customPriceRub: 30000,
				customMaterials: "Монолитный диоксид циркония, самоадгезивный композитный цемент",
				isDemoMode: isDemo,
			},
		),
	];
}
