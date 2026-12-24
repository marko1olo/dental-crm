/**
 * surgeryCatalogData.ts — Единый SSOT каталог амбулаторной хирургии и паспортов имплантатов (DENTE CRM).
 * 4 канонических сценария (Удаление, Резекция/периостотомия, Синус-лифтинг/НКР, Имплантация),
 * чистая номенклатура, списание расходников с Soft Negative Overdraft, SOAP дневники и памятки (Мандаты 8b, 8e, 8n, 8x).
 */

import type { SurgicalServiceItem, SurgicalOperationNorm, SurgicalWarehouseOverdraftStatus } from "@dental/shared";
import {
	CANONICAL_SURGICAL_OPERATION_NORMS,
	NORMALIZED_IMPLANT_SYSTEMS as SHARED_NORMALIZED_IMPLANT_SYSTEMS,
	kopecksToRubles,
	rublesToKopecks,
	evaluateWarehouseOverdraft,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { CANONICAL_IMPLANT_SYSTEMS } from "../implants/implantCatalogData";
import { getDefaultCanonicalImplantStock } from "../implants/implantQuickPresets";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	quickDeductSurgicalMaterials,
	type QuickDeductSurgicalMaterialsParams,
	type SurgicalMaterialDeductionItem,
	type SurgicalMaterialDeductionResult,
} from "./surgeryMaterialDeductionService";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export type {
	SurgicalServiceItem,
	SurgicalOperationNorm,
	SurgicalWarehouseOverdraftStatus,
	QuickDeductSurgicalMaterialsParams,
	SurgicalMaterialDeductionItem,
	SurgicalMaterialDeductionResult,
};
export { quickDeductSurgicalMaterials };
export type WarehouseOverdraftStatus = SurgicalWarehouseOverdraftStatus;
export type SurgeryScenarioType = "extraction" | "resection_periostotomy" | "sinus_gbr" | "implant";
export type ExtractionComplexity =
	| "simple"
	| "atraumatic"
	| "complex"
	| "impacted_dystopic"
	| "socket_preservation"
	| "alveolitis";
export type SurgicalHemostasisMethod = "alvogyl" | "hemostatic_sponge" | "vicryl_suture" | "tampon";
export type SurgeryCapType = "fdm" | "plug";
export type MischBoneDensity = "D1" | "D2" | "D3" | "D4";

export interface SurgeryMaterialItem { readonly id?: string; readonly name: string; readonly unit: string; readonly quantity: number; readonly isWarehouseCritical?: boolean; readonly batchLot?: string; }
export interface SurgeryScenarioDefinition {
	readonly id: string; readonly type: SurgeryScenarioType; readonly titleRu: string; readonly subtitleRu: string; readonly defaultToothFdi: number; readonly icd10: string; readonly icd10Label: string; readonly serviceCode: string; readonly serviceNameRu: string; readonly defaultPriceRub: number; readonly defaultProtocolRu: string; readonly defaultRecommendationsRu: string; readonly standardMaterials: readonly SurgeryMaterialItem[];
}
export type SurgeryScenarioConfig = SurgeryScenarioDefinition;
export interface SurgeryImplantSystemSpec {
	readonly id: string; readonly brandName: string; readonly unitCostRub: number; readonly popularLines: readonly string[]; readonly platformName: string; readonly screwdriverType: string; readonly screwdriverAliasRu: string; readonly minTorqueNcm: number; readonly defaultTorqueNcm: number; readonly maxSafeTorqueNcm: number; readonly isqOptimalRange: string; readonly standardDiametersMm: readonly number[]; readonly standardLengthsMm: readonly number[]; readonly defaultDiameterMm: number; readonly defaultLengthMm: number; readonly defaultArticle: string; readonly defaultLotNumber: string; readonly defaultSerialNumber: string; readonly defaultExpirationDate: string;
	readonly implantCostKopecks?: bigint;
	readonly patientPriceKopecks?: bigint;
}
export interface SurgeryWarehouseBatchItem {
	readonly id: string; readonly brand: string; readonly model: string; readonly sku: string; readonly lotNumber: string; readonly serialNumber: string; readonly diameterMm: number; readonly lengthMm: number; readonly availableQuantity: number; readonly expirationDate: string;
}
export interface SurgicalMemoParams {
	readonly patientName?: string; readonly toothFdi?: number; readonly doctorName?: string; readonly complexity?: ExtractionComplexity; readonly hasSutures?: boolean; readonly sutureRemovalDays?: number; readonly clinicPhone?: string; readonly implantBrand?: string; readonly capType?: "fdm" | "plug";
}
export type PostExtractionMemoParams = SurgicalMemoParams;
export interface StandardImplantationParams {
	readonly toothFdi?: number; readonly brand?: string; readonly model?: string; readonly diameterMm?: number; readonly lengthMm?: number; readonly torqueNcm?: number; readonly isq?: number; readonly boneDensity?: string; readonly lotNumber?: string; readonly serialNumber?: string; readonly capType?: "fdm" | "plug"; readonly sutureMaterial?: string; readonly postOpXray?: boolean;
}

export const COMMON_SURGERY_TEETH = [46, 36, 16, 26, 48, 38, 18, 28, 11, 21, 14, 24, 34, 44] as const;

export const EXTRACTION_SURGICAL_CODES = {
	SIMPLE: "A16.07.001",
	ATRAUMATIC: "A16.07.001.001",
	COMPLEX_SEPARATION: "A16.07.001.002",
	IMPACTED_DYSTOPIC: "A16.07.024",
	SOCKET_PRESERVATION: "A16.07.041.001",
	ALVEOLITIS_CURETTAGE: "A16.07.013",
	SINUS_LIFT: "A16.07.041.001",
	BONE_GRAFT: "A16.07.041",
	CURETTAGE: "A16.07.013",
	SUTURE_VICRYL: "A16.07.097",
	ANESTHESIA_INFILTRATION: "A11.07.015",
	ANESTHESIA_CONDUCTION: "A11.07.016",
} as const;
/** @deprecated Use EXTRACTION_SURGICAL_CODES instead (Mandate 8x) */
export const EXTRACTION_804N_CODES = EXTRACTION_SURGICAL_CODES;

export const EXTRACTION_COMPLEXITY_OPTIONS = [
	{ id: "simple" as const, nameRu: "Простое удаление", labelRu: "Простое удаление", shortBadge: "Простое", descriptionRu: "Подвижный или однокорневой зуб щипцами и элеватором", code: EXTRACTION_SURGICAL_CODES.SIMPLE, code804n: EXTRACTION_SURGICAL_CODES.SIMPLE, priceRub: 3500 },
	{ id: "atraumatic" as const, nameRu: "Атравматичное удаление (люксатор)", labelRu: "Атравматичное удаление (люксатор)", shortBadge: "Атравматичное", descriptionRu: "Бережная экстракция люксатором с сохранением костных стенок лунки", code: EXTRACTION_SURGICAL_CODES.ATRAUMATIC, code804n: EXTRACTION_SURGICAL_CODES.ATRAUMATIC, priceRub: 4500 },
	{ id: "complex" as const, nameRu: "Сложное удаление (сепарация корней)", labelRu: "Сложное удаление (сепарация корней)", shortBadge: "Сложное", descriptionRu: "Многокорневой зуб, разъединение корней бором Lindemann", code: EXTRACTION_SURGICAL_CODES.COMPLEX_SEPARATION, code804n: EXTRACTION_SURGICAL_CODES.COMPLEX_SEPARATION, priceRub: 5500 },
	{ id: "impacted_dystopic" as const, nameRu: "Атипичное удаление (8-ка / дистопия)", labelRu: "Атипичное удаление (8-ка / дистопия)", shortBadge: "Атипичное 8-ка", descriptionRu: "Ретинированный зуб мудрости, трепанация кортикальной пластинки", code: EXTRACTION_SURGICAL_CODES.IMPACTED_DYSTOPIC, code804n: EXTRACTION_SURGICAL_CODES.IMPACTED_DYSTOPIC, priceRub: 8500 },
	{ id: "socket_preservation" as const, nameRu: "Консервация лунки (коллагеновый конус)", labelRu: "Консервация лунки (коллагеновый конус)", shortBadge: "Консервация лунки", descriptionRu: "Атравматичное удаление с внесением гемостатического коллагенового конуса и ушиванием раны", code: EXTRACTION_SURGICAL_CODES.SOCKET_PRESERVATION, code804n: EXTRACTION_SURGICAL_CODES.SOCKET_PRESERVATION, priceRub: 6000 },
	{ id: "alveolitis" as const, nameRu: "Лечение альвеолита (кюретаж лунки)", labelRu: "Лечение альвеолита (кюретаж лунки)", shortBadge: "Альвеолит", descriptionRu: "Ревизия, механический кюретаж лунки и антисептический компресс", code: EXTRACTION_SURGICAL_CODES.ALVEOLITIS_CURETTAGE, code804n: EXTRACTION_SURGICAL_CODES.ALVEOLITIS_CURETTAGE, priceRub: 2500 },
] as const;

