/**
 * DENTE Dental CRM — Anesthesia Presets
 */

import { STATUTORY_VAT_EXEMPTION_NOTE } from "./constants";
import type { ServicePricelistItem } from "./types";

export const ANESTHESIA_STATUTORY_PRESETS: readonly ServicePricelistItem[] = [
	{
		id: "srv-b01-003-004-005",
		code804n: "B01.003.004.005",
		statutoryTitle804n: "Инфильтрационная анестезия",
		commercialTitle:
			"Местная инфильтрационная анестезия (артикаин 4% с эпинефрином 1:100 000)",
		category: "anesthesia",
		specialty: "therapist",
		basePriceRub: 950,
		basePriceKopecks: 95000,
		materialCostRub: 220,
		labCostRub: 0,
		tierPrices: { vip: 1300, dms: 750, promo: 750 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["Z01.2"],
		estimatedDurationMin: 10,
		isActive: true,
		isArchived: false,
		tags: ["анестезия", "инфильтрация", "артикаин", "обезболивание"],
	},
	{
		id: "srv-b01-003-004-002",
		code804n: "B01.003.004.002",
		statutoryTitle804n: "Проводниковая анестезия",
		commercialTitle: "Проводниковая (мандибулярная / торусальная) анестезия",
		category: "anesthesia",
		specialty: "surgeon",
		basePriceRub: 1200,
		basePriceKopecks: 120000,
		materialCostRub: 280,
		labCostRub: 0,
		tierPrices: { vip: 1600, dms: 950, promo: 950 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["Z01.2"],
		estimatedDurationMin: 15,
		isActive: true,
		isArchived: false,
		tags: ["проводниковая", "мандибулярная", "торусальная"],
	},
	{
		id: "srv-b01-003-004-001",
		code804n: "B01.003.004.001",
		statutoryTitle804n: "Местная анестезия",
		commercialTitle:
			"Безадреналиновая местная анестезия (мепивакаин 3%, без вазоконстриктора)",
		category: "anesthesia",
		specialty: "therapist",
		basePriceRub: 1100,
		basePriceKopecks: 110000,
		materialCostRub: 260,
		labCostRub: 0,
		tierPrices: { vip: 1500, dms: 900, promo: 900 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["Z01.2"],
		estimatedDurationMin: 10,
		isActive: true,
		isArchived: false,
		tags: ["мепивакаин", "без адреналина", "обезболивание"],
	},
];
