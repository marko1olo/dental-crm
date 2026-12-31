import { isDeciduousTooth } from "../treatment-plans/treatmentPlanStagesEngine";
import {
	calculatePercentDiscountKopecksBigInt,
	formatKopecksToRub,
	kopecksToRubles,
	parseStrictFiniteNumber,
	rublesToKopecks,
} from "@dental/shared";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import type { ToothData } from "./ToothChart";

export interface ClinicServiceCatalogEntry {
	readonly code?: string | null | undefined;
	readonly order804nCode?: string | null | undefined;
	readonly standardCode?: string | null | undefined;
	readonly catalogCode?: string | null | undefined;
	readonly title?: string | null | undefined;
	readonly name?: string | null | undefined;
	readonly priceKopecks?: number | bigint | null | undefined;
	readonly basePriceRub?: number | null | undefined;
	readonly priceRub?: number | null | undefined;
	readonly active?: boolean | null | undefined;
	readonly isActive?: boolean | null | undefined;
}

export interface LiveInvoiceProcedureSpec {
	code: string;
	title: string;
	/** Nullable on Day 1 when procedure is missing from the clinic price list (Mandate 8bi). */
	price: number | null;
	amountKopecks: number | null;
	category: string;
}

export interface LiveInvoiceItem {
	toothNumber: number;
	code: string;
	title: string;
	category: string;
	/** Unit price in rubles, or null if absent from the clinic catalog. */
	price: number | null;
	/** Exact net line total in integer kopecks (after clamped discount), or null if unpriced. */
	amountKopecks: number | null;
	/** Exact gross line total in integer kopecks before discount, or null if unpriced. */
	grossAmountKopecks?: number | null | undefined;
	/** Exact discount applied to this line in integer kopecks. */
	discountKopecks?: number | undefined;
	/** Exact net line total in integer kopecks (explicit alias matching amountKopecks). */
	netKopecks?: number | null | undefined;
	quantity: number;
	discountRub?: number | undefined;
	priceMissing?: boolean | undefined;
}

export interface LiveInvoiceCashierExport {
	patientId?: string | undefined;
	patientName?: string | undefined;
	items: LiveInvoiceItem[];
	grossTotalRub: number;
	discountRub: number;
	netTotalRub: number;
	grossTotalKopecks?: number;
	discountKopecks?: number;
	netTotalKopecks?: number;
	discountPercent: number;
	createdAtIso: string;
}

function clampDiscountPercent(rawPercent: number | undefined): number {
	if (typeof rawPercent !== "number" || !Number.isFinite(rawPercent)) return 0;
	return Math.max(0, Math.min(100, rawPercent));
}

function normalizePositiveQuantity(rawQty: number | undefined, fallback: number): number {
	if (typeof rawQty !== "number" || !Number.isFinite(rawQty)) return fallback;
	return Math.max(1, Math.round(rawQty));
}

function buildPricedLineAmounts(
	unitAmountKopecks: number | null,
	quantity: number,
	discountPercent: number,
): {
	readonly grossAmountKopecks: number | null;
	readonly discountKopecks: number;
	readonly netKopecks: number | null;
	readonly discountRub: number | undefined;
} {
	if (
		unitAmountKopecks === null ||
		!Number.isFinite(unitAmountKopecks) ||
		!Number.isInteger(unitAmountKopecks) ||
		unitAmountKopecks < 0
	) {
		return {
			grossAmountKopecks: null,
			discountKopecks: 0,
			netKopecks: null,
			discountRub: undefined,
		};
	}
	const safeQty = normalizePositiveQuantity(quantity, 1);
	const clampedDiscount = clampDiscountPercent(discountPercent);
	const grossBig = BigInt(unitAmountKopecks) * BigInt(safeQty);
	const discBig =
		clampedDiscount > 0
			? calculatePercentDiscountKopecksBigInt(grossBig, clampedDiscount)
			: 0n;
	const netBig = grossBig - discBig;
	const grossNum = Number(grossBig);
	const discNum = Number(discBig);
	const netNum = Number(netBig);
	return {
		grossAmountKopecks: grossNum,
		discountKopecks: discNum,
		netKopecks: netNum,
		discountRub: kopecksToRubles(discNum),
	};
}