export const SURGICAL_HEMOSTASIS_OPTIONS = [
	{ id: "alvogyl" as const, nameRu: "Антисептический йодоформный компресс", shortBadge: "Йодоформный компресс", descriptionRu: "Антисептический компресс с йодоформом в лунку" },
	{ id: "hemostatic_sponge" as const, nameRu: "Гемостатическая коллагеновая губка", shortBadge: "Коллагеновая губка", descriptionRu: "Коллагеновая губка для надежного гемостаза" },
	{ id: "vicryl_suture" as const, nameRu: "Шовный материал (полигликолид / ПГА 4-0)", shortBadge: "ПГА 4-0", descriptionRu: "Сближение краев лунки узловыми швами" },
	{ id: "tampon" as const, nameRu: "Давящий марлевый тампон", shortBadge: "Тампон", descriptionRu: "Механическое сдавление марлевым шариком 20 минут" },
] as const;

export const SURGICAL_ANESTHETICS = [
	{ id: "art_100", nameRu: "Обезболивание (Артикаин 1:100 000 1.7 мл)", shortTitle: "Артикаин 1:100к" },
	{ id: "art_200", nameRu: "Обезболивание (Артикаин 1:200 000 1.7 мл)", shortTitle: "Артикаин 1:200к" },
	{ id: "mepi_plain", nameRu: "Обезболивание (Мепивакаин 3% 1.7 мл)", shortTitle: "Мепивакаин без адреналина" },
] as const;
export const SURGERY_ANESTHETICS = SURGICAL_ANESTHETICS;

export const DENTAL_IMPLANTATION_NORM_TEXT = "Инфильтрационная анестезия Артикаин 1:100 000 1.7 мл. Разрез по гребню альвеолярного отростка, отслоен слизисто-надкостничный лоскут. Препарирование ложа фрезами с охлаждением физраствором. Установлен дентальный имплантат, первичная торк-стабильность 35 Н·см. Установлен формирователь десны / винт-заглушка. Ушивание раны шовным материалом ПГА 4-0. Гемостаз полный. Рекомендации даны.";
export const SIMPLE_EXTRACTION_NORM_TEXT = "Инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 1.7 мл. Круговая связка зуба отслоена. Люксация элеватором и щипцами. Атравматичная тракция зуба из альвеолы. Тщательный кюретаж лунки острой ложкой, удаление грануляций. Антисептическая обработка 0.05% хлоргексидином. Местный гемостаз: гемостатическая коллагеновая губка. Наложены узловые швы ПГА 4-0. Гемостаз полный. Рекомендации даны.";
export const COMPLEX_EXTRACTION_NORM_TEXT = "Инфильтрационная и проводниковая анестезия Sol. Articaini 4% 1:100 000 — 3.4 мл. Разрез слизистой, отслоен лоскут. Сепарация корней бором Lindemann с водяным охлаждением. Атравматичная люксация фрагментов корней элеватором. Тщательный кюретаж лунки, ревизия. Местный гемостаз гемостатической губкой. Рана ушита швами ПГА 4-0. Давящий марлевый тампон. Гемостаз полный. Рекомендации даны.";
export const ATYPICAL_EXTRACTION_NORM_TEXT = "Проводниковая торусальная и инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 3.4 мл. Разрез слизистой в ретромолярной области, выкраивание лоскута. Трепанация кортикальной пластинки, сепарация коронки твердосплавным бором Lindemann с охлаждением физраствором. Атравматичное извлечение фрагментов. Тщательный кюретаж лунки. Лунка заполнена гемостатической губкой. Рана ушита узловыми швами ПГА 4-0. Гемостаз полный. Рекомендации даны.";
export const SINUS_LIFT_GBR_NORM_TEXT = "Инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 3.4 мл. Трапециевидный разрез в боковом отделе верхней челюсти, скелетирование передне-латеральной стенки пазухи. Формирование латерального окна пьезотомом. Аккуратная элевация мембраны Шнайдера без перфораций. В субантральное пространство внесен ксеногенный костный гранулят (0.5 г). Окно перекрыто резорбируемой коллагеновой мембраной (16×22 мм), фиксировано титановыми микропинами. Рана послойно ушита шовным материалом ПГА 4-0. Гемостаз полный. Рекомендации даны.";
export const CLOSED_SINUS_LIFT_NORM_TEXT = "Инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 1.7 мл. Разрез по гребню альвеолярного отростка, отслоен лоскут. Препарирование костного ложа с недоходом до дна пазухи 1 мм. Трансальвеолярная элевация дна синуса остеотомами Саммерса. Проба Вальсальвы отрицательная. Внесение остеопластического ксеноматериала 0.5 г. Установка имплантата с первичной стабильностью 35 Н·см. Ушивание раны ПГА 4-0 без натяжения. Гемостаз полный. Рекомендации даны.";
export const PERIOSTOTOMY_NORM_TEXT = "Инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 1.7 мл. Разрез слизистой и надкостницы длиной 2 см по переходной складке в проекции корня причинного зуба до кости. Эвакуация гнойного экссудата. Промывание 0.05% хлоргексидином. В рану введен перчаточный резиновый ленточный дренаж-выпускник. Гемостаз полный. Назначена антибиотикотерапия. Контрольный осмотр и смена дренажа завтра.";
export const APICOECTOMY_NORM_TEXT = "Инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 1.7 мл. Трапециевидный разрез слизистой в проекции верхушки корня, отслоен лоскут. Трепанация кортикальной пластинки шаровидным бором. Резекция верхушки корня на 3 мм под углом 90°. Цистэктомия очага. Ретроградное пломбирование цементом МТА (минерал триоксид агрегат). Контроль гемостаза. Ушивание раны узловыми швами Монофиламент 5-0. Рекомендации даны.";
export const PERICORONITIS_NORM_TEXT = "Инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 1.7 мл. Иссечение воспаленного слизистого капюшона над коронкой ретинированного зуба скальпелем. Промывание антисептиками (хлоргексидин 0.05%), йодоформная турунда. Гемостаз полный. Рекомендации даны.";
export const ANKYLOS_SURGERY_SPEC: SurgeryImplantSystemSpec = {
	id: "ankylos",
	brandName: "Ankylos",
	unitCostRub: 28000,
	popularLines: ["C/X TissueCare"],
	platformName: "Коническое TissueCare Cone (Морзе)",
	screwdriverType: "1.0 mm Hex / Ankylos Screwdriver",
	screwdriverAliasRu: "Шестигранник 1.0 мм (Ankylos)",
	minTorqueNcm: 25,
	defaultTorqueNcm: 35,
	maxSafeTorqueNcm: 45,
	isqOptimalRange: "68–85",
	standardDiametersMm: [3.5, 4.5, 5.5, 7.0],
	standardLengthsMm: [6.6, 8.0, 9.5, 11.0, 14.0],
	defaultDiameterMm: 4.5,
	defaultLengthMm: 9.5,
	defaultArticle: "ANK-4595",
	defaultLotNumber: "LOT-ANK-2024",
	defaultSerialNumber: "SN-ANK-01",
	defaultExpirationDate: "2029-12-31",
	implantCostKopecks: 2800000n,
	patientPriceKopecks: 5500000n,
};

/**
 * Мандат 8bi: спецификации систем с демо-гейтом на fabricated лоты/штрихкоды/сроки.
 * Функция (не константа): демо-гейт isDemoShowcaseMode() вычисляется на момент вызова.
 * В боевом режиме lotNumber/serialNumber/expirationDate — пустые честные значения.
 */
