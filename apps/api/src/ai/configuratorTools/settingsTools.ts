import {
	ConfiguratorApplyBatchInputSchema,
	ConfiguratorRollbackInputSchema,
	SETTINGS_REGISTRY,
	type SettingDefinition,
} from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenantReadCtx } from "../../db/rls.js";
import { clinicSettingsV2, medflexIntegrations } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/index.js";
import { listClinicSecretMetadata } from "../../services/settings/clinicSecretVaultService.js";
import {
	applySettingsDiffBatch,
	ConfiguratorRbacError,
	previewSettingsDiff,
	rollbackConfiguratorBatch,
	searchClinicSettingsForActor,
	type ConfiguratorActorContext,
} from "../c1c4/configuratorService.js";
import { zodToJsonSchema, type DentalToolContext, type DentalToolEntry } from "../dentalTools/types.js";
import { getActiveAiPrivacyContext } from "../privacy/aiPrivacyFirewall.js";
import {
	evaluateSettingsSetupIntentWithDecisions,
	type GoogleDecisionsClient,
	type SettingsSetupIntentResult,
} from "../router/decisionsWorkflows.js";
import {
	BOOKING_POLICY_SETTING_KEYS,
	INTEGRATION_SETUP_MATRIX,
	REMINDERS_CADENCE_SETTING_KEYS,
	SETTINGS_SETUP_TARGET_AREAS,
	buildProviderSetupChecklist,
	getIntegrationProviderSpec,
	isLikelySecretSettingKey,
	isSensitiveHardLockSettingKey,
	type IntegrationProviderSpec,
	type ProviderReadinessEvaluation,
	type SettingsSetupTargetArea,
} from "./integrationSetupMatrix.js";

const SETTINGS_BY_KEY_MAP = new Map<string, SettingDefinition>(
	SETTINGS_REGISTRY.map((def) => [def.key, def]),
);

function buildActorFromContext(
	context: DentalToolContext,
): ConfiguratorActorContext {
	return {
		organizationId: context.organizationId,
		userId: context.userId ?? context.doctorId ?? context.organizationId,
		userRole: context.userRole ?? "doctor",
		branchId: context.branchId ?? null,
		isSoloDoctor: context.clinicMode === "solo_doctor",
	};
}

const searchAndReadSettingsSchema = z
	.object({
		query: z.string().trim().max(120).optional(),
		limit: z.number().int().min(1).max(30).default(15),
	})
	.strict();

export const searchAndReadClinicSettingsTool: DentalToolEntry<
	typeof searchAndReadSettingsSchema
> = {
	name: "search_and_read_clinic_settings",
	description:
		"Поиск и чтение текущих эффективных настроек клиники из SETTINGS_REGISTRY с учётом прав роли (без секретов).",
	titleRu: "Поиск настроек клиники",
	schema: searchAndReadSettingsSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "search_and_read_clinic_settings",
			description:
				"Поиск и чтение текущих эффективных настроек клиники из SETTINGS_REGISTRY с учётом прав роли (без секретов).",
			parameters: zodToJsonSchema(searchAndReadSettingsSchema),
		},
	},
	async handler(args, context) {
		const items = await searchClinicSettingsForActor({
			actor: buildActorFromContext(context),
			query: args.query,
			limit: args.limit,
		});
		return {
			count: items.length,
			settings: items,
		};
	},
};

export const applyClinicSettingsBatchTool: DentalToolEntry<
	typeof ConfiguratorApplyBatchInputSchema
