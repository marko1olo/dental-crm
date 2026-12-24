/**
 * crmCoreMetaTools.ts — Живые обработчики мета-инструментов Harness v2:
 * - `crm_discover`: Okapi BM25 поиск операций по 18 доменам CRM с RBAC и `solo_doctor` фильтрацией.
 * - `crm_call`: защищённый вызов найденной операции с проверкой RBAC, `TAINT_LOCK` и `HARD_LOCK`.
 * - `mcp_gateway`: единый компактный шлюз к MCP-серверам клиники (catalog/search/inspect/call/read_resource/get_prompt).
 * - `mobile_ops`: честный мост действий Capacitor для Android (`MOBILE_ONLY` вне Android).
 */

import { z } from "zod";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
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
	type AnyDentalToolEntry,
	type DentalToolContext,
	type DentalToolEntry,
} from "./types.js";

type MetaToolExecutor = (
	toolName: string,
	rawArgs: unknown,
	context: DentalToolContext,
) => Promise<unknown>;

type MetaToolEntryResolver = (toolName: string) => AnyDentalToolEntry | undefined;

let boundToolExecutor: MetaToolExecutor | null = null;
let boundToolEntryResolver: MetaToolEntryResolver | null = null;

/**
 * Регистрирует канонический `executeDentalTool` из `dentalTools/index.ts`,
 * исключая циклические импорты.
 */
export function setCrmMetaToolExecutor(fn: MetaToolExecutor): void {
	boundToolExecutor = fn;
}

/**
 * Регистрирует резолвер записей реестра (`getDentalToolEntry`) для проверки
 * допустимых ключей целевых `.strict()` Zod-схем перед пробросом аргументов.
 */
export function setCrmMetaToolEntryResolver(fn: MetaToolEntryResolver): void {
	boundToolEntryResolver = fn;
}

function unwrapZodSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
	let current: z.ZodTypeAny = schema;
	for (let depth = 0; depth < 12; depth += 1) {
		if (current instanceof z.ZodEffects) {
			current = current._def.schema;
			continue;
		}
		if (
			current instanceof z.ZodOptional ||
			current instanceof z.ZodNullable ||
			current instanceof z.ZodDefault ||
			current instanceof z.ZodReadonly ||
			current instanceof z.ZodCatch
		) {
			current = current._def.innerType;
			continue;
		}
		if (current instanceof z.ZodBranded) {
			current = current._def.type;
			continue;
		}
		if (current instanceof z.ZodPipeline) {
			current = current._def.in;
			continue;
		}
		break;
	}
	return current;
}

function extractLiteralActionValue(schema: z.ZodTypeAny): string | undefined {
	const unwrapped = unwrapZodSchema(schema);
	if (!(unwrapped instanceof z.ZodObject)) return undefined;
	const actionProp: unknown = Reflect.get(unwrapped.shape, "action");
	if (!(actionProp instanceof z.ZodType)) return undefined;
	const unwrappedProp = unwrapZodSchema(actionProp);
	if (unwrappedProp instanceof z.ZodLiteral && typeof unwrappedProp.value === "string") {
		return unwrappedProp.value;
	}
	return undefined;
}

/**
 * Рекурсивно проверяет, принимает ли целевая Zod-схема ключ `key`
 * (с учётом `.strict()`, `ZodEffects`, `ZodDiscriminatedUnion`, `ZodUnion` и ветки `action`).
 */