export function getSurgeryImplantSystems(): readonly SurgeryImplantSystemSpec[] {
	return [
		...Object.values(CANONICAL_IMPLANT_SYSTEMS).map((sys) => {
		const id = sys.id;
		const brandName = sys.brandName;

		// Мандат 8bi: fabricated лоты/штрихкоды/сроки — только в демо-витрине; в бою — пустые честные значения
		const isDemo = isDemoShowcaseMode();
		const stockItem = getDefaultCanonicalImplantStock().find((item) =>
			item.name.toLowerCase().includes(brandName.toLowerCase()) ||
			item.id.toLowerCase().includes(id.toLowerCase()),
		);
		const lotNumber = stockItem?.lotNumber || (isDemo ? `LOT-${id.slice(0, 3).toUpperCase()}-2024` : "");
		const serialNumber = stockItem?.barcode ? stockItem.barcode.slice(-9) : (isDemo ? `SN-${id.slice(0, 3).toUpperCase()}-01` : "");
		const expirationDate = stockItem?.expirationDate || (isDemo ? "2029-12-31" : "");
		const unitCostRub = kopecksToRubles(sys.implantCostKopecks);

		return {
			id,
			brandName,
			unitCostRub,
			popularLines: [sys.lineName],
			platformName: sys.connectionDescription,
			screwdriverType: sys.screwdriverType,
			screwdriverAliasRu: sys.screwdriverAliasRu,
			minTorqueNcm: sys.minInsertionTorqueNcm,
			defaultTorqueNcm: sys.defaultTorqueNcm,
			maxSafeTorqueNcm: sys.maxSafeTorqueNcm,
			isqOptimalRange: `${sys.recommendedIsqRange[0]}–${sys.recommendedIsqRange[1]}`,
			standardDiametersMm: sys.diametersMm,
			standardLengthsMm: sys.lengthsMm,
			defaultDiameterMm: sys.defaultDiameterMm,
			defaultLengthMm: sys.defaultLengthMm,
			defaultArticle: stockItem?.sku || `${sys.defaultArticlePrefix}`,
			defaultLotNumber: lotNumber,
			defaultSerialNumber: serialNumber,
			defaultExpirationDate: expirationDate,
			implantCostKopecks: sys.implantCostKopecks,
			patientPriceKopecks: sys.patientPriceKopecks,
		};
	}),
		...(Object.values(CANONICAL_IMPLANT_SYSTEMS).some((sys) => sys.id === "ankylos") ? [] : [ANKYLOS_SURGERY_SPEC]),
	];
}

/**
 * Мандат 8bi: дефолтные складские партии имплантов — демо-витрина за isDemoShowcaseMode().
 * В боевом режиме — пустой список и честное пустое состояние UI (данные приходят из API склада).
 */
export function getSurgeryDefaultBatches(): readonly SurgeryWarehouseBatchItem[] {
	return getDefaultCanonicalImplantStock().map((item) => {
		const match = item.name.match(/Ø(\d+(?:\.\d+)?)[xх](\d+(?:\.\d+)?)мм/i);
		const diameterMm = match?.[1] ? parseFloat(match[1]) : 4.0;
		const lengthMm = match?.[2] ? parseFloat(match[2]) : 10.0;
		let brand = "Корейская конусная система 11° SLA";
		let model = "SLA";
		if (item.name.includes("Straumann")) { brand = "Премиальная конусная система активного типа"; model = "Active SLA"; }
		else if (item.name.includes("Nobel")) { brand = "Кортикальная система с микрорезьбой"; model = "Parallel CC"; }
		else if (item.name.includes("Dentium")) { brand = "Система с конусным переключением платформ"; model = "Conical SLA"; }
		else if (item.name.includes("Ankylos")) { brand = "Конусная система с субкрестальной посадкой 5.7°"; model = "TissueCare"; }
		else if (item.name.includes("Astra")) { brand = "Коническая система с микрорезьбой шейки (EV)"; model = "EV"; }
		else if (item.name.includes("AnyRidge")) { brand = "Система с самонарезающей резьбой"; model = "AnyRidge"; }

		return {
			id: item.id,
			brand,
			model,
			sku: item.sku || "IMP-SKU",
			lotNumber: item.lotNumber || "24LOT-01",
			serialNumber: item.barcode ? item.barcode.slice(-9) : "SN-00100",
			diameterMm,
			lengthMm,
			availableQuantity: Math.round(parseFloat(item.stockQuantity || "5")),
			expirationDate: item.expirationDate || "2029-12-31",
		};
	});
}
export const SURGERY_GRAFT_CATALOG = [
	{ id: "graft-xeno-05", name: "Ксеногенный гранулят 0.5 см³", unitPriceRub: 8500 },
	{ id: "graft-xeno-10", name: "Ксеногенный гранулят 1.0 см³", unitPriceRub: 14200 },
	{ id: "graft-allo-05", name: "Аллогенный костный матрикс", unitPriceRub: 7800 },
	{ id: "graft-auto-chip", name: "Аутогенная костная стружка", unitPriceRub: 6500 },
	{ id: "graft-synth-tcp", name: "Синтетический фосфат кальция / бета-ТКФ", unitPriceRub: 5500 },
] as const;
export const SURGERY_MEMBRANE_CATALOG = [
	{ id: "memb-collagen-2525", name: "Резорбируемая коллагеновая мембрана 25×25 мм", unitPriceRub: 15400 },
	{ id: "memb-collagen-1622", name: "Резорбируемая коллагеновая мембрана 16×22 мм", unitPriceRub: 9800 },
	{ id: "memb-pericard-1520", name: "Перикардиальная мембрана", unitPriceRub: 11200 },
	{ id: "memb-dptfe", name: "Нерассасывающаяся d-PTFE мембрана", unitPriceRub: 13500 },
] as const;
export const SURGERY_SUTURE_CATALOG = [
	{ id: "sut-pga-40", name: "Полигликолид / ПГА 4-0 (плетеный)", unitPriceRub: 950 },
	{ id: "sut-prolene-40", name: "Полипропилен 4-0 (монофиламент)", unitPriceRub: 1100 },
	{ id: "sut-silk-30", name: "Шелк 3-0", unitPriceRub: 750 },
	{ id: "sut-polyamide-50", name: "Полиамид 5-0", unitPriceRub: 850 },
] as const;

