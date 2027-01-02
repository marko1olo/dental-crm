/**
 * crmCoreMetaTools.ts — Живые обработчики мета-инструментов Harness v2:
 * - `crm_discover`: Okapi BM25 поиск операций по доменам CRM с RBAC и `solo_doctor` фильтрацией.
 * - `crm_call`: защищённый вызов найденной операции с проверкой RBAC, `TAINT_LOCK` и `HARD_LOCK`.
 * - `mcp_gateway`: единый компактный шлюз к MCP-серверам клиники (catalog/search/inspect/call/read_resource/get_prompt).
 * - `mobile_ops`: честный мост действий Capacitor для Android (`MOBILE_ONLY` вне Android).
 */

import { z } from "zod";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	fetchRoleMatrixOverrides,
	PERMISSIONS,
	ROLE_PERMISSIONS,
	roleHasPermissionWithOverrides,
	type Permission,
} from "../../security/permissions.js";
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
	checkCashboxStaffAllowed,
	checkExecutivePnlPermissionWithOverrides,
	checkToolPermissionWithOverrides,
	effectiveUserRole,
	isSoloDoctorMode,
	resolveExecutivePnlWithOverrides,
} from "./databaseModules/domainToolGuards.js";
import { isApplyVisitBundleHardLocked } from "./databaseModules/agentExcellenceTools.js";
import { isUpdateToothStatusHardLocked } from "./databaseModules/updateToothStatusTool.js";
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

const crmMetaLogger = createApiLogger("crmCoreMetaTools");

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

async function resolveGrantedPermissions(context: DentalToolContext): Promise<readonly Permission[] | undefined> {
	const role = effectiveUserRole(context);
	if (!role) return undefined;
	if (role === "owner") {
		return PERMISSIONS;
	}
	if (role === "doctor" && isSoloDoctorMode(context)) {
		const base = ROLE_PERMISSIONS[role] ?? [];
		return Array.from(new Set<Permission>([...base, ...SOLO_DOCTOR_OPERATIONAL_PERMS]));
	}
	const overrides = await fetchRoleMatrixOverrides(context.organizationId);
	return PERMISSIONS.filter((perm) =>
		perm === "analytics.pnl"
			? resolveExecutivePnlWithOverrides(role, overrides)
			: roleHasPermissionWithOverrides(role, perm, overrides, context.clinicalContext),
	);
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
	const grantedPermissions = await resolveGrantedPermissions(context);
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
	description: "Поиск операций по доменам CRM с учётом прав роли и режима соло-врача.",
	titleRu: "Поиск операций CRM",
	schema: crmDiscoverSchema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"crm_discover",
		"Поиск операций по доменам CRM (касса, возвраты, склад, ЗТЛ, документы, аналитика, настройки).",
		crmDiscoverSchema,
	),
	handler: handleCrmDiscover,
};

/**
 * Единая проверка HARD_LOCK для `crm_call` (включая вложенные параметры `set_surfaces_batch`,
 * массивы `items`/`targets`/`updates`/`teeth`, `apply_visit_bundle`, `patients.update(archived)`,
 * `schedule.reschedule(cancelled)` и проверку целевого `existingToolRef`).
 */
