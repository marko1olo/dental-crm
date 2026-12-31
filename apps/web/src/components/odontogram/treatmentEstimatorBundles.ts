/*
 * treatmentEstimatorBundles.ts — Бесшовный перенос диагнозов одонтограммы в смету.
 * Например: кариес 16 -> анестезия + препарирование + световая пломба с точной ценой из прайса.
 * Мандаты 8b, 8e, 8bi: честный прайс без выдуманных цен, автономия врача, уникальные идентификаторы.
 */

import { generateUuidV7 } from "@dental/shared";
import { getAnatomicalRootCanalCount } from "./odontogramLiveInvoiceCalculations";
import type { PlanPriceCatalogItem } from "../treatment-plans/planPricing";
import type { PlanItem } from "./treatmentEstimatorCatalogMatching";
import { surfaceSuffix } from "./treatmentEstimatorCatalogMatching";
import { isDeciduousFdiToothNumber } from "./treatmentEstimatorRules";

function buildBundleItemId(prefix: string, toothNumber: number): string {
	return `${prefix}_${toothNumber}_${generateUuidV7()}`;
}

function buildMissingCatalogIssue(
	catalog: readonly PlanPriceCatalogItem[],
	humanName: string,
): PlanItem["issue"] {
	return {
		kind: catalog.length === 0 ? "catalog_empty" : "not_in_catalog",
		humanName,
		matches: 0,
	};
}

export interface ChairsidePathologyBundleOptions {
	readonly surfaces?: readonly string[] | undefined;
	readonly includeAnesthesia?: boolean | undefined;
	readonly includeIsolation?: boolean | undefined;
	readonly includePolishing?: boolean | undefined;
	readonly canalsCount?: number | undefined;
}

function findCatalogService(
	catalog: readonly PlanPriceCatalogItem[],
	keywords: readonly string[],
	category?: string,
	codes?: readonly string[],
): PlanPriceCatalogItem | undefined {
	const activeItems = catalog.filter((s) => s.active);

	// 1. Поиск по кодам Приказа 804н (точный приоритет)
	if (codes && codes.length > 0) {
		for (const code of codes) {
			const found = activeItems.find(
				(s) =>
					s.id === code ||
					s.code === code ||
					s.serviceCode === code ||
					s.code804n === code ||
					s.order804nCode === code,
			);
			if (found) return found;
		}
	}

	const normalizedKeywords = keywords.map((k) => k.toLowerCase().replace(/ё/g, "е"));

	// 2. Поиск в заданной категории с совпадением ключевых слов
	if (category) {
		const inCat = activeItems.filter((s) => s.category.toLowerCase().includes(category.toLowerCase()));
		for (const kw of normalizedKeywords) {
			const found = inCat.find((s) => s.title.toLowerCase().replace(/ё/g, "е").includes(kw));
			if (found) return found;
		}
	}

	// 3. Поиск по всем активным услугам
	for (const kw of normalizedKeywords) {
		const found = activeItems.find((s) => s.title.toLowerCase().replace(/ё/g, "е").includes(kw));
		if (found) return found;
	}

	return undefined;
}

/**
 * Формирует клинический пакет санации кариеса у кресла (кариес 16 -> анестезия + препарирование + световая пломба).
 * Номенклатура 804н: B01.003.004.005, B01.003.004.002, A16.07.002.001, A16.07.002, A16.07.002.010, A16.07.002.011.
 */
