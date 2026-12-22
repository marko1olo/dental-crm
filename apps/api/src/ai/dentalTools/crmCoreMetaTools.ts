/**
 * crmCoreMetaTools.ts — Живые обработчики мета-инструментов Harness v2:
 * - `crm_discover`: Okapi BM25 поиск операций по 18 доменам CRM с RBAC и `solo_doctor` фильтрацией.
 * - `crm_call`: защищённый вызов найденной операции с проверкой RBAC, `TAINT_LOCK` и `HARD_LOCK`.
 * - `mcp_gateway`: единый компактный шлюз к MCP-серверам клиники (catalog/search/inspect/call/read_resource/get_prompt).
 * - `mobile_ops`: честный мост действий Capacitor для Android (`MOBILE_ONLY` вне Android).
 */

import { z } from "zod";
import { ROLE_PERMISSIONS, type Permission } from "../../security/permissions.js";
import {
	isSessionUntrustedTainted,
} from "../c1c4/untrustedDataGuard.js";
import {
	CRM_DOMAIN_ACTIONS,
	CRM_DOMAIN_IDS,
	CRM_DOMAIN_META_BY_ID,
	discoverCrmActions,
	formatDiscoveryResultForToolMessage,
	type DomainActionSpec,
} from "../harness/discovery/index.js";
import {
	buildConflictOutcome,
	buildForbiddenOutcome,
	buildNotFoundOutcome,
	buildSoloHiddenOutcome,
	checkExecutivePnlPermission,
	checkToolPermission,
	effectiveUserRole,
	isSoloDoctorMode,
} from "./databaseModules/domainToolGuards.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "./types.js";

type MetaToolExecutor = (
	toolName: string,
	rawArgs: unknown,
	context: DentalToolContext,
) => Promise<unknown>;

let boundToolExecutor: MetaToolExecutor | null = null;

/**
 * Регистрирует канонический `executeDentalTool` из `dentalTools/index.ts`,
 * исключая циклические импорты.
 */
export function setCrmMetaToolExecutor(fn: MetaToolExecutor): void {
	boundToolExecutor = fn;
}

const DOMAIN_SPEC_BY_KEY: ReadonlyMap<string, DomainActionSpec> = new Map(
	CRM_DOMAIN_ACTIONS.map((spec) => [`${spec.domain}.${spec.action}`, spec]),
);

const SOLO_DOCTOR_OPERATIONAL_PERMS: readonly Permission[] = [
	"patients.read",
	"patients.write",
	"clinical.read",
	"clinical.write",
	"schedule.read",
	"schedule.write",
	"finance.read",
	"finance.write",
	"inventory.read",
	"inventory.write",
	"communications.read",
	"communications.write",
	"analytics.read",
	"analytics.pnl",
	"settings.read",
	"settings.write",
	"agent.read",
	"agent.write",
];

function resolveGrantedPermissions(context: DentalToolContext): readonly Permission[] | undefined {
	const role = effectiveUserRole(context);
	if (!role) return undefined;
	if (role === "doctor" && isSoloDoctorMode(context)) {
		const base = ROLE_PERMISSIONS[role] ?? [];
		return Array.from(new Set<Permission>([...base, ...SOLO_DOCTOR_OPERATIONAL_PERMS]));
	}
	return ROLE_PERMISSIONS[role];
}

export const crmDiscoverSchema = z
	.object({
		query: z.string().trim().max(240).default("").describe("Короткий запрос по действию"),
		domain: z.enum(CRM_DOMAIN_IDS).optional().describe("Опциональный фильтр домена CRM"),
		riskLevel: z.enum(["read", "write", "hard_lock"]).optional().describe("Фильтр уровня риска"),
		limit: z.number().int().min(1).max(12).default(6).describe("Максимум найденных действий (до 12)"),
	})
	.strict();

export type CrmDiscoverInput = z.infer<typeof crmDiscoverSchema>;