export function isHardLockedCrmCallArgs(raw: unknown): boolean {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
	const domain = Reflect.get(raw, "domain");
	const action = Reflect.get(raw, "action");
	if (typeof domain !== "string" || typeof action !== "string") return false;
	const normDomain = domain.trim().toLowerCase();
	const normAction = action.trim().toLowerCase();
	const spec = DOMAIN_SPEC_BY_KEY.get(`${normDomain}.${normAction}`);
	if (!spec) return false;
	if (spec.riskLevel === "hard_lock") return true;

	const nestedRaw = Reflect.get(raw, "args");
	const nestedArgs = isPlainRecord(nestedRaw) ? nestedRaw : undefined;
	if (nestedArgs) {
		if (
			normDomain === "patients" &&
			normAction === "update" &&
			typeof Reflect.get(nestedArgs, "status") === "string"
		) {
			const normStatus = String(Reflect.get(nestedArgs, "status")).trim().toLowerCase();
			if (normStatus === "archived" || normStatus === "deceased") {
				return true;
			}
		}
		if (
			normDomain === "odontogram" &&
			(normAction === "set_surfaces_batch" || normAction === "update_tooth_status")
		) {
			if (isUpdateToothStatusHardLocked(nestedArgs)) {
				return true;
			}
		}
		if (normDomain === "emk" && normAction === "apply_visit_bundle") {
			if (isApplyVisitBundleHardLocked(nestedArgs)) {
				return true;
			}
		}
		if (
			normDomain === "schedule" &&
			normAction === "reschedule" &&
			typeof Reflect.get(nestedArgs, "status") === "string" &&
			String(Reflect.get(nestedArgs, "status")).trim().toLowerCase() === "cancelled"
		) {
			return true;
		}
	}

	if (spec.existingToolRef) {
		const dotIdx = spec.existingToolRef.indexOf(".");
		const targetTool = dotIdx > 0 ? spec.existingToolRef.slice(0, dotIdx) : spec.existingToolRef;
		const targetAction = dotIdx > 0 ? spec.existingToolRef.slice(dotIdx + 1) : undefined;
		const targetEntry = boundToolEntryResolver?.(targetTool);
		if (targetEntry?.isHardLockedForArgs) {
			const forwardedTargetArgs: Record<string, unknown> = {
				...(nestedArgs ?? {}),
				...(targetAction !== undefined ? { action: targetAction } : {}),
			};
			if (targetEntry.isHardLockedForArgs(forwardedTargetArgs)) {
				return true;
			}
		}
	}

	return false;
}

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

	if (spec.domain === "cashbox") {
		const cashboxDenied = checkCashboxStaffAllowed(context, spec.summaryRu);
		if (cashboxDenied) return cashboxDenied;
	}

	if (spec.permission === "analytics.pnl") {
		const pnlDenied = await checkExecutivePnlPermissionWithOverrides(context);
		if (pnlDenied) return pnlDenied;
	} else if (spec.permission !== null) {
		const permDenied = await checkToolPermissionWithOverrides(context, spec.permission, {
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

	if (
		isHardLockedCrmCallArgs({
			domain: args.domain,
			action: args.action,
			args: args.args,
		}) &&
		args.confirmed !== true
	) {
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
	isHardLockedForArgs: isHardLockedCrmCallArgs,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"crm_call",
		"Вызов операции CRM по паре domain/action, найденной через crm_discover.",
		crmCallSchema,
	),
	handler: handleCrmCall,
};

export const MAX_CRM_CALL_BATCH_ITEMS = 6;
export const MAX_CRM_CALL_BATCH_CONCURRENCY = 2;
export const MAX_CRM_CALL_BATCH_RESPONSE_BYTES = 12_000;

const crmCallBatchItemSchema = z
	.object({
		domain: z.enum(CRM_DOMAIN_IDS).describe("Домен CRM из каталога"),
		action: z.string().trim().min(1).max(80).describe("Read-only операция домена"),
		args: z.record(z.unknown()).default({}).describe("Параметры read-only операции"),
	})
	.strict();

export const crmCallBatchSchema = z
	.object({
		calls: z
			.array(crmCallBatchItemSchema)
			.min(1, "Передайте хотя бы один запрос")
			.max(MAX_CRM_CALL_BATCH_ITEMS, `Не более ${MAX_CRM_CALL_BATCH_ITEMS} запросов в одном пакете`),
	})
	.strict();

export type CrmCallBatchInput = z.infer<typeof crmCallBatchSchema>;

/**
 * Пакетное чтение независимых read-only доменов CRM за 1 ReAct-шаг (`08S_LLM §8.4`).
 * - Строгий лимит `MAX_CRM_CALL_BATCH_ITEMS = 6` и ограниченная конкурентность
 *   `MAX_CRM_CALL_BATCH_CONCURRENCY = 2` (защита `pg.Pool max: 5` на LOW_SPEC).
 * - Полный запрет мутаций (`spec.riskLevel !== "read"` → `BATCH_MUTATION_FORBIDDEN`).
 * - Полный RBAC и `solo_doctor` контроль на КАЖДЫЙ элемент независимо.
 * - Порядок ответов строго совпадает с порядком входного массива `calls`.
 */
export async function handleCrmCallBatch(args: CrmCallBatchInput, context: DentalToolContext) {
	const runBatchItem = async (item: CrmCallBatchInput["calls"][number], index: number) => {
		const spec = DOMAIN_SPEC_BY_KEY.get(`${item.domain}.${item.action}`);
		if (!spec) {
			return {
				index,
				domain: item.domain,
				action: item.action,
				ok: false,
				code: "INVALID_DOMAIN_ACTION",
				error: `Операция «${item.domain}.${item.action}» не найдена в каталоге CRM.`,
			};
		}
		if (spec.riskLevel !== "read") {
			return {
				index,
				domain: item.domain,
				action: item.action,
				ok: false,
				code: "BATCH_MUTATION_FORBIDDEN",
				statusCode: 403,
				error: `В пакетном чтении запрещена изменяющая операция «${item.domain}.${item.action}» (${spec.riskLevel}). Вызывайте её отдельно.`,
			};
		}
		try {
			// Delegate RBAC, solo_doctor, cashbox, and tool execution once to handleCrmCall (avoids double DB override fetch).
			const outcome = await handleCrmCall(
				{
					domain: item.domain,
					action: item.action,
					args: item.args,
				},
				context,
			);
			const rec = isPlainRecord(outcome) ? outcome : undefined;
			const failed =
				rec?.success === false ||
				rec?.ok === false ||
				rec?.status === "failed" ||
				typeof rec?.error === "string";
			if (failed && rec) {
				const errCode =
					typeof rec.code === "string"
						? rec.code
						: typeof rec.errorCode === "string"
							? rec.errorCode
							: undefined;
				const errMsg = typeof rec.error === "string" ? rec.error : undefined;
				return {
					index,
					domain: item.domain,
					action: item.action,
					ok: false,
					...(errCode !== undefined ? { code: errCode } : {}),
					...(errMsg !== undefined ? { error: errMsg } : {}),
					result: outcome,
				};
			}
			return {
				index,
				domain: item.domain,
				action: item.action,
				ok: !failed,
				result: outcome,
			};
		} catch (err: unknown) {
			crmMetaLogger.warn(
				{
					err: safeLogError(err),
					domain: item.domain,
					action: item.action,
					orgId: context.organizationId,
				},
				"[crmCoreMetaTools] Batch CRM read item failed",
			);
			return {
				index,
				domain: item.domain,
				action: item.action,
				ok: false,
				code: "TOOL_EXECUTION_FAILED",
				error: "Не удалось выполнить запрос раздела CRM. Повторите попытку.",
			};
		}
	};

	type BatchItemResult = Awaited<ReturnType<typeof runBatchItem>>;
	const orderedResults: Array<BatchItemResult | undefined> = new Array(args.calls.length);
	let nextIndex = 0;
	const workerCount = Math.min(MAX_CRM_CALL_BATCH_CONCURRENCY, args.calls.length);
	await Promise.all(
		Array.from({ length: workerCount }, async () => {
			while (nextIndex < args.calls.length) {
				const index = nextIndex;
				nextIndex += 1;
				const item = args.calls[index];
				if (!item) continue;
				if (context.signal?.aborted) {
					orderedResults[index] = {
						index,
						domain: item.domain,
						action: item.action,
						ok: false,
						code: "ABORTED",
						error: "Запрос пакетного чтения прерван.",
					};
					continue;
				}
				orderedResults[index] = await runBatchItem(item, index);
			}
		}),
	);
	const results = orderedResults.filter((entry): entry is BatchItemResult => entry !== undefined);

	const succeededCount = results.filter((r) => r.ok).length;
	const failedCount = results.length - succeededCount;
	const payload = {
		success: succeededCount > 0 || failedCount === 0,
		ok: failedCount === 0,
		totalCount: results.length,
		succeededCount,
		failedCount,
		results,
		summaryRu: `Пакетное чтение: успешно ${succeededCount} из ${results.length}${failedCount > 0 ? `, отклонено или с ошибкой ${failedCount}` : ""}.`,
	};
	const rawBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
	if (rawBytes <= MAX_CRM_CALL_BATCH_RESPONSE_BYTES) {
		return payload;
	}
	const perItemBudget = Math.max(
		256,
		Math.floor((MAX_CRM_CALL_BATCH_RESPONSE_BYTES - 1_200) / Math.max(1, results.length)),
	);
	const compactedResults = results.map((entry) => {
		const serialized = JSON.stringify(entry);
		if (Buffer.byteLength(serialized, "utf8") <= perItemBudget) {
			return entry;
		}
		return {
			index: entry.index,
			domain: entry.domain,
			action: entry.action,
			ok: entry.ok,
			truncated: true,
			summaryRu: `Ответ сокращён по лимиту ${MAX_CRM_CALL_BATCH_RESPONSE_BYTES} байт. Запросите операцию отдельно с фильтром limit.`,
		};
	});
	return {
		...payload,
		truncated: true,
		originalBytes: rawBytes,
		results: compactedResults,
		summaryRu: `${payload.summaryRu} Часть ответов сокращена для экономии контекста.`,
	};
}

export const crmCallBatchTool: DentalToolEntry<typeof crmCallBatchSchema> = {
	name: "crm_call_batch",
	description:
		"Параллельное read-only пакетное чтение независимых доменов CRM за один шаг (до 6 запросов, мутации строго запрещены, проверка прав на каждый элемент).",
	titleRu: "Пакетное чтение разделов CRM",
	schema: crmCallBatchSchema,
	destructive: false,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"crm_call_batch",
		"Параллельный вызов до 6 read-only операций CRM за один шаг (запрет мутаций, RBAC на каждый элемент).",
		crmCallBatchSchema,
	),
	handler: handleCrmCallBatch,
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
	crmCallBatchTool,
	mcpGatewayTool,
	mobileOpsTool,
];