export const SURGERY_SCENARIOS: Record<SurgeryScenarioType, SurgeryScenarioDefinition> = {
	extraction: {
		id: "scen-extraction", type: "extraction", titleRu: "Удаление зуба", subtitleRu: "Простое, сложное с разъединением корней или атипичное",
		defaultToothFdi: 36, icd10: "K08.8", icd10Label: "Другие уточненные изменения зубов и опорного аппарата", serviceCode: "A16.07.001", serviceNameRu: "Удаление постоянного зуба (простое / сложное)", defaultPriceRub: 4500, defaultProtocolRu: SIMPLE_EXTRACTION_NORM_TEXT, defaultRecommendationsRu: "Марлевый тампон сплюнуть через 20 минут. Не полоскать рот 24 часа. При болях — Нимесил 1 пак. Исключить горячее, баню и нагрузки на 3 дня.",
		standardMaterials: [{ id: "mat-art-1", name: "Анестетик Артикаин 4% 1:100 000 1.7 мл", unit: "карп.", quantity: 1, isWarehouseCritical: false }, { id: "mat-sponge-1", name: "Губка гемостатическая антисептическая / коллагеновая", unit: "шт.", quantity: 1, isWarehouseCritical: false }, { id: "mat-sut-1", name: "Шовный материал рассасывающийся ПГА 4-0", unit: "шт.", quantity: 1, isWarehouseCritical: false }],
	},
	resection_periostotomy: {
		id: "scen-resection", type: "resection_periostotomy", titleRu: "Резекция / Периостотомия", subtitleRu: "Периостотомия при периостите, резекция верхушки корня (апико)",
		defaultToothFdi: 12, icd10: "K04.7", icd10Label: "Периапикальный абсцесс без свища (острый периостит)", serviceCode: "A16.07.011", serviceNameRu: "Периостотомия / Резекция верхушки корня", defaultPriceRub: 7500, defaultProtocolRu: PERIOSTOTOMY_NORM_TEXT, defaultRecommendationsRu: "Холод на щеку 15 минут каждые 2 часа в первый день. Дренаж не вытягивать. Антибиотикотерапия (Амоксиклав 1000 мг 2 р/сут). Осмотр завтра.",
		standardMaterials: [{ id: "mat-art-2", name: "Анестетик Артикаин 4% 1:100 000 1.7 мл", unit: "карп.", quantity: 1, isWarehouseCritical: false }, { id: "mat-blade-1", name: "Лезвие скальпеля стерильное #15", unit: "шт.", quantity: 1, isWarehouseCritical: false }, { id: "mat-drain-1", name: "Дренаж ленточный резиновый йодоформный", unit: "шт.", quantity: 1, isWarehouseCritical: false }],
	},
	sinus_gbr: {
		id: "scen-sinus-gbr", type: "sinus_gbr", titleRu: "Синус-лифтинг и НКР", subtitleRu: "Субантральная костная пластика, барьерная мембрана, пины",
		defaultToothFdi: 16, icd10: "K08.2", icd10Label: "Атрофия беззубого альвеолярного края", serviceCode: "A16.07.041", serviceNameRu: "Синус-лифтинг открытый (субантральная аугментация) и НКР", defaultPriceRub: 35000, defaultProtocolRu: SINUS_LIFT_GBR_NORM_TEXT, defaultRecommendationsRu: "Не сморкаться 14 дней. Капли в нос сосудосуживающие (Тизин / Отривин). Антибиотикотерапия 7 дней. Контрольный осмотр на 3 и 7 сутки.",
		standardMaterials: [{ id: "mat-art-3", name: "Анестетик Артикаин 4% 1:100 000 1.7 мл", unit: "карп.", quantity: 2, isWarehouseCritical: false }, { id: "mat-graft-1", name: "Ксеногенный костный гранулят 0.5 г", unit: "упак.", quantity: 1, isWarehouseCritical: true }, { id: "mat-memb-1", name: "Коллагеновая резорбируемая мембрана 16×22 мм", unit: "шт.", quantity: 1, isWarehouseCritical: true }, { id: "mat-pins-1", name: "Титановые микропины для фиксации мембран", unit: "шт.", quantity: 4, isWarehouseCritical: false }],
	},
	implant: {
		id: "scen-implant", type: "implant", titleRu: "Дентальная имплантация", subtitleRu: "Установка дентального имплантата с паспортом изделия",
		defaultToothFdi: 46, icd10: "K08.1", icd10Label: "Потеря зубов вследствие удаления или травмы", serviceCode: "A16.07.054", serviceNameRu: "Операция установки дентального имплантата", defaultPriceRub: 45000, defaultProtocolRu: DENTAL_IMPLANTATION_NORM_TEXT, defaultRecommendationsRu: "Холод на щеку 15 минут каждые 2 часа в первый день. Ванночки с 0.05% хлоргексидином со 2 дня. Щадящая диета 14 дней. Осмотр через 7 дней.",
		standardMaterials: [{ id: "mat-art-4", name: "Анестетик Артикаин 4% 1:100 000 1.7 мл", unit: "карп.", quantity: 1, isWarehouseCritical: false }, { id: "mat-imp-1", name: "Дентальный имплантат титановый внутрикостный", unit: "шт.", quantity: 1, isWarehouseCritical: true }, { id: "mat-cap-1", name: "Формирователь десны (ФДМ)", unit: "шт.", quantity: 1, isWarehouseCritical: false }, { id: "mat-sut-2", name: "Шовный материал рассасывающийся ПГА 4-0", unit: "шт.", quantity: 1, isWarehouseCritical: false }],
	},
};

export const SURGICAL_OPERATION_NORMS: readonly SurgicalOperationNorm[] = CANONICAL_SURGICAL_OPERATION_NORMS;
export const CANONICAL_SURGICAL_OPERATION_NORMS_ALIAS = SURGICAL_OPERATION_NORMS;

export const FALLBACK_SURGICAL_NORM: SurgicalOperationNorm = {
	id: "surgery_implant_standard",
	title: "Дентальная имплантация (Норма)",
	shortBadge: "Имплантация 35 Н·см",
	category: "implant",
	icd10: "K08.1",
	icd10Label: "Потеря зубов вследствие несчастного случая, удаления или локализованного пародонтита",
	code804n: "A16.07.054",
	service804nTitle: "Внутрикостная дентальная имплантация",
	defaultToothFdi: 46,
	standardProtocolTextRu: DENTAL_IMPLANTATION_NORM_TEXT,
	anesthesiaDefaultRu: "Инфильтрационная анестезия Артикаин 1:100 000 1.7 мл",
	postOpRecommendationsRu: "Холод на область операции 15 мин, щадящая диета 3 дня.",
	requiredMaterials: [
		{ name: "Дентальный имплантат", unit: "шт.", quantity: 1, isWarehouseCritical: true },
		{ name: "Шовный материал ПГА 4-0 с иглой", unit: "шт.", quantity: 1, isWarehouseCritical: false },
		{ name: "Стерильные перчатки хирургические", unit: "пары", quantity: 2, isWarehouseCritical: true },
	],
};

const FALLBACK_IMPLANT_SYSTEM: SurgeryImplantSystemSpec = {
	id: "osstem",
	brandName: "Osstem",
	unitCostRub: 12500,
	popularLines: ["TS III SA"],
	platformName: "Mini / Regular",
	screwdriverType: "Torx / Hex 1.2",
	screwdriverAliasRu: "Шестигранник 1.2 мм",
	minTorqueNcm: 25,
	defaultTorqueNcm: 35,
	maxSafeTorqueNcm: 50,
	isqOptimalRange: "68–85",
	standardDiametersMm: [3.5, 4.0, 4.5, 5.0],
	standardLengthsMm: [7.0, 8.5, 10.0, 11.5, 13.0],
	defaultDiameterMm: 4.0,
	defaultLengthMm: 10.0,
	defaultArticle: "TS3S4010S",
	defaultLotNumber: "LOT-OSS-2024",
	defaultSerialNumber: "SN-OSS-01",
	defaultExpirationDate: "2029-12-31",
	implantCostKopecks: 1250000n,
	patientPriceKopecks: 3500000n,
};

export function findImplantSystemById(id: string): SurgeryImplantSystemSpec | null {
	const target = id.toLowerCase().trim();
	if (!target) return null;
	const found = getSurgeryImplantSystems().find(
		(s) =>
			s.id.toLowerCase() === target ||
			s.brandName.toLowerCase() === target ||
			(target.includes("корейск") && (s.id === "osstem" || s.id === "dentium")) ||
			(target.includes("премиальн") && s.id === "straumann") ||
			(target.includes("кортикальн") && (s.id === "nobel" || s.id === "nobel_biocare")) ||
			(target.includes("переключением") && (s.id === "dentium" || s.id === "mis")) ||
			(target.includes("субкрестальн") && s.id === "ankylos") ||
			(target === "nobel" && s.id === "nobel_biocare") ||
			(target === "nobel_biocare" && (s.id === "nobel" || s.id === "nobel_biocare")) ||
			(target === "astra" && s.id === "astra_tech") ||
			(target === "astra_tech" && (s.id === "astra" || s.id === "astra_tech")),
	);
	return found ?? null;
}

export function getImplantSystemById(id: string): SurgeryImplantSystemSpec {
	return findImplantSystemById(id) ?? getSurgeryImplantSystems()[0] ?? FALLBACK_IMPLANT_SYSTEM;
}

export function computeOsteointegrationExpectedDate(
	dateIso = new Date().toISOString(),
	toothFdi = 46,
	clinicTimezone?: string | null,
): string {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const base = new Date(dateIso);
	const isMandible = toothFdi >= 31 && toothFdi <= 48;
	if (Number.isNaN(base.getTime())) {
		return getClinicTodayYmd(resolvedTz);
	}
	const parts = getClinicWallClockParts(base, resolvedTz);
	const shifted = new Date(Date.UTC(parts.year, parts.month - 1 + (isMandible ? 3 : 5), parts.day));
	return formatDateIsoInTimeZone(shifted, "UTC");
}

export interface SurgeryFinancialBreakdown {
	readonly operationPriceRub: number;
	readonly implantCostRub: number;
	readonly consumablesCostRub: number;
	readonly doctorGrossMarginRub: number;
	readonly netDoctorIncomeRub: number;
	readonly operationPriceKopecks: bigint | number;
	readonly implantCostKopecks: bigint | number;
	readonly consumablesCostKopecks: bigint | number;
	readonly doctorGrossMarginKopecks: bigint | number;
	readonly netDoctorIncomeKopecks: bigint | number;
}