export async function handleCrmDiscover(args: CrmDiscoverInput, context: DentalToolContext) {
	const soloDoctor = isSoloDoctorMode(context);
	const grantedPermissions = resolveGrantedPermissions(context);
	const hits = discoverCrmActions({
		query: args.query,
		domain: args.domain,
		riskLevel: args.riskLevel,
		soloDoctor,
		grantedPermissions,
		limit: args.limit,
	});
	return {
		success: true,
		count: hits.length,
		actions: hits.map((h) => ({
			domain: h.spec.domain,
			action: h.spec.action,
			summaryRu: h.spec.summaryRu,
			riskLevel: h.spec.riskLevel,
			taintLocked: h.spec.taintLocked,
			argsHint: h.spec.argsHint,
			existingToolRef: h.spec.existingToolRef ?? null,
			score: h.score,
		})),
		message: formatDiscoveryResultForToolMessage(hits),
	};
}

export const crmDiscoverTool: DentalToolEntry<typeof crmDiscoverSchema> = {
	name: "crm_discover",
	description: "Поиск операций в 18 доменах CRM с учётом прав роли и режима соло-врача.",
	titleRu: "Поиск операций CRM",
	schema: crmDiscoverSchema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"crm_discover",
		"Поиск операций по 18 доменам CRM (касса, возвраты, склад, ЗТЛ, документы, аналитика, настройки).",
		crmDiscoverSchema,
	),
	handler: handleCrmDiscover,
};

export const crmCallSchema = z
	.object({
		domain: z.enum(CRM_DOMAIN_IDS).describe("Домен CRM из результата crm_discover"),
		action: z.string().trim().min(1).max(80).describe("Имя операции домена"),
		args: z.record(z.unknown()).default({}).describe("Параметры операции по argsHint"),
		confirmed: z.boolean().optional().describe("Явное согласие врача на рискованную операцию"),
		idempotencyKey: z.string().trim().min(8).max(120).optional().describe("Ключ защиты от дублирования"),
	})
	.strict();

export type CrmCallInput = z.infer<typeof crmCallSchema>;

export async function handleCrmCall(args: CrmCallInput, context: DentalToolContext) {
	const spec = DOMAIN_SPEC_BY_KEY.get(`${args.domain}.${args.action}`);
	if (!spec) {
		return buildNotFoundOutcome(
			`Операция «${args.domain}.${args.action}» не найдена в каталоге CRM. Сначала выполните crm_discover.`,
		);
	}

	const domainMeta = CRM_DOMAIN_META_BY_ID[spec.domain];
	if (isSoloDoctorMode(context) && (!domainMeta.soloDoctorVisible || !spec.soloDoctorVisible)) {
		return buildSoloHiddenOutcome(domainMeta.titleRu);
	}

	if (spec.permission === "analytics.pnl") {
		const pnlDenied = checkExecutivePnlPermission(context);
		if (pnlDenied) return pnlDenied;
	} else if (spec.permission !== null) {
		const permDenied = checkToolPermission(context, spec.permission, {
			allowSoloDoctorOverride: isSoloDoctorMode(context),
		});
		if (permDenied) return permDenied;
	}

	const isTainted =
		context.untrustedDataTainted === true ||
		isSessionUntrustedTainted(context.copilotSessionId);
	if (isTainted && spec.taintLocked) {
		return {
			success: false,
			code: "TAINT_LOCKED",
			status: "confirmation_required",
			confirmationRequired: true,
			message: `Операция «${spec.domain}.${spec.action}» требует ручного подтверждения врача после чтения внешних данных.`,
			recoverable: true,
		};
	}

	if (spec.riskLevel === "hard_lock" && args.confirmed !== true) {
		return {
			success: false,
			code: "CONFIRMATION_REQUIRED",
			status: "confirmation_required",
			confirmationRequired: true,
			message: `Действие «${spec.summaryRu}» требует явного подтверждения врача.`,
			recoverable: true,
		};
	}

	if (!spec.existingToolRef) {
		return {
			success: false,
			code: "NOT_MAPPED_IN_AGENT",
			domain: spec.domain,
			action: spec.action,
			routePrefixes: spec.routePrefixes,
			message: `Операция «${spec.domain}.${spec.action}» пока выполняется через интерфейс CRM (маршрут: ${spec.routePrefixes[0] ?? ""}).`,
			recoverable: true,
		};
	}

	if (!boundToolExecutor) {
		return buildConflictOutcome("Диспетчер инструментов CRM ещё не инициализирован.");
	}

	const dotIdx = spec.existingToolRef.indexOf(".");
	if (dotIdx > 0) {
		const targetTool = spec.existingToolRef.slice(0, dotIdx);
		const targetAction = spec.existingToolRef.slice(dotIdx + 1);
		const forwardedArgs: Record<string, unknown> = {
			...args.args,
			action: targetAction,
			...(args.confirmed !== undefined ? { confirmed: args.confirmed } : {}),
			...(args.idempotencyKey ? { idempotencyKey: args.idempotencyKey } : {}),
		};
		return boundToolExecutor(targetTool, forwardedArgs, context);
	}

	const forwardedArgs: Record<string, unknown> = {
		...args.args,
		...(args.confirmed !== undefined ? { confirmed: args.confirmed } : {}),
		...(args.idempotencyKey ? { idempotencyKey: args.idempotencyKey } : {}),
	};
	return boundToolExecutor(spec.existingToolRef, forwardedArgs, context);
}

