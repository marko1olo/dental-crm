/**
 * frozenCoreContract.ts — Побайтово замороженный контракт 14 базовых инструментов (`Frozen Core`).
 *
 * Архитектурные эталоны (Reuse-First):
 * - DeepSeek Disk Prefix Caching & `strict: true` JSON Schema правила (`api-docs.deepseek.com`):
 *   плоские схемы без `minLength`, `maxLength`, `pattern`, `format`, `minimum`, `maximum`,
 *   `minItems`, `maxItems`, `patternProperties`; числовые и строковые границы проверяет серверный Zod.
 * - Gemini 4 Implicit Caching (>= 4 096 токенов префикса) — рекурсивная сортировка ключей JSON
 *   обеспечивает 100% побайтовую идентичность между шагами `iteration 1 -> N`.
 * - `@cloudflare/codemode` (Apache-2.0 / MIT) — `crm_discover` + `crm_call` заменяют заливку
 *   60+ схем в шапку запроса.
 */

import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import type { AgentRuntimeMode, OpenAIToolDefinition } from "../../dentalTools/types.js";

/**
 * Ключевые слова JSON Schema, исключённые из Frozen Core для совместимости с провайдерами
 * (включая DeepSeek `strict: true` и компактность KV-префикса).
 */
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

export const FROZEN_CORE_ALL_NAMES = [
	"crm_discover",
	"crm_call",
	"patient_search",
	"get_patient_emr_and_odontogram",
	"update_tooth_status",
	"generate_clinical_protocol_entry",
	"get_schedule_overview",
	"search_clinic_services_and_prices",
	"navigate_crm_ui",
	"manage_task_plan",
	"read_skill",
	"mcp_gateway",
	"desktop_ops",
	"mobile_ops",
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
	const canonical: OpenAIToolDefinition = {
		function: {
			description,
			name,
			parameters: canonicalizeRecord(parameters),
		},
		type: "function",
	};
	return deepFreeze(canonical);
}

