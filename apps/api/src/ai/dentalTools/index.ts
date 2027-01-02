/**
 * @file index.ts
 * @description Реестр и фасад стоматологических инструментов для DENTE AI Copilot / Agent.
 */

import {
	compareDentalMaterialsTool,
	generateClinicalProtocolEntryTool,
	multidisciplinaryConciliumTool,
	translatePatientComplaintTool,
} from "./clinicalCalculators.js";
import {
	configureClinicSetupTool,
	createAppointmentTool,
	createClinicFollowUpTaskTool,
	getAvailableSlotsTool,
	getClinicOpsSnapshotTool,
	getPatientBillingTool,
	getScheduleOverviewTool,
	createInvoiceDraftTool,
	getPatientEmrTool,
	importClinicDataFileTool,
	agentExcellenceToolsRegistry,
	migrationAiToolsRegistry,
	manageBillingCashboxTool,
	manageClinicalSpecialtiesTool,
	manageClinicSettingsCatalogTool,
	manageCommunicationsTool,
	manageDocumentsConsentsTool,
	manageInventoryLabTool,
	managePatientTool,
	manageStaffAnalyticsTool,
	manageTreatmentPlansTool,
	navigateCrmUiTool,
	patientSearchTool,
	printDocumentTool,
	searchServicesTool,
	treatmentRecordTool,
	updateAppointmentTool,
	updateToothStatusTool,
} from "./crmDatabaseTools.js";
import { c1c4ToolsRegistry } from "../c1c4/c1c4Tools.js";
import { configuratorToolsRegistry } from "../configuratorTools/index.js";
import {
	crmCoreMetaToolsRegistry,
	setCrmMetaToolEntryResolver,
	setCrmMetaToolExecutor,
} from "./crmCoreMetaTools.js";
import { manageTaskPlanTool } from "./taskPlanTools.js";
import { desktopSystemTools } from "./desktopSystemTools.js";
import type {
	AgentRuntimeMode,
	AnyDentalToolEntry,
	DentalToolContext,
	OpenAIToolDefinition,
} from "./types.js";

export * from "./clinicalCalculators.js";
export * from "./crmCoreMetaTools.js";
export * from "./crmDatabaseTools.js";
export * from "./desktopSystemTools.js";
export * from "./taskPlanTools.js";
export * from "./types.js";
export * from "../configuratorTools/index.js";
export * from "../c1c4/c1c4Tools.js";

/**
 * Полный реестр стоматологических, CRM и нативных системных инструментов
 */
export const dentalToolsRegistry: readonly AnyDentalToolEntry[] = [
	// Когнитивное планирование и многошаговый трекинг (везде)
	manageTaskPlanTool,
	// Клинический уровень (везде)
	patientSearchTool,
	getPatientEmrTool,
	searchServicesTool,
	managePatientTool,
	manageTreatmentPlansTool,
	manageClinicalSpecialtiesTool,
	generateClinicalProtocolEntryTool,
	multidisciplinaryConciliumTool,
	translatePatientComplaintTool,
	compareDentalMaterialsTool,
	// CRM уровень и агентное управление интерфейсом (везде)
	updateToothStatusTool,
	treatmentRecordTool,
	createAppointmentTool,
	getAvailableSlotsTool,
	getScheduleOverviewTool,
	updateAppointmentTool,
	createInvoiceDraftTool,
	getPatientBillingTool,
	manageBillingCashboxTool,
	getClinicOpsSnapshotTool,
	manageInventoryLabTool,
	createClinicFollowUpTaskTool,
	manageCommunicationsTool,
	manageStaffAnalyticsTool,
	navigateCrmUiTool,
	printDocumentTool,
	manageDocumentsConsentsTool,
	configureClinicSetupTool,
	manageClinicSettingsCatalogTool,
	importClinicDataFileTool,
	...migrationAiToolsRegistry,
	...agentExcellenceToolsRegistry,
	// Workstation / Управление ПК врача (desktop_native — SSOT из desktopSystemTools)
	...desktopSystemTools,
	...configuratorToolsRegistry,
	...c1c4ToolsRegistry,
	...crmCoreMetaToolsRegistry,
] as const;

