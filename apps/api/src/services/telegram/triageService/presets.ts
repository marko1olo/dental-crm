/**
 * presets.ts
 *
 * Layer 0: Clinical standards and price catalogs for dental triage.
 */

import { and, asc, eq } from "drizzle-orm";
import { kopecksToWholeRubles, kopecksToRubles } from "@dental/shared";
import { withTenantReadCtx } from "../../../db/rls.js";
import { serviceCatalogItems } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import type {
	CariesPreset,
	CrownTypePreset,
	ImplantSystemPreset,
	ResolvedCariesPreset,
	ResolvedCrownTypePreset,
	ResolvedImplantSystemPreset,
	ResolvedWhiteningPreset,
	TriageLivePriceEntry,
	TriageLivePriceOverrides,
	WhiteningPreset,
} from "./types.js";

const logger = createApiLogger("telegramTriagePresets");

/**
 * Точные коды номенклатуры 804н для маппинга живых цен PG18 (БЕЗ ILIKE и БЕЗ .limit(1)!).
 * Сверено с order804n.ts / pricelist.ts / приказом Минздрава РФ № 804н.
 */
export const TRIAGE_804N_CODE_MAP = {
	implants: {
		osstem: ["A16.07.054.001", "A16.07.054"],
		dentium: ["A16.07.054.001", "A16.07.054"],
		straumann: ["A16.07.054.001", "A16.07.054"],
	},
	crowns: {
		zirconia: ["A16.07.004.002", "A16.07.006.004", "A16.07.004"],
		emax: ["A16.07.004.002", "A16.07.003.001", "A16.07.004"],
		metal_ceramic: ["A16.07.004.001", "A16.07.004"],
	},
	caries: {
		medium: ["A16.07.002.010", "A16.07.002.011"],
		deep: ["A16.07.002.011", "A16.07.002.010"],
		aesthetic_front: ["A16.07.002.012", "A16.07.002.011"],
	},
	whitening: {
		flash: ["A16.07.050"],
		zoom4: ["A16.07.050"],
		home_kit: ["A16.07.050"],
	},
} as const;

export const EMPTY_TRIAGE_PRICE_OVERRIDES: TriageLivePriceOverrides = {};

function toSafePositiveKopecks(
	basePriceKopecks: bigint | number | null | undefined,
	priceKopecks: bigint | number | null | undefined,
): number | null {
	const raw =
		basePriceKopecks !== null && basePriceKopecks !== undefined && Number(basePriceKopecks) > 0
			? Number(basePriceKopecks)
			: priceKopecks !== null && priceKopecks !== undefined && Number(priceKopecks) > 0
				? Number(priceKopecks)
				: null;
	if (raw === null || !Number.isFinite(raw) || raw <= 0) return null;
	return Math.round(raw);
}

function kopecksToDisplayRub(kopecks: number | null): number | null {
	if (kopecks === null || !Number.isFinite(kopecks) || kopecks <= 0) return null;
	if (kopecks % 100 === 0) return kopecksToWholeRubles(kopecks);
	return kopecksToRubles(kopecks);
}

export function pickExactServiceByCodes(
	rows: readonly {
		id?: string | null | undefined;
		code: string | null;
		order804nCode: string | null;
		title: string;
		priceKopecks: number;
	}[],
	codes: readonly string[],
): TriageLivePriceEntry | undefined {
	for (const targetCode of codes) {
		const normTarget = targetCode.trim().toUpperCase();
		const matches = rows.filter((r) => {
			const c1 = (r.order804nCode ?? "").trim().toUpperCase();
			const c2 = (r.code ?? "").trim().toUpperCase();
			return c1 === normTarget || c2 === normTarget;
		});
		if (matches.length > 0) {
			matches.sort((a, b) => {
				if (a.priceKopecks !== b.priceKopecks) return a.priceKopecks - b.priceKopecks;
				const titleCmp = a.title.localeCompare(b.title, "ru");
				if (titleCmp !== 0) return titleCmp;
				const codeCmp = (a.code ?? "").localeCompare(b.code ?? "");
				if (codeCmp !== 0) return codeCmp;
				return (a.id ?? "").localeCompare(b.id ?? "");
			});
			const exact = matches[0];
			if (exact) {
				return {
					priceKopecks: exact.priceKopecks,
					title: exact.title,
					order804nCode: (exact.order804nCode || exact.code || "").trim() || undefined,
				};
			}
		}
	}
	return undefined;
}

/**
 * Загружает живые цены активного прайс-листа клиники из PG18 строго по точным кодам 804н.
 * В пустой клинике Дня 1 возвращает пустой объект (0 выдуманных цен!).
 */
