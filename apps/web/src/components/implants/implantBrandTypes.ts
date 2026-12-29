/**
 * implantBrandTypes.ts — Базовые идентификаторы брендов, метаданные и типы платформ имплантатов (DENTE CRM).
 * Декомпозирован из implantCatalogData.ts для устранения циклических зависимостей по Мандатам 8b и 8zi.
 */

export type NormalizedBrandId =
	| "osstem"
	| "straumann"
	| "nobel_biocare"
	| "dentium"
	| "astra_tech"
	| "anyridge"
	| "ankylos";

export type ImplantBrand =
	| "straumann"
	| "nobel_biocare"
	| "osstem"
	| "dentium"
	| "ankylos"
	| "astra_tech"
	| "mis";

export type ImplantTorqueBrand = ImplantBrand;

export type PlatformType = "conical" | "internal_hex" | "external_hex";
export type PlatformConnection = PlatformType;
export type PlatformConnectionType = "conical" | "internal_hex";

export type ImplantCapType = "fdm" | "plug";
export type ImplantStageType = "two_stage_plug" | "one_stage_healing_abutment";
export type MischBoneDensity = "D1" | "D2" | "D3" | "D4";

export interface BrandMetadata {
	readonly id: ImplantBrand;
	readonly name: string;
	readonly country: string;
	readonly countryCode: string;
	readonly popularLines: readonly string[];
	readonly defaultHexColor: string;
}

export const IMPLANT_BRANDS_METADATA: Record<ImplantBrand, BrandMetadata> = {
	straumann: {
		id: "straumann",
		name: "Straumann",
		country: "Швейцария",
		countryCode: "CH",
		popularLines: ["Bone Level Tapered BLT", "BLX"],
		defaultHexColor: "var(--primary)",
	},
	nobel_biocare: {
		id: "nobel_biocare",
		name: "Nobel Biocare",
		country: "Швейцария / Швеция",
		countryCode: "CH/SE",
		popularLines: ["NobelActive", "NobelReplace CC"],
		defaultHexColor: "var(--danger)",
	},
	osstem: {
		id: "osstem",
		name: "Osstem",
		country: "Южная Корея",
		countryCode: "KR",
		popularLines: ["TS III SA", "TS III CA"],
		defaultHexColor: "var(--primary)",
	},
	dentium: {
		id: "dentium",
		name: "Dentium",
		country: "Южная Корея",
		countryCode: "KR",
		popularLines: ["SuperLine", "SimpleLine II"],
		defaultHexColor: "var(--warning)",
	},
	ankylos: {
		id: "ankylos",
		name: "Ankylos",
		country: "Германия (Dentsply Sirona)",
		countryCode: "DE",
		popularLines: ["C/X", "TissueCare"],
		defaultHexColor: "var(--primary)",
	},
	astra_tech: {
		id: "astra_tech",
		name: "Astra Tech",
		country: "Швеция",
		countryCode: "SE",
		popularLines: ["OsseoSpeed EV"],
		defaultHexColor: "var(--primary)",
	},
	mis: {
		id: "mis",
		name: "MIS Implants",
		country: "Израиль",
		countryCode: "IL",
		popularLines: ["SEVEN", "V3", "C1"],
		defaultHexColor: "var(--primary)",
	},
};

export const BRAND_KEY_MAP: Record<string, ImplantBrand> = {
	// Full names & English titles
	"Nobel Biocare": "nobel_biocare",
	Straumann: "straumann",
	Osstem: "osstem",
	Dentium: "dentium",
	Ankylos: "ankylos",
	"Astra Tech": "astra_tech",
	"MIS Implants": "mis",

	// Shared canonical brand IDs (packages/shared/src/clinical/implants/catalog.ts)
	nobel: "nobel_biocare",
	astra: "astra_tech",
	straumann: "straumann",
	osstem: "osstem",
	dentium: "dentium",
	ankylos: "ankylos",
	mis: "mis",

	// Web canonical brand IDs
	nobel_biocare: "nobel_biocare",
	astra_tech: "astra_tech",

	// Case-insensitive / normalized aliases
	"nobel biocare": "nobel_biocare",
	"astra tech": "astra_tech",
	"mis implants": "mis",
	nobelactive: "nobel_biocare",
	nobelreplace: "nobel_biocare",
	osseospeed: "astra_tech",

	// Russian clinical aliases (Мандат 8x)
	нобель: "nobel_biocare",
	"нобель биокеар": "nobel_biocare",
	"нобель актив": "nobel_biocare",
	астра: "astra_tech",
	"астра тек": "astra_tech",
	штрауман: "straumann",
	штрауманн: "straumann",
	осстем: "osstem",
	дентиум: "dentium",
	анкилос: "ankylos",
	мис: "mis",
};

/**
 * Обратный маппинг web-идентификаторов ("nobel_biocare", "astra_tech")
 * к каноническим ID из packages/shared ("nobel", "astra") (Мандаты 8e, 8x).
 * Бренды, отсутствующие в shared NORMALIZED_IMPLANT_SYSTEMS (например, "mis"), честно маппятся в null.
 */
export const WEB_TO_SHARED_BRAND_MAP: Record<ImplantBrand, string | null> = {
	nobel_biocare: "nobel",
	astra_tech: "astra",
	straumann: "straumann",
	osstem: "osstem",
	dentium: "dentium",
	ankylos: "ankylos",
	mis: null,
};

/**
 * Прямой маппинг shared-идентификаторов ("nobel", "astra")
 * к каноническим web-идентификаторам ("nobel_biocare", "astra_tech").
 */
export const SHARED_TO_WEB_BRAND_MAP: Record<string, ImplantBrand> = {
	nobel: "nobel_biocare",
	astra: "astra_tech",
	straumann: "straumann",
	osstem: "osstem",
	dentium: "dentium",
	ankylos: "ankylos",
	mis: "mis",
};

const MIS_BRAND_TOKEN_RE = /(?:^|[^a-zа-яё])(mis|мис)(?:$|[^a-zа-яё])/i;

/**
 * Честное двустороннее разрешение идентификатора бренда (Shared <-> Web).
 * Для пустого или неизвестного бренда возвращает null (без тихой подстановки osstem).
 */
export function resolveWebBrandId(brandOrKey: string | null | undefined): ImplantBrand | null {
	if (!brandOrKey) return null;
	const trimmed = brandOrKey.trim();
	if (!trimmed) return null;
	if (Object.hasOwn(BRAND_KEY_MAP, trimmed)) return BRAND_KEY_MAP[trimmed] ?? null;
	const lower = trimmed.toLowerCase();
	if (Object.hasOwn(BRAND_KEY_MAP, lower)) return BRAND_KEY_MAP[lower] ?? null;
	if (lower.includes("nobel")) return "nobel_biocare";
	if (lower.includes("astra")) return "astra_tech";
	if (lower.includes("straumann")) return "straumann";
	if (lower.includes("osstem")) return "osstem";
	if (lower.includes("dentium")) return "dentium";
	if (lower.includes("ankylos")) return "ankylos";
	if (MIS_BRAND_TOKEN_RE.test(lower)) return "mis";
	return null;
}

/**
 * Разрешение web-идентификатора в shared-идентификатор ("nobel", "astra").
 * Возвращает null для неизвестного бренда или бренда без записи в shared SSOT (например, "mis").
 */
export function resolveSharedBrandId(brandOrKey: string | null | undefined): string | null {
	const webBrand = resolveWebBrandId(brandOrKey);
	if (!webBrand) return null;
	return WEB_TO_SHARED_BRAND_MAP[webBrand] ?? null;
}
