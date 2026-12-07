import type { ClinicMode, StaffRole } from "@dental/shared";
import {
	SETTINGS_SECTIONS,
	settingScopeTypeSchema,
	settingsSectionIdSchema,
	type SettingScopeType,
	type SettingsSectionId,
} from "@dental/shared/settings";
import { settingsTabs, type SettingsTab } from "../constants/uiPreferencesConstants.js";
import { clientLogger } from "./logger.js";
import { usePerspectiveStore } from "../store/perspectiveStore";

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
	return typeof view === "string" && (appViews as readonly string[]).includes(view);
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
	role: StaffRole,
	options?: FilteredAppViewsOptions,
): AppView[] {
	const isSoloDoctor = Boolean(
		options?.isSoloDoctor || options?.clinicMode === "solo_doctor",
	);
	const isSoloOrOneChair = Boolean(
		isSoloDoctor || options?.clinicMode === "one_chair",
	);

	if (role === "doctor") {
		return [
			"shift",
			"schedule",
			"patients",
			"pipeline",
			"imaging",
			"visit",
			"documents",
			...(isSoloOrOneChair ? (["finance", "analytics"] as AppView[]) : []),
			"communications",
			"lab",
			...(isSoloDoctor ? (["inventory", "scanner", "settings"] as AppView[]) : []),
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
	if (role === "admin") {
		return Array.from(appViews).filter((v) => v !== "analytics");
	}
	if (role === "owner") {
		return Array.from(appViews);
	}
	return ["shift"];
}

export function getFallbackAppView(
	role: StaffRole,
	options?: FilteredAppViewsOptions,
): AppView {
	const [firstAllowed] = getFilteredAppViews(role, options);
	return firstAllowed ?? "shift";
}

export { settingsTabs, type SettingsTab, SETTINGS_SECTIONS };

export interface SettingsRouteTarget {
	readonly section: SettingsSectionId;
	readonly subTab: string;
}

export interface SettingsRouteResolution extends SettingsRouteTarget {
	readonly legacyTab: SettingsTab;
	readonly focusKey: string | null;
	readonly scopeType: SettingScopeType | null;
	readonly scopeId: string | null;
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
	telegram: { section: "integrations", subTab: "messengers" },
	messengers: { section: "integrations", subTab: "messengers" },
	booking: { section: "integrations", subTab: "messengers" },
	marketing: { section: "integrations", subTab: "marketing" },
	medflex: { section: "integrations", subTab: "medflex" },
	prodoctorov: { section: "integrations", subTab: "medflex" },
	bpmn: { section: "integrations", subTab: "bpmn" },
	ai: { section: "ai", subTab: "assistant" },
	imports: { section: "data", subTab: "imports" },
	backup: { section: "data", subTab: "backup" },
	audit: { section: "data", subTab: "audit" },
	team: { section: "team", subTab: "staff" },
	clinical: { section: "clinical", subTab: "prices" },
	finance: { section: "finance", subTab: "commissions" },
	integrations: { section: "integrations", subTab: "messengers" },
	data: { section: "data", subTab: "imports" },
	it_admin: { section: "it_admin", subTab: "console" },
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

export function resolveSettingsRouteFromHash(hashOverride?: string): SettingsRouteResolution {
	const rawHash =
		hashOverride !== undefined
			? hashOverride
			: typeof window === "undefined"
				? ""
				: window.location.hash;
	const clean = rawHash.replace(/^#\/?/, "");
	const [pathPart = "", queryPart = ""] = clean.split("?");
	const parts = pathPart.split("/").filter(Boolean);
	const segment = (parts[1] ?? "clinic").toLowerCase();
	const target = resolveLegacyTabToSettingsTarget(segment);
	const params = new URLSearchParams(queryPart);
	const explicitTab = params.get("tab")?.trim().toLowerCase();
	const subTabTarget = explicitTab ? resolveLegacyTabToSettingsTarget(explicitTab) : null;
	const subTab =
		subTabTarget && subTabTarget.section === target.section
			? subTabTarget.subTab
			: explicitTab || target.subTab;

	const focusRaw = params.get("focus")?.trim();
	const focusKey = focusRaw && focusRaw.length > 0 ? focusRaw : null;

	let scopeType: SettingScopeType | null = null;
	let scopeId: string | null = null;
	const scopeRaw = params.get("scope")?.trim();
	if (scopeRaw) {
		const [rawType, rawId] = scopeRaw.split(":");
		const parsedType = settingScopeTypeSchema.safeParse(rawType);
		if (parsedType.success) {
			scopeType = parsedType.data;
			scopeId = rawId && rawId.trim().length > 0 ? rawId.trim() : null;
		}
	}

	const legacyCandidate = settingsTabs.some((item) => item.id === segment)
		? (segment as SettingsTab)
		: SECTION_DEFAULT_LEGACY_TAB[target.section];

	return {
		section: target.section,
		subTab,
		legacyTab: legacyCandidate,
		focusKey,
		scopeType,
		scopeId,
	};
}

export function viewFromHash(customHash?: string): AppView {
	const raw = customHash !== undefined ? customHash : (typeof window !== "undefined" ? (window.location?.hash ?? "") : "");
	const hash = (raw.replace(/^#\/?/, "").split("?")[0] ?? "");
	const parts = hash.split("/").filter(Boolean);
	const view = parts[0]?.toLowerCase() ?? "";
	if (view === "ortho" || view === "orthodontics") {
		if (typeof window !== "undefined") {
			try {
				usePerspectiveStore.getState().setPerspective("orthodontic");
			} catch (err) {
				clientLogger.debug("[routeUtils] Failed to set orthodontic perspective", err);
			}
		}
		return "visit";
	}
	if (view === "visits") return "visit";
	if (
		view === "treatment-plans" ||
		view === "treatment_plans" ||
		view === "treatmentplans" ||
		view === "plans"
	) {
		return "pipeline";
	}
	if (view === "sanpin" || view === "sterilization") return "scanner";
	if (view === "cmo" || view === "payout" || view === "payouts" || view === "payroll" || view === "reports" || view === "report") return "analytics";
	if (view === "telephony") return "communications";
	if (view === "lab-orders" || view === "lab_orders") return "lab";
	if (view === "invoices" || view === "billing" || view === "cashbox" || view === "payments") return "finance";
	if (view === "warehouse" || view === "stock") return "inventory";
	if (view === "radiology" || view === "ct" || view === "cbct") return "imaging";
	if (
		view === "recalls" ||
		view === "recall" ||
		view === "recall-candidates" ||
		view === "prevention"
	) {
		return "patients";
	}
	if (view === "queue") return "shift";
	return (appViews as readonly string[]).includes(view)
		? (view as AppView)
		: "shift";
}

export function settingsTabFromHash(hashOverride?: string): SettingsTab {
	const rawHash =
		hashOverride !== undefined
			? hashOverride
			: typeof window === "undefined"
				? ""
				: window.location.hash;
	if (!rawHash) return "clinic";
	const cleanHash = rawHash.replace("#", "").split("?")[0] ?? "";
	const hashParts = cleanHash
		.split("/")
		.filter(Boolean);
	const tab = hashParts[1];
	if (!tab) return "clinic";
	if (tab === "messengers") return "telegram";
	if (tab === "cashbox" || tab === "fiscal" || tab === "requisites") return "clinic";
	if (settingsTabs.some((item) => item.id === tab)) {
		return tab as SettingsTab;
	}
	const parsedSec = settingsSectionIdSchema.safeParse(tab);
	return parsedSec.success ? SECTION_DEFAULT_LEGACY_TAB[parsedSec.data] : "clinic";
}