> = {
	name: "apply_clinic_settings_batch",
	description:
		"Пакетное изменение настроек клиники (с предпросмотром diff и записью в журнал аудита для отката). Всегда требует подтверждения.",
	titleRu: "Применение пакета настроек",
	schema: ConfiguratorApplyBatchInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "apply_clinic_settings_batch",
			description:
				"Пакетное изменение настроек клиники (с предпросмотром diff и записью в журнал аудита для отката). Всегда требует подтверждения.",
			parameters: zodToJsonSchema(ConfiguratorApplyBatchInputSchema),
		},
	},
	async handler(args, context) {
		const actor = buildActorFromContext(context);
		for (const patch of args.patches) {
			if (isLikelySecretSettingKey(patch.key)) {
				return {
					success: false,
					code: "SECRET_KEY_FORBIDDEN_IN_SETTINGS_BATCH",
					uiAction: "open_secret_vault_prompt",
					secretKey: patch.key,
					error: `Ключ «${patch.key}» содержит секрет и не может записываться в обычные настройки.`,
					messageRu: `Ключ «${patch.key}» хранит секретные данные. Откройте защищённую форму сейфа через request_secret_input — в историю чата значение не попадёт.`,
				};
			}
		}
		const touchesMoneyOrSecrets = args.patches.some((patch) =>
			isSensitiveHardLockSettingKey(patch.key),
		);
		if (!args.confirmToken && (context.requireConfirmation || touchesMoneyOrSecrets)) {
			const preview = await previewSettingsDiff({
				actor,
				payload: {
					patches: args.patches,
					reason: args.reason,
				},
			});
			return {
				requiresConfirmation: true,
				touchesMoneyOrSecrets,
				preview,
				messageRu: `Готов предпросмотр ${preview.diffs.length} параметров (изменений: ${preview.changedCount}). Требуется подтверждение врача/руководителя.`,
			};
		}
		return applySettingsDiffBatch({
			actor,
			payload: args,
		});
	},
};

export const rollbackClinicSettingsBatchTool: DentalToolEntry<
	typeof ConfiguratorRollbackInputSchema
> = {
	name: "rollback_clinic_settings_batch",
	description:
		"Откат пакета изменений настроек по ID батча или записи аудита.",
	titleRu: "Откат настроек клиники",
	schema: ConfiguratorRollbackInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "rollback_clinic_settings_batch",
			description:
				"Откат пакета изменений настроек по ID батча или записи аудита.",
			parameters: zodToJsonSchema(ConfiguratorRollbackInputSchema),
		},
	},
	async handler(args, context) {
		return rollbackConfiguratorBatch({
			actor: buildActorFromContext(context),
			payload: args,
		});
	},
};

const requestSecretInputSchema = z
	.object({
		secretKey: z.string().trim().min(2).max(120),
		providerGroup: z
			.enum([
				"ai",
				"messengers",
				"telephony",
				"acquiring",
				"backup",
				"gov",
				"lookup",
				"network",
				"mcp",
			])
			.default("network"),
		allowedEgressHosts: z.array(z.string().trim().min(1).max(255)).max(20).default([]),
		labelRu: z.string().trim().min(2).max(160),
	})
	.strict();

export const requestSecretInputTool: DentalToolEntry<
	typeof requestSecretInputSchema
> = {
	name: "request_secret_input",
	description:
		"Запрашивает безопасный ввод API-ключа или пароля через защищённую форму сейфа секретов (НИКОГДА не просить токен текстом в чате).",
	titleRu: "Безопасный ввод секрета",
	schema: requestSecretInputSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "request_secret_input",
			description:
				"Запрашивает безопасный ввод API-ключа или пароля через защищённую форму сейфа секретов (НИКОГДА не просить токен текстом в чате).",
			parameters: zodToJsonSchema(requestSecretInputSchema),
		},
	},
	async handler(args) {
		return {
			uiAction: "open_secret_vault_prompt",
			secretKey: args.secretKey,
			providerGroup: args.providerGroup,
			allowedEgressHosts: args.allowedEgressHosts,
			labelRu: args.labelRu,
			messageRu: `Откройте защищённую форму ввода секрета «${args.labelRu}». Значение будет зашифровано и не попадёт в историю переписки.`,
		};
	},
};

export interface IntegrationReadinessSnapshot {
	readonly configuredSettingKeys: ReadonlySet<string>;
	readonly settingValues: ReadonlyMap<string, unknown>;
	readonly configuredSecretKeys: ReadonlySet<string>;
	readonly medflexConfigured?: {
		readonly hasRecord: boolean;
		readonly isActive: boolean;
		readonly hasClinicExternalId: boolean;
		readonly hasApiKey: boolean;
		readonly hasWebhookSecret: boolean;
	} | undefined;
}

