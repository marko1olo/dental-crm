import type { ClinicMode, StaffRole } from "@dental/shared";
import {
	SETTINGS_SECTIONS,
	settingScopeTypeSchema,
	settingsSectionIdSchema,
	type SettingScopeType,
	type SettingsSectionId,
} from "@dental/shared/settings";
import { settingsTabs, type SettingsTab } from "../constants/uiPreferencesConstants.js";
import { resolveClinicRoute, resolvedClinicRouteToAppView } from "../router/routeResolver.js";

export const appViews = [
	"shift",
	"schedule",
	"patients",
	"pipeline",
	"imaging",
	"visit",
	"documents",
	"finance",
	"analytics",
	"communications",
	"inventory",
	"lab",
	"scanner",
	"leads",
	"settings",
	"marketing",
] as const;

export type AppView = (typeof appViews)[number];

export function isAppView(view: unknown): view is AppView {
	return typeof view === "string" && appViews.some((item) => item === view);
}

export const viewLabels: Record<AppView, string> = {
	shift: "Смена",
	schedule: "Записи",
	patients: "Пациенты",
	pipeline: "Планы лечения",
	imaging: "Снимки",
	visit: "Приём",
	documents: "Документы",
	finance: "Оплаты",
	analytics: "Аналитика",
	communications: "Связь",
	inventory: "Склад",
	lab: "Лаборатория",
	scanner: "Стерилизация",
	leads: "Обращения",
	settings: "Настройки",
	marketing: "Маркетинг",
};

export const viewHints: Record<AppView, string> = {
	shift: "что делать сейчас",
	schedule: "очередь, врачи и кресла",
	patients: "карточки и контакты",
	pipeline: "воронка планов лечения координатора",
	imaging: "рентген, КЛКТ и КТ",
	visit: "прием и диктовка",
	documents: "договоры и справки",
	finance: "оплаты и долги",
	analytics: "отчеты и воронки",
	communications: "сообщения и задачи",
	inventory: "материалы, остатки и сроки",
	lab: "наряды в лабораторию, коронки и слепки",
	scanner: "журналы очистки, автоклава, отходов",
	leads: "звонки и заявки до записи",
	settings: "клиника, импорт и доступы",
	marketing: "продвижение и отзывы",
};

export interface FilteredAppViewsOptions {
	readonly clinicMode?: ClinicMode | null | undefined;
	readonly isSoloDoctor?: boolean | undefined;
}