function appendLiveInvoiceItem(
	items: LiveInvoiceItem[],
	params: {
		readonly toothNumber: number;
		readonly proc: LiveInvoiceProcedureSpec;
		readonly title: string;
		readonly quantity: number;
		readonly discountPercent: number;
	},
): void {
	const safeQty = normalizePositiveQuantity(params.quantity, 1);
	const amounts = buildPricedLineAmounts(
		params.proc.amountKopecks,
		safeQty,
		params.discountPercent,
	);
	const priceMissing = amounts.netKopecks === null;
	items.push({
		toothNumber: params.toothNumber,
		code: params.proc.code,
		title: params.title,
		category: params.proc.category,
		price: priceMissing ? null : params.proc.price,
		amountKopecks: amounts.netKopecks,
		grossAmountKopecks: amounts.grossAmountKopecks,
		discountKopecks: amounts.discountKopecks,
		netKopecks: amounts.netKopecks,
		quantity: safeQty,
		discountRub: amounts.discountRub,
		priceMissing,
	});
}

/** Базовые спецификации эндодонтии без дублирования по числу каналов (кол-во передаётся через quantity). */
export const ENDO_PREP_SPEC: LiveInvoiceProcedureSpec = {
	code: "A16.07.030.001",
	title: "Инструментальная и медикаментозная обработка хорошо проходимого корневого канала",
	price: null,
	amountKopecks: null,
	category: "Эндодонтия",
};

export const ENDO_OBTURATION_SPEC: LiveInvoiceProcedureSpec = {
	code: "A16.07.008.002",
	title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
	price: null,
	amountKopecks: null,
	category: "Эндодонтия",
};

/**
 * Справочник кодов и названий процедур для живой сметы одонтограммы (БЕЗ выдуманных цен на Дне 1 — Мандат 8bi).
 * Цена и актуальное наименование подставляются строго из прайс-листа клиники; при отсутствии позиции возвращается null.
 */