export interface InspectIntegrationSetupReadinessDeps {
	readonly decisionsClient?: GoogleDecisionsClient | undefined;
	readonly checkPermissionFn?: ((actor: ConfiguratorActorContext) => Promise<boolean>) | undefined;
	readonly loadSnapshotFn?: ((
		actor: ConfiguratorActorContext,
		settingKeys: readonly string[],
		includeMedflex: boolean,
	) => Promise<IntegrationReadinessSnapshot>) | undefined;
}

export interface InspectIntegrationSetupReadinessResult {
	readonly targetArea: SettingsSetupTargetArea;
	readonly requireHardLock: boolean;
	readonly requireSecretVaultForm: boolean;
	readonly containsInlineSecret: boolean;
	readonly decisionIntent: SettingsSetupIntentResult | null;
	readonly providers: readonly ProviderReadinessEvaluation[];
	readonly bookingPolicySummary?: Readonly<Record<string, unknown>> | undefined;
	readonly remindersSummary?: Readonly<Record<string, unknown>> | undefined;
	readonly guidanceRu: string;
}

async function hasIntegrationSetupAdminAccess(
	actor: ConfiguratorActorContext,
): Promise<boolean> {
	const role = actor.userRole.trim().toLowerCase();
	if (role === "owner" || role === "system_admin") {
		return true;
	}
	if (actor.isSoloDoctor && role === "doctor") {
		return true;
	}
	if (!role) {
		return false;
	}
	const overrides = await fetchRoleMatrixOverrides(actor.organizationId);
	return roleHasPermissionWithOverrides(role, "settings.write", overrides);
}

function isSettingValueConfigured(key: string, rawValue: unknown): boolean {
	if (rawValue === null || rawValue === undefined) return false;
	if (key.startsWith("integrations.aggregators.")) {
		if (!isPlainRecord(rawValue)) return false;
		const enabled = rawValue.isEnabled === true;
		const extId =
			typeof rawValue.clinicExternalId === "string" &&
			rawValue.clinicExternalId.trim().length > 0;
		return enabled && extId;
	}
	if (typeof rawValue === "string") {
		return rawValue.trim().length > 0 && rawValue.trim().toLowerCase() !== "none";
	}
	if (typeof rawValue === "boolean" || typeof rawValue === "number") {
		return true;
	}
	return Object.keys(isPlainRecord(rawValue) ? rawValue : {}).length > 0;
}

async function loadIntegrationReadinessSnapshotFromDb(
	actor: ConfiguratorActorContext,
	settingKeys: readonly string[],
	includeMedflex: boolean,
): Promise<IntegrationReadinessSnapshot> {
	const { organizationId } = actor;
	return withTenantReadCtx(organizationId, async (tx) => {
		const safeSettingKeys = settingKeys.filter((k) => !isLikelySecretSettingKey(k));
		const configuredSettingKeys = new Set<string>();
		const settingValues = new Map<string, unknown>();

		if (safeSettingKeys.length > 0) {
			const rows = await tx
				.select({
					scopeType: clinicSettingsV2.scopeType,
					scopeId: clinicSettingsV2.scopeId,
					settingKey: clinicSettingsV2.settingKey,
					valueJson: clinicSettingsV2.valueJson,
				})
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, organizationId),
						inArray(clinicSettingsV2.settingKey, safeSettingKeys),
					),
				);

			const allowedScopeIds = new Map<string, string>([["org", organizationId]]);
			if (actor.branchId) allowedScopeIds.set("branch", actor.branchId);
			if (actor.workstationId) allowedScopeIds.set("workstation", actor.workstationId);
			if (actor.userId) allowedScopeIds.set("user", actor.userId);

			for (const scope of ["org", "branch", "workstation", "user"] as const) {
				const expectedScopeId = allowedScopeIds.get(scope);
				if (!expectedScopeId) continue;
				for (const row of rows) {
					if (row.scopeType !== scope || row.scopeId !== expectedScopeId) continue;
					if (isLikelySecretSettingKey(row.settingKey)) continue;
					settingValues.set(row.settingKey, row.valueJson);
				}
			}
			for (const [key, val] of settingValues.entries()) {
				if (isSettingValueConfigured(key, val)) {
					configuredSettingKeys.add(key);
				}
			}
		}

		// Strictly metadata-only: never calls resolveOperationalVaultSecret / decryptSecretWithKeyRing.
		const secretRows = await listClinicSecretMetadata(organizationId, { tx });
		const configuredSecretKeys = new Set(secretRows.map((row) => row.secretKey));

		let medflexConfigured: IntegrationReadinessSnapshot["medflexConfigured"];
		if (includeMedflex) {
			const [mf] = await tx
				.select({
					isActive: medflexIntegrations.isActive,
					hasClinicExternalId: sql<boolean>`length(trim(coalesce(${medflexIntegrations.clinicExternalId}, ''))) > 0`,
					hasApiKey: sql<boolean>`length(trim(coalesce(${medflexIntegrations.apiKey}, ''))) > 0`,
					hasWebhookSecret: sql<boolean>`length(trim(coalesce(${medflexIntegrations.webhookSecret}, ''))) > 0`,
				})
				.from(medflexIntegrations)
				.where(eq(medflexIntegrations.organizationId, organizationId))
				.limit(1);
			medflexConfigured = mf
				? {
						hasRecord: true,
						isActive: mf.isActive,
						hasClinicExternalId: Boolean(mf.hasClinicExternalId),
						hasApiKey: Boolean(mf.hasApiKey),
						hasWebhookSecret: Boolean(mf.hasWebhookSecret),
					}
				: {
						hasRecord: false,
						isActive: false,
						hasClinicExternalId: false,
						hasApiKey: false,
						hasWebhookSecret: false,
					};
		}

		return {
			configuredSettingKeys,
			settingValues,
			configuredSecretKeys,
			medflexConfigured,
		};
	});
}