export const CANONICAL_SURGERY_BASE_KIT_COST_RUB = 1550;
export const CANONICAL_EXTRACTION_CONSUMABLES_COST_RUB = 1200;
export const CANONICAL_RESECTION_CONSUMABLES_COST_RUB = 1400;

export function calculateSurgeryFinancials(params: {
	scenario: SurgeryScenarioType;
	implantBrand?: string;
	graftName?: string;
	membraneName?: string;
	sutureName?: string;
	overrideOperationPriceRub?: number | undefined;
}): SurgeryFinancialBreakdown {
	const scenario = SURGERY_SCENARIOS[params.scenario];
	const priceRub =
		typeof params.overrideOperationPriceRub === "number" && Number.isFinite(params.overrideOperationPriceRub)
			? params.overrideOperationPriceRub
			: (scenario?.defaultPriceRub ?? 45000);
	if (params.scenario === "implant") {
		const sys = params.implantBrand?.trim() ? findImplantSystemById(params.implantBrand) : null;
		const implantCostRub = sys?.unitCostRub ?? 0;
		const implantCostKopecks = sys?.implantCostKopecks ? Number(sys.implantCostKopecks) : rublesToKopecks(implantCostRub);
		const sutureTrimmed = params.sutureName?.trim() || "";
		const suture = sutureTrimmed
			? SURGERY_SUTURE_CATALOG.find((s) =>
					s.name === sutureTrimmed ||
					s.id === sutureTrimmed ||
					sutureTrimmed.toLowerCase().includes("prolene") ||
					sutureTrimmed.toLowerCase().includes("викрил") ||
					sutureTrimmed.toLowerCase().includes("пга") ||
					sutureTrimmed.toLowerCase().includes("монофиламент"),
				)
			: undefined;
		const graftTrimmed = params.graftName?.trim() || "";
		const graft = graftTrimmed
			? SURGERY_GRAFT_CATALOG.find((g) =>
					g.name === graftTrimmed ||
					g.id === graftTrimmed ||
					graftTrimmed.toLowerCase().includes("bio-oss") ||
					graftTrimmed.toLowerCase().includes("ксено"),
				)
			: undefined;
		const membraneTrimmed = params.membraneName?.trim() || "";
		const membrane = membraneTrimmed
			? SURGERY_MEMBRANE_CATALOG.find((m) =>
					m.name === membraneTrimmed ||
					m.id === membraneTrimmed ||
					membraneTrimmed.toLowerCase().includes("bio-gide") ||
					membraneTrimmed.toLowerCase().includes("коллаген"),
				)
			: undefined;
		const sutureCost = suture ? suture.unitPriceRub : 0;
		const graftCost = graft ? graft.unitPriceRub : 0;
		const membraneCost = membrane ? membrane.unitPriceRub : 0;
		const baseKitCost = CANONICAL_SURGERY_BASE_KIT_COST_RUB;
		const consumablesCostRub = sutureCost + graftCost + membraneCost + baseKitCost;
		const consumablesCostKopecks = rublesToKopecks(consumablesCostRub);
		const operationPriceKopecks = rublesToKopecks(priceRub);
		const totalDirectCostKopecks = implantCostKopecks + consumablesCostKopecks;
		const doctorGrossMarginKopecks = Math.max(0, operationPriceKopecks - totalDirectCostKopecks);
		const doctorGrossMarginRub = Math.round(kopecksToRubles(doctorGrossMarginKopecks));
		return {
			operationPriceRub: priceRub,
			implantCostRub,
			consumablesCostRub,
			doctorGrossMarginRub,
			netDoctorIncomeRub: doctorGrossMarginRub,
			operationPriceKopecks,
			implantCostKopecks,
			consumablesCostKopecks,
			doctorGrossMarginKopecks,
			netDoctorIncomeKopecks: doctorGrossMarginKopecks,
		};
	}
	let consumablesCostRub = CANONICAL_EXTRACTION_CONSUMABLES_COST_RUB;
	if (params.scenario === "sinus_gbr") {
		const graftTrimmed = params.graftName?.trim() || "";
		const graft = graftTrimmed
			? SURGERY_GRAFT_CATALOG.find((g) =>
					g.name === graftTrimmed ||
					g.id === graftTrimmed ||
					graftTrimmed.toLowerCase().includes("bio-oss") ||
					graftTrimmed.toLowerCase().includes("ксено"),
				)
			: SURGERY_GRAFT_CATALOG[0];

		const membraneTrimmed = params.membraneName?.trim() || "";
		const membrane = membraneTrimmed
			? SURGERY_MEMBRANE_CATALOG.find((m) =>
					m.name === membraneTrimmed ||
					m.id === membraneTrimmed ||
					membraneTrimmed.toLowerCase().includes("bio-gide") ||
					membraneTrimmed.toLowerCase().includes("коллаген"),
				)
			: SURGERY_MEMBRANE_CATALOG[0];

		const sutureTrimmed = params.sutureName?.trim() || "";
		const suture = sutureTrimmed
			? SURGERY_SUTURE_CATALOG.find((s) =>
					s.name === sutureTrimmed ||
					s.id === sutureTrimmed ||
					sutureTrimmed.toLowerCase().includes("prolene") ||
					sutureTrimmed.toLowerCase().includes("викрил") ||
					sutureTrimmed.toLowerCase().includes("пга") ||
					sutureTrimmed.toLowerCase().includes("монофиламент"),
				)
			: undefined;
		consumablesCostRub = (graft?.unitPriceRub ?? 8500) + (membrane?.unitPriceRub ?? 9800) + (suture?.unitPriceRub ?? 950) + CANONICAL_SURGERY_BASE_KIT_COST_RUB;
	} else if (params.scenario === "resection_periostotomy") {
		consumablesCostRub = CANONICAL_RESECTION_CONSUMABLES_COST_RUB;
	}
	const operationPriceKopecks = rublesToKopecks(priceRub);
	const consumablesCostKopecks = rublesToKopecks(consumablesCostRub);
	const doctorGrossMarginKopecks = Math.max(0, operationPriceKopecks - consumablesCostKopecks);
	const doctorGrossMarginRub = Math.round(kopecksToRubles(doctorGrossMarginKopecks));
	return {
		operationPriceRub: priceRub,
		implantCostRub: 0,
		consumablesCostRub,
		doctorGrossMarginRub,
		netDoctorIncomeRub: doctorGrossMarginRub,
		operationPriceKopecks,
		implantCostKopecks: 0,
		consumablesCostKopecks,
		doctorGrossMarginKopecks,
		netDoctorIncomeKopecks: doctorGrossMarginKopecks,
	};
}

export function createDefaultPassportRecord(params: {
	toothFdi: number; brand: string; patientName: string; patientId: string; doctorName: string; capType?: SurgeryCapType; torqueNcm?: number;
}) {
	const sys = getImplantSystemById(params.brand);
	return {
		passportId: `PASSPORT-${params.toothFdi}-${Date.now().toString().slice(-6)}`, toothFdi: params.toothFdi, brand: sys.brandName,
		torqueNcm: params.torqueNcm ?? sys.defaultTorqueNcm, capType: params.capType ?? "fdm", lotNumber: sys.defaultLotNumber, serialNumber: sys.defaultSerialNumber, patientName: params.patientName, patientId: params.patientId, doctorName: params.doctorName, diameterMm: sys.defaultDiameterMm, lengthMm: sys.defaultLengthMm, warrantyYears: 10,
	};
}

/**
 * Канонический реэкспорт функции проверки мягкого овердрафта из @dental/shared (Мандаты 8e, 8v, 8bf).
 * Исключает расхождение бизнес-логики и дублирование кода.
 */
export { evaluateWarehouseOverdraft };
export const evaluateSurgerySoftOverdraft = evaluateWarehouseOverdraft;


