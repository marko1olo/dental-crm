/**
 * DENTE Dental CRM — Radiology & Diagnostics Presets
 */

import { getBaselineWebServicesByCategory } from "@dental/shared";
import { STATUTORY_VAT_EXEMPTION_NOTE } from "./constants";
import type { ServicePricelistItem } from "./types";

export const RADIOLOGY_STATUTORY_PRESETS: readonly ServicePricelistItem[] = [
	{
		id: "srv-a06-07-007",
		code804n: "A06.07.007",
		statutoryTitle804n: "Внутриротовая рентгенография в прикус",
		commercialTitle: "Окклюзионный снимок зубов в прикус",
		category: "radiology",
		specialty: "radiologist",
		basePriceRub: 800,
		basePriceKopecks: 80000,
		materialCostRub: 80,
		labCostRub: 0,
		tierPrices: { vip: 1000, dms: 650, promo: 600 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["Z01.2", "K02", "K04"],
		estimatedDurationMin: 10,
		isActive: true,
		isArchived: false,
		tags: ["снимок", "в прикус", "окклюзионный", "рентген"],
	},
	{
		id: "srv-a06-07-004",
		code804n: "A06.07.004",
		statutoryTitle804n: "Ортопантомография (панорамный снимок)",
		commercialTitle: "Панорамный снимок челюстей (ОПТГ) в высоком разрешении",
		category: "radiology",
		specialty: "radiologist",
		basePriceRub: 1600,
		basePriceKopecks: 160000,
		materialCostRub: 150,
		labCostRub: 0,
		tierPrices: { vip: 2000, dms: 1300, promo: 1200 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["Z01.2", "K08"],
		estimatedDurationMin: 15,
		isActive: true,
		isArchived: false,
		tags: ["оптг", "панорама", "ортопантомограмма"],
	},
	{
		id: "srv-a06-07-013",
		code804n: "A06.07.013",
		statutoryTitle804n: "Компьютерная томография челюстно-лицевой области (КЛКТ)",
		commercialTitle: "3D компьютерная томография (КЛКТ) обеих челюстей (12×9 см)",
		category: "radiology",
		specialty: "radiologist",
		basePriceRub: 3500,
		basePriceKopecks: 350000,
		materialCostRub: 300,
		labCostRub: 0,
		tierPrices: { vip: 4900, dms: 3000, promo: 2900 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["Z01.2", "K08.1", "K01.1"],
		estimatedDurationMin: 20,
		isActive: true,
		isArchived: false,
		tags: ["клкт", "3d снимок", "томография", "ct"],
	},
];

export const RADIOLOGY_BASELINE_SERVICES: readonly ServicePricelistItem[] =
	getBaselineWebServicesByCategory("radiology");