export function schemaAcceptsKey(
	schema: z.ZodTypeAny | undefined,
	key: string,
	targetAction?: string | undefined,
): boolean {
	if (!schema) return false;
	const unwrapped = unwrapZodSchema(schema);

	if (unwrapped instanceof z.ZodObject) {
		if (key in unwrapped.shape) return true;
		return unwrapped._def.unknownKeys === "passthrough";
	}

	if (unwrapped instanceof z.ZodDiscriminatedUnion) {
		if (targetAction !== undefined && unwrapped.discriminator === "action") {
			const branch = unwrapped.optionsMap.get(targetAction);
			if (branch) {
				return schemaAcceptsKey(branch, key, targetAction);
			}
			return false;
		}
		return unwrapped.options.some((opt: z.ZodTypeAny) =>
			schemaAcceptsKey(opt, key, targetAction),
		);
	}

	if (unwrapped instanceof z.ZodUnion) {
		const rawOpts: unknown = unwrapped.options;
		const options: z.ZodTypeAny[] = Array.isArray(rawOpts)
			? rawOpts.filter((opt): opt is z.ZodTypeAny => opt instanceof z.ZodType)
			: [];
		if (targetAction !== undefined) {
			const exactBranch = options.find((opt) => extractLiteralActionValue(opt) === targetAction);
			if (exactBranch) {
				return schemaAcceptsKey(exactBranch, key, targetAction);
			}
		}
		return options.some((opt) => schemaAcceptsKey(opt, key, targetAction));
	}

	if (unwrapped instanceof z.ZodIntersection) {
		return (
			schemaAcceptsKey(unwrapped._def.left, key, targetAction) ||
			schemaAcceptsKey(unwrapped._def.right, key, targetAction)
		);
	}

	return false;
}

/**
 * Извлекает список допустимых верхнеуровневых ключей целевой Zod-схемы (для `repair_hint`
 * при `.strict()` ошибке валидации, чтобы модель за 1 шаг исправляла аргументы).
 */
export function extractAllowedSchemaKeys(
	schema: z.ZodTypeAny | undefined,
	targetAction?: string | undefined,
): string[] {
	if (!schema) return [];
	const unwrapped = unwrapZodSchema(schema);
	if (unwrapped instanceof z.ZodObject) {
		return Object.keys(unwrapped.shape);
	}
	if (unwrapped instanceof z.ZodDiscriminatedUnion) {
		if (targetAction !== undefined && unwrapped.discriminator === "action") {
			const branch = unwrapped.optionsMap.get(targetAction);
			return branch ? extractAllowedSchemaKeys(branch, targetAction) : [];
		}
		const keys = new Set<string>();
		for (const opt of unwrapped.options) {
			for (const k of extractAllowedSchemaKeys(opt, targetAction)) keys.add(k);
		}
		return Array.from(keys);
	}
	if (unwrapped instanceof z.ZodUnion) {
		const rawOpts: unknown = unwrapped.options;
		const options: z.ZodTypeAny[] = Array.isArray(rawOpts)
			? rawOpts.filter((opt): opt is z.ZodTypeAny => opt instanceof z.ZodType)
			: [];
		if (targetAction !== undefined) {
			const exactBranch = options.find((opt) => extractLiteralActionValue(opt) === targetAction);
			if (exactBranch) {
				return extractAllowedSchemaKeys(exactBranch, targetAction);
			}
		}
		const keys = new Set<string>();
		for (const opt of options) {
			for (const k of extractAllowedSchemaKeys(opt, targetAction)) keys.add(k);
		}
		return Array.from(keys);
	}
	if (unwrapped instanceof z.ZodIntersection) {
		return Array.from(
			new Set([
				...extractAllowedSchemaKeys(unwrapped._def.left, targetAction),
				...extractAllowedSchemaKeys(unwrapped._def.right, targetAction),
			]),
		);
	}
	return [];
}

