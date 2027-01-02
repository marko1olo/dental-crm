/**
 * surgeryCatalogData.ts — Единый SSOT каталог амбулаторной хирургии и паспортов имплантатов (DENTE CRM).
 * 4 канонических сценария (Удаление, Резекция/периостотомия, Синус-лифтинг/НКР, Имплантация),
 * чистая номенклатура, списание расходников с Soft Negative Overdraft, SOAP дневники и памятки (Мандаты 8b, 8e, 8n, 8x).
 */

import type { SurgicalServiceItem, SurgicalOperationNorm, SurgicalWarehouseOverdraftStatus } from "@dental/shared";
import {
	CANONICAL_SURGICAL_OPERATION_NORMS,
	CLOSED_SINUS_LIFT_NORM_TEXT,
	NORMALIZED_IMPLANT_SYSTEMS as SHARED_NORMALIZED_IMPLANT_SYSTEMS,
	kopecksToRubles,
	rublesToKopecks,
	evaluateWarehouseOverdraft,
} from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	getClinicWallClockParts,
	isValidIanaTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	CANONICAL_IMPLANT_SYSTEMS,
	getImplantDemoReferencePrice,
} from "../implants/implantCatalogData";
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
export type SurgeryCapType = "fdm" | "plug" | "";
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
	readonly patientName?: string | undefined; readonly toothFdi?: number | null | undefined; readonly doctorName?: string | undefined; readonly complexity?: ExtractionComplexity | undefined; readonly hasSutures?: boolean | undefined; readonly sutureRemovalDays?: number | undefined; readonly clinicPhone?: string | undefined; readonly implantBrand?: string | undefined; readonly capType?: "fdm" | "plug" | undefined;
}
export type PostExtractionMemoParams = SurgicalMemoParams;
export interface StandardImplantationParams {
	readonly toothFdi?: number; readonly brand?: string; readonly model?: string; readonly diameterMm?: number; readonly lengthMm?: number; readonly torqueNcm?: number; readonly isq?: number; readonly boneDensity?: string; readonly lotNumber?: string; readonly serialNumber?: string; readonly capType?: "fdm" | "plug"; readonly sutureMaterial?: string; readonly postOpXray?: boolean;
}

export const COMMON_SURGERY_TEETH = [46, 36, 16, 26, 48, 38, 18, 28, 11, 21, 14, 24, 34, 44] as const;

export const EXTRACTION_SURGICAL_CODES = {
	SIMPLE: "A16.07.001",
	ATRAUMATIC: "A16.07.001.002",
	COMPLEX_SEPARATION: "A16.07.001.003",
	IMPACTED_DYSTOPIC: "A16.07.024",
	SOCKET_PRESERVATION: "A16.07.041.001",
	ALVEOLITIS_CURETTAGE: "A16.07.013",
	SINUS_LIFT: "A16.07.041.001",
	BONE_GRAFT: "A16.07.041",
	CURETTAGE: "A16.07.013",
	SUTURE_VICRYL: "A16.07.097",
	ANESTHESIA_INFILTRATION: "B01.003.004.005",
	ANESTHESIA_CONDUCTION: "B01.003.004.002",
} as const;
/** @deprecated Use EXTRACTION_SURGICAL_CODES instead (Mandate 8x) */
export const EXTRACTION_804N_CODES = EXTRACTION_SURGICAL_CODES;

