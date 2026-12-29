/**
 * apps/web/src/components/visit/clinicalServiceBundles.ts
 * DENTE Dental CRM — Clinical Service Packages & Nomenclature Mapping.
 * SSOT based on @dental/shared/clinical/bundles (Mandates 8b, 8e, 8n).
 */

import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	CARIES_DIAGNOSIS_BUNDLE,
	PULPITIS_DIAGNOSIS_BUNDLE,
	PERIODONTITIS_DIAGNOSIS_BUNDLE,
	EXTRACTION_DIAGNOSIS_BUNDLE,
	HYGIENE_DIAGNOSIS_BUNDLE,
	CROWN_DIAGNOSIS_BUNDLE,
	CANONICAL_DIAGNOSIS_BUNDLES,
	CANONICAL_CLINICAL_BUNDLES,
	getDiagnosisBundleByToothState,
	getDiagnosisBundleByIcd10,
	resolveServicePriceAgainstCatalog,
	createCustomizedBundle,
	exportCustomizedBundleToCashier54Fz,
	kopecksToRubles,
	rublesToKopecks,
	createCanonicalService,
	type CanonicalDiagnosisBundle,
	type CanonicalDiagnosisService,
	type CustomizedBundleItem,
	type CustomizedBundleResult,
	type Cashier54FzItemPayload,
	type Cashier54FzBundleExport,
	type ClinicalBundleDefinition,
	type CatalogItemLike,
} from "@dental/shared";

export {
	CARIES_DIAGNOSIS_BUNDLE,
	PULPITIS_DIAGNOSIS_BUNDLE,
	PERIODONTITIS_DIAGNOSIS_BUNDLE,
	EXTRACTION_DIAGNOSIS_BUNDLE,
	HYGIENE_DIAGNOSIS_BUNDLE,
	CROWN_DIAGNOSIS_BUNDLE,
	CANONICAL_DIAGNOSIS_BUNDLES,
	CANONICAL_CLINICAL_BUNDLES,
	getDiagnosisBundleByToothState,
	getDiagnosisBundleByIcd10,
	resolveServicePriceAgainstCatalog,
	createCustomizedBundle,
	exportCustomizedBundleToCashier54Fz,
	type CanonicalDiagnosisBundle,
	type CanonicalDiagnosisService,
	type CustomizedBundleItem,
	type CustomizedBundleResult,
	type Cashier54FzItemPayload,
	type Cashier54FzBundleExport,
	type ClinicalBundleDefinition,
};

export interface ClinicalServiceBundle {
	id: string;
	title: string;
	shortLabel: string;
	badge: string;
	totalPriceRub: number;
	totalPriceKopecks: number;
	requiresManualPricing?: boolean | undefined;
	missingPriceCount?: number | undefined;
	services: Array<{
		code804n: string;
		title: string;
		priceRub: number;
		priceKopecks: number;
		fromCatalog?: boolean | undefined;
		isDraft?: boolean | undefined;
		requiresManualPricing?: boolean | undefined;
	}>;
}

/**
 * Historical / Chairside service bundle templates mapped from Canonical Clinical Bundles.
 */
const CANONICAL_MAPPED_BUNDLES: readonly ClinicalServiceBundle[] = CANONICAL_CLINICAL_BUNDLES.map((b) => ({
	id: b.id,
	title: b.title,
	shortLabel: b.shortTitle,
	badge: b.items.map((i) => i.name).slice(0, 4).join(" + "),
	totalPriceRub: b.totalPriceRub,
	totalPriceKopecks: b.totalPriceKopecks,
	services: b.items.map((i) => ({
		code804n: i.code804n || i.serviceCode,
		title: i.name,
		priceRub: i.priceRub ?? i.defaultPriceRub,
		priceKopecks: i.defaultPriceKopecks,
	})),
}));

/**
 * Canonical chairside service bundles with 100% backward-compatibility for clinical presets.
 */