export async function loadTriageLivePriceOverrides(
	organizationId: string,
): Promise<TriageLivePriceOverrides> {
	if (!organizationId || process.env.DENTAL_STATE_PERSISTENCE === "off") {
		return EMPTY_TRIAGE_PRICE_OVERRIDES;
	}
	try {
		const rows = await withTenantReadCtx(organizationId, async (tx) =>
			tx
				.select({
					id: serviceCatalogItems.id,
					code: serviceCatalogItems.code,
					order804nCode: serviceCatalogItems.order804nCode,
					title: serviceCatalogItems.title,
					basePriceKopecks: serviceCatalogItems.basePriceKopecks,
					priceKopecks: serviceCatalogItems.priceKopecks,
				})
				.from(serviceCatalogItems)
				.where(
					and(
						eq(serviceCatalogItems.organizationId, organizationId),
						eq(serviceCatalogItems.isActive, true),
					),
				)
				.orderBy(
					asc(serviceCatalogItems.basePriceKopecks),
					asc(serviceCatalogItems.priceKopecks),
					asc(serviceCatalogItems.title),
					asc(serviceCatalogItems.id),
				),
		);

		const pricedRows = rows
			.map((row) => {
				const kop = toSafePositiveKopecks(row.basePriceKopecks, row.priceKopecks);
				if (kop === null) return null;
				return {
					id: row.id,
					code: row.code,
					order804nCode: row.order804nCode,
					title: row.title,
					priceKopecks: kop,
				};
			})
			.filter((item): item is NonNullable<typeof item> => item !== null);

		if (pricedRows.length === 0) {
			return EMPTY_TRIAGE_PRICE_OVERRIDES;
		}

		const implants: Partial<Record<string, TriageLivePriceEntry>> = {};
		for (const [key, codes] of Object.entries(TRIAGE_804N_CODE_MAP.implants)) {
			const match = pickExactServiceByCodes(pricedRows, codes);
			if (match) implants[key] = match;
		}
		const crowns: Partial<Record<string, TriageLivePriceEntry>> = {};
		for (const [key, codes] of Object.entries(TRIAGE_804N_CODE_MAP.crowns)) {
			const match = pickExactServiceByCodes(pricedRows, codes);
			if (match) crowns[key] = match;
		}
		const caries: Partial<Record<string, TriageLivePriceEntry>> = {};
		for (const [key, codes] of Object.entries(TRIAGE_804N_CODE_MAP.caries)) {
			const match = pickExactServiceByCodes(pricedRows, codes);
			if (match) caries[key] = match;
		}
		const whitening: Partial<Record<string, TriageLivePriceEntry>> = {};
		for (const [key, codes] of Object.entries(TRIAGE_804N_CODE_MAP.whitening)) {
			const match = pickExactServiceByCodes(pricedRows, codes);
			if (match) whitening[key] = match;
		}

		return { implants, crowns, caries, whitening };
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err), organizationId },
			"Не удалось загрузить живой прайс-лист PG18 для Telegram-триажа",
		);
		return EMPTY_TRIAGE_PRICE_OVERRIDES;
	}
}

// Каталог имплантационных систем (проверенные клинические стандарты РФ)
export const IMPLANT_PRESETS: ImplantSystemPreset[] = [
	{
		code: "osstem",
		brand: "Имплантат стандарт-класса",
		priceRub: 35000,
		warrantyYears: "По договору (клиника и производитель)",
	},
	{
		code: "dentium",
		brand: "Имплантат комфорт-класса",
		priceRub: 38000,
		warrantyYears: "По договору (клиника и производитель)",
	},
	{
		code: "straumann",
		brand: "Имплантат премиум-класса",
		priceRub: 65000,
		warrantyYears: "По договору (клиника и производитель)",
	},
];

// Каталог ортопедических коронок на имплант / зуб
export const CROWN_PRESETS: CrownTypePreset[] = [
	{
		code: "zirconia",
		name: "Многослойный диоксид циркония",
		priceRub: 32000,
		aestheticRating: 5,
	},
	{
		code: "emax",
		name: "Прессованная безметалловая керамика",
		priceRub: 35000,
		aestheticRating: 5,
	},
	{
		code: "metal_ceramic",
		name: "Металлокерамика (стандарт)",
		priceRub: 18000,
		aestheticRating: 3,
	},
];