/**
 * Возвращает массив определений инструментов в формате OpenAI Function Calling
 * с фильтрацией по профилю выполнения (web_browser vs desktop_native)
 */
export function getDentalTools(
	runtimeMode: AgentRuntimeMode = "web_browser",
): OpenAIToolDefinition[] {
	return dentalToolsRegistry
		.filter((entry) => entry.supportedModes.includes(runtimeMode))
		.map((entry) => entry.definition);
}

const SIMPLE_GREETING_PATTERN =
	/^(привет|здравствуй|здравствуйте|доброе утро|добрый день|добрый вечер|спасибо|благодарю|ок|окей|хорошо|понятно|ясно|принял)[!.,\s]*$/i;

const TOOL_DOMAIN_MAP: Record<string, readonly string[]> = {
	schedule: [
		"patient_search",
		"manage_patient",
		"get_schedule_overview",
		"get_available_slots",
		"create_appointment",
		"update_appointment_status_or_reschedule",
		"get_patient_emr_and_odontogram",
		"manage_staff_and_analytics",
		"navigate_crm_ui",
	],
	billing: [
		"patient_search",
		"search_clinic_services_and_prices",
		"create_invoice_draft",
		"get_patient_billing_and_debts",
		"manage_billing_and_cashbox",
		"manage_treatment_plans",
		"get_patient_emr_and_odontogram",
		"print_document",
		"manage_documents_and_consents",
		"navigate_crm_ui",
	],
	operations: [
		"patient_search",
		"get_clinic_operations_snapshot",
		"manage_inventory_and_lab",
		"create_clinic_follow_up_task",
		"manage_communications",
		"get_schedule_overview",
		"navigate_crm_ui",
	],
	analytics_staff: [
		"manage_staff_and_analytics",
		"manage_clinic_settings_and_catalog",
		"get_clinic_operations_snapshot",
		"navigate_crm_ui",
	],
	navigation: [
		"patient_search",
		"manage_patient",
		"navigate_crm_ui",
		"get_patient_emr_and_odontogram",
		"get_schedule_overview",
	],
	clinical_context: [
		"get_patient_emr_and_odontogram",
	],
	clinical: [
		"patient_search",
		"lookup_patient_360",
		"apply_visit_bundle",
		"manage_patient",
		"get_patient_emr_and_odontogram",
		"update_tooth_status",
		"manage_clinical_specialties",
		"manage_treatment_plans",
		"record_treatment",
		"generate_clinical_protocol_entry",
		"search_clinic_services_and_prices",
		"get_patient_billing_and_debts",
		"print_document",
		"manage_documents_and_consents",
		"manage_communications",
		"translate_patient_complaint",
		"compare_dental_materials",
		"multidisciplinary_concilium",
		"navigate_crm_ui",
	],
	setup: [
		"configure_clinic_setup",
		"manage_clinic_settings_and_catalog",
		"import_clinic_data_file",
		"migration_discover_sources",
		"migration_probe_readonly",
		"migration_prepare_bundle_plan",
		"migration_apply_clarification",
		"migration_dry_run_reconcile",
		"migration_get_reconciliation",
		"migration_commit_bundle",
		"migration_delta_cutover",
		"migration_list_watermarks",
		"manage_task_plan",
		"search_and_read_clinic_settings",
		"inspect_integration_setup_readiness",
		"apply_clinic_settings_batch",
		"rollback_clinic_settings_batch",
		"manage_pricelist_ui_and_templates_tool",
		"manage_loyalty_abonements_tool",
		"manage_autopilot_sequences_tool",
		"manage_staff_and_rbac_tool",
		"test_clinic_connection_tool",
		"request_secret_input",
	],
	skills_mcp: [
		"read_skill",
		"read_skill_file",
		"run_skill_script",
		"upsert_agent_skill",
		"propose_agent_rule",
		"manage_agent_hooks",
		"catalog_mcp_entries",
		"search_mcp_tools",
		"inspect_mcp_tool",
		"call_mcp_tool",
		"list_mcp_resources",
		"read_mcp_resource",
		"get_mcp_prompt",
		"register_or_test_mcp_server",
		"offload_research_task",
	],
	desktop_files: [
		"search_workstation_files",
		"read_clinical_file",
		"read_local_clinical_file",
		"write_clinical_file",
		"replace_file_content",
		"list_patient_study_directory",
		"open_patient_dropzone_folder",
	],
	desktop_hw: [
		"launch_workstation_app",
		"capture_workstation_screen",
		"call_local_mcp_tool",
		"list_local_mcp_tools",
		"read_local_mcp_resource",
		"run_workstation_command",
		"manage_task",
		"schedule",
	],
};

