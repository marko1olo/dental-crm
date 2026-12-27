import type { ProcedureCatalogServiceNorm } from "../clinicalWriteoffPresets.js";

export const SERVICE_NORMS_SURGERY_IMPLANT: readonly ProcedureCatalogServiceNorm[] = [
	{
		serviceCode: "A16.07.054",
		serviceTitle: "Внутрикостная дентальная имплантация (установка титанового имплантата)",
		specialty: "implantology",
		descriptionRu: "Хирургический протокол формирования костного ложа, установка имплантата, фиксация формирователя десны и наложение швов",
		standardDurationMinutes: 60,
		materials: [
			{ materialId: "mat_implant_titanium", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Дентальный титановый имплантат с серийным номером" },
			{ materialId: "mat_healing_abutment", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Формирователь десны на платформу имплантата" },
			{ materialId: "mat_surg_drape_gown_set", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Стерильное операционное накрытие" },
			{ materialId: "mat_suture_polyglactin_40", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Шовный материал рассасывающийся 4-0" },
			{ materialId: "mat_surg_blade_15", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Стерильное лезвие скальпеля №15" },
			{ materialId: "mat_saline_500ml", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Охлаждающий физраствор" },
		],
	},
	{
		serviceCode: "A16.07.001.002",
		serviceTitle: "Удаление постоянного зуба (атравматичное с ревизией лунки)",
		specialty: "surgery",
		descriptionRu: "Атравматичная люксация, кюретаж лунки, гемостаз коллагеновой губкой и наложение швов",
		standardDurationMinutes: 35,
		materials: [
			{ materialId: "mat_hemostatic_sponge", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Коллагеновая гемостатическая губка" },
			{ materialId: "mat_suture_polyglactin_40", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "1 шовная нить полиглактин 4-0 для фиксации краёв лунки" },
			{ materialId: "mat_surg_blade_15", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Лезвие скальпеля №15" },
		],
	},
	{
		serviceCode: "A16.07.055",
		serviceTitle: "Синус-лифтинг и направленная костная регенерация",
		specialty: "implantology",
		descriptionRu: "Костная пластика с внесением остеопластического материала и фиксацией коллагеновой мембраны",
		standardDurationMinutes: 75,
		materials: [
			{ materialId: "mat_bone_graft_granules", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "1 упаковка (0.5 г) костнозамещающего материала" },
			{ materialId: "mat_collagen_membrane", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "1 резорбируемая коллагеновая мембрана 25×25 мм" },
			{ materialId: "mat_suture_polypropylene_50", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "1 монофиламентная нить 5-0 для герметичного ушивания лоскута" },
			{ materialId: "mat_suture_polyglactin_40", standardQuantity: 1, isMandatory: false, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "1 рассасывающаяся нить 4-0 для фиксации сосочков" },
			{ materialId: "mat_articaine_1_100000", standardQuantity: 2, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "2 карпулы артикаина 4% с эпинефрином" },
			{ materialId: "mat_surg_blade_15", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Микрохирургическое лезвие №15" },
			{ materialId: "mat_surg_drape_gown_set", standardQuantity: 1, isMandatory: true, defaultDiscrepancyAllowedPercent: 0, clinicalRationaleRu: "Стерильный операционный набор СИЗ" },
		],
	},
];
