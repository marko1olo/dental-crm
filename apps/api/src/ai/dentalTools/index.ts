/**
 * @file index.ts
 * @description Реестр и фасад стоматологических инструментов для DENTE AI Copilot / Agent.
 */

import {
	calculateAnesthesiaTool,
	chairsideEmergencyTool,
	checkSomaticRisksTool,
	compareDentalMaterialsTool,
	generateClinicalProtocolEntryTool,
	multidisciplinaryConciliumTool,
	translatePatientComplaintTool,
} from "./clinicalCalculators.js";
import {
	configureClinicSetupTool,
	createAppointmentTool,
	getAvailableSlotsTool,
	createInvoiceDraftTool,
	getPatientEmrTool,
	importClinicDataFileTool,
	printDocumentTool,
	searchServicesTool,
	treatmentRecordTool,
	updateToothStatusTool,
} from "./crmDatabaseTools.js";
import { manageTaskPlanTool } from "./taskPlanTools.js";
import {
	callLocalMcpToolTool,
	captureWorkstationScreenTool,
	launchWorkstationAppTool,
	listLocalMcpToolsTool,
	listPatientStudyDirectoryTool,
	manageTaskTool,
	openPatientDropzoneFolderTool,
	readClinicalFileTool,
	readLocalClinicalFileTool,
	readLocalMcpResourceTool,
	replaceFileContentTool,
	runWorkstationCommandTool,
	scheduleTool,
	searchWorkstationFilesTool,
	writeClinicalFileTool,
} from "./desktopSystemTools.js";
import type {
	AgentRuntimeMode,
	AnyDentalToolEntry,
	DentalToolContext,
	OpenAIToolDefinition,
} from "./types.js";

export * from "./clinicalCalculators.js";
export * from "./crmDatabaseTools.js";
export * from "./desktopSystemTools.js";
export * from "./taskPlanTools.js";
export * from "./types.js";

/**
 * Полный реестр стоматологических, CRM и нативных системных инструментов
 */
export const dentalToolsRegistry: readonly AnyDentalToolEntry[] = [
	// Когнитивное планирование и многошаговый трекинг (везде)
	manageTaskPlanTool,
	// Клинический уровень (везде)
	calculateAnesthesiaTool,
	checkSomaticRisksTool,
	getPatientEmrTool,
	searchServicesTool,
	generateClinicalProtocolEntryTool,
	multidisciplinaryConciliumTool,
	chairsideEmergencyTool,
	translatePatientComplaintTool,
	compareDentalMaterialsTool,
	// CRM уровень (везде)
	updateToothStatusTool,
	treatmentRecordTool,
	createAppointmentTool,
	getAvailableSlotsTool,
	createInvoiceDraftTool,
	printDocumentTool,
	configureClinicSetupTool,
	importClinicDataFileTool,
	// Workstation / Управление ПК врача (desktop_native)
	readClinicalFileTool,
	readLocalClinicalFileTool,
	writeClinicalFileTool,
	replaceFileContentTool,
	searchWorkstationFilesTool,
	listPatientStudyDirectoryTool,
	openPatientDropzoneFolderTool,
	runWorkstationCommandTool,
	manageTaskTool,
	scheduleTool,
	launchWorkstationAppTool,
	captureWorkstationScreenTool,
	callLocalMcpToolTool,
	listLocalMcpToolsTool,
	readLocalMcpResourceTool,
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
		case "calculate_anesthesia":
		case "calculate_anesthesia_dosage":
		case "calculateAnesthesia":
		case "crmPharmacologyTools.registerAnesthesia":
		case "crmPharmacologyTools.calculateAnesthesia":
		case "registerAnesthesia":
			return "calculate_anesthesia";
		case "capture_screen":
			return "capture_workstation_screen";
		case "search_files":
			return "search_workstation_files";
		case "task_plan":
			return "manage_task_plan";
		case "check_somatic_risks":
		case "somatic_screening":
		case "check_somatic":
		case "check_somatic_risks_and_contraindications":
			return "check_somatic_risks_and_contraindications";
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
		case "launchApp":
		case "workstationTools.launchApp":
			return "launch_workstation_app";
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
				: `Отказ: данная операция ('${toolName}') доступна только в режиме локальной станции врача (DENTE Desktop / EXE на Windows). В облачном браузере доступно управление CRM и клиническими протоколами.`,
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

/**
 * Реестр имен инструментов, изменяющих персистентное состояние БД или локальной ОС (State Mutation).
 * В соответствии с Мандатом 8e (Doctor Autonomy) и двухфазным гейтом, данные инструменты
 * помечаются как требующие подтверждения пользователя в интерактивных UI-сессиях.
 */
export const DESTRUCTIVE_TOOL_NAMES: readonly string[] = Object.freeze([
	"update_tooth_status",
	"record_treatment",
	"create_appointment",
	"create_invoice_draft",
	"print_document",
	"configure_clinic_setup",
	"import_clinic_data_file",
	"write_clinical_file",
	"replace_file_content",
	"run_workstation_command",
]);

/**
 * Проверяет, является ли стоматологический или системный инструмент деструктивным
 */
export function isDestructiveDentalTool(toolName: string): boolean {
	const canonical = normalizeToolName(toolName);
	const entry = dentalToolsRegistry.find((t) => t.name === canonical);
	if (entry && typeof entry.destructive === "boolean") {
		return entry.destructive;
	}
	return DESTRUCTIVE_TOOL_NAMES.includes(canonical);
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
		case "calculate_anesthesia":
			return "Расчёт безопасной дозировки анестетика";
		case "check_somatic_risks":
		case "check_somatic_risks_and_contraindications":
			return "Скрининг соматических противопоказаний";
		case "get_patient_emr_and_odontogram":
			return "Запрос электронной медицинской карты";
		case "search_clinic_services_and_prices":
			return "Поиск услуг в прейскуранте";
		case "generate_clinical_protocol_entry":
		case "generate_clinical_protocol":
			return "Синтез дневника амбулаторной карты приёма";
		case "multidisciplinary_concilium":
			return "Формирование консилиума специалистов";
		case "chairside_emergency_rescue":
			return "Алгоритм экстренной помощи у кресла";
		case "translate_patient_complaint":
			return "Перевод жалоб на медицинский диагноз";
		case "compare_dental_materials":
			return "Сравнение свойств стоматологических материалов";
		default:
			return `Выполнение действия '${toolName}'`;
	}
}