/**
 * @deprecated Не используется в боевом контуре (`turnPreparation.ts` работает через
 * `getFrozenCoreTools(runtimeMode)`). Сохранено для обратной совместимости старых тестов
 * (`horizonV1AiBrainVaultAndVision`, `neon12FullCrmAgentCoverage6G`); в `TOOL_DOMAIN_MAP`
 * отсутствуют мета-инструменты `crm_discover`/`crm_call`/`crm_call_batch`/`mcp_gateway`/`mobile_ops` —
 * не подключать повторно к боевому циклу.
 *
 * Dynamic Tool Subset Routing: подбирает компактный релевантный набор схем
 * инструментов по домену запроса, чтобы не перегружать контекст на каждом шаге.
 */
export function selectRelevantDentalTools(
	runtimeMode: AgentRuntimeMode = "web_browser",
	messages: ReadonlyArray<{ role?: string; content?: string | null; tool_calls?: ReadonlyArray<{ function?: { name?: string } }> }> = [],
	_context?: Pick<DentalToolContext, "patientId" | "activeTooth" | "activeVisitId">,
	options?: { includeAllOnMultiStep?: boolean | undefined },
): OpenAIToolDefinition[] {
	const available = dentalToolsRegistry.filter((entry) =>
		entry.supportedModes.includes(runtimeMode),
	);
	if (options?.includeAllOnMultiStep) {
		return available.map((entry) => entry.definition);
	}

	const userTexts = messages
		.filter((m) => m.role === "user" && typeof m.content === "string")
		.slice(-4)
		.map((m) => (m.content ?? "").trim())
		.filter((t) => t.length > 0);

	const latestUserText = userTexts[userTexts.length - 1] ?? "";
	const hasPriorToolCalls = messages.some(
		(m) => m.role === "tool" || (Array.isArray(m.tool_calls) && m.tool_calls.length > 0),
	);

	if (
		!hasPriorToolCalls &&
		userTexts.length <= 1 &&
		latestUserText.length > 0 &&
		latestUserText.length <= 60 &&
		SIMPLE_GREETING_PATTERN.test(latestUserText)
	) {
		return [];
	}

	const combinedText = userTexts.join(" ").toLowerCase();
	const matchedDomains = new Set<string>();

	if (/распис|запис|слот|окн|при[её]м|перенес|время|календар|визит|отмен|неявк|ожидан|waitlist|повторн.*вызов|recall|лид|заявк|обращен|семь|дубл/i.test(combinedText)) {
		matchedDomains.add("schedule");
	}
	if (/сч[её]т|смет|оплат|касс|долг|баланс|прайс|прейскурант|стоимост|цен[аеуы]|рубл|копе|скидк|услуг|возврат|сторно|расход|рассрочк|депозит|смен[ауы]|тариф|план\s+лечен|комплекс/i.test(combinedText)) {
		matchedDomains.add("billing");
	}
	if (/склад|остатк|лаборатор|зтл|наряд|коронк|задач|напомн|обзвон|алерт|сводк|автоклав|стерилизац|парти[яюи]|техкарт|сообщени|рассылк|шаблон|whatsapp|telegram|sms|непривязан/i.test(combinedText)) {
		matchedDomains.add("operations");
	}
	if (/аналит|kpi|выручк|pnl|прибыл|загрузк.*крес|куратор|маркетинг|зарплат|выплат|начислен|сотрудник|график.*смен|чат\s+сотрудник|аудит/i.test(combinedText)) {
		matchedDomains.add("analytics_staff");
	}
	if (/открой|перейди|покажи|переключ|найди пациент|карточк|карт[уаы]\s|создай\s+пациент/i.test(combinedText)) {
		matchedDomains.add("navigation");
	}
	if (/анестез|артикаин|лидокаин|мепивакаин|дозиров|вес|аллерг|сомат|противопоказ|гипертон|давлен|диабет|бисфосфонат|антикоагулянт/i.test(combinedText)) {
		matchedDomains.add("clinical_context");
	}
	if (/зуб|кариес|пульпит|периодонтит|одонтограмм|формул|медкарт|эмк|дневник|протокол|жалоб|лечен|пломб|канал|удален|коронк|имплант|сним|рентген|материал|консилиум|печат|согласи|договор|акт|гарант|справк|пародонт|ортодонт|брекет|элайнер|детск|кпу|\b[1-8][1-8]\b/i.test(combinedText)) {
		matchedDomains.add("clinical");
	}
	if (/настро|кресл|кабинет|импорт|csv|баз[уы]|загруз|прейскурант|лояльн|абонемент|автопилот|права|роль|откат|ключ|секрет|подключен|аудит|режим\s+клиник|соло/i.test(combinedText)) {
		matchedDomains.add("setup");
	}
	if (/навык|skill|правил|хук|hook|скрипт|курс|цб|инн|бэкап|резерв|отзыв|сводк|mcp|интеграц|ресурс|промпт|исслед|сжат/i.test(combinedText)) {
		matchedDomains.add("skills_mcp");
	}
	if (/файл|папк|диск|проводник|dicom|rvg|dropzone|лог|прочит|запиш|редакт/i.test(combinedText)) {
		matchedDomains.add("desktop_files");
	}
	if (/romexis|vatech|ezdent|sidexis|3shape|exocad|датчик|визиограф|скрин|экран|ккт|атол|штрих|mcp|прилож|программ|команд|задач|таймер|напомин/i.test(combinedText)) {
		matchedDomains.add("desktop_hw");
	}

	if (matchedDomains.size === 0) {
		return available.map((entry) => entry.definition);
	}

	const selectedNames = new Set<string>();
	for (const domain of matchedDomains) {
		for (const toolName of TOOL_DOMAIN_MAP[domain] ?? []) {
			selectedNames.add(toolName);
		}
	}
	if (matchedDomains.size > 1 || /план|шаг|этап|сначала|потом/i.test(combinedText)) {
		selectedNames.add("manage_task_plan");
	}
	for (const msg of messages) {
		if (!Array.isArray(msg.tool_calls)) continue;
		for (const tc of msg.tool_calls) {
			if (tc.function?.name) {
				selectedNames.add(normalizeToolName(tc.function.name));
			}
		}
	}

	const subset = available
		.filter((entry) => selectedNames.has(entry.name))
		.map((entry) => entry.definition);
	return subset.length > 0 ? subset : available.map((entry) => entry.definition);
}