function extractInvalidFieldsFromIssues(rawIssues: unknown): string[] {
	if (!Array.isArray(rawIssues)) return [];
	const fields = new Set<string>();
	for (const issue of rawIssues) {
		if (!isPlainRecord(issue)) continue;
		if (issue.code === "unrecognized_keys" && Array.isArray(issue.keys)) {
			for (const k of issue.keys) {
				if (typeof k === "string" && k.trim()) fields.add(k.trim());
			}
			continue;
		}
		if (Array.isArray(issue.path) && issue.path.length > 0) {
			const joined = issue.path
				.filter((seg): seg is string | number => typeof seg === "string" || typeof seg === "number")
				.join(".");
			if (joined) fields.add(joined);
		}
	}
	return Array.from(fields);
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
		const validActionsSample = CRM_DOMAIN_ACTIONS.filter((entry) => entry.domain === args.domain)
			.slice(0, 8)
			.map((entry) => `${entry.action} (${entry.argsHint})`);
		return {
			...buildNotFoundOutcome(
				`Операция «${args.domain}.${args.action}» не найдена в каталоге CRM. Выберите допустимое действие из validActionsSample или вызовите crm_discover.`,
			),
			ok: false,
			errorCode: "INVALID_DOMAIN_ACTION",
			invalidFields: ["action"],
			hint: `Проверьте имя action для домена «${args.domain}» или выполните crm_discover.`,
			validActionsSample,
		};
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

	if (spec.manualOnly || !spec.existingToolRef) {
		return {
			success: false,
			code: spec.manualOnly ? "MANUAL_ONLY" : "NOT_MAPPED_IN_AGENT",
			manualOnly: Boolean(spec.manualOnly),
			domain: spec.domain,
			action: spec.action,
			routePrefixes: spec.routePrefixes,
			message: spec.manualOnly
				? `Операция «${spec.summaryRu}» требует ручного выполнения врачом или аппаратной подписи в разделе «${domainMeta.titleRu}».`
				: `Операцию «${spec.summaryRu}» нужно выполнить вручную в разделе «${domainMeta.titleRu}» программы.`,
			recoverable: true,
		};
	}

	const isTainted =
		context.untrustedDataTainted === true ||
		isSessionUntrustedTainted(context.copilotSessionId);
	if (isTainted && spec.taintLocked && args.confirmed !== true) {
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

	if (!boundToolExecutor) {
		return buildConflictOutcome("Диспетчер инструментов CRM ещё не инициализирован.");
	}

	const dotIdx = spec.existingToolRef.indexOf(".");
	const targetTool = dotIdx > 0 ? spec.existingToolRef.slice(0, dotIdx) : spec.existingToolRef;
	const targetAction = dotIdx > 0 ? spec.existingToolRef.slice(dotIdx + 1) : undefined;
	const targetEntry = boundToolEntryResolver?.(targetTool);
	const effectiveAction =
		targetAction ??
		(typeof args.args.action === "string" ? args.args.action : undefined);

	const forwardedArgs: Record<string, unknown> = {
		...args.args,
		...(targetAction !== undefined ? { action: targetAction } : {}),
	};

	if (schemaAcceptsKey(targetEntry?.schema, "confirmed", effectiveAction)) {
		if (args.confirmed !== undefined) {
			forwardedArgs.confirmed = args.confirmed;
		}
	} else {
		delete forwardedArgs.confirmed;
	}

	if (schemaAcceptsKey(targetEntry?.schema, "idempotencyKey", effectiveAction)) {
		if (args.idempotencyKey) {
			forwardedArgs.idempotencyKey = args.idempotencyKey;
		}
	} else {
		delete forwardedArgs.idempotencyKey;
	}

	const rawOutcome = await boundToolExecutor(targetTool, forwardedArgs, context);
	if (isPlainRecord(rawOutcome)) {
		const rec = rawOutcome;
		const isFailed =
			rec.success === false ||
			rec.ok === false ||
			rec.status === "failed" ||
			typeof rec.error === "string";
		const isPendingConfirm = rec.status === "confirmation_required";
		if (isFailed && !isPendingConfirm) {
			const errorCode =
				typeof rec.errorCode === "string"
					? rec.errorCode
					: typeof rec.code === "string"
						? rec.code
						: "TOOL_EXECUTION_FAILED";
			const parsedInvalidFields = extractInvalidFieldsFromIssues(rec.validationIssues);
			const existingInvalidFields = Array.isArray(rec.invalidFields)
				? rec.invalidFields.filter((f): f is string => typeof f === "string")
				: [];
			const invalidFields = Array.from(new Set([...existingInvalidFields, ...parsedInvalidFields]));
			const allowedKeys =
				errorCode === "VALIDATION_FAILED"
					? extractAllowedSchemaKeys(targetEntry?.schema, effectiveAction).filter(
							(k) => !(targetAction !== undefined && k === "action"),
						)
					: [];
			const repairHint =
				typeof rec.repair_hint === "string" && rec.repair_hint.trim()
					? rec.repair_hint.trim()
					: allowedKeys.length > 0
						? `Проверьте параметры ${spec.domain}.${spec.action}. Допустимые ключи: ${allowedKeys.join(", ")}. Подсказка: ${spec.argsHint}`
						: `Ожидаемые параметры для ${spec.domain}.${spec.action}: ${spec.argsHint}`;
			const hint =
				typeof rec.hint === "string" && rec.hint.trim()
					? rec.hint.trim()
					: repairHint;
			return {
				...rec,
				ok: false,
				errorCode,
				hint,
				repair_hint: repairHint,
				invalidFields,
				...(allowedKeys.length > 0 ? { allowedKeys } : {}),
				argsHint: spec.argsHint,
			};
		}
		if (!isPendingConfirm) {
			const summaryRu =
				typeof rec.summaryRu === "string" && rec.summaryRu.trim()
					? rec.summaryRu.trim()
					: typeof rec.message === "string" && rec.message.trim()
						? rec.message.trim()
						: spec.summaryRu;
			return {
				...rec,
				ok: true,
				summaryRu,
				...(spec.riskLevel !== "read" ? { uiSyncHint: spec.domain } : {}),
			};
		}
	}
	return rawOutcome;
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
		action: z.enum([
			"catalog",
			"search",
			"inspect",
			"call",
			"list_resources",
			"read_resource",
			"get_prompt",
			"register",
			"discover_and_test",
		]),
		serverSlug: z.string().trim().optional(),
		toolName: z.string().trim().optional(),
		query: z.string().trim().optional(),
		uri: z.string().trim().optional(),
		promptName: z.string().trim().optional(),
		arguments: z.record(z.unknown()).optional(),
		serverConfig: z.record(z.unknown()).optional(),
	})
	.strict();

