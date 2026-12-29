/**
 * DENTE Dental CRM — Surgery & Dental Implantology Presets (SSOT)
 *
 * Implements Mandates 8b/8zi (Sweet Spot ~270 lines, ban on micro-shredder), 8e, 8n.
 * Consolidated statutory & baseline surgical and implantology presets.
 */

import { getBaselineWebServicesByCategory } from "@dental/shared";
import { STATUTORY_VAT_EXEMPTION_NOTE } from "./constants";
import type { ServicePricelistItem } from "./types";

export const SURGERY_STATUTORY_PRESETS_PART1: readonly ServicePricelistItem[] = [
	{
		id: "srv-a16-07-001-001",
		code804n: "A16.07.001.001",
		statutoryTitle804n: "Удаление постоянного зуба простое",
		commercialTitle: "Простое атравматичное удаление зуба щипцами/элеватором",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 3500,
		basePriceKopecks: 350000,
		materialCostRub: 500,
		labCostRub: 0,
		tierPrices: { vip: 4500, dms: 2800, promo: 2900 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K08.3", "K04.7"],
		estimatedDurationMin: 30,
		isActive: true,
		isArchived: false,
		tags: ["удаление", "простое удаление", "экстракция"],
	},
	{
		id: "srv-a16-07-001-002",
		code804n: "A16.07.001.002",
		statutoryTitle804n:
			"Удаление постоянного зуба сложное с разъединением корней",
		commercialTitle:
			"Сложное удаление зуба с сепарацией корней, остеотомией и наложением швов",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 6500,
		basePriceKopecks: 650000,
		materialCostRub: 900,
		labCostRub: 0,
		tierPrices: { vip: 8500, dms: 5000, promo: 5200 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K08.3", "K04.8"],
		estimatedDurationMin: 60,
		isActive: true,
		isArchived: false,
		tags: ["сложное удаление", "сепарация", "швы"],
	},
	{
		id: "srv-a16-07-024",
		code804n: "A16.07.024",
		statutoryTitle804n:
			"Операция удаления ретинированного, дистопированного или сверхкомплектного зуба",
		commercialTitle:
			"Удаление ретинированного/дистопированного зуба мудрости (8-ки) с пьезохирургией",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 9500,
		basePriceKopecks: 950000,
		materialCostRub: 1400,
		labCostRub: 0,
		tierPrices: { vip: 12500, dms: 7500, promo: 7900 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K01.0", "K01.1"],
		estimatedDurationMin: 60,
		isActive: true,
		isArchived: false,
		tags: ["зуб мудрости", "ретинированный", "восьмерка", "дистопия"],
	},
	{
		id: "srv-a16-07-054-001",
		code804n: "A16.07.054.001",
		statutoryTitle804n:
			"Внутрикостная дентальная имплантация (установка имплантата)",
		commercialTitle:
			"Установка дентального имплантата (базовая система)",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 35000,
		basePriceKopecks: 3500000,
		materialCostRub: 11500,
		labCostRub: 0,
		tierPrices: { vip: 45000, dms: 30000, promo: 28900 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K08.1"],
		estimatedDurationMin: 60,
		isActive: true,
		isArchived: false,
		tags: ["имплантация", "базовый", "титан", "имплант"],
	},
];

export const SURGERY_STATUTORY_PRESETS_PART2: readonly ServicePricelistItem[] = [
	{
		id: "srv-a16-07-054-002",
		code804n: "A16.07.054.002",
		statutoryTitle804n: "Внутрикостная дентальная имплантация премиум-системы",
		commercialTitle:
			"Установка дентального имплантата (премиум-система)",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 65000,
		basePriceKopecks: 6500000,
		materialCostRub: 24000,
		labCostRub: 0,
		tierPrices: { vip: 85000, dms: 55000, promo: 59000 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K08.1"],
		estimatedDurationMin: 60,
		isActive: true,
		isArchived: false,
		tags: ["титан-цирконий", "премиум", "имплант"],
	},
	{
		id: "srv-a16-07-007",
		code804n: "A16.07.007",
		statutoryTitle804n: "Установка формирователя десны на имплантат",
		commercialTitle:
			"Установка формирователя десны (раскрытие имплантата, 2-й хирургический этап)",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 4500,
		basePriceKopecks: 450000,
		materialCostRub: 1200,
		labCostRub: 0,
		tierPrices: { vip: 6000, dms: 3600, promo: 3800 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K08.1"],
		estimatedDurationMin: 30,
		isActive: true,
		isArchived: false,
		tags: ["формирователь", "фдм", "десна", "имплант"],
	},
	{
		id: "srv-a16-07-041",
		code804n: "A16.07.041",
		statutoryTitle804n:
			"Костная пластика челюстно-лицевой области (синус-лифтинг)",
		commercialTitle:
			"Закрытый синус-лифтинг с остеопластическим материалом",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 25000,
		basePriceKopecks: 2500000,
		materialCostRub: 9000,
		labCostRub: 0,
		tierPrices: { vip: 32000, dms: 21000, promo: 22000 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K08.2"],
		estimatedDurationMin: 45,
		isActive: true,
		isArchived: false,
		tags: ["синус-лифтинг", "кость", "bio-oss", "аугментация"],
	},
	{
		id: "srv-a16-07-055",
		code804n: "A16.07.055",
		statutoryTitle804n: "Синус-лифтинг открытый (латеральный доступ)",
		commercialTitle:
			"Открытый синус-лифтинг с латеральным окном и коллагеновой мембраной",
		category: "surgery",
		specialty: "surgeon",
		basePriceRub: 45000,
		basePriceKopecks: 4500000,
		materialCostRub: 16000,
		labCostRub: 0,
		tierPrices: { vip: 58000, dms: 38000, promo: 39900 },
		vatRate: 0,
		vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
		icd10Indications: ["K08.2"],
		estimatedDurationMin: 90,
		isActive: true,
		isArchived: false,
		tags: ["открытый синус", "латеральный", "мембрана", "bio-gide"],
	},
];

export const SURGERY_STATUTORY_PRESETS: readonly ServicePricelistItem[] = [
	...SURGERY_STATUTORY_PRESETS_PART1,
	...SURGERY_STATUTORY_PRESETS_PART2,
];

export const SURGERY_BASELINE_SERVICES: readonly ServicePricelistItem[] =
	getBaselineWebServicesByCategory("surgery");

const SURGERY_PART1_IDS = new Set([
	"srv-base-34",
	"srv-base-17",
	"srv-base-18",
	"srv-base-19",
	"srv-base-20",
]);
const SURGERY_PART2_IDS = new Set(["srv-base-24", "srv-base-25"]);

export const SURGERY_BASELINE_SERVICES_PART1: readonly ServicePricelistItem[] =
	SURGERY_BASELINE_SERVICES.filter((item) => SURGERY_PART1_IDS.has(item.id));

export const SURGERY_BASELINE_SERVICES_PART2: readonly ServicePricelistItem[] =
	SURGERY_BASELINE_SERVICES.filter((item) => SURGERY_PART2_IDS.has(item.id));

export const SURGERY_BASELINE_SERVICES_PART3: readonly ServicePricelistItem[] =
	SURGERY_BASELINE_SERVICES.filter((item) => item.id === "srv-base-30");