/**
 * Нормализует общепринятые псевдонимы системных инструментов (Cline/Antigravity/OpenHands)
 * в канонические системные имена реестра DENTE.
 */
export function normalizeToolName(toolName: string): string {
	switch (toolName) {
		case "read_file":
		case "view_file":
		case "read_local_file":
			return "read_clinical_file";
		case "write_file":
		case "write_local_file":
			return "write_clinical_file";
		case "edit_file":
		case "patch_local_file":
			return "replace_file_content";
		case "run_command":
		case "run_workstation_command":
		case "workstationTools.checkFiscalPrinter":
			return "run_workstation_command";
		case "launch_app":
		case "launch_imaging_app":
		case "launchApp":
		case "workstationTools.launchApp":
		case "workstationTools.launchViewer":
		case "open_xray_viewer":
		case "launchViewer":
			return "launch_workstation_app";
		case "capture_screen":
			return "capture_workstation_screen";
		case "search_files":
			return "search_workstation_files";
		case "task_plan":
			return "manage_task_plan";
		case "clinical_protocol":
		case "generate_clinical_protocol":
		case "generate_clinical_protocol_entry":
		case "generate_soap_entry":
		case "generate_form_043":
		case "generate_form_043_entry":
		case "generateSoapDiary":
		case "crmClinicalDiaryTools.saveVisitDiary":
		case "saveVisitDiary":
			return "generate_clinical_protocol_entry";
		case "updateToothState":
		case "updateToothStatus":
		case "crmClinicalOdontogramTools.updateToothState":
		case "crmClinicalOdontogramTools.setPhysiologicalNorm":
		case "update_odontogram":
			return "update_tooth_status";
		case "recordTreatment":
		case "record_treatment_item":
		case "crmTreatmentTools.recordTreatment":
			return "record_treatment";
		case "createAppointment":
		case "createAppointmentSlot":
		case "crmScheduleTools.createAppointment":
			return "create_appointment";
		case "getSchedule":
		case "get_schedule":
		case "list_appointments":
			return "get_schedule_overview";
		case "reschedule_appointment":
		case "update_appointment":
		case "cancel_appointment":
			return "update_appointment_status_or_reschedule";
		case "search_patients":
		case "find_patient":
		case "patientSearch":
			return "patient_search";
		case "get_patient_debts":
		case "get_patient_balance":
		case "get_patient_invoices":
			return "get_patient_billing_and_debts";
		case "open_screen":
		case "open_patient_card":
		case "navigate_ui":
			return "navigate_crm_ui";
		case "getAvailableSlots":
		case "get_available_slots":
		case "crmScheduleTools.getAvailableSlots":
		case "schedule.getAvailableSlots":
			return "get_available_slots";
		case "createInvoiceDraft":
		case "crmBillingTools.createInvoiceDraft":
		case "applyDoctorDiscount":
		case "crmBillingTools.applyDoctorDiscount":
			return "create_invoice_draft";
		case "calcInvoiceKopecks":
		case "crmBillingTools.calculateTreatmentEstimate":
		case "search_services":
			return "search_clinic_services_and_prices";
		case "printConsentBlank":
		case "crmDocumentTools.printDocument":
		case "printDocument":
			return "print_document";
		case "captureScreen":
		case "workstationTools.captureScreen":
		case "desktop.captureVisigraphRoi":
			return "capture_workstation_screen";
		case "scanHotfolder":
		case "workstationTools.scanHotfolder":
		case "desktop.scanDicomDropzone":
			return "search_workstation_files";
		default:
			return toolName;
	}
}

