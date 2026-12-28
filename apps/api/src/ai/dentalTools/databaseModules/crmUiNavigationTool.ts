/**
 * crmUiNavigationTool.ts — Агентное управление экранами и поверхностями DENTE CRM.
 * Позволяет ассистенту по команде врача («открой карту Иванова», «перейди в кассу»,
 * «покажи КТ этого пациента», «открой расписание на завтра») мгновенно переключать
 * живое состояние интерфейса (React / Zustand / clinicEventBus) без F5.
 */

import { isValidUuid } from "@dental/shared";
import { and, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { patients } from "../../../db/schema.js";
import { escapeLikePattern } from "../../../lib/sqlLike.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";

const TARGET_VIEWS = [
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
	"pricelist",
] as const;

const OPEN_SURFACES = [
	"patient_card",
	"cashbox",
	"cbct_viewer",
	"voice_stenographer",
	"new_appointment",
	"knowledge_base",
	"sanpin",
	"telephony",
	"egisz_remd",
	"documents_studio",
	"lab_order",
	"clinical_tasks",
	"treatment_plan_presenter",
	"emr_record",
	"odontogram_fullscreen",
	"shift_close",
	"doctor_payroll",
	"perio",
	"endo",
	"surgery",
	"orthopedics",
	"orthodontics",
	"pediatric",
	"recalls",
	"warranty",
	"dms",
	"loyalty",
	"photo_protocol",
	"rvg_capture",
] as const;

export const CANONICAL_SETTINGS_TABS = [
	"clinic",
	"prices",
	"telegram",
	"staff",
	"hardware",
	"ai",
	"backup",
	"audit",
	"protocols",
	"rules",
	"procedure-boms",
	"commissions",
	"access",
] as const;

const CANONICAL_SETTINGS_TAB_SET: ReadonlySet<string> = new Set(CANONICAL_SETTINGS_TABS);

const SETTINGS_TAB_ALIASES: Readonly<Record<string, (typeof CANONICAL_SETTINGS_TABS)[number]>> = {
	general: "clinic",
	profile: "clinic",
	pricing: "prices",
	pricelist: "prices",
	catalog: "prices",
	boms: "procedure-boms",
	roles: "access",
	rbac: "access",
	bots: "telegram",
};

export function normalizeSettingsSubTab(rawSubTab?: string | undefined): string | undefined {
	if (!rawSubTab) return undefined;
	const norm = rawSubTab.trim().toLowerCase();
	if (!norm) return undefined;
	const aliased = SETTINGS_TAB_ALIASES[norm];
	if (aliased) return aliased;
	return CANONICAL_SETTINGS_TAB_SET.has(norm) ? norm : undefined;
}

const VIEW_LABELS_RU: Record<(typeof TARGET_VIEWS)[number], string> = {
	shift: "Смена",
	schedule: "Расписание",
	patients: "Пациенты",
	pipeline: "Планы лечения",
	imaging: "Снимки и КЛКТ",
	visit: "Приём и одонтограмма",
	documents: "Документы",
	finance: "Касса и оплаты",
	analytics: "Аналитика",
	communications: "Связь и задачи",
	inventory: "Склад",
	lab: "Зуботехническая лаборатория",
	scanner: "Стерилизация",
	leads: "Обращения",
	settings: "Настройки",
	marketing: "Маркетинг",
	pricelist: "Прейскурант",
};

const SURFACE_LABELS_RU: Record<(typeof OPEN_SURFACES)[number], string> = {
	patient_card: "карточка пациента",
	cashbox: "окно кассы",
	cbct_viewer: "просмотрщик снимков",
	voice_stenographer: "голосовой стенограф",
	new_appointment: "форма новой записи",
	knowledge_base: "база знаний",
	sanpin: "журнал автоклавирования",
	telephony: "телефония",
	egisz_remd: "реестр электронных документов",
	documents_studio: "студия документов и согласий",
	lab_order: "заказ в лабораторию",
	clinical_tasks: "центр задач клиники",
	treatment_plan_presenter: "презентация плана лечения",
	emr_record: "медкарта приёма",
	odontogram_fullscreen: "полноэкранная одонтограмма",
	shift_close: "закрытие кассовой смены",
	doctor_payroll: "ведомость зарплаты врачей",
	perio: "пародонтограмма",
	endo: "эндодонтическая карта",
	surgery: "хирургический протокол",
	orthopedics: "ортопедическая карта",
	orthodontics: "ортодонтическая карта",
	pediatric: "детский приём",
	recalls: "повторные вызовы",
	warranty: "гарантийные паспорта",
	dms: "реестр ДМС",
	loyalty: "программа лояльности",
	photo_protocol: "фотопротокол",
	rvg_capture: "съёмка визиографа",
};

export const navigateCrmUiSchema = z
	.object({
		targetView: z
			.enum(TARGET_VIEWS)
			.optional()
			.describe("Раздел CRM для перехода (schedule, patients, visit, imaging, finance, pipeline, pricelist, inventory, lab, documents, communications, analytics, settings, shift, marketing)"),
		patientId: z
			.string()
			.uuid("Некорректный UUID пациента")
			.optional()
			.describe("ID пациента для выбора в интерфейсе"),
		patientQuery: z
			.string()
			.min(1)
			.max(120)
			.optional()
			.describe("ФИО или телефон пациента, если нужно найти и сразу открыть его карту"),
		toothNumber: z
			.number()
			.int()
			.min(11)
			.max(85)
			.optional()
			.describe("Номер зуба FDI (11–48 / 51–85), который нужно выделить в одонтограмме"),
		subTab: z
			.string()
			.max(60)
			.optional()
			.describe("Внутренняя вкладка раздела настроек: clinic, prices, telegram, staff, hardware, ai, backup, audit, protocols, rules, procedure-boms, commissions, access"),
		openSurface: z
			.enum(OPEN_SURFACES)
			.optional()
			.describe("Открыть целевую поверхность/студию (patient_card, cashbox, cbct_viewer, voice_stenographer, new_appointment, knowledge_base, sanpin, telephony, egisz_remd, documents_studio, lab_order, clinical_tasks, treatment_plan_presenter, emr_record, odontogram_fullscreen, shift_close, doctor_payroll, perio, endo, surgery, orthopedics, orthodontics, pediatric, recalls, warranty, dms, loyalty, photo_protocol, rvg_capture)"),
		articleSlug: z
			.string()
			.max(80)
			.optional()
			.describe("Слаг статьи или раздела для Базы знаний (например quick_start, schedule, cashbox, ai_copilot)"),
		initialTab: z
			.string()
			.max(60)
			.optional()
			.describe("Начальная вкладка открываемой студии"),
		scheduleDate: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате ГГГГ-ММ-ДД")
			.optional()
			.describe("Дата для перехода в расписании (ГГГГ-ММ-ДД)"),
		refreshQueries: z
			.array(z.string().max(40))
			.max(8)
			.optional()
			.describe("Ключи данных для немедленного обновления экрана"),
	})
	.strict();

export type NavigateCrmUiInput = z.infer<typeof navigateCrmUiSchema>;

export interface NavigateCrmUiResult {
	readonly success: boolean;
	readonly uiAction: "navigate_crm_ui";
	readonly targetView?: (typeof TARGET_VIEWS)[number] | undefined;
	readonly targetViewLabelRu?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly toothNumber?: number | undefined;
	readonly subTab?: string | undefined;
	readonly openSurface?: (typeof OPEN_SURFACES)[number] | undefined;
	readonly articleSlug?: string | undefined;
	readonly initialTab?: string | undefined;
	readonly scheduleDate?: string | undefined;
	readonly refreshQueries?: readonly string[] | undefined;
	readonly message: string;
}

export async function handleNavigateCrmUi(
	args: NavigateCrmUiInput,
	context: DentalToolContext,
): Promise<NavigateCrmUiResult> {
	let resolvedPatientId = args.patientId ?? undefined;
	let resolvedPatientName: string | undefined;

	if (!resolvedPatientId && args.patientQuery?.trim()) {
		const q = `%${escapeLikePattern(args.patientQuery.trim())}%`;
		const found = await withToolTenantDb(
			context,
			async (tx) => {
				const rows = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, context.organizationId),
							or(ilike(patients.fullName, q), ilike(patients.phone, q)),
						),
					)
					.limit(2);
				return rows;
			},
			{ readOnly: true },
		);

		if (found.length === 0) {
			return {
				success: false,
				uiAction: "navigate_crm_ui",
				message: `Пациент по запросу «${args.patientQuery.trim()}» не найден в базе клиники.`,
			};
		}
		const first = found[0];
		if (first) {
			resolvedPatientId = first.id;
			resolvedPatientName = first.fullName;
		}
	} else if (resolvedPatientId) {
		const patientIdToLookup = resolvedPatientId;
		if (!isValidUuid(patientIdToLookup)) {
			return {
				success: false,
				uiAction: "navigate_crm_ui",
				message: "Указан неверный идентификатор пациента. Найдите пациента по ФИО или телефону.",
			};
		}
		const found = await withToolTenantDb(
			context,
			async (tx) => {
				const [row] = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, context.organizationId),
							eq(patients.id, patientIdToLookup),
						),
					)
					.limit(1);
				return row ?? null;
			},
			{ readOnly: true },
		);
		if (found) {
			resolvedPatientName = found.fullName;
		}
	}

	let normalizedSubTab = args.subTab?.trim();
	if (args.targetView === "settings" && normalizedSubTab) {
		const canonicalTab = normalizeSettingsSubTab(normalizedSubTab);
		if (!canonicalTab) {
			return {
				success: false,
				uiAction: "navigate_crm_ui",
				targetView: args.targetView,
				targetViewLabelRu: VIEW_LABELS_RU[args.targetView],
				message: `Вкладка настроек «${normalizedSubTab}» не найдена. Доступны: ${CANONICAL_SETTINGS_TABS.join(", ")}.`,
			};
		}
		normalizedSubTab = canonicalTab;
	}

	const viewLabel = args.targetView ? VIEW_LABELS_RU[args.targetView] : undefined;
	const actionParts: string[] = [];
	if (viewLabel) actionParts.push(`раздел «${viewLabel}»`);
	if (normalizedSubTab && args.targetView === "settings") actionParts.push(`вкладка ${normalizedSubTab}`);
	if (resolvedPatientName) actionParts.push(`пациент ${resolvedPatientName}`);
	if (args.toothNumber) actionParts.push(`зуб ${args.toothNumber}`);
	if (args.openSurface) actionParts.push(SURFACE_LABELS_RU[args.openSurface]);
	if (args.scheduleDate) actionParts.push(`дата ${args.scheduleDate}`);

	return {
		success: true,
		uiAction: "navigate_crm_ui",
		...(args.targetView ? { targetView: args.targetView, targetViewLabelRu: viewLabel } : {}),
		...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
		...(resolvedPatientName ? { patientName: resolvedPatientName } : {}),
		...(args.toothNumber !== undefined ? { toothNumber: args.toothNumber } : {}),
		...(normalizedSubTab ? { subTab: normalizedSubTab } : {}),
		...(args.openSurface ? { openSurface: args.openSurface } : {}),
		...(args.articleSlug ? { articleSlug: args.articleSlug } : {}),
		...(args.initialTab ? { initialTab: args.initialTab } : {}),
		...(args.scheduleDate ? { scheduleDate: args.scheduleDate } : {}),
		...(args.refreshQueries && args.refreshQueries.length > 0
			? { refreshQueries: args.refreshQueries }
			: {}),
		message:
			actionParts.length > 0
				? `Открываю: ${actionParts.join(", ")}.`
				: "Обновляю текущий экран.",
	};
}

export const navigateCrmUiTool: DentalToolEntry<typeof navigateCrmUiSchema> = {
	name: "navigate_crm_ui",
	description:
		"Мгновенное переключение раздела CRM, выбор пациента/зуба и открытие нужного окна (карта пациента, касса, КЛКТ, расписание, стенограф) в живом интерфейсе.",
	schema: navigateCrmUiSchema,
	destructive: false,
	titleRu: "Переход по интерфейсу CRM",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"navigate_crm_ui",
		"Переключение экрана CRM, выбор активного пациента или зуба, открытие карты пациента, кассы или просмотрщика снимков.",
		navigateCrmUiSchema,
	),
	handler: handleNavigateCrmUi,
};