export const CLINICAL_SERVICE_BUNDLES: readonly ClinicalServiceBundle[] = [
	{
		id: "caries",
		title: "Лечение кариеса",
		shortLabel: "Пакет: Лечение кариеса",
		badge: "Анестезия + Коффердам + Пломба",
		totalPriceRub: 7500,
		totalPriceKopecks: 750000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия (инфильтрационная/проводниковая)", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.002", title: "Изоляция рабочего поля (Коффердам/Раббердам)", priceRub: 800, priceKopecks: 80000 },
			{ code804n: "A16.07.002.010", title: "Препарирование и медикаментозная обработка кариозной полости", priceRub: 1000, priceKopecks: 100000 },
			{ code804n: "A16.07.002.011", title: "Восстановление зуба пломбой светового отверждения (композит)", priceRub: 4000, priceKopecks: 400000 },
			{ code804n: "A16.07.025.001", title: "Шлифовка и полировка пломбы", priceRub: 500, priceKopecks: 50000 },
		],
	},
	{
		id: "defective_restoration",
		title: "Замена дефектной пломбы",
		shortLabel: "Пакет: Дефект пломбы",
		badge: "Анестезия + Коффердам + Снятие пломбы + Реставрация",
		totalPriceRub: 8500,
		totalPriceKopecks: 850000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия (инфильтрационная/проводниковая)", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.002", title: "Изоляция рабочего поля (Коффердам/Раббердам)", priceRub: 800, priceKopecks: 80000 },
			// Official Order 804n: A16.07.082 = сошлифовывание твердых тканей зуба (.082.001 = распломбировка канала пастой)
			{ code804n: "A16.07.082", title: "Снятие старой несостоятельной пломбы / трепанация", priceRub: 1000, priceKopecks: 100000 },
			{ code804n: "A16.07.002.010", title: "Препарирование и медикаментозная обработка полости", priceRub: 1000, priceKopecks: 100000 },
			{ code804n: "A16.07.002.011", title: "Восстановление зуба пломбой светового отверждения (композит)", priceRub: 4000, priceKopecks: 400000 },
			{ code804n: "A16.07.025.001", title: "Шлифовка и полировка пломбы", priceRub: 500, priceKopecks: 50000 },
		],
	},
	{
		id: "endo_1",
		title: "Эндодонтия (1-й этап)",
		shortLabel: "Пакет: Эндодонтия (1-й этап)",
		badge: "Анестезия + Коффердам + Экстирпация + Каналы + Временная пломба",
		totalPriceRub: 8800,
		totalPriceKopecks: 880000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.002", title: "Изоляция рабочего поля (Коффердам)", priceRub: 800, priceKopecks: 80000 },
			{ code804n: "A16.07.010", title: "Экстирпация пульпы (депульпирование)", priceRub: 2000, priceKopecks: 200000 },
			{ code804n: "A16.07.030.002", title: "Механическая и медикаментозная обработка корневых каналов", priceRub: 3300, priceKopecks: 330000 },
			{ code804n: "A16.07.030.003", title: "Временная обтурация каналов лечебной пастой / Временная пломба", priceRub: 1500, priceKopecks: 150000 },
		],
	},
	{
		id: "endo_2",
		title: "Эндодонтия (2-й этап, обтурация)",
		shortLabel: "Пакет: Эндодонтия (2-й этап)",
		badge: "Анестезия + Коффердам + Обтурация гуттаперчей + Пломба",
		totalPriceRub: 10000,
		totalPriceKopecks: 1000000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.002", title: "Изоляция рабочего поля (Коффердам)", priceRub: 800, priceKopecks: 80000 },
			{ code804n: "A16.07.008.002", title: "Постоянное пломбирование корневых каналов гуттаперчей", priceRub: 3500, priceKopecks: 350000 },
			{ code804n: "A16.07.002.011", title: "Восстановление зуба светоотверждаемым композитом", priceRub: 4000, priceKopecks: 400000 },
			{ code804n: "A16.07.025.001", title: "Шлифовка и полировка пломбы", priceRub: 500, priceKopecks: 50000 },
		],
	},
	{
		id: "endo_3",
		title: "Эндодонтия моляра (3 канала)",
		shortLabel: "Пакет: Эндодонтия моляра (3 канала)",
		badge: "Анестезия + Коффердам + 3 канала + Гуттаперча + Пломба",
		totalPriceRub: 14500,
		totalPriceKopecks: 1450000,
		services: [
			{ code804n: "B01.003.004.002", title: "Местная анестезия проводниковая/инфильтрационная", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.002", title: "Изоляция рабочего поля (Коффердам)", priceRub: 800, priceKopecks: 80000 },
			{ code804n: "A16.07.030.001", title: "Механическая и медикаментозная обработка 3 корневых каналов", priceRub: 5500, priceKopecks: 550000 },
			{ code804n: "A16.07.008.002", title: "Пломбирование 3 корневых каналов гуттаперчей", priceRub: 3500, priceKopecks: 350000 },
			{ code804n: "A16.07.002.011", title: "Восстановление зуба пломбой светового отверждения", priceRub: 3500, priceKopecks: 350000 },
		],
	},
	{
		id: "periodontitis",
		title: "Лечение периодонтита",
		shortLabel: "Пакет: Лечение периодонтита",
		badge: "Анестезия + Коффердам + Распломбирование + Обработка + Ca(OH)2",
		totalPriceRub: 9600,
		totalPriceKopecks: 960000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия инфильтрационная / проводниковая", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.002", title: "Изоляция рабочего поля (Коффердам)", priceRub: 800, priceKopecks: 80000 },
			{ code804n: "A16.07.082", title: "Распломбирование корневого канала", priceRub: 2500, priceKopecks: 250000 },
			{ code804n: "A16.07.030.002", title: "Механическая и медикаментозная обработка корневого канала", priceRub: 3300, priceKopecks: 330000 },
			{ code804n: "A16.07.030.003", title: "Временная обтурация корневого канала гидроксидом кальция (Ca(OH)2)", priceRub: 1800, priceKopecks: 180000 },
		],
	},
	{
		id: "hygiene",
		title: "Профгигиена полости рта",
		shortLabel: "Пакет: Профгигиена",
		badge: "УЗ-скейлинг + Порошкоструйная чистка + Полировка + Фторирование",
		totalPriceRub: 6500,
		totalPriceKopecks: 650000,
		services: [
			{ code804n: "A16.07.020", title: "Ультразвуковое удаление зубных отложений (скейлинг)", priceRub: 2500, priceKopecks: 250000 },
			{ code804n: "A16.07.051", title: "Удаление пигментированного налета порошкоструйным аппаратом", priceRub: 2200, priceKopecks: 220000 },
			{ code804n: "A16.07.025.001", title: "Полировка всех зубов профессиональными абразивными пастами", priceRub: 800, priceKopecks: 80000 },
			{ code804n: "A11.07.012", title: "Глубокое фторирование эмали (реминерализация)", priceRub: 1000, priceKopecks: 100000 },
		],
	},
	{
		id: "surgery_extraction",
		title: "Удаление зуба",
		shortLabel: "Пакет: Удаление зуба",
		badge: "Анестезия + Удаление + Гемостаз",
		totalPriceRub: 5500,
		totalPriceKopecks: 550000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.001.002", title: "Удаление постоянного зуба", priceRub: 3500, priceKopecks: 350000 },
			{ code804n: "A16.07.095", title: "Остановка луночного кровотечения / местный гемостаз", priceRub: 800, priceKopecks: 80000 },
		],
	},
	{
		id: "crown",
		title: "Ортопедия (Коронка постоянная)",
		shortLabel: "Пакет: Коронка постоянная",
		badge: "Анестезия + Препарирование + Слепки + Фиксация",
		totalPriceRub: 24000,
		totalPriceKopecks: 2400000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия инфильтрационная / проводниковая", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.004", title: "Препарирование зуба под искусственную коронку", priceRub: 2500, priceKopecks: 250000 },
			{ code804n: "A02.07.010.001", title: "Снятие слепка с одной челюсти двухслойного", priceRub: 1800, priceKopecks: 180000 },
			{ code804n: "A16.07.004.002", title: "Восстановление зуба коронкой постоянной", priceRub: 18500, priceKopecks: 1850000 },
		],
	},
	{
		id: "veneer",
		title: "Ортопедия (Винир керамический)",
		shortLabel: "Пакет: Винир керамический",
		badge: "Анестезия + Препарирование + Слепки + Фиксация винира",
		totalPriceRub: 28000,
		totalPriceKopecks: 2800000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия инфильтрационная", priceRub: 1200, priceKopecks: 120000 },
			{ code804n: "A16.07.003", title: "Препарирование зуба под эстетический винир", priceRub: 3000, priceKopecks: 300000 },
			{ code804n: "A02.07.010.001", title: "Снятие слепка с одной челюсти двухслойного", priceRub: 1800, priceKopecks: 180000 },
			{ code804n: "A16.07.003.001", title: "Восстановление зуба виниром цельнокерамическим", priceRub: 22000, priceKopecks: 2200000 },
		],
	},
	{
		id: "inlay",
		title: "Ортопедия (Вкладка керамическая)",
		shortLabel: "Пакет: Вкладка керамическая",
		badge: "Анестезия + Препарирование + Слепки + Фиксация вкладки",
		totalPriceRub: 22000,
		totalPriceKopecks: 2200000,
		services: [
			{ code804n: "B01.003.004.005", title: "Местная анестезия инфильтрационная", priceRub: 1200, priceKopecks: 120000 },
			// Official Order 804n (zdravmedinform.ru): A16.07.003 = вкладка/винир/полукоронка (не A16.07.004 коронка), A02.07.010.001 = снятие оттиска с одной челюсти.
			{ code804n: "A16.07.003", title: "Препарирование полости под вкладку (inlay/onlay)", priceRub: 2500, priceKopecks: 250000 },
			{ code804n: "A02.07.010.001", title: "Снятие слепка с одной челюсти двухслойного", priceRub: 1800, priceKopecks: 180000 },
			{ code804n: "A16.07.003", title: "Восстановление зуба вкладкой ортопедической", priceRub: 16500, priceKopecks: 1650000 },
		],
	},
	...CANONICAL_MAPPED_BUNDLES.filter(
		(cb) => !["caries", "defective_restoration", "endo_1", "endo_2", "endo_3", "periodontitis", "hygiene", "surgery_extraction", "crown", "veneer", "inlay"].includes(cb.id)
	),
];