export const crmCallTool: DentalToolEntry<typeof crmCallSchema> = {
	name: "crm_call",
	description: "Выполнение найденной через crm_discover операции CRM с проверкой прав и подтверждений.",
	titleRu: "Выполнение операции CRM",
	schema: crmCallSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return true;
		const domain = Reflect.get(raw, "domain");
		const action = Reflect.get(raw, "action");
		if (typeof domain !== "string" || typeof action !== "string") return true;
		const spec = DOMAIN_SPEC_BY_KEY.get(`${domain}.${action}`);
		return spec ? spec.riskLevel !== "read" : true;
	},
	isHardLockedForArgs: (raw) => {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
		const domain = Reflect.get(raw, "domain");
		const action = Reflect.get(raw, "action");
		if (typeof domain !== "string" || typeof action !== "string") return false;
		const spec = DOMAIN_SPEC_BY_KEY.get(`${domain}.${action}`);
		if (!spec) return false;
		if (spec.riskLevel === "hard_lock") return true;
		const nestedArgs = Reflect.get(raw, "args");
		if (nestedArgs && typeof nestedArgs === "object" && !Array.isArray(nestedArgs)) {
			if (
				domain === "patients" &&
				action === "update" &&
				Reflect.get(nestedArgs, "status") === "archived"
			) {
				return true;
			}
			if (domain === "odontogram" && action === "update_tooth_status") {
				const st = Reflect.get(nestedArgs, "state");
				if (typeof st === "string" && ["extracted", "missing", "extraction", "removed"].includes(st.trim().toLowerCase())) {
					return true;
				}
			}
		}
		return false;
	},
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"crm_call",
		"Вызов операции CRM по паре domain/action, найденной через crm_discover.",
		crmCallSchema,
	),
	handler: handleCrmCall,
};

export const mcpGatewaySchema = z
	.object({
		action: z.enum(["catalog", "search", "inspect", "call", "read_resource", "get_prompt"]),
		serverSlug: z.string().trim().optional(),
		toolName: z.string().trim().optional(),
		query: z.string().trim().optional(),
		uri: z.string().trim().optional(),
		promptName: z.string().trim().optional(),
		arguments: z.record(z.unknown()).optional(),
	})
	.strict();

export type McpGatewayInput = z.infer<typeof mcpGatewaySchema>;