export type McpGatewayInput = z.infer<typeof mcpGatewaySchema>;

const MCP_GATEWAY_HARD_LOCK_ACTIONS: ReadonlySet<string> = new Set([
	"call",
	"register",
	"discover_and_test",
]);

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
		case "list_resources":
			return boundToolExecutor(
				"list_mcp_resources",
				{ serverSlug: args.serverSlug ?? "" },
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
		case "register":
			return boundToolExecutor(
				"register_or_test_mcp_server",
				{
					action: "register",
					slug: args.serverSlug ?? "",
					...(args.serverConfig ? { serverConfig: args.serverConfig } : {}),
				},
				context,
			);
		case "discover_and_test":
			return boundToolExecutor(
				"register_or_test_mcp_server",
				{
					action: "discover_and_test",
					slug: args.serverSlug ?? "",
				},
				context,
			);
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
		const act = Reflect.get(raw, "action");
		return typeof act === "string" ? MCP_GATEWAY_HARD_LOCK_ACTIONS.has(act) : true;
	},
	isHardLockedForArgs: (raw) => {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
		const act = Reflect.get(raw, "action");
		return typeof act === "string" && MCP_GATEWAY_HARD_LOCK_ACTIONS.has(act);
	},
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"mcp_gateway",
		"Шлюз к внешним серверам инструментов (catalog/search/inspect/call/list_resources/read_resource/get_prompt/register/discover_and_test).",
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