export const ORDER_804N_PROCEDURES: Record<string, LiveInvoiceProcedureSpec> = {
	// Терапия
	Caries: {
		code: "A16.07.002.010",
		title: "Восстановление зуба пломбой (лечение кариеса фотополимером)",
		price: null,
		amountKopecks: null,
		category: "Терапия",
	},
	Caries1Surface: {
		code: "A16.07.002.010",
		title: "Восстановление зуба пломбой I, V, VI класс по Блэку из фотополимеров (1 поверхность)",
		price: null,
		amountKopecks: null,
		category: "Терапия",
	},
	CariesMultiSurfaces: {
		code: "A16.07.002.011",
		title: "Восстановление зуба пломбой II, III класс по Блэку с нарушением контактного пункта из фотополимеров (2 и более поверхностей)",
		price: null,
		amountKopecks: null,
		category: "Терапия",
	},
	Crown: {
		code: "A16.07.004.001",
		title: "Восстановление зуба коронкой из диоксида циркония или стеклокерамики",
		price: null,
		amountKopecks: null,
		category: "Ортопедия",
	},

	// Эндодонтия — обработка и обтурация корневого канала (за 1 канал; qty = canalCount)
	EndoPrep1Canal: ENDO_PREP_SPEC,
	EndoObturation1Canal: ENDO_OBTURATION_SPEC,

	// Дополнительные процедуры эндодонтии
	EndoMedicationCaOH2: {
		code: "A16.07.030.003",
		title: "Временное пломбирование лекарственным препаратом корневого канала (Ca(OH)2)",
		price: null,
		amountKopecks: null,
		category: "Эндодонтия",
	},
	EndoUnsealing: {
		code: "A16.07.082",
		title: "Распломбирование корневого канала зуба",
		price: null,
		amountKopecks: null,
		category: "Эндодонтия",
	},

	// Псевдонимы эндодонтии для обратной совместимости
	Pulpitis: {
		code: "A16.07.008.002",
		title: "Эндодонтическое лечение пульпита (обработка и обтурация каналов)",
		price: null,
		amountKopecks: null,
		category: "Эндодонтия",
	},
	Periodontitis: {
		code: "A16.07.009.001",
		title: "Лечение апикального периодонтита (распломбирование, дезинфекция и обтурация)",
		price: null,
		amountKopecks: null,
		category: "Эндодонтия",
	},

	// Хирургия и Имплантация
	Implant: {
		code: "A16.07.054.001",
		title: "Внутрикостная дентальная имплантация + формирователь десны",
		price: null,
		amountKopecks: null,
		category: "Хирургия",
	},
	Planned_Implant: {
		code: "A16.07.054.001",
		title: "Дентальная имплантация (планируемый этап) + формирователь десны",
		price: null,
		amountKopecks: null,
		category: "Хирургия",
	},
	Missing: {
		code: "A16.07.054.001",
		title: "Дентальная имплантация (восстановление отсутствующего зуба)",
		price: null,
		amountKopecks: null,
		category: "Хирургия",
	},
	Root: {
		code: "A16.07.001.002",
		title: "Удаление фрагмента / разрушенного корня зуба",
		price: null,
		amountKopecks: null,
		category: "Хирургия",
	},
	Retained: {
		code: "A16.07.001.003",
		title: "Сложное удаление ретинированного / дистопированного зуба",
		price: null,
		amountKopecks: null,
		category: "Хирургия",
	},
	Impacted: {
		code: "A16.07.001.003",
		title: "Сложное удаление ретинированного / дистопированного зуба",
		price: null,
		amountKopecks: null,
		category: "Хирургия",
	},
	BoneGrafting: {
		code: "A16.07.041",
		title: "Костная пластика челюстно-лицевой области (НКР / синус-лифтинг)",
		price: null,
		amountKopecks: null,
		category: "Хирургия",
	},
	ImplantProsthetics: {
		code: "A16.07.006",
		title: "Протезирование на имплантате (абатмент + циркониевая коронка)",
		price: null,
		amountKopecks: null,
		category: "Ортопедия",
	},

	// Пародонтология и Профилактика
	PeriodontalScaling: {
		code: "A16.07.051",
		title: "Скейлинг и сглаживание корней при заболеваниях пародонта (SRP)",
		price: null,
		amountKopecks: null,
		category: "Пародонтология",
	},
	PeriodontalHygiene: {
		code: "A16.07.051",
		title: "Профессиональная гигиена полости рта (порошкоструйная чистка + УЗ-скейлинг)",
		price: null,
		amountKopecks: null,
		category: "Гигиена",
	},
	PeriodontalCurettage: {
		code: "A16.07.039",
		title: "Закрытый кюретаж пародонтального кармана",
		price: null,
		amountKopecks: null,
		category: "Пародонтология",
	},
	PeriodontalSplinting: {
		code: "A16.07.019",
		title: "Временное шинирование подвижных зубов (стекловолоконная лента)",
		price: null,
		amountKopecks: null,
		category: "Пародонтология",
	},

	// Детская стоматология (временные зубы)
	PediatricCaries: {
		code: "A16.07.002.001",
		title: "Восстановление временного зуба пломбой (лечение кариеса)",
		price: null,
		amountKopecks: null,
		category: "Детская терапия",
	},
	PediatricPulpitis: {
		code: "A16.07.008.001",
		title: "Пульпотомия временного зуба с биоактивной герметизацией",
		price: null,
		amountKopecks: null,
		category: "Детская терапия",
	},
	PediatricExtraction: {
		code: "A16.07.001",
		title: "Удаление временного зуба с анестезией",
		price: null,
		amountKopecks: null,
		category: "Детская хирургия",
	},
	PediatricCrown: {
		code: "A16.07.004.003",
		title: "Восстановление временного зуба защитной коронкой SSC",
		price: null,
		amountKopecks: null,
		category: "Детская ортопедия",
	},
	PediatricFissureSeal: {
		code: "A16.07.057",
		title: "Запечатывание фиссуры зуба герметиком",
		price: null,
		amountKopecks: null,
		category: "Профилактика",
	},
};

export function formatLiveInvoiceMoneyOrDash(kopecks: number | null | undefined): string {
	if (typeof kopecks !== "number" || !Number.isFinite(kopecks)) return "Не в прайсе";
	return formatKopecksToRub(kopecks);
}