export const EXTRACTION_COMPLEXITY_OPTIONS = [
	{ id: "simple" as const, nameRu: "Простое удаление", labelRu: "Простое удаление", shortBadge: "Простое", descriptionRu: "Подвижный или однокорневой зуб щипцами и элеватором", code: EXTRACTION_SURGICAL_CODES.SIMPLE, code804n: EXTRACTION_SURGICAL_CODES.SIMPLE, priceRub: 3500 },
	{ id: "atraumatic" as const, nameRu: "Атравматичное удаление (люксатор)", labelRu: "Атравматичное удаление (люксатор)", shortBadge: "Атравматичное", descriptionRu: "Бережная экстракция люксатором с сохранением костных стенок лунки", code: EXTRACTION_SURGICAL_CODES.ATRAUMATIC, code804n: EXTRACTION_SURGICAL_CODES.ATRAUMATIC, priceRub: 4500 },
	{ id: "complex" as const, nameRu: "Сложное удаление (сепарация корней)", labelRu: "Сложное удаление (сепарация корней)", shortBadge: "Сложное", descriptionRu: "Многокорневой зуб, разъединение корней хирургическим твердосплавным бором", code: EXTRACTION_SURGICAL_CODES.COMPLEX_SEPARATION, code804n: EXTRACTION_SURGICAL_CODES.COMPLEX_SEPARATION, priceRub: 5500 },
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
export const SIMPLE_EXTRACTION_NORM_TEXT = "Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл. Круговая связка зуба отслоена. Люксация элеватором и щипцами. Атравматичная тракция зуба из альвеолы. Тщательный кюретаж лунки острой ложкой, удаление грануляций. Антисептическая обработка 0.05% хлоргексидином. Местный гемостаз: гемостатическая коллагеновая губка. Наложены узловые швы ПГА 4-0. Гемостаз полный. Рекомендации даны.";
export const COMPLEX_EXTRACTION_NORM_TEXT = "Инфильтрационная и проводниковая анестезия: артикаин 4% с эпинефрином 1:100 000 — 3.4 мл. Разрез слизистой, отслоен лоскут. Сепарация корней хирургическим твердосплавным бором с водяным охлаждением. Атравматичная люксация фрагментов корней элеватором. Тщательный кюретаж лунки, ревизия. Местный гемостаз гемостатической губкой. Рана ушита швами ПГА 4-0. Давящий марлевый тампон. Гемостаз полный. Рекомендации даны.";
export const ATYPICAL_EXTRACTION_NORM_TEXT = "Проводниковая торусальная и инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 3.4 мл. Разрез слизистой в ретромолярной области, выкраивание лоскута. Трепанация кортикальной пластинки, сепарация коронки хирургическим твердосплавным бором с охлаждением физраствором. Атравматичное извлечение фрагментов. Тщательный кюретаж лунки. Лунка заполнена гемостатической губкой. Рана ушита узловыми швами ПГА 4-0. Гемостаз полный. Рекомендации даны.";
export const SINUS_LIFT_GBR_NORM_TEXT = "Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 3.4 мл. Трапециевидный разрез в боковом отделе верхней челюсти, скелетирование передне-латеральной стенки пазухи. Формирование латерального окна пьезотомом. Аккуратная элевация мембраны Шнайдера без перфораций. В субантральное пространство внесен ксеногенный костный гранулят (0.5 г). Окно перекрыто резорбируемой коллагеновой мембраной (16×22 мм), фиксировано титановыми микропинами. Рана послойно ушита шовным материалом ПГА 4-0. Гемостаз полный. Рекомендации даны.";
export { CLOSED_SINUS_LIFT_NORM_TEXT };
export const PERIOSTOTOMY_NORM_TEXT = "Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл. Разрез слизистой и надкостницы длиной 2 см по переходной складке в проекции корня причинного зуба до кости. Эвакуация гнойного экссудата. Промывание 0.05% хлоргексидином. В рану введен перчаточный резиновый ленточный дренаж-выпускник. Гемостаз полный. Назначена антибиотикотерапия. Контрольный осмотр и смена дренажа завтра.";
export const APICOECTOMY_NORM_TEXT = "Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл. Трапециевидный разрез слизистой в проекции верхушки корня, отслоен лоскут. Трепанация кортикальной пластинки шаровидным бором. Резекция верхушки корня на 3 мм под углом 90°. Цистэктомия очага. Ретроградное пломбирование цементом МТА (минерал триоксид агрегат). Контроль гемостаза. Ушивание раны узловыми швами Монофиламент 5-0. Рекомендации даны.";
export const PERICORONITIS_NORM_TEXT = "Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл. Иссечение воспаленного слизистого капюшона над коронкой ретинированного зуба скальпелем. Промывание антисептиками (хлоргексидин 0.05%), йодоформная турунда. Гемостаз полный. Рекомендации даны.";
export function getAnkylosSurgerySpec(): SurgeryImplantSystemSpec {
	const demoPrice = getImplantDemoReferencePrice("ankylos");
	return {
		id: "ankylos",
		brandName: "Ankylos",
		unitCostRub: demoPrice ? kopecksToRubles(demoPrice.implantCostKopecks) : 0,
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
		defaultArticle: "",
		defaultLotNumber: "",
		defaultSerialNumber: "",
		defaultExpirationDate: "",
		implantCostKopecks: demoPrice?.implantCostKopecks ?? 0n,
		patientPriceKopecks: demoPrice?.patientPriceKopecks ?? 0n,
	};
}

/** @deprecated Используйте getAnkylosSurgerySpec() — в боевом режиме цены не зашиваются (Мандат 8bi). */
export const ANKYLOS_SURGERY_SPEC: SurgeryImplantSystemSpec = {
	id: "ankylos",
	brandName: "Ankylos",
	unitCostRub: 0,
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
	defaultArticle: "",
	defaultLotNumber: "",
	defaultSerialNumber: "",
	defaultExpirationDate: "",
	implantCostKopecks: 0n,
	patientPriceKopecks: 0n,
};

/**
 * Мандат 8bi: спецификации систем с демо-гейтом на fabricated лоты/штрихкоды/сроки И справочные цены.
 * Функция (не константа): демо-гейт isDemoShowcaseMode() вычисляется на момент вызова.
 * В боевом режиме lotNumber/serialNumber/expirationDate — пустые, а цены/себестоимость — 0 / 0n.
 */
export function getSurgeryImplantSystems(): readonly SurgeryImplantSystemSpec[] {
	const isDemo = isDemoShowcaseMode();
	return [
		...Object.values(CANONICAL_IMPLANT_SYSTEMS).map((sys) => {
		const id = sys.id;
		const brandName = sys.brandName;

		// Мандат 8bi: fabricated лоты/штрихкоды/сроки и справочные цены — только в демо-витрине; в бою — пустые/нулевые честные значения
		const stockItem = getDefaultCanonicalImplantStock().find((item) =>
			item.name.toLowerCase().includes(brandName.toLowerCase()) ||
			item.id.toLowerCase().includes(id.toLowerCase()),
		);
		const lotNumber = stockItem?.lotNumber || (isDemo ? `LOT-${id.slice(0, 3).toUpperCase()}-2024` : "");
		const serialNumber = stockItem?.barcode ? stockItem.barcode.slice(-9) : (isDemo ? `SN-${id.slice(0, 3).toUpperCase()}-01` : "");
		const expirationDate = stockItem?.expirationDate || (isDemo ? "2029-12-31" : "");
		const demoPrice = getImplantDemoReferencePrice(id);
		const implantCostKopecks = demoPrice?.implantCostKopecks ?? 0n;
		const patientPriceKopecks = demoPrice?.patientPriceKopecks ?? 0n;
		const unitCostRub = demoPrice ? kopecksToRubles(demoPrice.implantCostKopecks) : 0;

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
			defaultArticle: stockItem?.sku || "",
			defaultLotNumber: lotNumber,
			defaultSerialNumber: serialNumber,
			defaultExpirationDate: expirationDate,
			implantCostKopecks,
			patientPriceKopecks,
		};
	}),
		...(Object.values(CANONICAL_IMPLANT_SYSTEMS).some((sys) => sys.id === "ankylos") ? [] : [getAnkylosSurgerySpec()]),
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

		const rawQty = typeof item.stockQuantity === "string" ? item.stockQuantity.trim().replace(",", ".") : "";
		const parsedQty = rawQty ? Number(rawQty) : Number.NaN;
		const availableQuantity = Number.isFinite(parsedQty) && parsedQty >= 0 ? parsedQty : 0;
		return {
			id: item.id,
			brand,
			model,
			sku: item.sku || "",
			lotNumber: item.lotNumber || "",
			serialNumber: item.barcode ? item.barcode.slice(-9) : "",
			diameterMm,
			lengthMm,
			availableQuantity,
			expirationDate: item.expirationDate || "",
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
	{ id: "sut-pga-40", name: "Полигликолид / ПГА 4-0 (плетёный)", unitPriceRub: 950 },
	{ id: "sut-prolene-40", name: "Полипропилен 4-0 (монофиламент)", unitPriceRub: 1100 },
	{ id: "sut-silk-30", name: "Шёлк 3-0", unitPriceRub: 750 },
	{ id: "sut-polyamide-50", name: "Полиамид 5-0", unitPriceRub: 850 },
] as const;

export const SURGERY_SCENARIOS: Record<SurgeryScenarioType, SurgeryScenarioDefinition> = {
	extraction: {
		id: "scen-extraction", type: "extraction", titleRu: "Удаление зуба", subtitleRu: "Простое, сложное с разъединением корней или атипичное",
		defaultToothFdi: 36, icd10: "K08.8", icd10Label: "Другие уточненные изменения зубов и опорного аппарата", serviceCode: "A16.07.001", serviceNameRu: "Удаление постоянного зуба (простое / сложное)", defaultPriceRub: 4500, defaultProtocolRu: SIMPLE_EXTRACTION_NORM_TEXT, defaultRecommendationsRu: "Марлевый тампон сплюнуть через 20 минут. Не полоскать рот 24 часа. При болях — обезболивающий препарат по назначению врача. Исключить горячее, баню и нагрузки на 3 дня.",
		standardMaterials: [{ id: "mat-art-1", name: "Анестетик Артикаин 4% 1:100 000 1.7 мл", unit: "карп.", quantity: 1, isWarehouseCritical: false }, { id: "mat-sponge-1", name: "Губка гемостатическая антисептическая / коллагеновая", unit: "шт.", quantity: 1, isWarehouseCritical: false }, { id: "mat-sut-1", name: "Шовный материал рассасывающийся ПГА 4-0", unit: "шт.", quantity: 1, isWarehouseCritical: false }],
	},
	resection_periostotomy: {
		id: "scen-resection", type: "resection_periostotomy", titleRu: "Резекция и периостотомия", subtitleRu: "Периостотомия при периостите, резекция верхушки корня (апико)",
		defaultToothFdi: 12, icd10: "K04.7", icd10Label: "Периапикальный абсцесс без свища (острый периостит)", serviceCode: "A16.07.011", serviceNameRu: "Периостотомия и резекция верхушки корня", defaultPriceRub: 7500, defaultProtocolRu: PERIOSTOTOMY_NORM_TEXT, defaultRecommendationsRu: "Холод на щеку 15 минут каждые 2 часа в первый день. Дренаж не вытягивать. Антибиотикотерапия по назначению врача. Осмотр завтра.",
		standardMaterials: [{ id: "mat-art-2", name: "Анестетик Артикаин 4% 1:100 000 1.7 мл", unit: "карп.", quantity: 1, isWarehouseCritical: false }, { id: "mat-blade-1", name: "Лезвие скальпеля стерильное #15", unit: "шт.", quantity: 1, isWarehouseCritical: false }, { id: "mat-drain-1", name: "Дренаж ленточный резиновый йодоформный", unit: "шт.", quantity: 1, isWarehouseCritical: false }],
	},
	sinus_gbr: {
		id: "scen-sinus-gbr", type: "sinus_gbr", titleRu: "Синус-лифтинг и НКР", subtitleRu: "Субантральная костная пластика, барьерная мембрана, пины",
		defaultToothFdi: 16, icd10: "K08.2", icd10Label: "Атрофия беззубого альвеолярного края", serviceCode: "A16.07.041", serviceNameRu: "Синус-лифтинг открытый (субантральная аугментация) и НКР", defaultPriceRub: 35000, defaultProtocolRu: SINUS_LIFT_GBR_NORM_TEXT, defaultRecommendationsRu: "Не сморкаться 14 дней. Сосудосуживающие капли в нос по схеме врача. Антибиотикотерапия 7 дней. Контрольный осмотр на 3 и 7 сутки.",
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
	unitCostRub: 0,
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
	defaultArticle: "",
	defaultLotNumber: "",
	defaultSerialNumber: "",
	defaultExpirationDate: "",
	implantCostKopecks: 0n,
	patientPriceKopecks: 0n,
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
	toothFdi?: number | null,
	clinicTimezone?: string | null,
): string {
	if (typeof toothFdi !== "number" || !Number.isInteger(toothFdi)) {
		return "";
	}
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const base = new Date(dateIso);
	const isMandible = (toothFdi >= 31 && toothFdi <= 48) || (toothFdi >= 71 && toothFdi <= 85);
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
	const isDemo = isDemoShowcaseMode();
	const scenario = SURGERY_SCENARIOS[params.scenario];
	const priceRub =
		typeof params.overrideOperationPriceRub === "number" && Number.isFinite(params.overrideOperationPriceRub)
			? params.overrideOperationPriceRub
			: (isDemo ? (scenario?.defaultPriceRub ?? 45000) : 0);
	if (params.scenario === "implant") {
		const sys = params.implantBrand?.trim() ? findImplantSystemById(params.implantBrand) : null;
		const implantCostRub = isDemo ? (sys?.unitCostRub ?? 0) : 0;
		const implantCostKopecks = isDemo
			? (sys?.implantCostKopecks ? Number(sys.implantCostKopecks) : rublesToKopecks(implantCostRub))
			: 0;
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
		const sutureCost = isDemo && suture ? suture.unitPriceRub : 0;
		const graftCost = isDemo && graft ? graft.unitPriceRub : 0;
		const membraneCost = isDemo && membrane ? membrane.unitPriceRub : 0;
		const baseKitCost = isDemo ? CANONICAL_SURGERY_BASE_KIT_COST_RUB : 0;
		const consumablesCostRub = sutureCost + graftCost + membraneCost + baseKitCost;
		const consumablesCostKopecks = rublesToKopecks(consumablesCostRub);
		const operationPriceKopecks = rublesToKopecks(priceRub);
		const totalDirectCostKopecks = implantCostKopecks + consumablesCostKopecks;
		const doctorGrossMarginKopecks = isDemo ? Math.max(0, operationPriceKopecks - totalDirectCostKopecks) : 0;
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
	let consumablesCostRub = isDemo ? CANONICAL_EXTRACTION_CONSUMABLES_COST_RUB : 0;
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
		consumablesCostRub = isDemo
			? (graft?.unitPriceRub ?? 8500) + (membrane?.unitPriceRub ?? 9800) + (suture?.unitPriceRub ?? 950) + CANONICAL_SURGERY_BASE_KIT_COST_RUB
			: 0;
	} else if (params.scenario === "resection_periostotomy") {
		consumablesCostRub = isDemo ? CANONICAL_RESECTION_CONSUMABLES_COST_RUB : 0;
	}
	const operationPriceKopecks = rublesToKopecks(priceRub);
	const consumablesCostKopecks = rublesToKopecks(consumablesCostRub);
	const doctorGrossMarginKopecks = isDemo ? Math.max(0, operationPriceKopecks - consumablesCostKopecks) : 0;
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
		const anesth = params.anesthesia || "Инфильтрационная и проводниковая анестезия: артикаин 4% с эпинефрином 1:100 000 — 3.4 мл.";
		return `${anesth} Разрез слизистой в области ${toothStr}, отслоен лоскут. Сепарация корней хирургическим твердосплавным бором с водяным охлаждением физраствором. Атравматичная люксация фрагментов корней элеватором, удаление корней щипцами. Тщательный кюретаж лунки острой ложкой, удаление грануляций. Антисептическая обработка 0.05% раствором хлоргексидина. ${hemoText} Гемостаз полный.${xrayText} Рекомендации даны.`;
	}
	if (complexity === "impacted_dystopic") {
		const anesth = params.anesthesia || "Проводниковая торусальная и инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 3.4 мл.";
		return `${anesth} Разрез слизистой в проекции ретинированного ${toothStr}, выкраивание лоскута. Трепанация кортикальной пластинки, сепарация коронки и корней хирургическим твердосплавным бором с водяным охлаждением. Атравматичная люксация элеватором и извлечение фрагментов. Тщательный кюретаж лунки. Антисептическая обработка 0.05% хлоргексидином. ${hemoText} Гемостаз полный.${xrayText} Рекомендации даны.`;
	}
	const anesth = params.anesthesia || "Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл.";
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
	const isDemo = isDemoShowcaseMode();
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

	const toServiceItem = (
		code: string,
		nameRu: string,
		demoPriceRub: number,
		isPrimary?: boolean,
	): SurgicalServiceItem => ({
		code,
		nameRu,
		name: nameRu,
		priceRub: isDemo ? demoPriceRub : 0,
		...(isDemo
			? { priceKopecks: BigInt(rublesToKopecks(demoPriceRub)), suggestedPriceRub: demoPriceRub }
			: {}),
		quantity: 1,
		toothNumber: tooth,
		stageKind: "stage_2_surgery" as const,
		...(isPrimary ? { isPrimary: true } : {}),
	});

	const items: SurgicalServiceItem[] = [
		toServiceItem(primaryCode, primaryName, primaryPrice, true),
	];

	if (comp === "socket_preservation") {
		items.push(
			toServiceItem(
				EXTRACTION_SURGICAL_CODES.SOCKET_PRESERVATION,
				"Консервация лунки остеопластическим коллагеновым конусом",
				6000,
			),
		);
	} else if (comp !== "alveolitis") {
		items.push(
			toServiceItem(
				EXTRACTION_SURGICAL_CODES.CURETTAGE,
				"Кюретаж лунки удаленного зуба (ревизия и гемостаз)",
				1200,
			),
		);
	}

	if (comp === "complex" || comp === "impacted_dystopic" || comp === "socket_preservation" || hemo.includes("vicryl_suture")) {
		const sutName = params.sutureMaterial || "ПГА 4-0";
		items.push(
			toServiceItem(
				EXTRACTION_SURGICAL_CODES.SUTURE_VICRYL,
				`Наложение шва на слизистую оболочку рта (${sutName})`,
				1500,
			),
		);
	}

	const isCond = comp === "impacted_dystopic";
	const anesthPrice = isCond ? 1200 : 900;
	items.push(
		toServiceItem(
			isCond ? EXTRACTION_SURGICAL_CODES.ANESTHESIA_CONDUCTION : EXTRACTION_SURGICAL_CODES.ANESTHESIA_INFILTRATION,
			isCond ? "Проводниковая (торусальная) анестезия (Артикаин)" : "Инфильтрационная анестезия (Артикаин 1:100 000)",
			anesthPrice,
		),
	);
	return items;
}
export const getExtractionServices = getExtractionSurgicalServices;
/** @deprecated Use getExtractionServices instead (Mandate 8x) */
export const getExtractionServices804n = getExtractionSurgicalServices;

export function getSinusGbrSurgicalServices(params: { isClosedSinus: boolean; toothFdi?: number; membrane?: string; hasPins?: boolean }): readonly SurgicalServiceItem[] {
	const isDemo = isDemoShowcaseMode();
	const tooth = params.toothFdi;
	const isClosed = params.isClosedSinus;
	const toServiceItem = (
		code: string,
		nameRu: string,
		demoPriceRub: number,
		isPrimary?: boolean,
	): SurgicalServiceItem => ({
		code,
		nameRu,
		name: nameRu,
		priceRub: isDemo ? demoPriceRub : 0,
		...(isDemo
			? { priceKopecks: BigInt(rublesToKopecks(demoPriceRub)), suggestedPriceRub: demoPriceRub }
			: {}),
		quantity: 1,
		toothNumber: tooth,
		stageKind: "stage_2_surgery" as const,
		...(isPrimary ? { isPrimary: true } : {}),
	});

	const items: SurgicalServiceItem[] = [
		isClosed
			? toServiceItem(EXTRACTION_SURGICAL_CODES.SINUS_LIFT, "Синус-лифтинг закрытый", 18000, true)
			: toServiceItem(EXTRACTION_SURGICAL_CODES.BONE_GRAFT, "Костная пластика (синус-лифтинг и НКР)", 35000, true),
	];

	const membraneLower = params.membrane?.toLowerCase() || "";
	const hasMembrane =
		!isClosed &&
		Boolean(params.membrane) &&
		membraneLower !== "none" &&
		!membraneLower.includes("без мембраны");

	if (hasMembrane) {
		const membName = params.membrane || "Коллагеновая мембрана 25×25 мм";
		items.push(toServiceItem("A16.07.041.002", `Фиксация барьерной мембраны (${membName})`, 25000));
	}

	items.push(
		toServiceItem(EXTRACTION_SURGICAL_CODES.SUTURE_VICRYL, "Шовный материал ПГА 4-0", 1500),
		toServiceItem(EXTRACTION_SURGICAL_CODES.ANESTHESIA_INFILTRATION, "Инфильтрационная анестезия", 900),
	);

	return items;
}
export const getSinusGbrServices = getSinusGbrSurgicalServices;
/** @deprecated Use getSinusGbrServices instead (Mandate 8x) */
export const getSinusGbrServices804n = getSinusGbrSurgicalServices;

export function buildPostExtractionMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (зуб #${params.toothFdi})` : "";
	const intro = params.patientName
		? `${params.patientName}, вот памятка по уходу после удаления зуба${toothStr}.`
		: `Что делать после удаления зуба${toothStr}`;
	const sutureDaysLabel =
		typeof params.sutureRemovalDays === "number"
			? formatPlural("ru-RU", params.sutureRemovalDays, {
					one: "{count} день",
					few: "{count} дня",
					many: "{count} дней",
					other: "{count} дней",
				})
			: "7–10 дней";
	const suturesLine =
		params.hasSutures || params.complexity === "complex" || params.complexity === "impacted_dystopic"
			? `\n- Швы: снимем через ${sutureDaysLabel}. Не трогайте их языком и зубочистками, чтобы края лунки не разошлись.`
			: "";
	const contacts = [
		params.doctorName ? `Врач: ${params.doctorName}` : "",
		params.clinicPhone ? `Телефон клиники: ${params.clinicPhone}` : "",
	]
		.filter(Boolean)
		.join("\n");
	return (
		`${intro}\n\n` +
		"Первые 2–3 часа:\n" +
		"- Марлевый тампон: аккуратно сплюньте через 20 минут, чтобы сгусток успел сформироваться.\n" +
		"- Холод: прикладывайте сухой холод к щеке через ткань на 15 минут с перерывом 15–30 минут — это снизит отёк.\n" +
		"- Еда: не ешьте около 2 часов, пока полностью не пройдёт онемение от анестезии, иначе легко прикусить щёку или обжечься.\n\n" +
		"Можно и нужно (первые 3 дня):\n" +
		"- Ешьте тёплую мягкую пищу и жуйте на противоположной стороне.\n" +
		"- Со 2-го дня чистите соседние зубы мягкой щёткой, аккуратно обходя лунку.\n" +
		"- При боли примите назначенный обезболивающий препарат после еды (например, ибупрофен 400 мг или нимесулид по схеме врача)." +
		suturesLine +
		"\n\nНельзя (первые 3 дня):\n" +
		"- Не полощите рот активно первые 24–72 часа — так можно вымыть кровяной сгусток, который защищает лунку. Чтобы убрать остатки еды, наберите прохладную воду, спокойно подержите во рту и аккуратно сплюньте.\n" +
		"- Не пейте через трубочку и не сплёвывайте резко первые 24 часа — перепад давления смещает сгусток.\n" +
		"- Не грейте щёку, не ходите в баню, сауну и не принимайте горячую ванну 3 дня — тепло усиливает отёк и кровотечение.\n" +
		"- Откажитесь от твёрдой, горячей и острой еды на 3 дня.\n\n" +
		"Что нормально:\n" +
		"- Небольшой отёк щеки до 3 суток, сукровица в первый вечер и тянущая боль после отхода анестезии. Обычно становится заметно легче к 3–4-му дню.\n\n" +
		"Когда срочно позвонить в клинику:\n" +
		"- Температура поднялась выше 38 °C.\n" +
		"- Кровотечение не останавливается дольше 2 часов.\n" +
		"- Отёк продолжает расти после 3-го дня, стало трудно глотать или открывать рот." +
		(contacts ? `\n\n${contacts}` : "")
	).trim();
}

export function buildPostImplantMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (область зуба #${params.toothFdi})` : "";
	const brandStr = params.implantBrand ? `, система ${params.implantBrand}` : "";
	const intro = params.patientName
		? `${params.patientName}, вот памятка по уходу после установки имплантата${toothStr}${brandStr}.`
		: `Что делать после установки имплантата${toothStr}${brandStr}`;
	const capLine =
		params.capType === "plug"
			? "- Установлен винт-заглушка под десной — формирователь десны поставим на следующем этапе через 3–4 месяца."
			: "- Установлен формирователь десны: не накусывайте на него твёрдую пищу и не трогайте языком, чтобы не нарушить фиксацию имплантата.";
	const contacts = [
		params.doctorName ? `Хирург-имплантолог: ${params.doctorName}` : "",
		params.clinicPhone ? `Телефон клиники: ${params.clinicPhone}` : "",
	]
		.filter(Boolean)
		.join("\n");
	return (
		`${intro}\n\n` +
		"Первые сутки:\n" +
		"- Холод: прикладывайте сухой холод к щеке через ткань на 15 минут с перерывом 30 минут в первый день, чтобы уменьшить отёк.\n" +
		"- Еда: подождите, пока полностью отойдёт анестезия (обычно 2–3 часа), затем ешьте только тёплую мягкую пищу.\n\n" +
		"Можно и нужно:\n" +
		"- Ротовые ванночки: с первых суток держите во рту 0.05% хлоргексидин по 1 минуте 3 раза в день после еды и спокойно сплёвывайте (без активного полоскания).\n" +
		"- Питание: мягкая тёплая еда 7–10 дней, жуйте на противоположной стороне.\n" +
		"- Гигиена: со 2-го дня чистите зубы мягкой щёткой, аккуратно обходя зону швов.\n" +
		`${capLine}\n` +
		"- Швы: снимаем через 10–14 дней на контрольном осмотре.\n" +
		"- Препараты: принимайте назначенные врачом антибиотики и противовоспалительные средства полным курсом по схеме.\n\n" +
		"Нельзя:\n" +
		"- Не жуйте на стороне имплантата, откажитесь от орехов, семечек и сухарей на 10–14 дней — нагрузка мешает приживлению.\n" +
		"- Откажитесь от спорта, подъёма тяжестей, бани, сауны, бассейна и авиаперелётов на 7 дней — перепады давления и перегрев усиливают отёк.\n" +
		"- Не полощите рот резко и не трогайте швы языком.\n\n" +
		"Что нормально:\n" +
		"- Умеренный отёк и лёгкий синяк в первые 2–3 дня, ноющая чувствительность в зоне операции. К 4–5-му дню отёк обычно спадает.\n\n" +
		"Когда срочно позвонить в клинику:\n" +
		"- Температура выше 38 °C.\n" +
		"- Появилась пульсирующая боль, кровотечение дольше 2 часов или отёк нарастает после 3-го дня." +
		(contacts ? `\n\n${contacts}` : "")
	).trim();
}

export function buildPostSinusGbrMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (область зуба #${params.toothFdi})` : "";
	const intro = params.patientName
		? `${params.patientName}, вот памятка по уходу после синус-лифтинга и костной пластики${toothStr}.`
		: `Что делать после синус-лифтинга и костной пластики${toothStr}`;
	const contacts = [
		params.doctorName ? `Хирург: ${params.doctorName}` : "",
		params.clinicPhone ? `Телефон клиники: ${params.clinicPhone}` : "",
	]
		.filter(Boolean)
		.join("\n");
	return (
		`${intro}\n\n` +
		"Главное правило на 14 дней — беречь пазуху от перепада давления, чтобы костный материал и мембрана спокойно прижились.\n\n" +
		"Первые сутки:\n" +
		"- Холод: прикладывайте сухой холод к щеке через ткань на 15 минут каждые 1–2 часа в первый день.\n" +
		"- Сон: первые 2–3 ночи спите на высокой подушке, чтобы отёк спадал быстрее.\n\n" +
		"Можно и нужно:\n" +
		"- Капли в нос: применяйте назначенные сосудосуживающие капли 5–7 дней по схеме врача, чтобы свободно работал отток из пазухи.\n" +
		"- Препараты: пройдите полный курс антибиотиков и противовоспалительных средств без пропусков.\n" +
		"- Питание: тёплая мягкая пища на противоположной стороне.\n" +
		"- Швы: снимаем через 12–14 дней на контрольном визите.\n\n" +
		"Нельзя (14 дней):\n" +
		"- Не сморкайтесь — давление в носу может сместить мембрану пазухи. При чихании открывайте рот и не зажимайте нос.\n" +
		"- Не летайте самолётом, не ныряйте, не надувайте щёки и не пейте через трубочку 14 дней — это создаёт опасный перепад давления.\n" +
		"- Откажитесь от бани, сауны, алкоголя, горячей и жёсткой пищи, интенсивного спорта на 14 дней.\n\n" +
		"Что нормально:\n" +
		"- Умеренный отёк щеки и небольшая заложенность носа первые 2–4 дня.\n\n" +
		"Когда срочно позвонить в клинику:\n" +
		"- Температура выше 38 °C.\n" +
		"- Появились кровянистые выделения из носа, сильная заложенность пазухи или нарастающая боль." +
		(contacts ? `\n\n${contacts}` : "")
	).trim();
}

export function buildPostPeriostotomyMemoText(params: SurgicalMemoParams = {}): string {
	const toothStr = params.toothFdi ? ` (область зуба #${params.toothFdi})` : "";
	const intro = params.patientName
		? `${params.patientName}, вот памятка по уходу после вскрытия воспаления (периостотомии)${toothStr}.`
		: `Что делать после вскрытия воспаления (периостотомии)${toothStr}`;
	const contacts = [
		params.doctorName ? `Врач: ${params.doctorName}` : "",
		params.clinicPhone ? `Телефон клиники: ${params.clinicPhone}` : "",
	]
		.filter(Boolean)
		.join("\n");
	return (
		`${intro}\n\n` +
		"Первые сутки:\n" +
		"- Холод: прикладывайте сухой холод к щеке через ткань на 15 минут с перерывом 30–40 минут — это сдерживает отёк.\n" +
		"- Осмотр завтра: обязательно приходите на контрольный приём для проверки раны и смены или снятия дренажа.\n\n" +
		"Можно и нужно:\n" +
		"- Ротовые ванночки: 5 раз в день держите тёплый раствор 0.05% хлоргексидина или мирамистина на стороне разреза по 1–2 минуты, затем спокойно сплёвывайте.\n" +
		"- Препараты: принимайте назначенные антибиотики и противовоспалительные средства точно по схеме врача.\n" +
		"- Еда: мягкая тёплая пища на противоположной стороне.\n\n" +
		"Нельзя:\n" +
		"- Не вынимайте и не трогайте резиновый дренаж языком — он не даёт краям раны слипнуться и обеспечивает отток воспалительной жидкости. Если дренаж выпал сам, не ставьте его обратно и сообщите врачу.\n" +
		"- Не грейте щёку, не ставьте компрессы, не ходите в баню и не принимайте горячий душ — тепло ускоряет распространение воспаления.\n\n" +
		"Что нормально:\n" +
		"- Отёк может сохраняться первые 1–2 дня, но после оттока жидкости распирающая боль должна постепенно уменьшаться.\n\n" +
		"Когда срочно позвонить или приехать в клинику:\n" +
		"- Отёк продолжает расти, температура поднялась выше 38 °C.\n" +
		"- Стало трудно глотать, дышать или широко открывать рот." +
		(contacts ? `\n\n${contacts}` : "")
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
	clinicTimezone?: string | null | undefined;
	clinicLocale?: string | undefined;
	referenceDate?: Date | string | number | undefined;
}): string {
	const toothStr = params.toothFdi ? `Зуб FDI #${params.toothFdi}` : "Область вмешательства";
	const resolvedTz = resolveClinicTimeZone(params.clinicTimezone);
	const baseDate = params.referenceDate !== undefined ? new Date(params.referenceDate) : new Date();
	const safeDate = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
	const nowStr = new Intl.DateTimeFormat(params.clinicLocale?.trim() || "ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		timeZone: resolvedTz,
	}).format(safeDate);
	const doctorTrimmed = params.doctorName?.trim() ?? "";
	const doctorPart = doctorTrimmed ? ` · Врач: ${doctorTrimmed}` : "";
	const implantBlock = params.implantDetails ? `\nСПЕЦИФИКАЦИЯ ИМПЛАНТАТА:\nСистема: ${params.implantDetails.brand} Ø ${params.implantDetails.diameterMm} x ${params.implantDetails.lengthMm} мм\nТорк: ${params.implantDetails.torqueNcm} Н·см\n` + (params.implantDetails.lot ? `LOT: ${params.implantDetails.lot}\n` : "") : "";
	const recoBlock = params.recommendations ? `\nНАЗНАЧЕНИЯ И РЕКОМЕНДАЦИИ:\n${params.recommendations}` : "";
	return `ХИРУРГИЧЕСКИЙ ПРОТОКОЛ ОПЕРАЦИИ (${toothStr})\nДата: ${nowStr}${doctorPart}\n\nХОД ОПЕРАЦИИ:\n${params.protocolText.trim()}\n${implantBlock}${recoBlock}`;
}

export function getSurgicalCatalogServices(norm: SurgicalOperationNorm, toothFdi?: number | null): readonly SurgicalServiceItem[] {
	const isDemo = isDemoShowcaseMode();
	const effectiveTooth = toothFdi ?? undefined;
	const catalog = norm.catalogServices || norm.order804nServices;
	if (catalog && catalog.length > 0) {
		return catalog.map((s) => {
			if (isDemo) return { ...s, toothNumber: effectiveTooth };
			const { priceKopecks: _pk, suggestedPriceRub: _sp, ...rest } = s;
			return {
				...rest,
				priceRub: 0,
				toothNumber: effectiveTooth,
			};
		});
	}
	const code = norm.serviceCode || norm.code804n;
	const title = norm.serviceTitle || norm.service804nTitle || norm.title;
	return code
		? [{
			code,
			nameRu: title,
			name: title,
			priceRub: isDemo ? 3500 : 0,
			...(isDemo ? { suggestedPriceRub: 3500 } : {}),
			quantity: 1,
			toothNumber: effectiveTooth,
			stageKind: "stage_2_surgery",
			isPrimary: true,
		}]
		: [];
}
/** @deprecated Use getSurgicalCatalogServices instead (Mandate 8x) */
export const getSurgicalServices804n = getSurgicalCatalogServices;

export function dispatchSurgicalServicesToInvoice(params: {
	norm?: SurgicalOperationNorm | undefined;
	toothFdi?: number | null | undefined;
	customServices?: readonly SurgicalServiceItem[] | undefined;
	onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
}): readonly SurgicalServiceItem[] {
	const isDemo = isDemoShowcaseMode();
	const effectiveTooth = params.toothFdi ?? undefined;
	const hasExplicitPrice = (s: SurgicalServiceItem): boolean =>
		s.priceKopecks !== undefined ||
		s.suggestedPriceRub !== undefined ||
		(typeof s.priceRub === "number" && Number.isFinite(s.priceRub) && s.priceRub > 0);
	const services = params.customServices && params.customServices.length > 0
		? params.customServices.map((s) => {
			if (isDemo) return { ...s, toothNumber: s.toothNumber ?? effectiveTooth };
			const safePrice = typeof s.priceRub === "number" && Number.isFinite(s.priceRub) ? s.priceRub : 0;
			if (hasExplicitPrice(s)) {
				return { ...s, priceRub: safePrice, toothNumber: s.toothNumber ?? effectiveTooth };
			}
			const { priceKopecks: _pk, suggestedPriceRub: _sp, ...rest } = s;
			return { ...rest, priceRub: 0, toothNumber: s.toothNumber ?? effectiveTooth };
		})
		: params.norm ? getSurgicalCatalogServices(params.norm, effectiveTooth) : [];
	params.onAddToInvoice?.(services);
	if (typeof window !== "undefined" && services.length > 0) {
		const idempotencyKey = crypto.randomUUID();
		const eventServices = services.map((s) => {
			if (isDemo || hasExplicitPrice(s)) return s;
			const { priceRub: _pr, priceKopecks: _pk, suggestedPriceRub: _sp, ...rest } = s;
			return rest;
		});
		emitClinicEvent("billing:add-services-to-invoice", { services: eventServices, toothFdi: effectiveTooth, idempotencyKey });
		emitClinicEvent("cart:add-items", {
			items: services.map((s) => ({
				code: s.code,
				name: s.nameRu || s.name,
				...(isDemo || hasExplicitPrice(s) ? { priceRub: s.priceRub } : {}),
				quantity: s.quantity || 1,
				toothNumber: effectiveTooth,
			})),
			idempotencyKey,
		});
	}
	return services;
}

export function generateSystemSurgeryLot(
	toothNumber: number | string | null | undefined,
	dateIso?: string,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): string {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const dateStr = dateIso
		? dateIso.slice(0, 10).replace(/-/g, "")
		: getClinicTodayYmd(resolvedTz, referenceDate).replace(/-/g, "");
	const primaryTooth = toothNumber == null ? "" : (String(toothNumber).split(/[,;\s]+/)[0] ?? "").trim();
	return primaryTooth ? `LOT-SYS-${dateStr}-T${primaryTooth}` : `LOT-SYS-${dateStr}`;
}