export function getFilteredAppViews(
	role: StaffRole | "system_admin",
	options?: FilteredAppViewsOptions,
): AppView[] {
	const isSoloDoctor = Boolean(
		options?.isSoloDoctor || options?.clinicMode === "solo_doctor",
	);
	const isSoloOrOneChair = Boolean(
		isSoloDoctor || options?.clinicMode === "one_chair",
	);

	if (role === "doctor") {
		const soloOrOneChairViews: readonly AppView[] = isSoloOrOneChair
			? ["finance", "analytics"]
			: [];
		const soloOnlyViews: readonly AppView[] = isSoloDoctor
			? ["inventory", "scanner", "settings"]
			: [];
		const coordinatorViews: readonly AppView[] = isSoloDoctor ? [] : ["pipeline"];
		return [
			"shift",
			"schedule",
			"patients",
			...coordinatorViews,
			"imaging",
			"visit",
			"documents",
			...soloOrOneChairViews,
			"communications",
			"lab",
			...soloOnlyViews,
		];
	}
	if (role === "head_doctor") {
		return [
			"shift",
			"schedule",
			"patients",
			"pipeline",
			"imaging",
			"visit",
			"documents",
			"analytics",
			"communications",
			"inventory",
			"lab",
			"scanner",
			"settings",
		];
	}
	if (role === "assistant") {
		return [
			"shift",
			"schedule",
			"patients",
			"imaging",
			"inventory",
			"lab",
			"scanner",
		];
	}
	if (role === "senior_nurse") {
		return [
			"shift",
			"inventory",
			"scanner",
			"lab",
			"documents",
		];
	}
	if (role === "accountant") {
		return [
			"finance",
			"analytics",
			"documents",
			"inventory",
			"shift",
		];
	}
	if (role === "senior_admin") {
		return [
			"shift",
			"schedule",
			"patients",
			"pipeline",
			"documents",
			"finance",
			"communications",
			"inventory",
			"lab",
			"scanner",
			"leads",
			"settings",
		];
	}
	if (role === "administrator") {
		return [
			"schedule",
			"shift",
			"patients",
			"pipeline",
			"documents",
			"finance",
			"communications",
			"inventory",
			"lab",
			"scanner",
			"leads",
			"settings",
		];
	}
	if (role === "registrar") {
		return [
			"shift",
			"schedule",
			"patients",
			"documents",
			"finance",
			"communications",
			"leads",
		];
	}
	if (role === "manager") {
		return [
			"schedule",
			"shift",
			"patients",
			"pipeline",
			"finance",
			"analytics",
			"communications",
			"inventory",
			"lab",
			"leads",
			"settings",
		];
	}
	if (role === "curator") {
		return [
			"shift",
			"schedule",
			"patients",
			"pipeline",
			"communications",
			"leads",
			"documents",
			"imaging",
		];
	}
	if (role === "call_center_operator") {
		return [
			"shift",
			"leads",
			"schedule",
			"communications",
			"patients",
		];
	}
	if (role === "marketer") {
		return [
			"marketing",
			"leads",
			"analytics",
		];
	}
	if (role === "dental_technician") {
		return ["lab"];
	}
	if (role === "system_admin") {
		return ["settings", "shift"];
	}
	if (role === "admin") {
		return Array.from(appViews).filter((v) => v !== "analytics");
	}
	if (role === "owner") {
		return isSoloDoctor
			? Array.from(appViews).filter((v) => v !== "pipeline")
			: Array.from(appViews);
	}
	return ["shift"];
}

export function getFallbackAppView(
	role: StaffRole | "system_admin",
	options?: FilteredAppViewsOptions,
): AppView {
	const [firstAllowed] = getFilteredAppViews(role, options);
	return firstAllowed ?? "shift";
}

export { settingsTabs, type SettingsTab, SETTINGS_SECTIONS };

export interface SettingsRouteTarget {
	readonly section: SettingsSectionId;
	readonly subTab: string;
	readonly channelTab?: string | null | undefined;
}

export interface SettingsRouteResolution extends SettingsRouteTarget {
	readonly legacyTab: SettingsTab;
	readonly channelTab: string | null;
	readonly focusKey: string | null;
	readonly scopeType: SettingScopeType | null;
	readonly scopeId: string | null;
}

const INTEGRATION_CHANNEL_TAB_TOKENS = new Set<string>([
	"telegram",
	"whatsapp",
	"vk",
	"max",
	"sms",
	"telephony",
	"cadence",
	"templates",
	"autopilot",
	"booking_channels",
]);

function readCaseInsensitiveParam(params: URLSearchParams, ...names: readonly string[]): string | undefined {
	for (const name of names) {
		const direct = params.get(name)?.trim();
		if (direct) return direct;
	}
	const wanted = new Set(names.map((n) => n.toLowerCase()));
	for (const [key, val] of params.entries()) {
		if (wanted.has(key.toLowerCase())) {
			const trimmed = val.trim();
			if (trimmed) return trimmed;
		}
	}
	return undefined;
}