export function buildStandardExtractionProtocolText(params: {
	toothFdi?: number; complexity?: ExtractionComplexity; hemostasis?: readonly SurgicalHemostasisMethod[];
	sutureMaterial?: string; anesthesia?: string; postOpXray?: boolean;
} = {}): string {
	const toothStr = params.toothFdi ? `зуба FDI #${params.toothFdi}` : "зуба";
	const complexity = params.complexity ?? "simple";
	const hemo = params.hemostasis ?? ["alvogyl", "tampon"];
	const suture = params.sutureMaterial || "ПГА 4-0";
	const hemoParts: string[] = [];
	if (hemo.includes("alvogyl")) hemoParts.push("в лунку внесен антисептический йодоформный компресс");
	if (hemo.includes("hemostatic_sponge")) hemoParts.push("лунка заполнена рассасывающейся гемостатической коллагеновой губкой");
	if (hemo.includes("vicryl_suture") || complexity === "complex" || complexity === "impacted_dystopic") hemoParts.push(`края раны сближены, наложены узловые швы (${suture})`);
	if (hemo.includes("tampon")) hemoParts.push("наложен давящий марлевый тампон на 20 минут");
	const hemoText = hemoParts.length > 0 ? `Местный гемостаз: ${hemoParts.join(", ")}.` : "Местный гемостаз: в лунку внесен антисептический йодоформный компресс, наложен давящий марлевый тампон.";
	const xrayText = params.postOpXray ? " Выполнен контрольный радиовизиографический снимок: остатков корней и инородных тел в лунке нет." : "";
	if (complexity === "complex") {
		const anesth = params.anesthesia || "Инфильтрационная и проводниковая анестезия Sol. Articaini 4% 1:100 000 — 3.4 мл.";
		return `${anesth} Разрез слизистой в области ${toothStr}, отслоен лоскут. Сепарация корней твердосплавным бором Lindemann с водяным охлаждением физраствором. Атравматичная люксация фрагментов корней элеватором, удаление корней щипцами. Тщательный кюретаж лунки острой ложкой, удаление грануляций. Антисептическая обработка 0.05% раствором хлоргексидина. ${hemoText} Гемостаз полный.${xrayText} Рекомендации даны.`;
	}
	if (complexity === "impacted_dystopic") {
		const anesth = params.anesthesia || "Проводниковая торусальная и инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 3.4 мл.";
		return `${anesth} Разрез слизистой в проекции ретинированного ${toothStr}, выкраивание лоскута. Трепанация кортикальной пластинки, сепарация коронки и корней бором Lindemann с водяным охлаждением. Атравматичная люксация элеватором и извлечение фрагментов. Тщательный кюретаж лунки. Антисептическая обработка 0.05% хлоргексидином. ${hemoText} Гемостаз полный.${xrayText} Рекомендации даны.`;
	}
	const anesth = params.anesthesia || "Инфильтрационная анестезия Sol. Articaini 4% 1:100 000 — 1.7 мл.";
	return `${anesth} Круговая связка ${toothStr} отслоена гладилкой. Наложены щипцы / элеватор, продвинуты под десну, фиксированы. Люксация элеватором и ротация щипцами. Тракция зуба из альвеолы. Тщательный кюретаж лунки острой ложкой, ревизия, удаление грануляций. Антисептическая обработка 0.05% хлоргексидином. ${hemoText} Гемостаз полный.${xrayText} Рекомендации даны.`;
}

export function buildStandardImplantationProtocolText(params: StandardImplantationParams = {}): string {
	const toothStr = params.toothFdi ? `зуба FDI #${params.toothFdi}` : "имплантации";
	const brand = params.brand || "Корейская конусная система 11° SLA";
	const model = params.model ? ` ${params.model}` : "";
	const dia = params.diameterMm ?? 4.0;
	const len = params.lengthMm ?? 10.0;
	const torque = params.torqueNcm ?? 35;
	const isq = params.isq ?? 72;
	const densityStr = params.boneDensity ? ` Плотность кости по Misch: ${params.boneDensity}.` : "";
	const lotSnStr = params.lotNumber || params.serialNumber ? ` LOT: ${params.lotNumber || "—"}, SN: ${params.serialNumber || "—"}.` : "";
	const capStr = params.capType === "plug" ? "Установлен винт-заглушка (двухэтапный протокол с ушиванием наглухо)." : "Установлен формирователь десны (ФДМ).";
	const suture = params.sutureMaterial || "Монофиламент 4-0";
	const xrayStr = params.postOpXray !== false ? " Выполнен контрольный прицельный радиовизиографический снимок: положение имплантата правильное, субкрестально 0.5 мм." : "";
	return `Инфильтрационная анестезия Артикаин 1:100 000 — 1.7 мл. Разрез по гребню альвеолярного отростка в области ${toothStr}, отслоен слизисто-надкостничный лоскут. Препарирование ложа фрезами по хирургическому протоколу ${brand} с обильным охлаждением стерильным 0.9% NaCl (800 об/мин). Установлен дентальный имплантат ${brand}${model} Ø ${dia} × ${len} мм.${densityStr}${lotSnStr} Первичная торк-стабильность ${torque} Н·см, RFA стабильность ISQ ${isq} (высокая первичная фиксация). ${capStr} Мобилизация лоскута, наложены узловые швы ${suture} без натяжения. Гемостаз полный.${xrayStr} Рекомендации выданы.`;
}

export function getExtractionSurgicalServices(params: {
	complexity: ExtractionComplexity; toothFdi?: number; hemostasis?: readonly SurgicalHemostasisMethod[]; sutureMaterial?: string;
}): readonly SurgicalServiceItem[] {
	const tooth = params.toothFdi; const comp = params.complexity; const hemo = params.hemostasis || [];
	let primaryCode: string = EXTRACTION_SURGICAL_CODES.SIMPLE;
	let primaryName = "Удаление постоянного зуба (простое)";
	let primaryPrice = 3500;

	if (comp === "atraumatic") {
		primaryCode = EXTRACTION_SURGICAL_CODES.ATRAUMATIC;
		primaryName = "Атравматичное удаление зуба люксатором";
		primaryPrice = 4500;
	} else if (comp === "complex") {
		primaryCode = EXTRACTION_SURGICAL_CODES.COMPLEX_SEPARATION;
		primaryName = "Удаление зуба сложное с разъединением корней";
		primaryPrice = 6000;
	} else if (comp === "impacted_dystopic") {
		primaryCode = EXTRACTION_SURGICAL_CODES.IMPACTED_DYSTOPIC;
		primaryName = "Операция удаления ретинированного / дистопированного зуба";
		primaryPrice = 9500;
	} else if (comp === "socket_preservation") {
		primaryCode = EXTRACTION_SURGICAL_CODES.ATRAUMATIC;
		primaryName = "Атравматичное удаление зуба под консервацию лунки";
		primaryPrice = 4500;
	} else if (comp === "alveolitis") {
		primaryCode = EXTRACTION_SURGICAL_CODES.ALVEOLITIS_CURETTAGE;
		primaryName = "Кюретаж лунки удаленного зуба при альвеолите";
		primaryPrice = 2500;
	}

	const primaryPriceKopecks = BigInt(rublesToKopecks(primaryPrice));
	const items: SurgicalServiceItem[] = [
		{ code: primaryCode, nameRu: primaryName, name: primaryName, priceRub: primaryPrice, priceKopecks: primaryPriceKopecks, quantity: 1, suggestedPriceRub: primaryPrice, toothNumber: tooth, stageKind: "stage_2_surgery" as const, isPrimary: true },
	];

	if (comp === "socket_preservation") {
		items.push({
			code: EXTRACTION_SURGICAL_CODES.SOCKET_PRESERVATION,
			nameRu: "Консервация лунки остеопластическим коллагеновым конусом",
			name: "Консервация лунки остеопластическим коллагеновым конусом",
			priceRub: 6000,
			priceKopecks: 600000n,
			quantity: 1,
			suggestedPriceRub: 6000,
			toothNumber: tooth,
			stageKind: "stage_2_surgery" as const,
		});
	} else if (comp !== "alveolitis") {
		items.push({
			code: EXTRACTION_SURGICAL_CODES.CURETTAGE,
			nameRu: "Кюретаж лунки удаленного зуба (ревизия и гемостаз)",
			name: "Кюретаж лунки удаленного зуба (ревизия и гемостаз)",
			priceRub: 1200,
			priceKopecks: 120000n,
			quantity: 1,
			suggestedPriceRub: 1200,
			toothNumber: tooth,
			stageKind: "stage_2_surgery" as const,
		});
	}

	if (comp === "complex" || comp === "impacted_dystopic" || comp === "socket_preservation" || hemo.includes("vicryl_suture")) {
		const sutName = params.sutureMaterial || "ПГА 4-0";
		items.push({
			code: EXTRACTION_SURGICAL_CODES.SUTURE_VICRYL,
			nameRu: `Наложение шва на слизистую оболочку рта (${sutName})`,
			name: `Наложение шва на слизистую оболочку рта (${sutName})`,
			priceRub: 1500,
			priceKopecks: 150000n,
			quantity: 1,
			suggestedPriceRub: 1500,
			toothNumber: tooth,
			stageKind: "stage_2_surgery" as const,
		});
	}

	const isCond = comp === "impacted_dystopic";
	const anesthPrice = isCond ? 1200 : 900;
	items.push({
		code: isCond ? EXTRACTION_SURGICAL_CODES.ANESTHESIA_CONDUCTION : EXTRACTION_SURGICAL_CODES.ANESTHESIA_INFILTRATION,
		nameRu: isCond ? "Проводниковая (торусальная) анестезия (Артикаин)" : "Инфильтрационная анестезия (Артикаин 1:100 000)",
		name: isCond ? "Проводниковая (торусальная) анестезия (Артикаин)" : "Инфильтрационная анестезия (Артикаин 1:100 000)",
		priceRub: anesthPrice,
		priceKopecks: BigInt(rublesToKopecks(anesthPrice)),
		quantity: 1,
		suggestedPriceRub: anesthPrice,
		toothNumber: tooth,
		stageKind: "stage_2_surgery" as const,
	});
	return items;
}
export const getExtractionServices = getExtractionSurgicalServices;
/** @deprecated Use getExtractionServices instead (Mandate 8x) */
export const getExtractionServices804n = getExtractionSurgicalServices;

