import type { TreatmentPlanItem } from "../../types";
import type { CatalogServiceLookupItem } from "../../treatmentPlanPricingEngine";
import { ORDER_804N_DICTIONARY } from "../../treatmentPlanProcedures";
import { createPlanItem } from "../../treatmentPlanItemFactory";

export function getOptimumSurgeryItems(
	catalog?: readonly CatalogServiceLookupItem[],
	validDiscountPct: number = 0,
	isDemo: boolean = false,
): TreatmentPlanItem[] {
	return [
		createPlanItem(
			"prem-surg-template-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.SurgicalGuide3D ?? {
				code: "A16.07.040",
				title: "3D навигационный хирургический шаблон компьютерного позиционирования CAD/CAM",
				category: "Хирургия",
				defaultPriceRub: 20000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["шаблон", "навигационный"],
				materialsDefault: "Биосовместимый фотополимер",
			},
			undefined,
			catalog,
			validDiscountPct,
			{
				customTitle: "3D навигационный хирургический шаблон",
				customPriceRub: 20000,
				customMaterials: "Биосовместимый фотополимер",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-impl-straumann-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.ImplantStraumann ?? {
				code: "A16.07.054.001",
				title: "Дентальная имплантация титан-циркониевым имплантатом с гидрофильной поверхностью",
				category: "Хирургия",
				defaultPriceRub: 90000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["имплант", "гидрофильная", "титан-цирконий"],
				materialsDefault: "Титан-циркониевый имплантат с гидрофильной поверхностью, заглушка",
			},
			36,
			catalog,
			validDiscountPct,
			{
				customTitle: "Дентальная имплантация титан-циркониевым имплантатом с гидрофильной поверхностью (зуб 36)",
				customPriceRub: 90000,
				customMaterials: "Титан-циркониевый имплантат с гидрофильной поверхностью, заглушка",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-impl-osstem-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.ImplantOsstem ?? {
				code: "A16.07.054.001",
				title: "Дентальная имплантация стандартным титановым имплантатом",
				category: "Хирургия",
				defaultPriceRub: 55000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["имплант", "титановый", "стандартный"],
				materialsDefault: "Титановый имплантат с микродизайном резьбы",
			},
			46,
			catalog,
			validDiscountPct,
			{
				customTitle: "Дентальная имплантация стандартным титановым имплантатом (зуб 46)",
				customPriceRub: 55000,
				customMaterials: "Титановый имплантат с микродизайном резьбы",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-gbr-bioguide-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.BoneGraftingBiomaterial ?? {
				code: "A16.07.041",
				title: "Направленная костная регенерация: резорбируемая мембрана и остеопластический материал",
				category: "Хирургия",
				defaultPriceRub: 30000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["gbr", "кость", "мембрана", "регенерация"],
				materialsDefault: "Резорбируемая коллагеновая мембрана, остеопластический материал, титановые пины",
			},
			36,
			catalog,
			validDiscountPct,
			{
				customTitle: "Направленная костная регенерация: мембрана и костный материал (зуб 36)",
				customPriceRub: 30000,
				customMaterials: "Резорбируемая коллагеновая мембрана, остеопластический материал, титановые пины",
				isDemoMode: isDemo,
			},
		),
	];
}
