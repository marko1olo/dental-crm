/**
 * frozenCoreContract.ts — Побайтово замороженный контракт базовых инструментов (`Frozen Core`).
 * - web_browser: базовые прямые инструменты CRM/клиники/мета-поиска.
 * - android_capacitor: web_browser + mobile_ops.
 * - desktop_native: web_browser + прямые инструменты рабочей станции и ОС.
 *
 * Архитектурные эталоны:
 * - Рекурсивная сортировка ключей и deep-freeze гарантируют 100% побайтовую идентичность KV-кэша.
 * - Отсутствие запрещённых ключевых слов JSON Schema (`minLength`, `minimum`, `pattern`, ...).
 */

import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import type { AgentRuntimeMode, OpenAIToolDefinition } from "../../dentalTools/types.js";

export const FORBIDDEN_STRICT_SCHEMA_KEYWORDS: readonly string[] = Object.freeze([
	"minLength",
	"maxLength",
	"pattern",
	"format",
	"minimum",
	"maximum",
	"minItems",
	"maxItems",
	"patternProperties",
]);

export const FROZEN_CORE_WEB_NAMES = [
	"patient_search",
	"get_patient_emr_and_odontogram",
	"update_tooth_status",
	"record_treatment",
	"generate_clinical_protocol_entry",
	"get_schedule_overview",
	"get_available_slots",
	"create_appointment",
	"update_appointment_status_or_reschedule",
	"search_clinic_services_and_prices",
	"get_patient_billing_and_debts",
	"create_invoice_draft",
	"manage_treatment_plans",
	"manage_billing_and_cashbox",
	"manage_communications",
	"get_clinic_operations_snapshot",
	"create_clinic_follow_up_task",
	"print_document",
	"navigate_crm_ui",
	"manage_task_plan",
	"read_skill",
	"crm_discover",
	"crm_call",
	"crm_call_batch",
	"mcp_gateway",
] as const;

export const FROZEN_CORE_DESKTOP_EXTRA_NAMES = [
	"search_workstation_files",
	"read_clinical_file",
	"write_clinical_file",
	"replace_file_content",
	"run_workstation_command",
	"launch_workstation_app",
	"capture_workstation_screen",
	"call_local_mcp_tool",
	"desktop_windows",
	"desktop_clipboard",
	"desktop_input",
	"desktop_ui_tree",
	"desktop_processes",
	"desktop_system_status",
] as const;

export const FROZEN_CORE_ALL_NAMES = [
	...FROZEN_CORE_WEB_NAMES,
	"mobile_ops",
	...FROZEN_CORE_DESKTOP_EXTRA_NAMES,
] as const;

export type FrozenCoreToolName = (typeof FROZEN_CORE_ALL_NAMES)[number];

const DOMAIN_ENUM = [
	"patients",
	"emk",
	"odontogram",
	"schedule",
	"plans",
	"billing",
	"cashbox",
	"documents",
	"inventory",
	"lab",
	"sanpin",
	"comms",
	"leads",
	"imaging",
	"specialties",
	"staff_payroll",
	"analytics",
	"settings_ops",
] as const;

function canonicalizeValue(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map((item) => canonicalizeValue(item));
	}
	if (isPlainRecord(value)) {
		const sorted: Record<string, unknown> = {};
		for (const key of Object.keys(value).sort()) {
			sorted[key] = canonicalizeValue(value[key]);
		}
		return sorted;
	}
	return value;
}

function canonicalizeRecord(value: Record<string, unknown>): Record<string, unknown> {
	const sorted: Record<string, unknown> = {};
	for (const key of Object.keys(value).sort()) {
		sorted[key] = canonicalizeValue(value[key]);
	}
	return sorted;
}

function deepFreeze<T>(value: T): T {
	if (Array.isArray(value)) {
		Object.freeze(value);
		for (const item of value) {
			deepFreeze(item);
		}
	} else if (isPlainRecord(value)) {
		Object.freeze(value);
		for (const nested of Object.values(value)) {
			deepFreeze(nested);
		}
	}
	return value;
}