export function createChairsideCariesBundle(
	toothNumber: number,
	catalog: readonly PlanPriceCatalogItem[],
	options?: ChairsidePathologyBundleOptions,
): PlanItem[] {
	const items: PlanItem[] = [];
	const isDeciduous = isDeciduousFdiToothNumber(toothNumber);
	const surfaces = options?.surfaces;
	const surfText = surfaceSuffix(surfaces);

	// 1. Анестезия (по умолчанию включена)
	if (options?.includeAnesthesia !== false) {
		const anesthSvc = findCatalogService(
			catalog,
			["анестези", "убистезин", "септонест", "артикаин"],
			"анестез",
			["B01.003.004.005", "B01.003.004.002"],
		);
		items.push({
			id: buildBundleItemId("caries_anesth", toothNumber),
			toothNumber,
			priceId: anesthSvc ? anesthSvc.id : null,
			name: anesthSvc ? anesthSvc.title : "Местная анестезия (инфильтрационная / проводниковая)",
			quantity: 1,
			price: anesthSvc && Number.isFinite(anesthSvc.basePriceRub) ? anesthSvc.basePriceRub : null,
			discount: 0,
			phase: 1,
			category: "Анестезия",
			isAuto: true,
			suggestion: "caries",
			issue: anesthSvc ? null : buildMissingCatalogIssue(catalog, "местная анестезия"),
		});
	}

	// 2. Изоляция / препарирование (коффердам / раббердам)
	if (options?.includeIsolation !== false && !isDeciduous) {
		const isolSvc = findCatalogService(
			catalog,
			["коффердам", "раббердам", "изоляци", "препарирован"],
			"терап",
			["A16.07.002"],
		);
		if (isolSvc) {
			items.push({
				id: buildBundleItemId("caries_isol", toothNumber),
				toothNumber,
				priceId: isolSvc.id,
				name: isolSvc.title,
				quantity: 1,
				price: Number.isFinite(isolSvc.basePriceRub) ? isolSvc.basePriceRub : null,
				discount: 0,
				phase: 1,
				category: isolSvc.category,
				isAuto: true,
				suggestion: "caries",
				issue: null,
			});
		}
	}

	// 3. Световая пломба (реставрация композитом)
	const fillKeywords = isDeciduous
		? ["детск", "молочн", "стеклоиономер", "компомер", "кариес"]
		: ["кариес", "пломб", "композит", "реставрац"];
	const fillCodes = isDeciduous
		? ["A16.07.002.001"]
		: ["A16.07.002.010", "A16.07.002.011"];
	const fillSvc = findCatalogService(catalog, fillKeywords, "терап", fillCodes);

	const defaultFillName = isDeciduous
		? `Восстановление временного зуба пломбой (лечение кариеса)${surfText}`
		: `Восстановление зуба пломбой светового отверждения (лечение кариеса)${surfText}`;

	items.push({
		id: buildBundleItemId("caries_rest", toothNumber),
		toothNumber,
		priceId: fillSvc ? fillSvc.id : null,
		name: (fillSvc ? fillSvc.title : defaultFillName) + (fillSvc ? surfText : ""),
		quantity: 1,
		price: fillSvc && Number.isFinite(fillSvc.basePriceRub) ? fillSvc.basePriceRub : null,
		discount: 0,
		phase: 1,
		category: fillSvc ? fillSvc.category : "Терапия",
		isAuto: true,
		suggestion: "caries",
		issue: fillSvc ? null : buildMissingCatalogIssue(catalog, "лечение кариеса"),
	});

	// 4. Шлифовка и полировка пломбы
	if (options?.includePolishing) {
		const polishSvc = findCatalogService(
			catalog,
			["шлифовк", "полировк", "полирование"],
			"терап",
			["A16.07.002.011", "A16.07.002.012"],
		);
		if (polishSvc) {
			items.push({
				id: buildBundleItemId("caries_polish", toothNumber),
				toothNumber,
				priceId: polishSvc.id,
				name: polishSvc.title,
				quantity: 1,
				price: Number.isFinite(polishSvc.basePriceRub) ? polishSvc.basePriceRub : null,
				discount: 0,
				phase: 1,
				category: polishSvc.category,
				isAuto: true,
				suggestion: "caries",
				issue: null,
			});
		}
	}

	return items;
}

/**
 * Формирует клинический пакет эндодонтического лечения пульпита у кресла (K04.0).
 * Номенклатура 804н: B01.003.004.005, B01.003.004.002, A16.07.002, A16.07.030.001, A16.07.030.002.
 */
