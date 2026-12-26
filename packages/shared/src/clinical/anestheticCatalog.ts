/**
 * @dental/shared/clinical/anestheticCatalog.ts
 * Compact chairside anesthetic catalog and diary line formatter (Mandates 8e, 8x, 8y).
 * Pure clinical INN labels, zero brand names, zero MRD/weight/toxicity/PKU calculators.
 */

export type AnestheticCatalogId =
	| "articaine_1_200k"
	| "articaine_1_100k"
	| "mepivacaine_plain"
	| "lidocaine_topical"
	| "none";

export type AnestheticMethodId = "infiltration" | "conduction" | "application";

export interface AnestheticCatalogItem {
	readonly id: AnestheticCatalogId;
	readonly label: string;
	readonly shortLabel: string;
	readonly volumeMl: number;
	readonly defaultMethod: AnestheticMethodId;
}

export interface AnestheticMethodItem {
	readonly id: AnestheticMethodId;
	readonly label: string;
}

const DEFAULT_ANESTHETIC_ITEM: AnestheticCatalogItem = {
	id: "articaine_1_200k",
	label: "Артикаин 4% с эпинефрином 1:200 000",
	shortLabel: "Артикаин 1:200 000",
	volumeMl: 1.7,
	defaultMethod: "infiltration",
};

export const ANESTHETIC_CATALOG: readonly AnestheticCatalogItem[] = [
	DEFAULT_ANESTHETIC_ITEM,
	{
		id: "articaine_1_100k",
		label: "Артикаин 4% с эпинефрином 1:100 000",
		shortLabel: "Артикаин 1:100 000",
		volumeMl: 1.7,
		defaultMethod: "infiltration",
	},
	{
		id: "mepivacaine_plain",
		label: "Мепивакаин 3% без вазоконстриктора",
		shortLabel: "Мепивакаин 3%",
		volumeMl: 1.7,
		defaultMethod: "infiltration",
	},
	{
		id: "lidocaine_topical",
		label: "Лидокаин гель 20%",
		shortLabel: "Аппликационная (гель)",
		volumeMl: 0,
		defaultMethod: "application",
	},
	{
		id: "none",
		label: "Без анестезии",
		shortLabel: "Без анестезии",
		volumeMl: 0,
		defaultMethod: "infiltration",
	},
] as const;

export const ANESTHETIC_METHODS: readonly AnestheticMethodItem[] = [
	{ id: "infiltration", label: "Инфильтрационная" },
	{ id: "conduction", label: "Проводниковая" },
	{ id: "application", label: "Аппликационная" },
] as const;

export function findAnestheticCatalogItem(
	id: AnestheticCatalogId,
): AnestheticCatalogItem {
	return ANESTHETIC_CATALOG.find((item) => item.id === id) ?? DEFAULT_ANESTHETIC_ITEM;
}

export function formatAnesthesiaDiaryLine(
	drugId: AnestheticCatalogId,
	carpulesCount?: number,
	method?: AnestheticMethodId,
	tooth?: number | string | null,
): string {
	const hasExplicitZero = typeof carpulesCount === "number" && carpulesCount === 0;
	if (drugId === "none" || hasExplicitZero) {
		return "Анестезия не проводилась.";
	}
	const item = ANESTHETIC_CATALOG.find((entry) => entry.id === drugId);
	if (!item) {
		return "Анестезия не проводилась.";
	}
	const toothText =
		tooth !== null && tooth !== undefined && String(tooth).trim().length > 0
			? ` в области зуба ${String(tooth).trim()}`
			: "";
	const resolvedMethod = method ?? item.defaultMethod;
	if (item.id === "lidocaine_topical" || resolvedMethod === "application") {
		return `Аппликационная анестезия${toothText}: ${item.label}.`;
	}
	const methodLabel =
		ANESTHETIC_METHODS.find((m) => m.id === resolvedMethod)?.label ??
		"Инфильтрационная";
	const safeCarpules =
		typeof carpulesCount === "number" &&
		Number.isFinite(carpulesCount) &&
		carpulesCount > 0
			? Math.round(carpulesCount * 100) / 100
			: 1;
	const volumeMl = Math.round(safeCarpules * item.volumeMl * 10) / 10;
	return `${methodLabel} анестезия${toothText}: ${item.label}, ${volumeMl} мл (${safeCarpules} карп.).`;
}