export async function handleMcpGateway(args: McpGatewayInput, context: DentalToolContext) {
	if (!boundToolExecutor) {
		return buildConflictOutcome("Шлюз внешних инструментов не инициализирован.");
	}
	switch (args.action) {
		case "catalog":
			return boundToolExecutor("catalog_mcp_entries", {}, context);
		case "search":
			return boundToolExecutor("search_mcp_tools", { query: args.query ?? "" }, context);
		case "inspect":
			return boundToolExecutor(
				"inspect_mcp_tool",
				{ serverSlug: args.serverSlug ?? "", toolName: args.toolName ?? "" },
				context,
			);
		case "call":
			return boundToolExecutor(
				"call_mcp_tool",
				{
					serverSlug: args.serverSlug ?? "",
					toolName: args.toolName ?? "",
					arguments: args.arguments ?? {},
				},
				context,
			);
		case "read_resource":
			return boundToolExecutor(
				"read_mcp_resource",
				{ serverSlug: args.serverSlug ?? "", uri: args.uri ?? "" },
				context,
			);
		case "get_prompt": {
			const stringArgs: Record<string, string> = {};
			if (args.arguments) {
				for (const [k, v] of Object.entries(args.arguments)) {
					stringArgs[k] = typeof v === "string" ? v : JSON.stringify(v);
				}
			}
			return boundToolExecutor(
				"get_mcp_prompt",
				{
					serverSlug: args.serverSlug ?? "",
					promptName: args.promptName ?? "",
					...(Object.keys(stringArgs).length > 0 ? { arguments: stringArgs } : {}),
				},
				context,
			);
		}
	}
}

export const mcpGatewayTool: DentalToolEntry<typeof mcpGatewaySchema> = {
	name: "mcp_gateway",
	description: "Компактный шлюз к подключённым внешним серверам инструментов и ресурсов клиники.",
	titleRu: "Внешние подключения и ресурсы",
	schema: mcpGatewaySchema,
	destructive: true,
	isDestructiveForArgs: (raw) => {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return true;
		return Reflect.get(raw, "action") === "call";
	},
	isHardLockedForArgs: (raw) => {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
		return Reflect.get(raw, "action") === "call";
	},
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"mcp_gateway",
		"Шлюз к внешним серверам инструментов (catalog/search/inspect/call/read_resource/get_prompt).",
		mcpGatewaySchema,
	),
	handler: handleMcpGateway,
};

export const mobileOpsSchema = z
	.object({
		action: z.enum(["capture_photo", "start_voice", "queue_status", "biometric_confirm"]),
		patientId: z.string().trim().optional(),
		args: z.record(z.unknown()).optional(),
	})
	.strict();

export type MobileOpsInput = z.infer<typeof mobileOpsSchema>;

export async function handleMobileOps(args: MobileOpsInput, context: DentalToolContext) {
	if (context.runtimeMode !== "android_capacitor") {
		return {
			success: false,
			code: "MOBILE_ONLY",
			error: "Действия камеры, биометрии и локальной очереди доступны только в мобильном приложении Android.",
			message: "Эта функция работает на телефоне или планшете Android. В браузере снимок загружается вручную через раздел «Снимки».",
			availableInWeb: false,
			availableInAndroid: true,
			recoverable: true,
		};
	}

	const labelsRu: Readonly<Record<MobileOpsInput["action"], string>> = {
		capture_photo: "Открытие камеры для фотопротокола",
		start_voice: "Запуск голосовой диктовки",
		queue_status: "Проверка локальной очереди синхронизации",
		biometric_confirm: "Запрос биометрического подтверждения",
	};

	return {
		success: true,
		uiAction: "mobile_ops",
		clientAction: args.action,
		...(args.patientId || context.patientId ? { patientId: args.patientId ?? context.patientId } : {}),
		...(args.args ? { args: args.args } : {}),
		message: `${labelsRu[args.action]} передано мобильному приложению.`,
	};
}

export const mobileOpsTool: DentalToolEntry<typeof mobileOpsSchema> = {
	name: "mobile_ops",
	description: "Операции мобильного приложения Android (камера фотопротокола, голос, очередь, биометрия).",
	titleRu: "Мобильные функции Android",
	schema: mobileOpsSchema,
	destructive: false,
	supportedModes: ["android_capacitor", "web_browser", "desktop_native"],
	definition: createOpenAIToolDefinition(
		"mobile_ops",
		"Функции мобильного приложения Android: камера, голос, очередь синхронизации, биометрия.",
		mobileOpsSchema,
	),
	handler: handleMobileOps,
};

export const crmCoreMetaToolsRegistry: readonly DentalToolEntry[] = [
	crmDiscoverTool,
	crmCallTool,
	mcpGatewayTool,
	mobileOpsTool,
];