/**
 * Определение анатомического количества корневых каналов по стандарту FDI ISO 3950:
 * - Резцы и клыки (11..13, 21..23, 31..33, 41..43): 1 канал
 * - Верхние 1-е премоляры (14, 24): 2 канала (щечный B + небный P)
 * - Верхние 2-е премоляры (15, 25): 1 канал
 * - Нижние премоляры (34, 35, 44, 45): 1 канал
 * - Нижние моляры (36, 37, 46, 47, 38, 48): 3 канала (MB, ML, Distal) или 4 канала
 * - Верхние моляры (16, 17, 26, 27, 18, 28): 4 канала (MB1, MB2, DB, Palatal) или 3 канала
 * - Временные резцы/клыки (51..53, 61..63, 71..73, 81..83): 1 канал
 * - Временные моляры (54, 55, 64, 65): 3 канала; (74, 75, 84, 85): 2 канала
 */
export function getAnatomicalRootCanalCount(
	toothNumber: number,
	clinicalCanalCount?: number,
): number {
	if (
		typeof clinicalCanalCount === "number" &&
		Number.isFinite(clinicalCanalCount) &&
		clinicalCanalCount > 0
	) {
		return Math.min(4, Math.max(1, Math.round(clinicalCanalCount)));
	}

	const isDeciduous = isDeciduousTooth(toothNumber);
	const quadrant = Math.floor(toothNumber / 10);
	const pos = toothNumber % 10;
	const isUpper =
		quadrant === 1 || quadrant === 2 || quadrant === 5 || quadrant === 6;

	// Временный прикус
	if (isDeciduous) {
		if (pos <= 3) return 1;
		if (isUpper) return 3;
		return 2;
	}

	// Постоянный прикус
	// Резцы и клыки: 11..13, 21..23, 31..33, 41..43 -> 1 канал
	if (pos >= 1 && pos <= 3) {
		return 1;
	}

	// Премоляры:
	if (pos === 4) {
		// Верхний 1-й премоляр (14, 24) -> 2 канала (B, P)
		if (isUpper) return 2;
		// Нижний 1-й премоляр (34, 44) -> 1 канал
		return 1;
	}

	if (pos === 5) {
		// Верхний 2-й премоляр (15, 25) и нижний 2-й премоляр (35, 45) -> 1 канал
		return 1;
	}

	// Моляры: 6, 7, 8
	if (pos >= 6 && pos <= 8) {
		if (isUpper) {
			// Верхние моляры (16, 17, 26, 27, 18, 28): 4 канала (MB1, MB2, DB, Palatal)
			return 4;
		}
		// Нижние моляры (36, 37, 46, 47, 38, 48): 3 канала (MB, ML, Distal)
		return 3;
	}

	return 1;
}

/**
 * Проверка, является ли зуб анатомически многокорневым (моляры 16..18, 26..28, 36..38, 46..48, верхние первые премоляры 14, 24, молочные моляры)
 */
export function isMultiRootedTooth(toothNumber: number): boolean {
	return getAnatomicalRootCanalCount(toothNumber) >= 2;
}

/**
 * Получить базовую услугу инструментальной и медикаментозной обработки 1 канала (A16.07.030.001).
 * Число каналов передаётся вызывающей стороной через quantity = canalsCount.
 */
export function getEndoPreparationProcedure(canalsCount: number): LiveInvoiceProcedureSpec {
	void canalsCount;
	const base = ORDER_804N_PROCEDURES.EndoPrep1Canal;
	if (base) return base;
	return {
		code: "A16.07.030.001",
		title: "Инструментальная и медикаментозная обработка хорошо проходимого корневого канала",
		price: null,
		amountKopecks: null,
		category: "Эндодонтия",
	};
}

/**
 * Получить базовую услугу пломбирования 1 корневого канала гуттаперчивыми штифтами (A16.07.008.002).
 * Число каналов передаётся вызывающей стороной через quantity = canalsCount.
 */
export function getEndoObturationProcedure(canalsCount: number): LiveInvoiceProcedureSpec {
	void canalsCount;
	const base = ORDER_804N_PROCEDURES.EndoObturation1Canal;
	if (base) return base;
	return {
		code: "A16.07.008.002",
		title: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
		price: null,
		amountKopecks: null,
		category: "Эндодонтия",
	};
}

/**
 * Строит быстрый индекс услуг клиники по коду прайса (804н / внутренний код).
 */