function freezeToolDefinition(
	name: FrozenCoreToolName,
	description: string,
	parameters: Record<string, unknown>,
): OpenAIToolDefinition {
	const rawProps = parameters.properties;
	const enrichedParams: Record<string, unknown> =
		parameters.type === "object" && isPlainRecord(rawProps)
			? {
					...parameters,
					properties: {
						...rawProps,
						reason_ru: { type: "string" },
					},
				}
			: parameters;
	const canonical: OpenAIToolDefinition = {
		function: {
			description,
			name,
			parameters: canonicalizeRecord(enrichedParams),
		},
		type: "function",
	};
	return deepFreeze(canonical);
}

const FROZEN_TOOLS_BY_NAME: Readonly<Record<FrozenCoreToolName, OpenAIToolDefinition>> =
	Object.freeze({
		patient_search: freezeToolDefinition(
			"patient_search",
			"Что: поиск пациента. Когда: нужен patientId. Не когда: открыт. Пример: {\"query\":\"Иванов\"}.",
			{
				type: "object",
				properties: {
					query: { type: "string" },
					limit: { type: "number" },
				},
				required: ["query"],
				additionalProperties: false,
			},
		),
		get_patient_emr_and_odontogram: freezeToolDefinition(
			"get_patient_emr_and_odontogram",
			"Что: медкарта, формула, планы, долги. Когда: перед правкой/счётом. Не когда: поиск списка. Пример: {\"patientId\":\"<id>\"}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					query: { type: "string" },
				},
				additionalProperties: false,
			},
		),
		update_tooth_status: freezeToolDefinition(
			"update_tooth_status",
			"Что: статус зубов (FDI 11–48/51–85). Когда: диктовка. Не когда: осмотр. Пример: {\"targetTeeth\":[36],\"state\":\"caries\"}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					targetTeeth: { type: "array", items: { anyOf: [{ type: "number" }, { type: "string" }] } },
					toothNumber: { type: "number" },
					toothLabel: { anyOf: [{ type: "number" }, { type: "string" }] },
					notation: { type: "string", enum: ["fdi", "universal", "palmer"] },
					state: {
						type: "string",
						enum: ["healthy", "caries", "pulpitis", "periodontitis", "filling", "crown", "implant", "extracted", "missing", "root", "mobility"],
					},
					surfaces: { type: "array", items: { type: "string", enum: ["M", "O", "D", "V", "B", "L", "I"] } },
					notes: { type: "string" },
					confirmed: { type: "boolean" },
				},
				required: ["state"],
				additionalProperties: false,
			},
		),
		record_treatment: freezeToolDefinition(
			"record_treatment",
			"Что: запись процедуры. Когда: выполнена. Не когда: черновик. Пример: {\"patientId\":\"<id>\",\"title\":\"Пломба 36\",\"priceKopecks\":450000}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					visitId: { type: "string" },
					title: { type: "string" },
					toothCode: { type: "string" },
					priceKopecks: { type: "number" },
					priceRub: { type: "number" },
					quantity: { type: "number" },
					notes: { type: "string" },
					confirmed: { type: "boolean" },
				},
				required: ["patientId", "title"],
				additionalProperties: false,
			},
		),
		generate_clinical_protocol_entry: freezeToolDefinition(
			"generate_clinical_protocol_entry",
			"Что: черновик дневника. Когда: текст визита. Не когда: запись в БД. Пример: {\"toothNumber\":36,\"diagnosisMkb\":\"K02.1\"}.",
			{
				type: "object",
				properties: {
					toothNumber: { type: "number" },
					diagnosisMkb: { type: "string" },
					complaints: { type: "string" },
					anesthesiaTechnique: { type: "string", enum: ["infiltration", "conduction", "application", "intraligamentary"] },
					anestheticTradeName: { type: "string" },
					anestheticVolumeMl: { type: "number" },
					fillingMaterial: { type: "string" },
					useCofferdam: { type: "boolean" },
				},
				required: ["toothNumber", "diagnosisMkb"],
				additionalProperties: false,
			},
		),
		get_schedule_overview: freezeToolDefinition(
			"get_schedule_overview",
			"Что: расписание на дату. Когда: список визитов. Не когда: свободные окна. Пример: {\"date\":\"2026-12-25\"}.",
			{
				type: "object",
				properties: {
					date: { type: "string" },
					daysAhead: { type: "number" },
					doctorId: { type: "string" },
					patientId: { type: "string" },
					includeCancelled: { type: "boolean" },
				},
				additionalProperties: false,
			},
		),
		get_available_slots: freezeToolDefinition(
			"get_available_slots",
			"Что: свободные окна. Когда: подбор времени. Не когда: занятые визиты. Пример: {\"date\":\"2026-12-25\",\"durationMinutes\":60}.",
			{
				type: "object",
				properties: {
					date: { type: "string" },
					doctorId: { type: "string" },
					durationMinutes: { type: "number" },
				},
				additionalProperties: false,
			},
		),
		create_appointment: freezeToolDefinition(
			"create_appointment",
			"Что: новая запись. Когда: слот известен. Не когда: перенос. Пример: {\"startTime\":\"2026-12-25T10:00:00+03:00\"}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					doctorId: { type: "string" },
					startTime: { type: "string" },
					durationMinutes: { type: "number" },
					chairId: { type: "string" },
					serviceTitle: { type: "string" },
					notes: { type: "string" },
					confirmed: { type: "boolean" },
				},
				required: ["startTime"],
				additionalProperties: false,
			},
		),
		update_appointment_status_or_reschedule: freezeToolDefinition(
			"update_appointment_status_or_reschedule",
			"Что: перенос/статус записи. Когда: изменение визита. Не когда: новая запись. Пример: {\"appointmentId\":\"<id>\",\"status\":\"arrived\"}.",
			{
				type: "object",
				properties: {
					appointmentId: { type: "string" },
					status: { type: "string", enum: ["planned", "confirmed", "arrived", "in_treatment", "completed", "cancelled", "no_show"] },
					newStartTime: { type: "string" },
					durationMinutes: { type: "number" },
					comment: { type: "string" },
					confirmed: { type: "boolean" },
				},
				required: ["appointmentId"],
				additionalProperties: false,
			},
		),
		search_clinic_services_and_prices: freezeToolDefinition(
			"search_clinic_services_and_prices",
			"Что: услуги и цены. Когда: до сметы. Не когда: правка прайса. Пример: {\"codeOrName\":\"гигиена\"}.",
			{
				type: "object",
				properties: {
					codeOrName: { type: "string" },
					category: { type: "string", enum: ["therapy", "surgery", "orthopedics", "orthodontics", "hygiene", "all"] },
				},
				required: ["codeOrName"],
				additionalProperties: false,
			},
		),
		get_patient_billing_and_debts: freezeToolDefinition(
			"get_patient_billing_and_debts",
			"Что: счета и долг. Когда: проверка баланса. Не когда: оплата. Пример: {\"patientId\":\"<id>\"}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
				},
				additionalProperties: false,
			},
		),
		create_invoice_draft: freezeToolDefinition(
			"create_invoice_draft",
			"Что: черновик счёта (копейки). Когда: расчёт суммы. Не когда: приём денег. Пример: {\"items\":[{\"title\":\"Осмотр\",\"priceKopecks\":150000}]}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					visitId: { type: "string" },
					items: {
						type: "array",
						items: {
							type: "object",
							properties: {
								title: { type: "string" },
								priceKopecks: { type: "number" },
								priceRub: { type: "number" },
								quantity: { type: "number" },
								serviceCode: { type: "string" },
								toothCode: { type: "string" },
							},
							required: ["title"],
							additionalProperties: false,
						},
					},
					discountKopecks: { type: "number" },
					confirmed: { type: "boolean" },
				},
				required: ["items"],
				additionalProperties: false,
			},
		),
		manage_treatment_plans: freezeToolDefinition(
			"manage_treatment_plans",
			"Что: планы и этапы. Когда: сборка/правка плана. Не когда: разовый визит. Пример: {\"action\":\"list_plans\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["list_plans", "get_plan", "create_plan", "add_stage", "add_item", "update_item", "delete_item", "update_plan_status", "list_bundles", "apply_bundle", "link_plan_invoice"] },
					patientId: { type: "string" },
					planId: { type: "string" },
					stageId: { type: "string" },
					itemId: { type: "string" },
					name: { type: "string" },
					status: { type: "string", enum: ["Draft", "Active", "Approved", "Completed", "Rejected"] },
					stageName: { type: "string" },
					stageOrder: { type: "number" },
					phase: { type: "string" },
					priceId: { type: "string" },
					toothNumber: { type: "number" },
					quantity: { type: "number" },
					unitPriceKopecks: { type: "number" },
					discountKopecks: { type: "number" },
					planDiscountKopecks: { type: "number" },
					alternativeTier: { type: "string" },
					planGroupId: { type: "string" },
					groupName: { type: "string" },
					diagnosisIcd10: { type: "string" },
					diagnosisTitle: { type: "string" },
					alternativeStatus: { type: "string" },
					declinedReason: { type: "string" },
					selectedItemIds: { type: "array", items: { type: "string" } },
					stages: { type: "array", items: { type: "object" } },
					items: { type: "array", items: { type: "object" } },
					bundleId: { type: "string" },
					invoiceId: { type: "string" },
					query: { type: "string" },
					confirmed: { type: "boolean" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		manage_billing_and_cashbox: freezeToolDefinition(
			"manage_billing_and_cashbox",
			"Что: кассы, смены, оплаты, возвраты, ДМС. Когда: касса. Не когда: просто долг. Пример: {\"action\":\"list_shifts\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["list_cashboxes", "list_shifts", "list_operations", "open_shift", "close_shift", "record_payment", "refund_payment", "list_expenses", "record_expense", "list_installments", "get_family_wallet", "apply_discount", "issue_invoice", "void_invoice", "insurance_registry"] },
					patientId: { type: "string" },
					visitId: { type: "string" },
					cashBoxId: { type: "string" },
					invoiceId: { type: "string" },
					paymentId: { type: "string" },
					insurerId: { type: "string" },
					amountKopecks: { type: "number" },
					countedCashKopecks: { type: "number" },
					discountPercent: { type: "number" },
					discountKopecks: { type: "number" },
					method: { type: "string" },
					paymentMethod: { type: "string" },
					operationType: { type: "string" },
					splitTenders: { type: "array", items: { type: "object" } },
					refundedItemIds: { type: "array", items: { type: "string" } },
					reasonCode: { type: "string" },
					reason: { type: "string" },
					reasonText: { type: "string" },
					note: { type: "string" },
					limit: { type: "number" },
					confirmed: { type: "boolean" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		manage_communications: freezeToolDefinition(
			"manage_communications",
			"Что: связь, шаблоны, снимки. Когда: история/входящие КТ. Не когда: поиск ФИО. Пример: {\"action\":\"list_unmatched_imaging\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["get_patient_history", "list_templates", "upsert_template", "queue_message", "create_campaign", "list_outbox_status", "list_patient_imaging", "list_unmatched_imaging", "bind_unmatched_imaging", "delete_study", "list_clinical_tasks", "resolve_clinical_task"] },
					patientId: { type: "string" },
					studyId: { type: "string" },
					taskId: { type: "string" },
					status: { type: "string" },
					templateId: { type: "string" },
					channel: { type: "string" },
					recipientAddress: { type: "string" },
					subject: { type: "string" },
					intent: { type: "string" },
					scope: { type: "string" },
					title: { type: "string" },
					body: { type: "string" },
					limit: { type: "number" },
					confirmed: { type: "boolean" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		get_clinic_operations_snapshot: freezeToolDefinition(
			"get_clinic_operations_snapshot",
			"Что: срез ЗТЛ, склада, задач. Когда: сводка дня. Не когда: карта пациента. Пример: {\"sections\":[\"lab_orders\"]}.",
			{
				type: "object",
				properties: {
					sections: { type: "array", items: { type: "string", enum: ["lab_orders", "low_stock", "tasks", "alerts"] } },
					limitPerSection: { type: "number" },
				},
				additionalProperties: false,
			},
		),
		create_clinic_follow_up_task: freezeToolDefinition(
			"create_clinic_follow_up_task",
			"Что: задача обзвона. Когда: напомнить после приёма. Не когда: запись слота. Пример: {\"title\":\"Контроль 36\",\"body\":\"Позвонить\"}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					title: { type: "string" },
					body: { type: "string" },
					channel: { type: "string", enum: ["phone", "sms", "whatsapp", "telegram", "email", "in_person", "vk", "max"] },
					priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
					dueAt: { type: "string" },
					assignedRole: { type: "string" },
					confirmed: { type: "boolean" },
				},
				required: ["title", "body"],
				additionalProperties: false,
			},
		),
		print_document: freezeToolDefinition(
			"print_document",
			"Что: печать/экспорт бланка. Когда: карта/ИДС/акт. Не когда: черновик. Пример: {\"documentType\":\"emr_card\",\"patientId\":\"<id>\"}.",
			{
				type: "object",
				properties: {
					documentType: { type: "string", enum: ["emr_card", "dental_medical_card", "clinical_record_entry", "informed_consent", "treatment_act", "invoice_receipt", "prescription", "warranty_memo"] },
					patientId: { type: "string" },
					visitId: { type: "string" },
					format: { type: "string", enum: ["pdf", "system_printer", "raw_esc_pos"] },
					printerName: { type: "string" },
				},
				required: ["documentType", "patientId"],
				additionalProperties: false,
			},
		),
		navigate_crm_ui: freezeToolDefinition(
			"navigate_crm_ui",
			"Что: переход по CRM/студии. Когда: открыть экран. Не когда: правка БД. Пример: {\"targetView\":\"finance\",\"openSurface\":\"cashbox\"}.",
			{
				type: "object",
				properties: {
					targetView: {
						type: "string",
						enum: ["shift", "schedule", "patients", "pipeline", "imaging", "visit", "documents", "finance", "analytics", "communications", "inventory", "lab", "scanner", "leads", "settings", "marketing", "pricelist"],
					},
					patientId: { type: "string" },
					patientQuery: { type: "string" },
					toothNumber: { type: "number" },
					subTab: { type: "string" },
					openSurface: {
						type: "string",
						enum: [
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
						],
					},
					articleSlug: { type: "string" },
					initialTab: { type: "string" },
					scheduleDate: { type: "string" },
					refreshQueries: { type: "array", items: { type: "string" } },
				},
				additionalProperties: false,
			},
		),
		manage_task_plan: freezeToolDefinition(
			"manage_task_plan",
			"Что: план шагов. Когда: 3+ шага. Не когда: 1–2 действия. Пример: {\"action\":\"create\",\"goal\":\"Визит\",\"items\":[{\"id\":\"1\",\"title\":\"Карта\"}]}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["create", "update_status", "add_item", "get_plan"] },
					goal: { type: "string" },
					itemId: { type: "string" },
					status: { type: "string", enum: ["pending", "in_progress", "completed", "failed", "skipped"] },
					notes: { type: "string" },
					item: {
						type: "object",
						properties: {
							id: { type: "string" },
							title: { type: "string" },
							blockedBy: { type: "array", items: { type: "string" } },
							notes: { type: "string" },
						},
						required: ["id", "title"],
						additionalProperties: false,
					},
					items: {
						type: "array",
						items: {
							type: "object",
							properties: {
								id: { type: "string" },
								title: { type: "string" },
								blockedBy: { type: "array", items: { type: "string" } },
							},
							required: ["id", "title"],
							additionalProperties: false,
						},
					},
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		read_skill: freezeToolDefinition(
			"read_skill",
			"Что: протокол по слагу. Когда: узкая тема. Не когда: очевидно. Пример: {\"slug\":\"radiology_vision\"}.",
			{
				type: "object",
				properties: { slug: { type: "string" } },
				required: ["slug"],
				additionalProperties: false,
			},
		),
		crm_discover: freezeToolDefinition(
			"crm_discover",
			"Что: поиск по доменам CRM. Когда: нет прямого тула. Не когда: есть прямой. Пример: {\"query\":\"наряд ЗТЛ\"}.",
			{
				type: "object",
				properties: {
					query: { type: "string" },
					domain: { type: "string", enum: [...DOMAIN_ENUM] },
					riskLevel: { type: "string", enum: ["read", "write", "hard_lock"] },
					limit: { type: "number" },
				},
				required: ["query"],
				additionalProperties: false,
			},
		),
		crm_call: freezeToolDefinition(
			"crm_call",
			"Что: вызов операции. Когда: найдена в crm_discover. Не когда: угадана. Пример: {\"domain\":\"sanpin\",\"action\":\"list_sterilization_logs\",\"args\":{}}.",
			{
				type: "object",
				properties: {
					domain: { type: "string", enum: [...DOMAIN_ENUM] },
					action: { type: "string" },
					args: { type: "object" },
					confirmed: { type: "boolean" },
					idempotencyKey: { type: "string" },
				},
				required: ["domain", "action", "args"],
				additionalProperties: false,
			},
		),
		crm_call_batch: freezeToolDefinition(
			"crm_call_batch",
			"Что: пакет чтений. Когда: до 6 чтений. Не когда: мутации. Пример: {\"calls\":[{\"domain\":\"billing\",\"action\":\"get_patient_billing\",\"args\":{}}]}.",
			{
				type: "object",
				properties: {
					calls: {
						type: "array",
						items: {
							type: "object",
							properties: {
								domain: { type: "string", enum: [...DOMAIN_ENUM] },
								action: { type: "string" },
								args: { type: "object" },
							},
							required: ["domain", "action", "args"],
							additionalProperties: false,
						},
					},
				},
				required: ["calls"],
				additionalProperties: false,
			},
		),
		mcp_gateway: freezeToolDefinition(
			"mcp_gateway",
			"Что: шлюз внешних серверов. Когда: внешний модуль. Не когда: есть в CRM. Пример: {\"action\":\"catalog\"}.",
			{
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: [
							"catalog",
							"search",
							"inspect",
							"call",
							"list_resources",
							"read_resource",
							"get_prompt",
							"register",
							"discover_and_test",
						],
					},
					serverSlug: { type: "string" },
					toolName: { type: "string" },
					query: { type: "string" },
					uri: { type: "string" },
					promptName: { type: "string" },
					arguments: { type: "object" },
					serverConfig: { type: "object" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		mobile_ops: freezeToolDefinition(
			"mobile_ops",
			"Что: Android (фото, голос, очередь). Когда: моб. съёмка. Не когда: Windows. Пример: {\"action\":\"capture_photo\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["capture_photo", "start_voice", "queue_status", "biometric_confirm"] },
					patientId: { type: "string" },
					args: { type: "object" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		search_workstation_files: freezeToolDefinition(
			"search_workstation_files",
			"Что: поиск файлов на ПК (DICOM, PDF). Когда: найти снимок на диске. Не когда: данные в БД. Пример: {\"query\":\"*.dcm\"}.",
			{
				type: "object",
				properties: {
					query: { type: "string" },
					searchRoots: { type: "array", items: { type: "string" } },
					extensions: { type: "array", items: { type: "string" } },
					category: { type: "string" },
					maxResults: { type: "number" },
				},
				required: ["query"],
				additionalProperties: false,
			},
		),
		read_clinical_file: freezeToolDefinition(
			"read_clinical_file",
			"Что: чтение файла на ПК. Когда: изучить выписку/лог/конфиг. Не когда: запись файла. Пример: {\"filePath\":\"C:\\\\Clinic\\\\note.txt\"}.",
			{
				type: "object",
				properties: {
					filePath: { type: "string" },
					startLine: { type: "number" },
					endLine: { type: "number" },
					maxBytes: { type: "number" },
				},
				required: ["filePath"],
				additionalProperties: false,
			},
		),
		write_clinical_file: freezeToolDefinition(
			"write_clinical_file",
			"Что: запись файла на ПК. Когда: сохранить отчёт/памятку. Не когда: точечная правка строк. Пример: {\"targetFile\":\"C:\\\\Clinic\\\\out.txt\",\"content\":\"Текст\"}.",
			{
				type: "object",
				properties: {
					targetFile: { type: "string" },
					content: { type: "string" },
					overwrite: { type: "boolean" },
					append: { type: "boolean" },
					createDirectories: { type: "boolean" },
				},
				required: ["targetFile", "content"],
				additionalProperties: false,
			},
		),
		replace_file_content: freezeToolDefinition(
			"replace_file_content",
			"Что: замена фрагмента файла на ПК. Когда: точечная правка. Не когда: новый файл. Пример: {\"targetFile\":\"a.txt\",\"targetContent\":\"v1\",\"replacementContent\":\"v2\"}.",
			{
				type: "object",
				properties: {
					targetFile: { type: "string" },
					targetContent: { type: "string" },
					replacementContent: { type: "string" },
					startLine: { type: "number" },
					endLine: { type: "number" },
					allowMultiple: { type: "boolean" },
				},
				required: ["targetFile", "targetContent", "replacementContent"],
				additionalProperties: false,
			},
		),
		run_workstation_command: freezeToolDefinition(
			"run_workstation_command",
			"Что: команда диагностики Windows. Когда: проверка службы/порта/сети. Не когда: обычные операции CRM. Пример: {\"commandLine\":\"ipconfig\"}.",
			{
				type: "object",
				properties: {
					commandLine: { type: "string" },
					diagnosticTarget: { type: "string" },
					targetHostOrPort: { type: "string" },
					cwd: { type: "string" },
					waitMsBeforeAsync: { type: "number" },
					isDaemon: { type: "boolean" },
				},
				additionalProperties: false,
			},
		),
		launch_workstation_app: freezeToolDefinition(
			"launch_workstation_app",
			"Что: запуск программы на ПК. Когда: открыть просмотрщик снимков. Не когда: раздел CRM. Пример: {\"appType\":\"dicom_viewer\"}.",
			{
				type: "object",
				properties: {
					appType: { type: "string" },
					customExecutablePath: { type: "string" },
					targetPatientFolder: { type: "string" },
					patientId: { type: "string" },
					commandLineArgs: { type: "array", items: { type: "string" } },
				},
				required: ["appType"],
				additionalProperties: false,
			},
		),
		capture_workstation_screen: freezeToolDefinition(
			"capture_workstation_screen",
			"Что: скриншот экрана Windows. Когда: диагностика окна/датчика. Не когда: чтение БД. Пример: {\"diagnosticReason\":\"Проверка окна визиографа\"}.",
			{
				type: "object",
				properties: {
					diagnosticReason: { type: "string" },
					targetScreenIndex: { type: "number" },
					saveToPatientDropzone: { type: "boolean" },
					patientId: { type: "string" },
					roi: {
						type: "object",
						properties: {
							x: { type: "number" },
							y: { type: "number" },
							width: { type: "number" },
							height: { type: "number" },
						},
						required: ["x", "y", "width", "height"],
						additionalProperties: false,
					},
				},
				required: ["diagnosticReason"],
				additionalProperties: false,
			},
		),
		call_local_mcp_tool: freezeToolDefinition(
			"call_local_mcp_tool",
			"Что: вызов локального оборудования. Когда: сканер/датчик подключён на ПК. Не когда: облачный шлюз. Пример: {\"serverName\":\"scanner\",\"toolName\":\"status\",\"arguments\":{}}.",
			{
				type: "object",
				properties: {
					serverName: { type: "string" },
					toolName: { type: "string" },
					arguments: { type: "object" },
				},
				required: ["serverName", "toolName"],
				additionalProperties: false,
			},
		),
		desktop_windows: freezeToolDefinition(
			"desktop_windows",
			"Что: окна Windows. Когда: найти/сфокусировать/изменить/закрыть окно. Не когда: разделы CRM. Пример: {\"action\":\"list\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["list", "focus", "move_resize", "minimize", "maximize", "restore", "close"] },
					hwnd: { type: "number" },
					x: { type: "number" },
					y: { type: "number" },
					width: { type: "number" },
					height: { type: "number" },
				},
				additionalProperties: false,
			},
		),
		desktop_clipboard: freezeToolDefinition(
			"desktop_clipboard",
			"Что: буфер обмена Windows. Когда: прочитать/записать текст или картинку. Не когда: запись файла. Пример: {\"action\":\"read_text\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["read_text", "write_text", "read_image", "write_image"] },
					text: { type: "string" },
					imageBase64: { type: "string" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		desktop_input: freezeToolDefinition(
			"desktop_input",
			"Что: мышь и клавиатура Windows. Когда: клик/ввод кириллицы/горячие клавиши. Не когда: есть прямой инструмент CRM. Пример: {\"action\":\"hotkey\",\"keys\":[\"ctrl\",\"c\"]}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["mouse_move", "mouse_click", "mouse_drag", "scroll", "type_text", "press_key", "hotkey"] },
					x: { type: "number" },
					y: { type: "number" },
					fromX: { type: "number" },
					fromY: { type: "number" },
					toX: { type: "number" },
					toY: { type: "number" },
					button: { type: "string", enum: ["left", "right", "middle"] },
					clicks: { type: "number" },
					deltaY: { type: "number" },
					text: { type: "string" },
					key: { type: "string" },
					keys: { type: "array", items: { type: "string" } },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		desktop_ui_tree: freezeToolDefinition(
			"desktop_ui_tree",
			"Что: элементы окон Windows (UI Automation). Когда: найти/нажать кнопку или прочитать поле. Не когда: экран CRM. Пример: {\"action\":\"tree\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["tree", "find", "click_element", "set_value", "read_value"] },
					hwnd: { type: "number" },
					name: { type: "string" },
					automationId: { type: "string" },
					controlType: { type: "string" },
					value: { type: "string" },
					maxDepth: { type: "number" },
					maxNodes: { type: "number" },
					maxResults: { type: "number" },
				},
				additionalProperties: false,
			},
		),
		desktop_processes: freezeToolDefinition(
			"desktop_processes",
			"Что: процессы Windows. Когда: проверить зависшую программу или завершить PID. Не когда: БД/CRM. Пример: {\"action\":\"list\",\"filterName\":\"chrome\"}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["list", "inspect", "kill"] },
					filterName: { type: "string" },
					pid: { type: "number" },
				},
				additionalProperties: false,
			},
		),
		desktop_system_status: freezeToolDefinition(
			"desktop_system_status",
			"Что: состояние ПК (CPU, память, диски, принтеры, порты). Когда: диагностика тормозов/оборудования. Не когда: отчёт клиники. Пример: {\"includePeripherals\":true}.",
			{
				type: "object",
				properties: {
					includePeripherals: { type: "boolean" },
				},
				additionalProperties: false,
			},
		),
	});

const WEB_CORE_NAMES: readonly FrozenCoreToolName[] = [...FROZEN_CORE_WEB_NAMES];

const DESKTOP_CORE_NAMES: readonly FrozenCoreToolName[] = [
	...FROZEN_CORE_WEB_NAMES,
	...FROZEN_CORE_DESKTOP_EXTRA_NAMES,
];

const ANDROID_CORE_NAMES: readonly FrozenCoreToolName[] = [
	...FROZEN_CORE_WEB_NAMES,
	"mobile_ops",
];

const FROZEN_LIST_BY_MODE: Readonly<Record<AgentRuntimeMode, readonly OpenAIToolDefinition[]>> =
	Object.freeze({
		web_browser: Object.freeze(WEB_CORE_NAMES.map((name) => FROZEN_TOOLS_BY_NAME[name])),
		desktop_native: Object.freeze(DESKTOP_CORE_NAMES.map((name) => FROZEN_TOOLS_BY_NAME[name])),
		android_capacitor: Object.freeze(ANDROID_CORE_NAMES.map((name) => FROZEN_TOOLS_BY_NAME[name])),
	});

/**
 * Возвращает неизменяемый список определений Frozen Core для заданного профиля среды
 * (состав определяется FROZEN_CORE_WEB_NAMES, ANDROID_CORE_NAMES и DESKTOP_CORE_NAMES).
 */
export function getFrozenCoreTools(
	runtimeMode: AgentRuntimeMode = "web_browser",
): readonly OpenAIToolDefinition[] {
	return FROZEN_LIST_BY_MODE[runtimeMode];
}

/**
 * Честный кросс-языковой оценщик токенов (BPE-коэффициенты из 08S §1):
 * кириллица ≈ 1.9 симв./токен, ASCII/JSON ≈ 3.7 симв./токен.
 */
export function estimateTokensBpe(text: string): number {
	if (!text) return 0;
	let cyrillic = 0;
	let other = 0;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code >= 0x0400 && code <= 0x04ff) {
			cyrillic += 1;
		} else {
			other += 1;
		}
	}
	return Math.ceil(cyrillic / 1.9 + other / 3.7);
}

/**
 * Рекурсивно ищет запрещённые ключевые слова JSON Schema в определении инструмента.
 */
export function findForbiddenStrictSchemaKeywords(
	value: unknown,
	currentPath = "$",
	inPropertiesMap = false,
): string[] {
	const violations: string[] = [];
	if (Array.isArray(value)) {
		value.forEach((item, index) => {
			violations.push(...findForbiddenStrictSchemaKeywords(item, `${currentPath}[${index}]`, false));
		});
		return violations;
	}
	if (isPlainRecord(value)) {
		for (const [key, nested] of Object.entries(value)) {
			if (!inPropertiesMap && FORBIDDEN_STRICT_SCHEMA_KEYWORDS.includes(key)) {
				violations.push(`${currentPath}.${key}`);
			}
			violations.push(
				...findForbiddenStrictSchemaKeywords(
					nested,
					`${currentPath}.${key}`,
					!inPropertiesMap && key === "properties",
				),
			);
		}
	}
	return violations;
}