export interface ResolveClinicalBundlesOptions {
	readonly isDemoMode?: boolean | undefined;
}

export function resolveClinicalServiceBundlesAgainstCatalog(
	catalog: readonly CatalogItemLike[] = [],
	options?: ResolveClinicalBundlesOptions,
): readonly ClinicalServiceBundle[] {
	const isDemo = isDemoShowcaseMode(options?.isDemoMode);
	const hasCatalog = Array.isArray(catalog) && catalog.length > 0;
	if (!hasCatalog && isDemo) {
		return CLINICAL_SERVICE_BUNDLES;
	}

	return CLINICAL_SERVICE_BUNDLES.map((bundle) => {
		let totalKopecks = 0;
		let missingPriceCount = 0;
		const resolvedServices = bundle.services.map((svc) => {
			const resolved = resolveServicePriceAgainstCatalog(
				createCanonicalService({
					id: `${bundle.id}_${svc.code804n}`,
					serviceCode: svc.code804n,
					code804n: svc.code804n,
					title: svc.title,
					defaultPriceKopecks: svc.priceKopecks ?? rublesToKopecks(svc.priceRub),
					defaultPriceRub: svc.priceRub,
					requiredByDefault: true,
					category: "Терапия",
				}),
				hasCatalog ? catalog : [],
				{ isDemoMode: isDemo },
			);
			totalKopecks += resolved.priceKopecks;
			if (resolved.requiresManualPricing) {
				missingPriceCount += 1;
			}
			return {
				code804n: svc.code804n,
				title: resolved.fromCatalog ? resolved.title : svc.title,
				priceRub: resolved.priceRub,
				priceKopecks: resolved.priceKopecks,
				fromCatalog: resolved.fromCatalog,
				isDraft: resolved.isDraft,
				requiresManualPricing: resolved.requiresManualPricing,
			};
		});

		return {
			...bundle,
			totalPriceRub: kopecksToRubles(totalKopecks),
			totalPriceKopecks: Math.round(totalKopecks),
			requiresManualPricing: missingPriceCount > 0,
			missingPriceCount,
			services: resolvedServices,
		};
	});
}