export function buildClinicCatalogLookupMap(
	clinicServiceCatalog?: readonly ClinicServiceCatalogEntry[] | undefined,
): Map<string, ClinicServiceCatalogEntry> {
	const map = new Map<string, ClinicServiceCatalogEntry>();
	if (!Array.isArray(clinicServiceCatalog) || clinicServiceCatalog.length === 0) {
		return map;
	}
	for (const entry of clinicServiceCatalog) {
		if (!entry) continue;
		if (entry.active === false || entry.isActive === false) continue;
		const keys = [
			entry.order804nCode,
			entry.standardCode,
			entry.catalogCode,
			entry.code,
		];
		for (const rawKey of keys) {
			if (typeof rawKey === "string" && rawKey.trim() !== "") {
				const normalized = rawKey.trim().toUpperCase();
				if (!map.has(normalized)) {
					map.set(normalized, entry);
				}
			}
		}
	}
	return map;
}

function resolveCatalogEntryPriceKopecks(entry: ClinicServiceCatalogEntry): number | null {
	if (entry.priceKopecks !== null && entry.priceKopecks !== undefined) {
		if (typeof entry.priceKopecks === "bigint") {
			if (entry.priceKopecks > 0n && entry.priceKopecks <= BigInt(Number.MAX_SAFE_INTEGER)) {
				return Number(entry.priceKopecks);
			}
			return null;
		}
		const kop = parseStrictFiniteNumber(entry.priceKopecks);
		if (kop !== null && Number.isSafeInteger(kop) && kop > 0) {
			return kop;
		}
		return null;
	}
	const rubCandidate = entry.priceRub ?? entry.basePriceRub;
	if (rubCandidate !== null && rubCandidate !== undefined) {
		const rub = parseStrictFiniteNumber(rubCandidate);
		if (rub !== null && rub > 0) {
			return rublesToKopecks(rub);
		}
	}
	return null;
}

/**
 * Разрешает цену и наименование процедуры по реальному прайсу клиники.
 * На Дне 1 (если позиции нет в прайсе) возвращает null вместо выдуманной цены (Мандат 8bi).
 */
export function resolveProcedureWithClinicCatalog(
	baseProcedure: LiveInvoiceProcedureSpec,
	catalogMap?: ReadonlyMap<string, ClinicServiceCatalogEntry> | undefined,
): LiveInvoiceProcedureSpec {
	if (!catalogMap || catalogMap.size === 0) {
		return { ...baseProcedure, price: null, amountKopecks: null };
	}
	const matched = catalogMap.get(baseProcedure.code.trim().toUpperCase());
	if (!matched) {
		return { ...baseProcedure, price: null, amountKopecks: null };
	}
	const resolvedKopecks = resolveCatalogEntryPriceKopecks(matched);
	const resolvedTitle = (matched.title || matched.name || "").trim();
	const amountKopecks = resolvedKopecks;
	const price =
		resolvedKopecks !== null
			? kopecksToRubles(resolvedKopecks)
			: null;

	return {
		...baseProcedure,
		title: resolvedTitle || baseProcedure.title,
		price,
		amountKopecks,
	};
}

/**
 * Разрешает процедуру для состояния зуба с учётом актуального прайса клиники.
 */
export function resolveClinicProcedureForState(
	state: string,
	clinicServiceCatalog?: readonly ClinicServiceCatalogEntry[] | undefined,
): LiveInvoiceProcedureSpec | undefined {
	const base = ORDER_804N_PROCEDURES[state];
	if (!base) return undefined;
	const catalogMap = buildClinicCatalogLookupMap(clinicServiceCatalog);
	return resolveProcedureWithClinicCatalog(base, catalogMap);
}

/**
 * Чистый клинико-финансовый расчет позиций живой сметы по одонтограмме.
 */