/**
 * Единый диспетчер выполнения стоматологического инструмента
 */
export async function executeDentalTool(
	toolName: string,
	rawArgs: unknown,
	context: DentalToolContext,
): Promise<unknown> {
	const normalizedToolName = normalizeToolName(toolName);

	const entry =
		dentalToolsRegistry.find((t) => t.name === normalizedToolName) ||
		dentalToolsRegistry.find((t) => t.name === toolName);

	if (!entry) {
		return {
			success: false,
			code: "TOOL_NOT_FOUND",
			error: `Инструмент с именем '${toolName}' не найден в реестре Dental Tool Arsenal.`,
			suggestion: "Используйте доступные инструменты клинического анализа или системного харнесса рабочей станции.",
			recoverable: true,
		};
	}

	const currentMode: AgentRuntimeMode = context.runtimeMode || "web_browser";

	// Проверка доступности в текущем профиле рантайма
	if (!entry.supportedModes.includes(currentMode)) {
		const isAndroid = currentMode === "android_capacitor";
		return {
			success: false,
			code: "DESKTOP_DENIED",
			error: isAndroid
				? `Отказ: операция рабочей станции Windows ('${toolName}') недоступна в мобильном приложении Android. В Android доступны медкарта, одонтограмма, расписание и прейскурант.`
				: `Отказ: операция ('${toolName}') доступна только в режиме локальной станции врача (DENTE Desktop / EXE на Windows). В облачном браузере доступно управление CRM и клиническими протоколами.`,
			suggestion: isAndroid
				? "На Android используйте клинические инструменты ЭМК, одонтограммы, расписания и счетов."
				: "В браузере используйте инструменты медицинской карты, одонтограммы и прейскуранта; системные операции ПК доступны в DENTE Desktop.",
			availableInWeb: false,
			availableInAndroid: false,
			recoverable: true,
		};
	}

	// Валидация аргументов через Zod
	const parsedArgsResult = entry.schema.safeParse(rawArgs);
	if (!parsedArgsResult.success) {
		return {
			success: false,
			code: "VALIDATION_FAILED",
			error: `Ошибка валидации входных параметров для инструмента '${toolName}': ${parsedArgsResult.error.message}`,
			suggestion: "Скорректируйте аргументы в соответствии со схемой инструмента.",
			validationIssues: parsedArgsResult.error.issues,
			recoverable: true,
		};
	}

	return await entry.handler(parsedArgsResult.data, context);
}