export function getSinusGbrSurgicalServices(params: { isClosedSinus: boolean; toothFdi?: number; membrane?: string; hasPins?: boolean }): readonly SurgicalServiceItem[] {
	const tooth = params.toothFdi;
	const isClosed = params.isClosedSinus;
	const items: SurgicalServiceItem[] = [
		isClosed
			? {
				code: EXTRACTION_SURGICAL_CODES.SINUS_LIFT,
				nameRu: "Синус-лифтинг закрытый",
				name: "Синус-лифтинг закрытый",
				priceRub: 18000,
				priceKopecks: 1800000n,
				quantity: 1,
				suggestedPriceRub: 18000,
				toothNumber: tooth,
				stageKind: "stage_2_surgery" as const,
				isPrimary: true,
			}
			: {
				code: EXTRACTION_SURGICAL_CODES.BONE_GRAFT,
				nameRu: "Костная пластика (синус-лифтинг и НКР)",
				name: "Костная пластика (синус-лифтинг и НКР)",
				priceRub: 35000,
				priceKopecks: 3500000n,
				quantity: 1,
				suggestedPriceRub: 35000,
				toothNumber: tooth,
				stageKind: "stage_2_surgery" as const,
				isPrimary: true,
			},
	];

	const membraneLower = params.membrane?.toLowerCase() || "";
	const hasMembrane =
		!isClosed &&
		Boolean(params.membrane) &&
		membraneLower !== "none" &&
		!membraneLower.includes("без мембраны");

	if (hasMembrane) {
		const membName = params.membrane || "Коллагеновая мембрана 25×25 мм";
		items.push({
			code: "A16.07.041.002",
			nameRu: `Фиксация барьерной мембраны (${membName})`,
			name: `Фиксация барьерной мембраны (${membName})`,
			priceRub: 25000,
			priceKopecks: 2500000n,
			quantity: 1,
			suggestedPriceRub: 25000,
			toothNumber: tooth,
			stageKind: "stage_2_surgery" as const,
		});
	}

	items.push(
		{
			code: EXTRACTION_SURGICAL_CODES.SUTURE_VICRYL,
			nameRu: "Шовный материал ПГА 4-0",
			name: "Шовный материал ПГА 4-0",
			priceRub: 1500,
			priceKopecks: 150000n,
			quantity: 1,
			suggestedPriceRub: 1500,
			toothNumber: tooth,
			stageKind: "stage_2_surgery" as const,
		},
		{
			code: EXTRACTION_SURGICAL_CODES.ANESTHESIA_INFILTRATION,
			nameRu: "Инфильтрационная анестезия",
			name: "Инфильтрационная анестезия",
			priceRub: 900,
			priceKopecks: 90000n,
			quantity: 1,
			suggestedPriceRub: 900,
			toothNumber: tooth,
			stageKind: "stage_2_surgery" as const,
		},
	);

	return items;
}
export const getSinusGbrServices = getSinusGbrSurgicalServices;
/** @deprecated Use getSinusGbrServices instead (Mandate 8x) */
export const getSinusGbrServices804n = getSinusGbrSurgicalServices;

export function buildPostExtractionMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (зуб #${params.toothFdi})` : "";
	const greeting = params.patientName ? `Уважаемый(ая) ${params.patientName}!\n\n` : "";
	const suturesStr = params.hasSutures || params.complexity === "complex" || params.complexity === "impacted_dystopic"
		? `\n7. ШВЫ: Наложены швы. Снятие швов через ${params.sutureRemovalDays ?? "7-10"} дней. Не трогать швы языком и зубочистками.` : "";
	return (
		`${greeting}ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ УДАЛЕНИЯ ЗУБА${toothStr}\n\nДля благополучного заживления лунки строго соблюдайте следующие правила:\n\n` +
		"1. МАРЛЕВЫЙ ТАМПОН: Сплюнуть через 20 минут после окончания операции.\n2. ХОЛОД: Прикладывать сухой холод к щеке на 15 минут с перерывами 30-40 минут в первые 2-3 часа.\n" +
		"3. НЕ ГРЕТЬ: Категорически запрещено греть щеку, прикладывать компрессы, посещать баню, сауну и принимать горячую ванну 3 дня.\n" +
		"4. НЕ ПОЛОСКАТЬ: Не полоскать полость рта в первые 24 часа, чтобы не вымыть кровяной сгусток из лунки. Не пить через трубочку, не сплевывать активно.\n" +
		"5. ПИТАНИЕ: Прием пищи через 2 часа после операции (когда полностью отойдет анестезия). Исключить твердое, горячее и острое на 3 дня. Жевать на противоположной стороне.\n" +
		"6. ОБЕЗБОЛИВАНИЕ: При болях принять назначенный препарат (Нимесил 1 пакетик или Ибупрофен 400 мг) после еды." + suturesStr +
		"\n\nПри продолжающемся кровотечении, нарастающем отеке или температуре выше 38°C немедленно обратитесь в клинику." +
		(params.doctorName ? `\nЛечащий врач: ${params.doctorName}` : "") + (params.clinicPhone ? `\nТелефон клиники: ${params.clinicPhone}` : "")
	).trim();
}

export function buildPostImplantMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (область зуба #${params.toothFdi})` : "";
	const brandStr = params.implantBrand ? ` [${params.implantBrand}]` : "";
	const greeting = params.patientName ? `Уважаемый(ая) ${params.patientName}!\n\n` : "";
	const capStr = params.capType === "plug" ? "Установлен винт-заглушка с ушиванием раны наглухо. Формирователь десны будет установлен на втором этапе через 3-4 месяца." : "Установлен формирователь десны (ФДМ). Не накусывать на него твердую пищу и не расшатывать языком.";
	return (
		`${greeting}ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ УСТАНОВКИ ИМПЛАНТАТА${toothStr}${brandStr}\n\nДля успешной остеоинтеграции имплантата строго соблюдайте рекомендации:\n\n` +
		"1. ХОЛОД: Прикладывать сухой холод к щеке в проекции операции на 15 минут с перерывами 30 минут в течение первых суток.\n" +
		"2. АНТИСЕПТИЧЕСКИЙ РЕЖИМ: С первых суток делать пассивные ротовые ванночки раствором хлоргексидина 0.05% по 1 минуте 3 раза в день после еды (не полоскать активно!).\n" +
		"3. ДИЕТА: Щадящая теплая мягкая пища на 7-10 дней. Категорически исключить жевание на оперированной стороне. Запрещены семечки, орехи, сухари.\n" +
		"4. ФИЗИЧЕСКИЙ ПОКОЙ: Исключить занятия спортом, подъем тяжестей, посещение бани, сауны, бассейна и авиаперелеты на 7 дней.\n" +
		"5. ГИГИЕНА: Зубы чистить мягкой щеткой со 2-го дня, аккуратно обходя оперированную зону.\n" +
		`6. ШВЫ И ФОРМИРОВАТЕЛЬ: ${capStr} Наложены швы. Снятие швов через 10-14 дней.\n` +
		"7. МЕДИКАМЕНТЫ: Принимать назначенные антибактериальные и противовоспалительные препараты строго по рецептурной схеме.\n\n" +
		"При появлении пульсирующей боли, выраженного отека или повышении температуры немедленно свяжитесь с клиникой." +
		(params.doctorName ? `\nЛечащий хирург-имплантолог: ${params.doctorName}` : "") + (params.clinicPhone ? `\nТелефон клиники: ${params.clinicPhone}` : "")
	).trim();
}