const FROZEN_TOOLS_BY_NAME: Readonly<Record<FrozenCoreToolName, OpenAIToolDefinition>> =
	Object.freeze({
		crm_discover: freezeToolDefinition(
			"crm_discover",
			"Что: поиск операций в 18 доменах CRM. Когда: нет прямого базового инструмента (касса, возврат, склад, ЗТЛ, документы, аналитика, настройки). Не когда: задача закрывается базовым поиском пациента, карты, зубов или расписания. Пример: {\"query\":\"возврат на карту\",\"domain\":\"cashbox\"}.",
			{
				type: "object",
				properties: {
					query: { type: "string", description: "Короткий запрос по действию" },
					domain: { type: "string", enum: [...DOMAIN_ENUM] },
					riskLevel: { type: "string", enum: ["read", "write", "hard_lock"] },
					limit: { type: "number", description: "Лимит (до 12)" },
				},
				required: ["query"],
				additionalProperties: false,
			},
		),
		crm_call: freezeToolDefinition(
			"crm_call",
			"Что: вызов операции CRM. Когда: контракт уже найден через crm_discover. Не когда: имя действия угадано без поиска или нужны права другой роли. Пример: {\"domain\":\"cashbox\",\"action\":\"list_shifts\",\"args\":{}}.",
			{
				type: "object",
				properties: {
					domain: { type: "string", enum: [...DOMAIN_ENUM] },
					action: { type: "string", description: "Имя операции домена" },
					args: { type: "object", description: "Параметры по argsHint" },
					confirmed: { type: "boolean", description: "Согласие врача на риск" },
					idempotencyKey: { type: "string", description: "Ключ против дубля" },
				},
				required: ["domain", "action", "args"],
				additionalProperties: false,
			},
		),
		patient_search: freezeToolDefinition(
			"patient_search",
			"Что: поиск пациента по ФИО, телефону или карте. Когда: нужно найти patientId до чтения или записи. Не когда: patientId уже открыт в контексте. Пример: {\"query\":\"Иванов\",\"limit\":5}.",
			{
				type: "object",
				properties: {
					query: { type: "string", description: "ФИО, телефон или номер" },
					limit: { type: "number" },
				},
				required: ["query"],
				additionalProperties: false,
			},
		),
		get_patient_emr_and_odontogram: freezeToolDefinition(
			"get_patient_emr_and_odontogram",
			"Что: чтение медкарты, формулы, аллергий, планов, долгов и снимков. Когда: перед клиническим советом, правкой зубов или счётом. Не когда: нужен только поиск списка однофамильцев. Пример: {\"patientId\":\"<id>\"}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					query: { type: "string", description: "ФИО или телефон" },
				},
				additionalProperties: false,
			},
		),
		update_tooth_status: freezeToolDefinition(
			"update_tooth_status",
			"Что: пакетная правка статусов зубов и поверхностей (FDI 11-48, молочные 51-85). Когда: врач продиктовал диагноз/статус зубов. Не когда: нужен только осмотр карты без изменений. Пример: {\"targetTeeth\":[36,37],\"state\":\"caries\",\"surfaces\":[\"O\",\"M\"]}.",
			{
				type: "object",
				properties: {
					patientId: { type: "string" },
					targetTeeth: {
						type: "array",
						items: { anyOf: [{ type: "number" }, { type: "string" }] },
					},
					notation: { type: "string", enum: ["fdi", "universal", "palmer"] },
					state: {
						type: "string",
						enum: [
							"healthy",
							"caries",
							"pulpitis",
							"periodontitis",
							"filling",
							"crown",
							"implant",
							"extracted",
							"missing",
							"root",
							"mobility",
						],
					},
					surfaces: {
						type: "array",
						items: { type: "string", enum: ["M", "O", "D", "V", "B", "L", "I"] },
					},
					notes: { type: "string" },
					confirmed: { type: "boolean" },
				},
				required: ["targetTeeth", "state"],
				additionalProperties: false,
			},
		),
		generate_clinical_protocol_entry: freezeToolDefinition(
			"generate_clinical_protocol_entry",
			"Что: черновик дневника приёма (жалобы, осмотр, МКБ-10, лечение). Когда: врач просит оформить запись визита. Не когда: нужно сохранить/подписать дневник в БД (через crm_discover emk). Пример: {\"toothNumber\":36,\"diagnosisMkb\":\"K02.1\"}.",
			{
				type: "object",
				properties: {
					toothNumber: { type: "number" },
					diagnosisMkb: { type: "string" },
					complaints: { type: "string" },
					anesthesiaTechnique: {
						type: "string",
						enum: ["infiltration", "conduction", "application", "intraligamentary"],
					},
					fillingMaterial: { type: "string" },
					useCofferdam: { type: "boolean" },
				},
				required: ["toothNumber", "diagnosisMkb"],
				additionalProperties: false,
			},
		),
		get_schedule_overview: freezeToolDefinition(
			"get_schedule_overview",
			"Что: обзор расписания на дату в поясе клиники. Когда: спросили про записи на сегодня/неделю. Не когда: нужно записать или перенести (crm_discover schedule). Пример: {\"date\":\"2026-12-25\",\"daysAhead\":1}.",
			{
				type: "object",
				properties: {
					date: { type: "string", description: "ГГГГ-ММ-ДД" },
					daysAhead: { type: "number" },
					doctorId: { type: "string" },
					patientId: { type: "string" },
					includeCancelled: { type: "boolean" },
				},
				additionalProperties: false,
			},
		),
		search_clinic_services_and_prices: freezeToolDefinition(
			"search_clinic_services_and_prices",
			"Что: поиск услуг и цен в прейскуранте (в копейках). Когда: нужен код или актуальная цена до сметы. Не когда: нужно изменить цену (settings_ops). Пример: {\"codeOrName\":\"удаление\",\"category\":\"surgery\"}.",
			{
				type: "object",
				properties: {
					codeOrName: { type: "string" },
					category: {
						type: "string",
						enum: ["therapy", "surgery", "orthopedics", "orthodontics", "hygiene", "all"],
					},
				},
				required: ["codeOrName"],
				additionalProperties: false,
			},
		),
		navigate_crm_ui: freezeToolDefinition(
			"navigate_crm_ui",
			"Что: переход по разделам и окнам CRM без перезагрузки. Когда: врач просит открыть карту, кассу, КЛКТ, расписание. Не когда: нужно изменить данные в БД. Пример: {\"targetView\":\"finance\",\"openSurface\":\"cashbox\"}.",
			{
				type: "object",
				properties: {
					targetView: {
						type: "string",
						enum: [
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
						],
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
						],
					},
					scheduleDate: { type: "string" },
					refreshQueries: { type: "array", items: { type: "string" } },
				},
				additionalProperties: false,
			},
		),
		manage_task_plan: freezeToolDefinition(
			"manage_task_plan",
			"Что: короткий план шагов. Когда: задача требует 3+ разнородных вызовов. Не когда: хватает 1–2 простых действий. Пример: {\"action\":\"create\",\"goal\":\"Подготовить визит\",\"items\":[{\"id\":\"1\",\"title\":\"Найти карту\"}]}.",
			{
				type: "object",
				properties: {
					action: { type: "string", enum: ["create", "update_status", "add_item", "get_plan"] },
					goal: { type: "string" },
					itemId: { type: "string" },
					status: { type: "string", enum: ["pending", "in_progress", "completed", "failed", "skipped"] },
					notes: { type: "string" },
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
			"Что: загрузка узкого руководства по слагу. Когда: нужен протокол снимков, эндо, хирургии, права или зарплаты. Не когда: ответ очевиден из вопроса. Пример: {\"slug\":\"radiology_vision\"}.",
			{
				type: "object",
				properties: {
					slug: { type: "string", description: "Слаг из списка навыков" },
				},
				required: ["slug"],
				additionalProperties: false,
			},
		),
		mcp_gateway: freezeToolDefinition(
			"mcp_gateway",
			"Что: шлюз к внешним инструментам и ресурсам. Когда: задача требует подключённого внешнего сервера. Не когда: действие есть в CRM. Пример: {\"action\":\"catalog\"}.",
			{
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: ["catalog", "search", "inspect", "call", "read_resource", "get_prompt"],
					},
					serverSlug: { type: "string" },
					toolName: { type: "string" },
					query: { type: "string" },
					uri: { type: "string" },
					promptName: { type: "string" },
					arguments: { type: "object" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		desktop_ops: freezeToolDefinition(
			"desktop_ops",
			"Что: операции ПК Windows (файлы, команды, просмотрщики, локальное оборудование). Когда: нужно найти DICOM на диске или запустить программу. Не когда: достаточно данных CRM. Пример: {\"action\":\"fs_search\",\"query\":\"*.dcm\"}.",
			{
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: [
							"fs_search",
							"fs_read",
							"fs_write",
							"fs_patch",
							"shell",
							"task",
							"schedule",
							"launch_app",
							"capture_screen",
							"clipboard",
							"local_mcp_list",
							"local_mcp_call",
						],
					},
					path: { type: "string" },
					query: { type: "string" },
					args: { type: "object" },
					confirmed: { type: "boolean" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
		mobile_ops: freezeToolDefinition(
			"mobile_ops",
			"Что: функции Android (камера фотопротокола, голос, очередь, биометрия). Когда: съёмка у кресла или проверка офлайн-очереди. Не когда: нужны файлы или программы Windows. Пример: {\"action\":\"capture_photo\",\"patientId\":\"<id>\"}.",
			{
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: ["capture_photo", "start_voice", "queue_status", "biometric_confirm"],
					},
					patientId: { type: "string" },
					args: { type: "object" },
				},
				required: ["action"],
				additionalProperties: false,
			},
		),
	});

const WEB_CORE_NAMES: readonly FrozenCoreToolName[] = [
	"crm_discover",
	"crm_call",
	"patient_search",
	"get_patient_emr_and_odontogram",
	"update_tooth_status",
	"generate_clinical_protocol_entry",
	"get_schedule_overview",
	"search_clinic_services_and_prices",
	"navigate_crm_ui",
	"manage_task_plan",
	"read_skill",
	"mcp_gateway",
];

const DESKTOP_CORE_NAMES: readonly FrozenCoreToolName[] = [
	...WEB_CORE_NAMES,
	"desktop_ops",
];

const ANDROID_CORE_NAMES: readonly FrozenCoreToolName[] = [
	...WEB_CORE_NAMES,
	"mobile_ops",
];

const FROZEN_LIST_BY_MODE: Readonly<Record<AgentRuntimeMode, readonly OpenAIToolDefinition[]>> =
	Object.freeze({
		web_browser: Object.freeze(WEB_CORE_NAMES.map((name) => FROZEN_TOOLS_BY_NAME[name])),
		desktop_native: Object.freeze(DESKTOP_CORE_NAMES.map((name) => FROZEN_TOOLS_BY_NAME[name])),
		android_capacitor: Object.freeze(ANDROID_CORE_NAMES.map((name) => FROZEN_TOOLS_BY_NAME[name])),
	});

/**
 * Возвращает неизменяемый список определений Frozen Core для заданного профиля среды:
 * web_browser = 12, desktop_native = 13, android_capacitor = 13.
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
): string[] {
	const violations: string[] = [];
	if (Array.isArray(value)) {
		value.forEach((item, index) => {
			violations.push(...findForbiddenStrictSchemaKeywords(item, `${currentPath}[${index}]`));
		});
		return violations;
	}
	if (isPlainRecord(value)) {
		for (const [key, nested] of Object.entries(value)) {
			if (FORBIDDEN_STRICT_SCHEMA_KEYWORDS.includes(key)) {
				violations.push(`${currentPath}.${key}`);
			}
			violations.push(...findForbiddenStrictSchemaKeywords(nested, `${currentPath}.${key}`));
		}
	}
	return violations;
}
