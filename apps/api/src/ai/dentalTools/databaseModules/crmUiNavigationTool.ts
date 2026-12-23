/**
 * crmUiNavigationTool.ts — Агентное управление экранами и поверхностями DENTE CRM.
 * Позволяет ассистенту по команде врача («открой карту Иванова», «перейди в кассу»,
 * «покажи КТ этого пациента», «открой расписание на завтра») мгновенно переключать
 * живое состояние интерфейса (React / Zustand / clinicEventBus) без F5.
 */

import { and, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { patients } from "../../../db/schema.js";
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
] as const;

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
};

export const navigateCrmUiSchema = z
	.object({
		targetView: z
			.enum(TARGET_VIEWS)
			.optional()
			.describe("Раздел CRM для перехода (schedule, patients, visit, imaging, finance, pipeline, inventory, lab, documents, communications, analytics, settings, shift)"),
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
			.describe("Внутренняя вкладка раздела (например ai, general, pricing)"),
		openSurface: z
			.enum(OPEN_SURFACES)
			.optional()
			.describe("Открыть целевую поверхность/студию (patient_card, cashbox, cbct_viewer, voice_stenographer, new_appointment, knowledge_base, sanpin, telephony, egisz_remd, documents_studio, lab_order)"),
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
		const q = `%${args.patientQuery.trim()}%`;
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
		const found = await withToolTenantDb(
			context,
			async (tx) => {
				const [row] = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, context.organizationId),
							eq(patients.id, resolvedPatientId ?? ""),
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

	const viewLabel = args.targetView ? VIEW_LABELS_RU[args.targetView] : undefined;
	const actionParts: string[] = [];
	if (viewLabel) actionParts.push(`раздел «${viewLabel}»`);
	if (resolvedPatientName) actionParts.push(`пациент ${resolvedPatientName}`);
	if (args.toothNumber) actionParts.push(`зуб ${args.toothNumber}`);
	if (args.openSurface === "patient_card") actionParts.push("карточка пациента");
	if (args.openSurface === "cashbox") actionParts.push("окно кассы");
	if (args.openSurface === "cbct_viewer") actionParts.push("просмотрщик снимков");
	if (args.openSurface === "voice_stenographer") actionParts.push("голосовой стенограф");
	if (args.openSurface === "new_appointment") actionParts.push("форма новой записи");
	if (args.openSurface === "knowledge_base") actionParts.push("база знаний");
	if (args.openSurface === "sanpin") actionParts.push("журнал автоклавирования");
	if (args.openSurface === "telephony") actionParts.push("телефония");
	if (args.openSurface === "egisz_remd") actionParts.push("реестр электронных документов");
	if (args.openSurface === "documents_studio") actionParts.push("студия документов и согласий");
	if (args.openSurface === "lab_order") actionParts.push("заказ в лабораторию");
	if (args.scheduleDate) actionParts.push(`дата ${args.scheduleDate}`);

	return {
		success: true,
		uiAction: "navigate_crm_ui",
		...(args.targetView ? { targetView: args.targetView, targetViewLabelRu: viewLabel } : {}),
		...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
		...(resolvedPatientName ? { patientName: resolvedPatientName } : {}),
		...(args.toothNumber !== undefined ? { toothNumber: args.toothNumber } : {}),
		...(args.subTab ? { subTab: args.subTab } : {}),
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