function selectProvidersForInspection(input: {
	readonly providerSlug?: string | undefined;
	readonly targetArea: SettingsSetupTargetArea;
	readonly includeAllProviders: boolean;
}): readonly IntegrationProviderSpec[] {
	if (input.includeAllProviders) {
		return INTEGRATION_SETUP_MATRIX;
	}
	const explicitSpec = getIntegrationProviderSpec(input.providerSlug);
	if (explicitSpec) {
		return [explicitSpec];
	}
	if (
		input.targetArea === "acquiring" ||
		input.targetArea === "cloud_kkt" ||
		input.targetArea === "local_pos" ||
		input.targetArea === "telephony_vpbx" ||
		input.targetArea === "aggregator" ||
		input.targetArea === "messenger_bot"
	) {
		return INTEGRATION_SETUP_MATRIX.filter((spec) => spec.area === input.targetArea);
	}
	if (input.targetArea === "unsupported_closed_spec") {
		return INTEGRATION_SETUP_MATRIX.filter(
			(spec) =>
				spec.specStatus === "closed_partner_spec" ||
				spec.specStatus === "unsupported_local_protocol",
		);
	}
	return [];
}

function buildPolicySummary(
	keys: readonly string[],
	values: ReadonlyMap<string, unknown>,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const key of keys) {
		if (isLikelySecretSettingKey(key)) continue;
		const def = SETTINGS_BY_KEY_MAP.get(key);
		out[key] = values.has(key) ? values.get(key) : (def?.defaultValue ?? null);
	}
	return out;
}

export const inspectIntegrationSetupReadinessSchema = z
	.object({
		providerSlug: z.string().trim().min(1).max(64).optional(),
		targetArea: z.enum(SETTINGS_SETUP_TARGET_AREAS).optional(),
		naturalRequest: z.string().trim().max(600).optional(),
		includeAllProviders: z.boolean().default(false),
	})
	.strict();