// Каталог терапевтического лечения кариеса
export const CARIES_PRESETS: CariesPreset[] = [
	{
		code: "medium",
		label: "Средний кариес (светоотверждаемый композит)",
		priceRub: 5500,
	},
	{
		code: "deep",
		label: "Глубокий кариес с лечебной прокладкой",
		priceRub: 7200,
	},
	{
		code: "aesthetic_front",
		label: "Художественная реставрация переднего зуба",
		priceRub: 9500,
	},
];

// Каталог отбеливания
export const WHITENING_PRESETS: WhiteningPreset[] = [
	{
		code: "flash",
		label: "Холодное светодиодное отбеливание",
		priceRub: 28000,
	},
	{
		code: "zoom4",
		label: "Аппаратное фотоотбеливание (до 8 тонов)",
		priceRub: 34000,
	},
	{
		code: "home_kit",
		label: "Домашнее отбеливание с индивидуальными капами",
		priceRub: 14000,
	},
];

export function findImplantPreset(code: string): ImplantSystemPreset {
	const fallback = IMPLANT_PRESETS[0];
	if (!fallback) {
		throw new Error("IMPLANT_PRESETS catalog is empty");
	}
	return IMPLANT_PRESETS.find((p) => p.code === code) ?? fallback;
}

export function findCrownPreset(code: string): CrownTypePreset {
	const fallback = CROWN_PRESETS[0];
	if (!fallback) {
		throw new Error("CROWN_PRESETS catalog is empty");
	}
	return CROWN_PRESETS.find((c) => c.code === code) ?? fallback;
}

export function findCariesPreset(code: string): CariesPreset | undefined {
	return CARIES_PRESETS.find((c) => c.code === code);
}

export function findWhiteningPreset(code: string): WhiteningPreset | undefined {
	return WHITENING_PRESETS.find((w) => w.code === code);
}

export function resolveImplantPresetsWithLivePrices(
	overrides?: TriageLivePriceOverrides,
): ResolvedImplantSystemPreset[] {
	return IMPLANT_PRESETS.map((preset) => {
		const live = overrides?.implants?.[preset.code];
		return {
			code: preset.code,
			brand: preset.brand,
			country: preset.country,
			warrantyYears: preset.warrantyYears,
			priceRub: live ? kopecksToDisplayRub(live.priceKopecks) : null,
			...(live?.title ? { matchedServiceTitle: live.title } : {}),
		};
	});
}

export function resolveCrownPresetsWithLivePrices(
	overrides?: TriageLivePriceOverrides,
): ResolvedCrownTypePreset[] {
	return CROWN_PRESETS.map((preset) => {
		const live = overrides?.crowns?.[preset.code];
		return {
			code: preset.code,
			name: preset.name,
			aestheticRating: preset.aestheticRating,
			priceRub: live ? kopecksToDisplayRub(live.priceKopecks) : null,
			...(live?.title ? { matchedServiceTitle: live.title } : {}),
		};
	});
}

export function resolveCariesPresetsWithLivePrices(
	overrides?: TriageLivePriceOverrides,
): ResolvedCariesPreset[] {
	return CARIES_PRESETS.map((preset) => {
		const live = overrides?.caries?.[preset.code];
		return {
			code: preset.code,
			label: preset.label,
			priceRub: live ? kopecksToDisplayRub(live.priceKopecks) : null,
			...(live?.title ? { matchedServiceTitle: live.title } : {}),
		};
	});
}

export function resolveWhiteningPresetsWithLivePrices(
	overrides?: TriageLivePriceOverrides,
): ResolvedWhiteningPreset[] {
	return WHITENING_PRESETS.map((preset) => {
		const live = overrides?.whitening?.[preset.code];
		return {
			code: preset.code,
			label: preset.label,
			priceRub: live ? kopecksToDisplayRub(live.priceKopecks) : null,
			...(live?.title ? { matchedServiceTitle: live.title } : {}),
		};
	});
}

export function findResolvedImplantPreset(
	code: string,
	overrides?: TriageLivePriceOverrides,
): ResolvedImplantSystemPreset {
	const list = resolveImplantPresetsWithLivePrices(overrides);
	const fallback = list[0];
	if (!fallback) {
		throw new Error("IMPLANT_PRESETS catalog is empty");
	}
	return list.find((p) => p.code === code) ?? fallback;
}

export function findResolvedCrownPreset(
	code: string,
	overrides?: TriageLivePriceOverrides,
): ResolvedCrownTypePreset {
	const list = resolveCrownPresetsWithLivePrices(overrides);
	const fallback = list[0];
	if (!fallback) {
		throw new Error("CROWN_PRESETS catalog is empty");
	}
	return list.find((c) => c.code === code) ?? fallback;
}