export function createChairsideEndoBundle(
	toothNumber: number,
	catalog: readonly PlanPriceCatalogItem[],
	options?: ChairsidePathologyBundleOptions,
): PlanItem[] {
	const items: PlanItem[] = [];
	const isDeciduous = isDeciduousFdiToothNumber(toothNumber);
	const canalsCount = getAnatomicalRootCanalCount(toothNumber, options?.canalsCount);

	// 1. Анестезия
	if (options?.includeAnesthesia !== false) {
		const anesthSvc = findCatalogService(
			catalog,
			["анестези", "убистезин", "септонест", "артикаин"],
			"анестез",
			["B01.003.004.005", "B01.003.004.002"],
		);
		items.push({
			id: buildBundleItemId("endo_anesth", toothNumber),
			toothNumber,
			priceId: anesthSvc ? anesthSvc.id : null,
			name: anesthSvc ? anesthSvc.title : "Местная анестезия (инфильтрационная / проводниковая)",
			quantity: 1,
			price: anesthSvc && Number.isFinite(anesthSvc.basePriceRub) ? anesthSvc.basePriceRub : null,
			discount: 0,
			phase: 1,
			category: "Анестезия",
			isAuto: true,
			suggestion: "pulpitis",
			issue: anesthSvc ? null : buildMissingCatalogIssue(catalog, "местная анестезия"),
		});
	}

	// 2. Коффердам
	if (options?.includeIsolation !== false && !isDeciduous) {
		const isolSvc = findCatalogService(
			catalog,
			["коффердам", "раббердам", "изоляци"],
			"терап",
			["A16.07.002"],
		);
		if (isolSvc) {
			items.push({
				id: buildBundleItemId("endo_isol", toothNumber),
				toothNumber,
				priceId: isolSvc.id,
				name: isolSvc.title,
				quantity: 1,
				price: Number.isFinite(isolSvc.basePriceRub) ? isolSvc.basePriceRub : null,
				discount: 0,
				phase: 1,
				category: isolSvc.category,
				isAuto: true,
				suggestion: "pulpitis",
				issue: null,
			});
		}
	}

	// 3. Молочный зуб — пульпотомия; постоянный — обработка + обтурация по числу каналов
	if (isDeciduous) {
		const pulpoSvc = findCatalogService(
			catalog,
			["пульпотоми", "молочн", "временн", "пульпит"],
			"терап",
			["A16.07.008.001"],
		);
		items.push({
			id: buildBundleItemId("endo_pulpotomy", toothNumber),
			toothNumber,
			priceId: pulpoSvc ? pulpoSvc.id : null,
			name: pulpoSvc ? pulpoSvc.title : "Пульпотомия временного зуба",
			quantity: 1,
			price: pulpoSvc && Number.isFinite(pulpoSvc.basePriceRub) ? pulpoSvc.basePriceRub : null,
			discount: 0,
			phase: 1,
			category: pulpoSvc ? pulpoSvc.category : "Детская терапия",
			isAuto: true,
			suggestion: "pulpitis",
			issue: pulpoSvc ? null : buildMissingCatalogIssue(catalog, "пульпотомия временного зуба"),
		});
		return items;
	}

	const endoPrepSvc = findCatalogService(
		catalog,
		["обработка", "эндодонт", "депульпирован", "каналы", "пульпит"],
		"эндодонт",
		["A16.07.030.001", "A16.07.030.002"],
	);
	items.push({
		id: buildBundleItemId("endo_prep", toothNumber),
		toothNumber,
		priceId: endoPrepSvc ? endoPrepSvc.id : null,
		name: endoPrepSvc
			? endoPrepSvc.title
			: "Инструментальная и медикаментозная обработка корневого канала",
		quantity: canalsCount,
		price: endoPrepSvc && Number.isFinite(endoPrepSvc.basePriceRub) ? endoPrepSvc.basePriceRub : null,
		discount: 0,
		phase: 1,
		category: endoPrepSvc ? endoPrepSvc.category : "Эндодонтия",
		isAuto: true,
		suggestion: "pulpitis",
		issue: endoPrepSvc ? null : buildMissingCatalogIssue(catalog, "обработка корневого канала"),
	});

	const obturationSvc = findCatalogService(
		catalog,
		["пломбирование корневого", "обтурац", "гуттаперч"],
		"эндодонт",
		["A16.07.008.002"],
	);
	items.push({
		id: buildBundleItemId("endo_obturation", toothNumber),
		toothNumber,
		priceId: obturationSvc ? obturationSvc.id : null,
		name: obturationSvc
			? obturationSvc.title
			: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
		quantity: canalsCount,
		price: obturationSvc && Number.isFinite(obturationSvc.basePriceRub) ? obturationSvc.basePriceRub : null,
		discount: 0,
		phase: 1,
		category: obturationSvc ? obturationSvc.category : "Эндодонтия",
		isAuto: true,
		suggestion: "pulpitis",
		issue: obturationSvc ? null : buildMissingCatalogIssue(catalog, "пломбирование корневого канала"),
	});

	return items;
}