setCrmMetaToolExecutor(executeDentalTool);
setCrmMetaToolEntryResolver(getDentalToolEntry);

/**
 * Реестр имен инструментов, изменяющих персистентное состояние БД или локальной ОС (State Mutation).
 * В соответствии с Мандатом 8e (Doctor Autonomy) и двухфазным гейтом, данные инструменты
 * помечаются как требующие подтверждения пользователя в интерактивных UI-сессиях.
 */
export const DESTRUCTIVE_TOOL_NAMES: readonly string[] = Object.freeze([
	"update_tooth_status",
	"record_treatment",
	"create_appointment",
	"update_appointment_status_or_reschedule",
	"create_invoice_draft",
	"create_clinic_follow_up_task",
	"print_document",
	"configure_clinic_setup",
	"import_clinic_data_file",
	"migration_prepare_bundle_plan",
	"migration_apply_clarification",
	"migration_commit_bundle",
	"migration_delta_cutover",
	"apply_visit_bundle",
	"write_clinical_file",
	"replace_file_content",
	"run_workstation_command",
	"apply_clinic_settings_batch",
	"rollback_clinic_settings_batch",
	"manage_pricelist_ui_and_templates_tool",
	"manage_loyalty_abonements_tool",
	"manage_autopilot_sequences_tool",
	"manage_staff_and_rbac_tool",
	"request_secret_input",
	"run_skill_script",
	"upsert_agent_skill",
	"propose_agent_rule",
	"manage_agent_hooks",
	"call_mcp_tool",
	"register_or_test_mcp_server",
]);

/**
 * Проверяет, является ли стоматологический или системный инструмент деструктивным.
 * Для доменных мультиплексоров учитывается конкретное действие (`args.action`),
 * чтобы операции чтения не блокировались двухфазным подтверждением в balanced-режиме.
 */
export function isDestructiveDentalTool(toolName: string, args?: unknown): boolean {
	const canonical = normalizeToolName(toolName);
	const rawAction =
		args && typeof args === "object" && !Array.isArray(args)
			? Reflect.get(args, "action")
			: undefined;
	const action = typeof rawAction === "string" ? rawAction.trim().toLowerCase() : "";
	if (canonical === "desktop_input") return true;
	if (canonical === "desktop_system_status") return false;
	if (canonical === "desktop_processes") return action === "kill";
	if (canonical === "desktop_windows") return action.length > 0 && action !== "list";
	if (canonical === "desktop_clipboard") return action === "write_text" || action === "write_image";
	if (canonical === "desktop_ui_tree") return action === "click_element" || action === "set_value";
	const entry = dentalToolsRegistry.find((t) => t.name === canonical);
	if (entry?.isDestructiveForArgs && args !== undefined) {
		return entry.isDestructiveForArgs(args);
	}
	if (entry && typeof entry.destructive === "boolean") {
		return entry.destructive;
	}
	return DESTRUCTIVE_TOOL_NAMES.includes(canonical);
}

/**
 * Проверяет, требует ли конкретное действие инструмента обязательного
 * двухфазного подтверждения даже в автономном режиме (`HARD_LOCK`).
 */
export function isHardLockedDentalTool(toolName: string, args?: unknown): boolean {
	const canonical = normalizeToolName(toolName);
	if (canonical === "desktop_processes") {
		const rawAction =
			args && typeof args === "object" && !Array.isArray(args)
				? Reflect.get(args, "action")
				: undefined;
		return typeof rawAction === "string" && rawAction.trim().toLowerCase() === "kill";
	}
	const entry = dentalToolsRegistry.find((t) => t.name === canonical);
	if (entry?.isHardLockedForArgs) {
		return entry.isHardLockedForArgs(args);
	}
	return false;
}

/**
 * Возвращает полное мета-описание инструмента из реестра по его системному имени
 */
export function getDentalToolEntry(
	toolName: string,
): AnyDentalToolEntry | undefined {
	const canonical = normalizeToolName(toolName);
	return dentalToolsRegistry.find((t) => t.name === canonical);
}

