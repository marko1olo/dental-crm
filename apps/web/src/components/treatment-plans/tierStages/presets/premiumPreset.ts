import type { TreatmentPlanItem, TreatmentPlanStage } from "../../types";
import type { CatalogServiceLookupItem } from "../../treatmentPlanPricingEngine";
import { ORDER_804N_DICTIONARY } from "../../treatmentPlanProcedures";
import { createPlanItem } from "../../treatmentPlanItemFactory";
import { buildPresetStage } from "./presetStageBuilder";

/**
 * getPremiumPresetStages — Расширенный клинический протокол плана лечения.
 * Полная дифференциация материалов (титан-циркониевые имплантаты, многослойный цирконий, микроскоп, титановые основания).
 * Честный состав услуг, материалов и расчёт стоимости.
 */
export function getPremiumPresetStages(
	catalog?: readonly CatalogServiceLookupItem[],
	validDiscountPct: number = 0,
	isDemo: boolean = false,
): [TreatmentPlanStage, TreatmentPlanStage, TreatmentPlanStage] {
	// Этап 1: Расширенная диагностика, гигиена и микроскопная эндодонтия
	const s1Items: TreatmentPlanItem[] = [
		createPlanItem(
			"prem-diag-ct-preset",
			1,
			"stage_1_therapy",
			ORDER_804N_DICTIONARY.DiagnosticsCT ?? {
				code: "A06.07.013",
				title: "КЛКТ 3D-диагностика и цифровой анализ височно-нижнечелюстного сустава (ВНЧС)",
				category: "Диагностика",
				defaultPriceRub: 12000,
				stageKind: "stage_1_therapy",
				stageNumber: 1,
				keywords: ["клкт", "внчс", "томография"],
				materialsDefault: "Цифровой 3D-томограф, электронная аксиография",
			},
			undefined,
			catalog,
			validDiscountPct,
			{
				customTitle: "КЛКТ 3D-диагностика и цифровой аксиографический анализ ВНЧС",
				customPriceRub: 12000,
				customMaterials: "Цифровой 3D-томограф, электронная аксиография",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-hyg-spa-preset",
			1,
			"stage_1_therapy",
			ORDER_804N_DICTIONARY.HygieneComplex ?? {
				code: "A16.07.051",
				title: "Расширенная профилактическая гигиена с воздушно-абразивной чисткой и фотопротоколом",
				category: "Гигиена",
				defaultPriceRub: 14000,
				stageKind: "stage_1_therapy",
				stageNumber: 1,
				keywords: ["гигиена", "чистка", "профилактика"],
				materialsDefault: "Порошок для воздушно-абразивной чистки, реминерализирующий гель",
			},
			undefined,
			catalog,
			validDiscountPct,
			{
				customTitle: "Расширенная профилактическая гигиена с воздушно-абразивной чисткой и фотопротоколом",
				customPriceRub: 14000,
				customMaterials: "Порошок для воздушно-абразивной чистки, реминерализирующий гель",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-endo-zeiss-preset",
			1,
			"stage_1_therapy",
			ORDER_804N_DICTIONARY.EndoObturation3Canal ?? {
				code: "A16.07.008",
				title: "Эндодонтическое лечение под операционным микроскопом (обтурация биокерамикой)",
				category: "Терапия",
				defaultPriceRub: 42000,
				stageKind: "stage_1_therapy",
				stageNumber: 1,
				keywords: ["эндодонтия", "микроскоп", "биокерамика"],
				materialsDefault: "Операционный микроскоп, биокерамический силер",
			},
			16,
			catalog,
			validDiscountPct,
			{
				customTitle: "Эндодонтическое лечение под операционным микроскопом с биокерамикой (зуб 16)",
				customPriceRub: 42000,
				customMaterials: "Операционный микроскоп, биокерамический силер",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-inlay-emax-preset",
			1,
			"stage_1_therapy",
			ORDER_804N_DICTIONARY.InlayOnlay ?? {
				code: "A16.07.003",
				title: "Восстановление зуба керамической накладкой из дисиликата лития",
				category: "Ортопедия",
				defaultPriceRub: 28000,
				stageKind: "stage_1_therapy",
				stageNumber: 1,
				keywords: ["inlay", "onlay", "вкладка", "керамика"],
				materialsDefault: "Прессованная стеклокерамика дисиликата лития",
			},
			15,
			catalog,
			validDiscountPct,
			{
				customTitle: "Керамическая накладка из дисиликата лития с микропрепарированием (зуб 15)",
				customPriceRub: 28000,
				customMaterials: "Прессованная стеклокерамика дисиликата лития",
				isDemoMode: isDemo,
			},
		),
	];

	// Этап 2: Навигационная хирургия и титан-циркониевые имплантаты
	const s2Items: TreatmentPlanItem[] = [
		createPlanItem(
			"prem-surg-template-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.SurgicalGuide3D ?? {
				code: "A16.07.040",
				title: "3D навигационный хирургический шаблон компьютерного позиционирования",
				category: "Хирургия",
				defaultPriceRub: 25000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["шаблон", "навигационный", "3d"],
				materialsDefault: "Биосовместимый фотополимер, титановые направляющие втулки",
			},
			undefined,
			catalog,
			validDiscountPct,
			{
				customTitle: "3D хирургический навигационный шаблон компьютерного позиционирования",
				customPriceRub: 25000,
				customMaterials: "Биосовместимый фотополимер, титановые направляющие втулки",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-impl-straumann-36-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.ImplantStraumann ?? {
				code: "A16.07.054.001",
				title: "Дентальная имплантация титан-циркониевым имплантатом с гидрофильной поверхностью",
				category: "Хирургия",
				defaultPriceRub: 95000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["имплант", "гидрофильная", "титан-цирконий"],
				materialsDefault: "Титан-циркониевый имплантат с гидрофильной поверхностью, формирователь десны",
			},
			36,
			catalog,
			validDiscountPct,
			{
				customTitle: "Дентальная имплантация титан-циркониевым имплантатом с гидрофильной поверхностью (зуб 36)",
				customPriceRub: 95000,
				customMaterials: "Титан-циркониевый имплантат с гидрофильной поверхностью, формирователь десны",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-impl-straumann-46-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.ImplantStraumann ?? {
				code: "A16.07.054.001",
				title: "Дентальная имплантация титан-циркониевым имплантатом с гидрофильной поверхностью",
				category: "Хирургия",
				defaultPriceRub: 95000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["имплант", "гидрофильная", "титан-цирконий"],
				materialsDefault: "Титан-циркониевый имплантат с гидрофильной поверхностью, формирователь десны",
			},
			46,
			catalog,
			validDiscountPct,
			{
				customTitle: "Дентальная имплантация титан-циркониевым имплантатом с гидрофильной поверхностью (зуб 46)",
				customPriceRub: 95000,
				customMaterials: "Титан-циркониевый имплантат с гидрофильной поверхностью, формирователь десны",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-gbr-bioguide-preset",
			2,
			"stage_2_surgery",
			ORDER_804N_DICTIONARY.BoneGraftingBiomaterial ?? {
				code: "A16.07.041",
				title: "Направленная костная регенерация: остеопластический материал и резорбируемая мембрана",
				category: "Хирургия",
				defaultPriceRub: 40000,
				stageKind: "stage_2_surgery",
				stageNumber: 2,
				keywords: ["gbr", "кость", "мембрана", "регенерация"],
				materialsDefault: "Резорбируемая коллагеновая мембрана, остеопластический материал, титановые пины",
			},
			36,
			catalog,
			validDiscountPct,
			{
				customTitle: "Направленная костная регенерация: костный материал и мембрана (зуб 36)",
				customPriceRub: 40000,
				customMaterials: "Резорбируемая коллагеновая мембрана, остеопластический материал, титановые пины",
				isDemoMode: isDemo,
			},
		),
	];

	// Этап 3: Ортопедическая реконструкция диоксидом циркония на титановых основаниях
	const s3Items: TreatmentPlanItem[] = [
		createPlanItem(
			"prem-abat-custom-preset",
			3,
			"stage_3_orthopedics",
			ORDER_804N_DICTIONARY.CustomAbutmentZirconia ?? {
				code: "A16.07.006",
				title: "Индивидуальные циркониевые абатменты на титановом основании (2 ед.)",
				category: "Ортопедия",
				defaultPriceRub: 50000,
				stageKind: "stage_3_orthopedics",
				stageNumber: 3,
				keywords: ["абатмент", "цирконий", "титановое основание"],
				materialsDefault: "Многослойный диоксид циркония, титановые основания",
			},
			undefined,
			catalog,
			validDiscountPct,
			{
				customTitle: "Индивидуальные циркониевые абатменты на титановом основании (2 ед.)",
				customPriceRub: 50000,
				customMaterials: "Многослойный диоксид циркония, титановые основания",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-crown36-preset",
			3,
			"stage_3_orthopedics",
			ORDER_804N_DICTIONARY.CrownZirconiaPrettau ?? {
				code: "A16.07.004",
				title: "Коронка из высокопрозрачного многослойного диоксида циркония с облицовкой керамикой",
				category: "Ортопедия",
				defaultPriceRub: 55000,
				stageKind: "stage_3_orthopedics",
				stageNumber: 3,
				keywords: ["коронка", "цирконий", "диоксид", "керамика"],
				materialsDefault: "Высокопрозрачный многослойный диоксид циркония, облицовочная керамика",
			},
			36,
			catalog,
			validDiscountPct,
			{
				customTitle: "Коронка из высокопрозрачного диоксида циркония с облицовкой керамикой (зуб 36)",
				customPriceRub: 55000,
				customMaterials: "Высокопрозрачный многослойный диоксид циркония, облицовочная керамика",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-crown46-preset",
			3,
			"stage_3_orthopedics",
			ORDER_804N_DICTIONARY.CrownZirconiaPrettau ?? {
				code: "A16.07.004",
				title: "Коронка из высокопрозрачного многослойного диоксида циркония с облицовкой керамикой",
				category: "Ортопедия",
				defaultPriceRub: 55000,
				stageKind: "stage_3_orthopedics",
				stageNumber: 3,
				keywords: ["коронка", "цирконий", "диоксид", "керамика"],
				materialsDefault: "Высокопрозрачный многослойный диоксид циркония, облицовочная керамика",
			},
			46,
			catalog,
			validDiscountPct,
			{
				customTitle: "Коронка из высокопрозрачного диоксида циркония с облицовкой керамикой (зуб 46)",
				customPriceRub: 55000,
				customMaterials: "Высокопрозрачный многослойный диоксид циркония, облицовочная керамика",
				isDemoMode: isDemo,
			},
		),
		createPlanItem(
			"prem-veneer11-preset",
			3,
			"stage_3_orthopedics",
			ORDER_804N_DICTIONARY.CrownEmaxCeramic ?? {
				code: "A16.07.004.002",
				title: "Керамический винир или коронка из дисиликата лития послойного нанесения",
				category: "Ортопедия",
				defaultPriceRub: 45000,
				stageKind: "stage_3_orthopedics",
				stageNumber: 3,
				keywords: ["винир", "керамика", "дисиликат лития", "эстетика"],
				materialsDefault: "Прессованная стеклокерамика дисиликата лития, глазурь",
			},
			11,
			catalog,
			validDiscountPct,
			{
				customTitle: "Керамический винир из дисиликата лития послойного нанесения (зуб 11)",
				customPriceRub: 45000,
				customMaterials: "Прессованная стеклокерамика дисиликата лития, глазурь",
				isDemoMode: isDemo,
			},
		),
	];

	const stage1 = buildPresetStage(
		1,
		"stage_1_therapy",
		"Этап 1: Расширенная 3D-диагностика, профилактическая гигиена и микроскопная эндодонтия",
		"КЛКТ 3D с аксиографией ВНЧС, воздушно-абразивная гигиена, микроскоп и керамическая накладка",
		"Полная санация очагов инфекции и подготовка к навигационной имплантации",
		s1Items,
		96000,
		2,
		2,
	);

	const stage2 = buildPresetStage(
		2,
		"stage_2_surgery",
		"Этап 2: Навигационная хирургия и титан-циркониевая имплантация",
		"3D навигационный хирургический шаблон, 2 титан-циркониевых имплантата с гидрофильной поверхностью, костная аугментация",
		"Анатомическое восстановление утраченных опор зубного ряда с расширенной гарантией",
		s2Items,
		255000,
		3,
		10,
	);

	const stage3 = buildPresetStage(
		3,
		"stage_3_orthopedics",
		"Этап 3: Эстетическая реабилитация диоксидом циркония на титановых основаниях",
		"Индивидуальные абатменты на титановых основаниях, коронки из многослойного диоксида циркония и керамический винир",
		"Гармоничная эстетика улыбки, естественная полупрозрачность эмали и стабильная окклюзия",
		s3Items,
		205000,
		3,
		4,
	);

	return [stage1, stage2, stage3];
}