/**
 * Формирует клинический пакет лечения периодонтита (K04.7).
 */
export function createChairsidePeriodontitisBundle(
	toothNumber: number,
	catalog: readonly PlanPriceCatalogItem[],
	options?: ChairsidePathologyBundleOptions,
): PlanItem[] {
	const items: PlanItem[] = [];
	const isDeciduous = isDeciduousFdiToothNumber(toothNumber);

	if (options?.includeAnesthesia !== false) {
		const anesthSvc = findCatalogService(
			catalog,
			["анестези", "убистезин", "септонест"],
			"анестез",
			["B01.003.004.005", "B01.003.004.002"],
		);
		items.push({
			id: buildBundleItemId("perio_anesth", toothNumber),
			toothNumber,
			priceId: anesthSvc ? anesthSvc.id : null,
			name: anesthSvc ? anesthSvc.title : "Местная анестезия",
			quantity: 1,
			price: anesthSvc && Number.isFinite(anesthSvc.basePriceRub) ? anesthSvc.basePriceRub : null,
			discount: 0,
			phase: 1,
			category: "Анестезия",
			isAuto: true,
			suggestion: "periodontitis",
			issue: anesthSvc ? null : buildMissingCatalogIssue(catalog, "местная анестезия"),
		});
	}

	if (isDeciduous) {
		const pedExtractSvc = findCatalogService(
			catalog,
			["удаление временн", "удаление молочн", "экстракция временн"],
			"хирург",
			["A16.07.001"],
		);
		items.push({
			id: buildBundleItemId("perio_ped_extract", toothNumber),
			toothNumber,
			priceId: pedExtractSvc ? pedExtractSvc.id : null,
			name: pedExtractSvc ? pedExtractSvc.title : "Удаление временного зуба",
			quantity: 1,
			price: pedExtractSvc && Number.isFinite(pedExtractSvc.basePriceRub) ? pedExtractSvc.basePriceRub : null,
			discount: 0,
			phase: 1,
			category: pedExtractSvc ? pedExtractSvc.category : "Детская хирургия",
			isAuto: true,
			suggestion: "periodontitis",
			issue: pedExtractSvc ? null : buildMissingCatalogIssue(catalog, "удаление временного зуба"),
		});
		return items;
	}

	const canalsCount = getAnatomicalRootCanalCount(toothNumber, options?.canalsCount);
	const perioSvc = findCatalogService(
		catalog,
		["периодонтит", "распломбирован", "кальций"],
		"эндодонт",
		["A16.07.082.001", "A16.07.030.003"],
	);
	items.push({
		id: buildBundleItemId("perio_treat", toothNumber),
		toothNumber,
		priceId: perioSvc ? perioSvc.id : null,
		name: perioSvc ? perioSvc.title : "Лечение периодонтита (распломбирование и лекарственная обтурация)",
		quantity: canalsCount,
		price: perioSvc && Number.isFinite(perioSvc.basePriceRub) ? perioSvc.basePriceRub : null,
		discount: 0,
		phase: 1,
		category: perioSvc ? perioSvc.category : "Эндодонтия",
		isAuto: true,
		suggestion: "periodontitis",
		issue: perioSvc ? null : buildMissingCatalogIssue(catalog, "лечение периодонтита"),
	});

	return items;
}