/**
 * Возвращает читаемое русскоязычное наименование действия для UI-уведомлений и карточек подтверждения.
 * Строго понятный язык врача без бюрократических номеров приказов и форм.
 */
export function getToolDescriptionRu(toolName: string): string {
	const canonical = normalizeToolName(toolName);
	const entry = dentalToolsRegistry.find((t) => t.name === canonical);
	if (entry?.titleRu) return entry.titleRu;
	switch (canonical) {
		case "manage_task_plan":
			return "Управление планом действий";
		case "update_tooth_status":
			return "Обновление статуса зуба в одонтограмме";
		case "record_treatment":
			return "Внесение выполненной процедуры в карту";
		case "create_appointment":
			return "Создание записи на приём в расписании";
		case "get_available_slots":
			return "Поиск свободных окон в расписании";
		case "create_invoice_draft":
			return "Формирование счёта на оплату";
		case "print_document":
			return "Отправка медицинского документа на печать";
		case "configure_clinic_setup":
			return "Автономная настройка клиники под ключ";
		case "import_clinic_data_file":
			return "Пакетный импорт данных клиники из файла";
		case "search_workstation_files":
			return "Поиск файлов на дисках рабочей станции";
		case "replace_file_content":
			return "Редактирование содержимого файла на ПК";
		case "write_clinical_file":
			return "Запись файла на диск рабочей станции";
		case "read_clinical_file":
		case "read_local_clinical_file":
			return "Чтение файла с диска рабочей станции";
		case "list_patient_study_directory":
			return "Просмотр папки снимков пациента";
		case "open_patient_dropzone_folder":
			return "Открытие папки снимков в Проводнике";
		case "run_workstation_command":
			return "Выполнение системной команды на ПК";
		case "manage_task":
			return "Управление фоновыми задачами станции";
		case "schedule":
			return "Установка таймера или напоминания";
		case "launch_workstation_app":
			return "Запуск медицинской программы клиники";
		case "capture_workstation_screen":
			return "Захват снимка экрана или датчика визиографа";
		case "call_local_mcp_tool":
			return "Вызов оборудования через локальный аппаратный мост";
		case "desktop_windows":
			return "Управление окнами приложений на компьютере";
		case "desktop_clipboard":
			return "Работа с буфером обмена компьютера";
		case "desktop_input":
			return "Управление мышью и клавиатурой компьютера";
		case "desktop_ui_tree":
			return "Управление элементами интерфейса программ Windows";
		case "desktop_processes":
			return "Просмотр и управление процессами компьютера";
		case "desktop_system_status":
			return "Проверка состояния компьютера и подключённой периферии";
		case "get_patient_emr_and_odontogram":
			return "Запрос электронной медицинской карты";
		case "search_clinic_services_and_prices":
			return "Поиск услуг в прейскуранте";
		case "generate_clinical_protocol_entry":
		case "generate_clinical_protocol":
			return "Синтез дневника амбулаторной карты приёма";
		case "multidisciplinary_concilium":
			return "Формирование консилиума специалистов";
		case "translate_patient_complaint":
			return "Перевод жалоб на медицинский диагноз";
		case "compare_dental_materials":
			return "Сравнение свойств стоматологических материалов";
		case "manage_patient":
			return "Управление пациентами, семьёй, ожиданием и заявками";
		case "manage_treatment_plans":
			return "Управление планами лечения и сметами";
		case "manage_billing_and_cashbox":
			return "Управление кассой, оплатами, возвратами и расходами";
		case "manage_documents_and_consents":
			return "Управление документами, согласиями и гарантиями";
		case "manage_inventory_and_lab":
			return "Управление складом, лабораторией и стерилизацией";
		case "manage_clinical_specialties":
			return "Специализированные клинические карты";
		case "manage_staff_and_analytics":
			return "Сотрудники, аналитика и расчёт зарплаты";
		case "manage_communications":
			return "Управление связью, рассылками и входящими снимками";
		case "manage_clinic_settings_and_catalog":
			return "Прейскурант, возможности клиники и журнал аудита";
		default:
			return `Выполнение действия '${toolName}'`;
	}
}