function splitSettingsHashPathAndQuery(rawHash: string): { pathPart: string; queryPart: string } {
	const clean = rawHash.replace(/^#\/?/, "");
	const qIndex = clean.indexOf("?");
	const aIndex = clean.indexOf("&");
	const splitAt = qIndex >= 0 ? qIndex : aIndex;
	if (splitAt < 0) {
		return { pathPart: clean, queryPart: "" };
	}
	return {
		pathPart: clean.slice(0, splitAt),
		queryPart: clean.slice(splitAt + 1),
	};
}

function buildCombinedSettingsParams(
	queryPart: string,
	hashOverride?: string,
	searchOverride?: string,
): URLSearchParams {
	const merged = new URLSearchParams();
	const effectiveSearch =
		searchOverride !== undefined
			? searchOverride
			: hashOverride === undefined && typeof window !== "undefined"
				? (window.location?.search ?? "")
				: "";
	if (effectiveSearch) {
		const searchParams = new URLSearchParams(
			effectiveSearch.startsWith("?") ? effectiveSearch.slice(1) : effectiveSearch,
		);
		searchParams.forEach((value, key) => {
			merged.set(key, value);
		});
	}
	if (queryPart) {
		const hashParams = new URLSearchParams(queryPart);
		hashParams.forEach((value, key) => {
			merged.set(key, value);
		});
	}
	return merged;
}

export const LEGACY_HASH_TO_SETTINGS_TARGET: Readonly<Record<string, SettingsRouteTarget>> = {
	profile: { section: "profile", subTab: "account" },
	clinic: { section: "clinic", subTab: "general" },
	requisites: { section: "clinic", subTab: "general" },
	clinic_schedule: { section: "clinic", subTab: "general" },
	modules: { section: "clinic", subTab: "modules" },
	staff: { section: "team", subTab: "staff" },
	access: { section: "team", subTab: "access" },
	prices: { section: "clinical", subTab: "prices" },
	prices_import: { section: "clinical", subTab: "prices" },
	preferences: { section: "clinical", subTab: "preferences" },
	protocols: { section: "clinical", subTab: "protocols" },
	rules: { section: "clinical", subTab: "rules" },
	"procedure-boms": { section: "clinical", subTab: "procedure-boms" },
	"deep-clinical": { section: "clinical", subTab: "deep-clinical" },
	commissions: { section: "finance", subTab: "commissions" },
	insurance: { section: "finance", subTab: "insurance" },
	reporting: { section: "finance", subTab: "reporting" },
	cashbox: { section: "finance", subTab: "cashbox" },
	fiscal: { section: "finance", subTab: "cashbox" },
	clinic_fiscal: { section: "finance", subTab: "cashbox" },
	hardware: { section: "hardware", subTab: "devices" },
	sources: { section: "hardware", subTab: "sources" },
	telegram: { section: "integrations", subTab: "messengers", channelTab: "telegram" },
	messengers: { section: "integrations", subTab: "messengers" },
	whatsapp: { section: "integrations", subTab: "messengers", channelTab: "whatsapp" },
	vk: { section: "integrations", subTab: "messengers", channelTab: "vk" },
	max: { section: "integrations", subTab: "messengers", channelTab: "max" },
	sms: { section: "integrations", subTab: "messengers", channelTab: "sms" },
	telephony: { section: "integrations", subTab: "messengers", channelTab: "telephony" },
	cadence: { section: "integrations", subTab: "messengers", channelTab: "cadence" },
	templates: { section: "integrations", subTab: "messengers", channelTab: "templates" },
	autopilot: { section: "integrations", subTab: "messengers", channelTab: "autopilot" },
	booking_channels: { section: "integrations", subTab: "messengers", channelTab: "booking_channels" },
	booking: { section: "integrations", subTab: "messengers", channelTab: "booking_channels" },
	marketing: { section: "integrations", subTab: "marketing" },
	medflex: { section: "integrations", subTab: "medflex" },
	prodoctorov: { section: "integrations", subTab: "medflex" },
	bpmn: { section: "integrations", subTab: "bpmn" },
	ai: { section: "ai", subTab: "assistant" },
	imports: { section: "data", subTab: "imports" },
	backup: { section: "data", subTab: "backup" },
	diagnostics: { section: "data", subTab: "diagnostics" },
	audit: { section: "data", subTab: "audit" },
	team: { section: "team", subTab: "staff" },
	clinical: { section: "clinical", subTab: "prices" },
	finance: { section: "finance", subTab: "commissions" },
	integrations: { section: "integrations", subTab: "messengers" },
	data: { section: "data", subTab: "imports" },
	it_admin: { section: "it_admin", subTab: "console" },
	"it-admin": { section: "it_admin", subTab: "console" },
};

const SECTION_DEFAULT_SUBTAB: Readonly<Record<SettingsSectionId, string>> = {
	profile: "account",
	clinic: "general",
	team: "staff",
	clinical: "prices",
	finance: "commissions",
	hardware: "devices",
	integrations: "messengers",
	ai: "assistant",
	data: "imports",
	it_admin: "console",
};

const SECTION_DEFAULT_LEGACY_TAB: Readonly<Record<SettingsSectionId, SettingsTab>> = {
	profile: "profile",
	clinic: "clinic",
	team: "staff",
	clinical: "prices",
	finance: "commissions",
	hardware: "hardware",
	integrations: "telegram",
	ai: "ai",
	data: "imports",
	it_admin: "audit",
};

export function resolveLegacyTabToSettingsTarget(tabOrSection: string): SettingsRouteTarget {
	const normalized = tabOrSection.trim().toLowerCase();
	const legacyMatch = LEGACY_HASH_TO_SETTINGS_TARGET[normalized];
	if (legacyMatch) return legacyMatch;
	const parsedSection = settingsSectionIdSchema.safeParse(normalized);
	if (parsedSection.success) {
		return {
			section: parsedSection.data,
			subTab: SECTION_DEFAULT_SUBTAB[parsedSection.data],
		};
	}
	return { section: "clinic", subTab: "general" };
}

export function hasExplicitSettingsTargetInHash(
	hashOverride?: string,
	searchOverride?: string,
): boolean {
	const rawHash =
		hashOverride !== undefined
			? hashOverride
			: typeof window === "undefined"
				? ""
				: window.location.hash;
	const { pathPart, queryPart } = splitSettingsHashPathAndQuery(rawHash);
	const parts = pathPart.split("/").filter(Boolean);
	const params = buildCombinedSettingsParams(queryPart, hashOverride, searchOverride);
	const firstSegment = (parts[0] ?? "").toLowerCase();
	if (parts[1]) return true;
	if (
		readCaseInsensitiveParam(params, "subTab", "section") ||
		readCaseInsensitiveParam(params, "tab") ||
		readCaseInsensitiveParam(params, "focus")
	) {
		return true;
	}
	if (firstSegment === "pricelist" || firstSegment === "prices") return true;
	if (firstSegment && firstSegment !== "settings" && firstSegment in LEGACY_HASH_TO_SETTINGS_TARGET) {
		return true;
	}
	return false;
}

export function resolveSettingsRouteFromHash(
	hashOverride?: string,
	searchOverride?: string,
): SettingsRouteResolution {
	const rawHash =
		hashOverride !== undefined
			? hashOverride
			: typeof window === "undefined"
				? ""
				: window.location.hash;
	const { pathPart, queryPart } = splitSettingsHashPathAndQuery(rawHash);
	const parts = pathPart.split("/").filter(Boolean);
	const params = buildCombinedSettingsParams(queryPart, hashOverride, searchOverride);
	const firstSegment = (parts[0] ?? "").toLowerCase();
	const explicitSubTabParam = readCaseInsensitiveParam(params, "subTab", "section")?.toLowerCase();
	const explicitTab = readCaseInsensitiveParam(params, "tab")?.toLowerCase();
	const pathSubSegment = parts[1]?.toLowerCase();
	const pathChannelSegment = parts[2]?.toLowerCase();
	const segment = (
		pathSubSegment ??
		explicitSubTabParam ??
		(firstSegment === "pricelist" || firstSegment === "prices" ? "prices" : undefined) ??
		(firstSegment !== "settings" && firstSegment in LEGACY_HASH_TO_SETTINGS_TARGET
			? firstSegment
			: undefined) ??
		"clinic"
	).toLowerCase();
	const target = resolveLegacyTabToSettingsTarget(segment);
	const subTabTarget = explicitTab ? resolveLegacyTabToSettingsTarget(explicitTab) : null;
	const subTab =
		subTabTarget && subTabTarget.section === target.section
			? subTabTarget.subTab
			: explicitTab && !INTEGRATION_CHANNEL_TAB_TOKENS.has(explicitTab)
				? explicitTab
				: pathChannelSegment &&
					  target.section === "integrations" &&
					  !INTEGRATION_CHANNEL_TAB_TOKENS.has(pathChannelSegment)
					? pathChannelSegment
					: target.subTab;

	const channelTab =
		target.section === "integrations"
			? (pathChannelSegment && INTEGRATION_CHANNEL_TAB_TOKENS.has(pathChannelSegment)
					? pathChannelSegment
					: explicitTab && INTEGRATION_CHANNEL_TAB_TOKENS.has(explicitTab)
						? explicitTab
						: subTabTarget?.channelTab ?? target.channelTab ?? null)
			: null;

	const focusRaw = readCaseInsensitiveParam(params, "focus");
	const focusKey = focusRaw && focusRaw.length > 0 ? focusRaw : null;

	let scopeType: SettingScopeType | null = null;
	let scopeId: string | null = null;
	const scopeRaw = readCaseInsensitiveParam(params, "scope");
	if (scopeRaw) {
		const [rawType, rawId] = scopeRaw.split(":");
		const parsedType = settingScopeTypeSchema.safeParse(rawType);
		if (parsedType.success) {
			scopeType = parsedType.data;
			scopeId = rawId && rawId.trim().length > 0 ? rawId.trim() : null;
		}
	}

	const matchedLegacyTab = settingsTabs.find((item) => item.id === segment)?.id;
	const legacyCandidate = matchedLegacyTab ?? SECTION_DEFAULT_LEGACY_TAB[target.section];

	return {
		section: target.section,
		subTab,
		channelTab,
		legacyTab: legacyCandidate,
		focusKey,
		scopeType,
		scopeId,
	};
}

/**
 * Делегирует разбор маршрута в единый SSOT `routeResolver.ts` (`resolveClinicRoute` +
 * `resolvedClinicRouteToAppView`), устраняя split-brain между `routeUtils` и `routeResolver`.
 */
export function viewFromHash(customHash?: string): AppView {
	const rawHash =
		customHash !== undefined
			? customHash
			: typeof window !== "undefined"
				? (window.location?.hash ?? "")
				: "";
	const rawSearch =
		customHash !== undefined
			? ""
			: typeof window !== "undefined"
				? (window.location?.search ?? "")
				: "";
	return resolvedClinicRouteToAppView(resolveClinicRoute(rawSearch, rawHash));
}

export function settingsTabFromHash(hashOverride?: string): SettingsTab {
	const rawHash =
		hashOverride !== undefined
			? hashOverride
			: typeof window === "undefined"
				? ""
				: window.location.hash;
	if (!rawHash) return "clinic";
	const { pathPart, queryPart } = splitSettingsHashPathAndQuery(rawHash);
	const hashParts = pathPart.split("/").filter(Boolean);
	const params = buildCombinedSettingsParams(queryPart, hashOverride);
	const firstSegment = (hashParts[0] ?? "").toLowerCase();
	const tab = (
		hashParts[1] ??
		readCaseInsensitiveParam(params, "subTab", "section") ??
		readCaseInsensitiveParam(params, "tab") ??
		(firstSegment === "pricelist" || firstSegment === "prices" ? "prices" : undefined)
	)?.toLowerCase();
	if (!tab) return "clinic";
	if (tab === "messengers") return "telegram";
	if (tab === "cashbox" || tab === "fiscal" || tab === "requisites") return "clinic";
	const matchedTab = settingsTabs.find((item) => item.id === tab)?.id;
	if (matchedTab) {
		return matchedTab;
	}
	return resolveSettingsRouteFromHash(hashOverride).legacyTab;
}