export function buildPostSinusGbrMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (область зуба #${params.toothFdi})` : "";
	const greeting = params.patientName ? `Уважаемый(ая) ${params.patientName}!\n\n` : "";
	return (
		`${greeting}ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ СИНУС-ЛИФТИНГА И КОСТНОЙ ПЛАСТИКИ${toothStr}\n\nДля сохранения целостности мембраны Шнайдера и костного графта соблюдайте строгий режим:\n\n` +
		"1. КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО СМОРКАТЬСЯ: Не сморкаться в течение 14 дней! При чихании открывать рот, не зажимая нос.\n" +
		"2. ЗАПРЕТ ПЕРЕПАДОВ ДАВЛЕНИЯ: Запрещены авиаперелеты, дайвинг, ныряние, надувание шаров и питье через соломинку 14 дней.\n" +
		"3. ХОЛОД: Сухой холод к щеке на 15 минут каждые 1-2 часа в первый день.\n" +
		"4. КАПЛИ В НОС: Применять сосудосуживающие назальные капли по схеме врача 5-7 дней для обеспечения дренажа соустья пазухи.\n" +
		"5. АНТИБАКТЕРИАЛЬНАЯ ТЕРАПИЯ: Полный курс антибиотикотерапии без перерывов.\n" +
		"6. ДИЕТА И ПОКОЙ: Исключить горячее, алкоголь, жесткую пищу, сауну и баню на 14 дней. Не надувать щеки.\n7. ШВЫ: Снятие швов через 12-14 дней.\n\n" +
		"При появлении заложенности пазухи, кровянистых выделений из носа или лихорадки срочно свяжитесь с хирургом." +
		(params.doctorName ? `\nЛечащий хирург: ${params.doctorName}` : "") + (params.clinicPhone ? `\nТелефон клиники: ${params.clinicPhone}` : "")
	).trim();
}

export function buildPostPeriostotomyMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (область зуба #${params.toothFdi})` : "";
	const greeting = params.patientName ? `Уважаемый(ая) ${params.patientName}!\n\n` : "";
	return (
		`${greeting}ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ ПЕРИОСТОТОМИИ (ВСКРЫТИЯ ВОСПАЛЕНИЯ)${toothStr}\n\nПравила реабилитации после дренирования воспалительного очага:\n\n` +
		"1. ДРЕНАЖ: В рану установлен резиновый ленточный дренаж для оттока экссудата. Категорически запрещено извлекать или трогать его языком!\n" +
		"2. НЕ ГРЕТЬ ЩЕКУ: Запрещены компрессы, грелки, теплые шарфы, баня и горячий душ! Тепло провоцирует распространение гноя.\n" +
		"3. РОТОВЫЕ ВАННОЧКИ: Теплый раствор антисептика (хлоргексидин 0.05% или мирамистин) держать во рту на стороне разреза по 1-2 мин 5 раз в день.\n" +
		"4. ХОЛОД: Сухой холод к щеке на 15 минут с перерывами 40 минут в первые сутки.\n5. МЕДИКАМЕНТЫ: Прием антибиотиков и противовоспалительных строго по схеме.\n" +
		"6. ОБЯЗАТЕЛЬНАЯ ЯВКА: Завтра явка на осмотр, ревизию раны и смену/удаление дренажа.\n\n" +
		"При нарастании отека, затруднении глотания или открывания рта — экстренный визит в клинику." +
		(params.doctorName ? `\nЛечащий врач: ${params.doctorName}` : "") + (params.clinicPhone ? `\nТелефон клиники: ${params.clinicPhone}` : "")
	).trim();
}

export function buildSurgicalPostOpMemoText(scenario: SurgeryScenarioType, params: SurgicalMemoParams = {}): string {
	switch (scenario) {
		case "implant": return buildPostImplantMemoText(params);
		case "sinus_gbr": return buildPostSinusGbrMemoText(params);
		case "resection_periostotomy": return buildPostPeriostotomyMemoText(params);
		case "extraction": default: return buildPostExtractionMemoText(params);
	}
}

export function buildSurgicalDiaryEntry(params: {
	patientName?: string; patientId?: string; doctorName?: string; toothFdi?: number; protocolText: string;
	recommendations?: string; implantDetails?: { brand: string; diameterMm: number; lengthMm: number; torqueNcm: number; lot?: string };
}): string {
	const toothStr = params.toothFdi ? `Зуб FDI #${params.toothFdi}` : "Область вмешательства";
	const nowStr = new Date().toLocaleDateString("ru-RU");
	const implantBlock = params.implantDetails ? `\nСПЕЦИФИКАЦИЯ ИМПЛАНТАТА:\nСистема: ${params.implantDetails.brand} Ø ${params.implantDetails.diameterMm} x ${params.implantDetails.lengthMm} мм\nТорк: ${params.implantDetails.torqueNcm} Н·см\n` + (params.implantDetails.lot ? `LOT: ${params.implantDetails.lot}\n` : "") : "";
	const recoBlock = params.recommendations ? `\nНАЗНАЧЕНИЯ И РЕКОМЕНДАЦИИ:\n${params.recommendations}` : "";
	return `ХИРУРГИЧЕСКИЙ ПРОТОКОЛ ОПЕРАЦИИ (${toothStr})\nДата: ${nowStr} · Врач: ${params.doctorName || "Хирург"}\n\nХОД ОПЕРАЦИИ:\n${params.protocolText.trim()}\n${implantBlock}${recoBlock}`;
}

export function getSurgicalCatalogServices(norm: SurgicalOperationNorm, toothFdi?: number): readonly SurgicalServiceItem[] {
	const effectiveTooth = toothFdi ?? norm.defaultToothFdi;
	const catalog = norm.catalogServices || norm.order804nServices;
	if (catalog && catalog.length > 0) return catalog.map((s) => ({ ...s, toothNumber: effectiveTooth }));
	const code = norm.serviceCode || norm.code804n;
	const title = norm.serviceTitle || norm.service804nTitle || norm.title;
	return code ? [{ code, nameRu: title, name: title, priceRub: 3500, quantity: 1, suggestedPriceRub: 3500, toothNumber: effectiveTooth, stageKind: "stage_2_surgery", isPrimary: true }] : [];
}
/** @deprecated Use getSurgicalCatalogServices instead (Mandate 8x) */
export const getSurgicalServices804n = getSurgicalCatalogServices;

export function dispatchSurgicalServicesToInvoice(params: {
	norm?: SurgicalOperationNorm | undefined;
	toothFdi?: number | undefined;
	customServices?: readonly SurgicalServiceItem[] | undefined;
	onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
}): readonly SurgicalServiceItem[] {
	const effectiveTooth = params.toothFdi ?? params.norm?.defaultToothFdi;
	const services = params.customServices && params.customServices.length > 0
		? params.customServices.map((s) => ({ ...s, toothNumber: s.toothNumber ?? effectiveTooth }))
		: params.norm ? getSurgicalCatalogServices(params.norm, effectiveTooth) : [];
	params.onAddToInvoice?.(services);
	if (typeof window !== "undefined" && services.length > 0) {
		const idempotencyKey = crypto.randomUUID();
		emitClinicEvent("billing:add-services-to-invoice", { services, toothFdi: effectiveTooth, idempotencyKey });
		emitClinicEvent("cart:add-items", { items: services.map((s) => ({ code: s.code, name: s.nameRu || s.name, priceRub: s.priceRub, quantity: s.quantity || 1, toothNumber: effectiveTooth })), idempotencyKey });
	}
	return services;
}

export function generateSystemSurgeryLot(
	toothNumber: number | string,
	dateIso?: string,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): string {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const dateStr = dateIso
		? dateIso.slice(0, 10).replace(/-/g, "")
		: getClinicTodayYmd(resolvedTz, referenceDate).replace(/-/g, "");
	const primaryTooth = String(toothNumber).split(/[,;\s]+/)[0] || "46";
	return `LOT-SYS-${dateStr}-T${primaryTooth}`;
}