export async function inspectIntegrationSetupReadiness(
	input: {
		readonly actor: ConfiguratorActorContext;
		readonly providerSlug?: string | undefined;
		readonly targetArea?: SettingsSetupTargetArea | undefined;
		readonly naturalRequest?: string | undefined;
		readonly includeAllProviders?: boolean | undefined;
		readonly enableDecisionsPreGate?: boolean | undefined;
	},
	deps: InspectIntegrationSetupReadinessDeps = {},
): Promise<InspectIntegrationSetupReadinessResult> {
	// RBAC FIRST: never leak vault status, provider readiness, or call Decisions API for unauthorized roles!
	const checkPerm = deps.checkPermissionFn ?? hasIntegrationSetupAdminAccess;
	const allowed = await checkPerm(input.actor);
	if (!allowed) {
		throw new ConfiguratorRbacError(
			"Проверка готовности интеграций и статуса сейфа секретов доступна только владельцу, системному администратору или роли с правом изменения настроек.",
		);
	}

	let decisionIntent: SettingsSetupIntentResult | null = null;
	if (input.naturalRequest && input.naturalRequest.trim().length > 0) {
		decisionIntent = await evaluateSettingsSetupIntentWithDecisions(
			input.naturalRequest,
			{
				client: deps.decisionsClient,
				enableDecisionsPreGate: input.enableDecisionsPreGate,
				privacyMode: getActiveAiPrivacyContext()?.privacyMode,
			},
		);
	}

	const effectiveSlug =
		input.providerSlug ?? decisionIntent?.providerSlug ?? undefined;
	const explicitSpec = getIntegrationProviderSpec(effectiveSlug);
	const effectiveArea: SettingsSetupTargetArea =
		input.targetArea ??
		decisionIntent?.targetArea ??
		explicitSpec?.area ??
		"general_settings";

	const loweredEarly = (input.naturalRequest ?? "").toLowerCase();
	const wantsMobileAdminNoVpbx =
		/(?:без\s+(?:ватс|атс|ip[- ]?телефон)|нет\s+(?:ватс|атс|телефони)|мобил[аеуоыь]|смартфон|обычн\p{L}*\s+телефон)/iu.test(
			loweredEarly,
		) &&
		/(?:ватс|атс|телефон|звонк|админ|мобил|смартфон)/iu.test(loweredEarly);
	const wantsUncertainTaxation =
		/(?:сно|налог|усн|осно|патент)/i.test(loweredEarly) &&
		/(?:не\s+(?:выбран|знаем|определ|уверен)|пока\s+не|уточн|какую|не\s+задан)/i.test(
			loweredEarly,
		);
	const selectedProviders = wantsMobileAdminNoVpbx
		? []
		: selectProvidersForInspection({
				providerSlug: effectiveSlug,
				targetArea: effectiveArea,
				includeAllProviders: input.includeAllProviders === true,
			});

	const settingKeysToRead = new Set<string>();
	for (const spec of selectedProviders) {
		for (const key of spec.requiredSettingKeys) {
			settingKeysToRead.add(key);
		}
	}
	const includeBookingSummary = effectiveArea === "booking_policy";
	const includeRemindersSummary = effectiveArea === "reminders_cadence";
	if (includeBookingSummary) {
		for (const key of BOOKING_POLICY_SETTING_KEYS) {
			settingKeysToRead.add(key);
		}
	}
	if (includeRemindersSummary) {
		for (const key of REMINDERS_CADENCE_SETTING_KEYS) {
			settingKeysToRead.add(key);
		}
	}
	if (wantsUncertainTaxation) {
		settingKeysToRead.add("finance.tax.system");
	}
	if (wantsMobileAdminNoVpbx) {
		settingKeysToRead.add("integrations.telephony.provider");
	}
	const includeMedflex = selectedProviders.some(
		(spec) => spec.storageKind === "medflex_table",
	);

	const loadSnapshot = deps.loadSnapshotFn ?? loadIntegrationReadinessSnapshotFromDb;
	const snapshot = await loadSnapshot(
		input.actor,
		Array.from(settingKeysToRead),
		includeMedflex,
	);

	// Defense in depth: never carry secret keys through even if a custom snapshot loader returned one.
	const safeValues = new Map<string, unknown>();
	const safeConfiguredKeys = new Set<string>();
	for (const key of snapshot.configuredSettingKeys) {
		if (!isLikelySecretSettingKey(key)) {
			safeConfiguredKeys.add(key);
		}
	}
	for (const [key, val] of snapshot.settingValues.entries()) {
		if (!isLikelySecretSettingKey(key)) {
			safeValues.set(key, val);
		}
	}

	const providers = selectedProviders.map((spec) =>
		buildProviderSetupChecklist(spec, {
			configuredSettingKeys: safeConfiguredKeys,
			configuredSecretKeys: snapshot.configuredSecretKeys,
			medflexConfigured: snapshot.medflexConfigured,
		}),
	);

	const containsInlineSecret = Boolean(decisionIntent?.containsInlineSecret);
	const requireSecretVaultForm = Boolean(
		containsInlineSecret ||
			(!wantsMobileAdminNoVpbx &&
				(decisionIntent?.requireSecretVaultForm ||
					providers.some((p) => p.missingSecretKeys.length > 0))),
	);
	const requireHardLock = Boolean(
		containsInlineSecret ||
			requireSecretVaultForm ||
			(!wantsMobileAdminNoVpbx &&
				(decisionIntent?.requireHardLock !== false || providers.length > 0)),
	);

	let guidanceRu = "Готов чеклист настроек.";
	if (containsInlineSecret) {
		guidanceRu =
			"Обнаружен ключ или пароль прямо в тексте запроса — во внешнюю проверку строка не отправлялась. Откройте защищённую форму request_secret_input, чтобы сохранить секрет в шифрованном сейфе.";
	} else if (wantsMobileAdminNoVpbx) {
		guidanceRu =
			"Режим работы администратора с мобильного телефона без ВАТС поддерживается: оставьте параметр «integrations.telephony.provider» в значении \"none\" (ключи ВАТС не нужны). Записывайте пациентов вручную и ведите напоминания в мессенджерах или по SMS.";
	} else if (wantsUncertainTaxation) {
		guidanceRu =
			"Систему налогообложения клиники нельзя подставлять автоматически. Уточните у владельца или бухгалтера точный режим («usn_income», «usn_income_expense», «osn» или «psn») и ставку НДС перед настройкой «finance.tax.system» и пробитием чеков.";
	} else if (providers.length === 1 && providers[0]) {
		const p = providers[0];
		if (p.specStatus === "unsupported_local_protocol" || p.specStatus === "closed_partner_spec") {
			guidanceRu = p.plainRuNote;
		} else if (p.isReady) {
			guidanceRu = `Интеграция «${p.displayNameRu}» заполнена: обязательные параметры и ключи на месте. Можно перейти к проверке связи.`;
		} else {
			guidanceRu = `Для «${p.displayNameRu}» не хватает параметров: ${p.missingSettingKeys.length}, секретов в сейфе: ${p.missingSecretKeys.length}. Изменения применяйте через предпросмотр с подтверждением, секреты — через защищённую форму.`;
		}
	} else if (includeBookingSummary) {
		guidanceRu =
			"Текущая политика онлайн-записи загружена. Правки готовьте пакетом с предпросмотром и подтверждением.";
	} else if (includeRemindersSummary) {
		guidanceRu =
			"Текущие настройки напоминаний и тихих часов загружены. Правки готовьте пакетом с предпросмотром и подтверждением.";
	}

	return {
		targetArea: effectiveArea,
		requireHardLock,
		requireSecretVaultForm,
		containsInlineSecret,
		decisionIntent,
		providers,
		...(includeBookingSummary
			? { bookingPolicySummary: buildPolicySummary(BOOKING_POLICY_SETTING_KEYS, safeValues) }
			: {}),
		...(includeRemindersSummary
			? { remindersSummary: buildPolicySummary(REMINDERS_CADENCE_SETTING_KEYS, safeValues) }
			: {}),
		guidanceRu,
	};
}

export const inspectIntegrationSetupReadinessTool: DentalToolEntry<
	typeof inspectIntegrationSetupReadinessSchema
> = {
	name: "inspect_integration_setup_readiness",
	description:
		"Проверяет готовность онлайн-записи, напоминаний, эквайринга, облачных касс, ВАТС, агрегаторов и ботов без раскрытия секретов. Честно отмечает закрытые и неподдерживаемые протоколы.",
	titleRu: "Проверка готовности интеграции",
	schema: inspectIntegrationSetupReadinessSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "inspect_integration_setup_readiness",
			description:
				"Проверяет готовность онлайн-записи, напоминаний, эквайринга, облачных касс, ВАТС, агрегаторов и ботов без раскрытия секретов.",
			parameters: zodToJsonSchema(inspectIntegrationSetupReadinessSchema),
		},
	},
	async handler(args, context) {
		return inspectIntegrationSetupReadiness({
			actor: buildActorFromContext(context),
			providerSlug: args.providerSlug,
			targetArea: args.targetArea,
			naturalRequest: args.naturalRequest,
			includeAllProviders: args.includeAllProviders,
		});
	},
};
