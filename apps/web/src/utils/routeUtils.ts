import type { ClinicMode, StaffRole } from "@dental/shared";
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
	visit: "Прием",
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
	const isSoloOrOneChair = Boolean(
		options?.isSoloDoctor ||
			options?.clinicMode === "solo_doctor" ||
			options?.clinicMode === "one_chair",
	);

	if (role === "doctor") {
		const baseViews: AppView[] = [
			"shift",
			"schedule",
			"patients",
			"pipeline",
			"imaging",
			"visit",
			"documents",
			...(isSoloOrOneChair ? (["finance", "analytics"] as AppView[]) : []),
			"communications",
			"inventory",
			"lab",
			"scanner",
			"settings",
		];
		return baseViews;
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
			"documents",
			"communications",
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
	if (role === "administrator" || role === "senior_admin") {
		return [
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
	if (role === "registrar") {
		return [
			"schedule",
			"patients",
			"documents",
			"finance",
			"communications",
			"leads",
			"scanner",
		];
	}
	if (role === "manager") {
		return [
			"schedule",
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
			"schedule",
			"patients",
			"leads",
			"communications",
			"documents",
			"shift",
			"pipeline",
			"imaging",
		];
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

export const settingsTabs = [
	{ id: "profile", title: "Мой профиль", group: "account" },
	{ id: "preferences", title: "Клинические пресеты", group: "clinical" },
	{ id: "clinic", title: "Клиника", group: "main" },
	{ id: "modules", title: "Модули", group: "main" },
	{ id: "staff", title: "Сотрудники", group: "main" },
	{ id: "commissions", title: "Комиссии и ЗП", group: "main" },
	{ id: "access", title: "Доступы", group: "main" },
	{ id: "telegram", title: "Мессенджеры", group: "main" },
	{ id: "hardware", title: "Оборудование", group: "main" },
	{ id: "protocols", title: "Протоколы", group: "clinical" },
	{ id: "rules", title: "Правила", group: "clinical" },
	{ id: "procedure-boms", title: "Технологические карты", group: "clinical" },
	{ id: "prices", title: "Прайс", group: "clinical" },
	{ id: "ai", title: "ИИ", group: "clinical" },
	{ id: "insurance", title: "Страховые", group: "stock" },
	{ id: "marketing", title: "Отзывы и NPS", group: "marketing" },
	{ id: "bpmn", title: "Сценарии", group: "marketing" },
	{ id: "sources", title: "Источники", group: "system" },
	{ id: "reporting", title: "Отчёты", group: "system" },
	{ id: "imports", title: "Импорт", group: "system" },
	{ id: "backup", title: "Резервная копия", group: "system" },
	{ id: "audit", title: "Аудит", group: "system" },
	{ id: "deep-clinical", title: "Автономия и ЭМК", group: "clinical" },
] as const;

export type SettingsTab = (typeof settingsTabs)[number]["id"];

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
	const candidate = tab;
	return settingsTabs.some((item) => item.id === candidate)
		? (candidate as SettingsTab)
		: "clinic";
}