export function calculateLiveInvoiceItems(
	teethData: readonly ToothData[],
	options?: {
		excludedKeys?: ReadonlySet<string> | undefined;
		quantities?: Record<string, number> | undefined;
		discountPercent?: number | undefined;
		clinicServiceCatalog?: readonly ClinicServiceCatalogEntry[] | undefined;
	},
): LiveInvoiceItem[] {
	const excludedKeys = options?.excludedKeys ?? new Set<string>();
	const quantities = options?.quantities ?? {};
	const discountPercent = clampDiscountPercent(options?.discountPercent);
	const catalogMap = buildClinicCatalogLookupMap(options?.clinicServiceCatalog);
	const resolveProc = (base: LiveInvoiceProcedureSpec): LiveInvoiceProcedureSpec =>
		resolveProcedureWithClinicCatalog(base, catalogMap);
	const resolveCatalogProc = (key: string): LiveInvoiceProcedureSpec | undefined => {
		const base = ORDER_804N_PROCEDURES[key];
		return base ? resolveProcedureWithClinicCatalog(base, catalogMap) : undefined;
	};

	const items: LiveInvoiceItem[] = [];

	for (const t of teethData) {
		const num = t.toothNumber;
		const state = t.state;
		const isDeciduous = isDeciduousTooth(num);

		// 1. Пародонтологический скрининг
		const hasBoneLoss = Boolean(t.boneLossLevel && t.boneLossLevel > 0);
		const hasMobility = Boolean(t.mobility && t.mobility > 0);
		const hasFurcation = Boolean(t.furcationGrade && t.furcationGrade > 0);

		if (hasBoneLoss || hasMobility || hasFurcation) {
			const prSrp = resolveCatalogProc("PeriodontalScaling");
			if (prSrp) {
				const srpKey = `${num}-${prSrp.code}`;
				if (!excludedKeys.has(srpKey)) {
					appendLiveInvoiceItem(items, {
						toothNumber: num,
						proc: prSrp,
						title: `Зуб ${num}: ${prSrp.title}`,
						quantity: quantities[srpKey] ?? 1,
						discountPercent,
					});
				}
			}

			if (t.boneLossLevel && t.boneLossLevel >= 2) {
				const prCur = resolveCatalogProc("PeriodontalCurettage");
				if (prCur) {
					const curKey = `${num}-${prCur.code}`;
					if (!excludedKeys.has(curKey)) {
						appendLiveInvoiceItem(items, {
							toothNumber: num,
							proc: prCur,
							title: `Зуб ${num}: ${prCur.title}`,
							quantity: quantities[curKey] ?? 1,
							discountPercent,
						});
					}
				}
			}

			if (t.mobility && t.mobility >= 2) {
				const prSplint = resolveCatalogProc("PeriodontalSplinting");
				if (prSplint) {
					const splintKey = `${num}-${prSplint.code}`;
					if (!excludedKeys.has(splintKey)) {
						appendLiveInvoiceItem(items, {
							toothNumber: num,
							proc: prSplint,
							title: `Зуб ${num}: ${prSplint.title}`,
							quantity: quantities[splintKey] ?? 1,
							discountPercent,
						});
					}
				}
			}
		}

		const clin = isPlainRecord(t.clinicalData) ? t.clinicalData : undefined;
		const hasSecondaryCaries =
			Boolean(t.hasSecondaryCaries) ||
			Boolean(clin?.hasSecondaryCaries) ||
			Boolean(clin?.secondaryCariesUnderFilling);

		if (!state || state === "Healthy" || (state === "Filled" && !hasSecondaryCaries)) continue;

		// 2. Детская стоматология (Временные зубы 51..85)
		if (isDeciduous) {
			if (state === "Missing") {
				continue;
			}
			let pedKeyName = "PediatricCaries";
			if (state === "Pulpitis") {
				pedKeyName = "PediatricPulpitis";
			} else if (state === "Periodontitis") {
				pedKeyName = "PediatricExtraction";
			} else if (state === "Crown") {
				pedKeyName = "PediatricCrown";
			}
			const pedPr = resolveCatalogProc(pedKeyName);
			if (!pedPr) continue;

			const pedKey = `${num}-${pedPr.code}`;
			if (!excludedKeys.has(pedKey)) {
				appendLiveInvoiceItem(items, {
					toothNumber: num,
					proc: pedPr,
					title: `Временный зуб ${num}: ${pedPr.title}`,
					quantity: quantities[pedKey] ?? 1,
					discountPercent,
				});
			}
			continue;
		}

		// 3. Взрослая эндодонтия (Пульпит и Периодонтит постоянных зубов 11..48)
		if (state === "Pulpitis" || state === "Periodontitis") {
			const clinicalCanals =
				clin && "canals" in clin && Array.isArray(clin.canals)
					? clin.canals.length
					: undefined;

			const canalsCount = getAnatomicalRootCanalCount(num, clinicalCanals);
			const prepProc = resolveProc(getEndoPreparationProcedure(canalsCount));
			const obtProc = resolveProc(getEndoObturationProcedure(canalsCount));

			// 3a. Инструментальная и медикаментозная обработка корневого канала (A16.07.030.001 × canalsCount)
			const prepKey = `${num}-${prepProc.code}`;
			if (!excludedKeys.has(prepKey)) {
				const qty = normalizePositiveQuantity(quantities[prepKey], canalsCount);
				appendLiveInvoiceItem(items, {
					toothNumber: num,
					proc: prepProc,
					title: `Зуб ${num}: ${prepProc.title} (${qty} кан.)`,
					quantity: qty,
					discountPercent,
				});
			}

			// 3b. Пломбирование корневого канала гуттаперчивыми штифтами (A16.07.008.002 × canalsCount)
			const obtKey = `${num}-${obtProc.code}`;
			if (!excludedKeys.has(obtKey)) {
				const qty = normalizePositiveQuantity(quantities[obtKey], canalsCount);
				appendLiveInvoiceItem(items, {
					toothNumber: num,
					proc: obtProc,
					title: `Зуб ${num}: ${obtProc.title} (${qty} кан.)`,
					quantity: qty,
					discountPercent,
				});
			}

			continue;
		}

		// 4. Взрослая терапия (кариес постоянных зубов, включая вторичный кариес и коды по числу поверхностей)
		const isCariesTreatment = state === "Caries" || (state === "Filled" && hasSecondaryCaries);
		if (isCariesTreatment) {
			let surfaceCount = 1;
			if (Array.isArray(t.surfaces) && t.surfaces.length > 0) {
				surfaceCount = t.surfaces.length;
			} else if (
				clin &&
				"defectSurfaces" in clin &&
				Array.isArray(clin.defectSurfaces)
			) {
				surfaceCount = clin.defectSurfaces.length;
			}

			const pr = resolveCatalogProc(
				surfaceCount >= 2 ? "CariesMultiSurfaces" : "Caries1Surface",
			);
			if (!pr) continue;

			const itemKey = `${num}-${pr.code}`;
			if (!excludedKeys.has(itemKey)) {
				const titleDetail = hasSecondaryCaries
					? `Зуб ${num}: Вторичный кариес под пломбой — ${pr.title}`
					: `Зуб ${num}: ${pr.title}`;

				appendLiveInvoiceItem(items, {
					toothNumber: num,
					proc: pr,
					title: titleDetail,
					quantity: quantities[itemKey] ?? 1,
					discountPercent,
				});
			}
			continue;
		}

		// 5. Взрослая ортопедия, хирургия (Crown, Implant, Missing...)
		const stateProc = resolveCatalogProc(state);
		if (stateProc) {
			const itemKey = `${num}-${stateProc.code}`;
			if (!excludedKeys.has(itemKey)) {
				appendLiveInvoiceItem(items, {
					toothNumber: num,
					proc: stateProc,
					title: `Зуб ${num}: ${stateProc.title}`,
					quantity: quantities[itemKey] ?? 1,
					discountPercent,
				});
			}
		}

		// Для отсутствующих зубов при планировании имплантации добавляем костную пластику (при атрофии) и протезирование
		if (state === "Missing" || state === "Planned_Implant") {
			if (t.boneLossLevel && t.boneLossLevel > 0) {
				const prGraft = resolveCatalogProc("BoneGrafting");
				if (prGraft) {
					const graftKey = `${num}-${prGraft.code}`;
					if (!excludedKeys.has(graftKey)) {
						appendLiveInvoiceItem(items, {
							toothNumber: num,
							proc: prGraft,
							title: `Зуб ${num}: ${prGraft.title}`,
							quantity: quantities[graftKey] ?? 1,
							discountPercent,
						});
					}
				}
			}

			const prProsth = resolveCatalogProc("ImplantProsthetics");
			if (prProsth) {
				const prosthKey = `${num}-${prProsth.code}`;
				if (!excludedKeys.has(prosthKey)) {
					appendLiveInvoiceItem(items, {
						toothNumber: num,
						proc: prProsth,
						title: `Зуб ${num}: ${prProsth.title}`,
						quantity: quantities[prosthKey] ?? 1,
						discountPercent,
					});
				}
			}
		}
	}

	return items;
}