/**
 * Формирует клинический пакет удаления зуба (K08.1).
 */
export function createChairsideExtractionBundle(
	toothNumber: number,
	catalog: readonly PlanPriceCatalogItem[],
	options?: ChairsidePathologyBundleOptions,
): PlanItem[] {
	const items: PlanItem[] = [];
	const isDeciduous = isDeciduousFdiToothNumber(toothNumber);

	if (options?.includeAnesthesia !== false) {
		const anesthSvc = findCatalogService(
			catalog,
			["анестези", "убистезин", "септонест"],
			"анестез",
			["B01.003.004.005", "B01.003.004.002"],
		);
		items.push({
			id: buildBundleItemId("extract_anesth", toothNumber),
			toothNumber,
			priceId: anesthSvc ? anesthSvc.id : null,
			name: anesthSvc ? anesthSvc.title : "Местная анестезия",
			quantity: 1,
			price: anesthSvc && Number.isFinite(anesthSvc.basePriceRub) ? anesthSvc.basePriceRub : null,
			discount: 0,
			phase: 2,
			category: "Анестезия",
			isAuto: true,
			issue: anesthSvc ? null : buildMissingCatalogIssue(catalog, "местная анестезия"),
		});
	}

	const extractSvc = findCatalogService(
		catalog,
		isDeciduous
			? ["удаление временн", "удаление молочн", "удаление зуба"]
			: ["удаление постоянного", "удаление зуба", "экстракция"],
		"хирург",
		isDeciduous ? ["A16.07.001"] : ["A16.07.001.002", "A16.07.001"],
	);
	items.push({
		id: buildBundleItemId("extract_treat", toothNumber),
		toothNumber,
		priceId: extractSvc ? extractSvc.id : null,
		name: extractSvc
			? extractSvc.title
			: isDeciduous
				? "Удаление временного зуба"
				: "Удаление зуба",
		quantity: 1,
		price: extractSvc && Number.isFinite(extractSvc.basePriceRub) ? extractSvc.basePriceRub : null,
		discount: 0,
		phase: 2,
		category: extractSvc ? extractSvc.category : isDeciduous ? "Детская хирургия" : "Хирургия",
		isAuto: true,
		issue: extractSvc
			? null
			: buildMissingCatalogIssue(
					catalog,
					isDeciduous ? "удаление временного зуба" : "удаление зуба",
				),
	});

	return items;
}

/**
 * Бесшовный перенос клинического диагноза одонтограммы в пакет процедур.
 * Отсутствующий зуб ("Missing") НЕ должен порождать удаление зуба.
 */
export function expandToothDiagnosisToClinicalBundle(
	toothNumber: number,
	state: string,
	catalog: readonly PlanPriceCatalogItem[],
	options?: ChairsidePathologyBundleOptions,
): PlanItem[] {
	switch (state) {
		case "Caries":
			return createChairsideCariesBundle(toothNumber, catalog, options);
		case "Pulpitis":
			return createChairsideEndoBundle(toothNumber, catalog, options);
		case "Periodontitis":
			return createChairsidePeriodontitisBundle(toothNumber, catalog, options);
		case "ExtractionIndicated":
		case "Retained":
		case "Root":
			return createChairsideExtractionBundle(toothNumber, catalog, options);
		case "Missing":
		default:
			return [];
	}
}
