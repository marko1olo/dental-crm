import crypto from "node:crypto";
import {
	SETTINGS_REGISTRY,
	canRoleAccessSetting,
	searchSettingsRegistry,
	type ConfiguratorApplyBatchInput,
	type ConfiguratorPreviewDiffInput,
	type ConfiguratorRollbackInput,
	type SettingDefinition,
	type SettingScopeType,
} from "@dental/shared";
import { and, eq, or } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { settingsAuditLog } from "../../db/schema.js";
import {
	ROLE_PERMISSIONS,
	roleHasPermissionWithOverrides,
	type Permission,
} from "../../security/permissions.js";

const ALL_KNOWN_PERMISSIONS: ReadonlySet<string> = new Set(
	Object.values(ROLE_PERMISSIONS).flat(),
);

function isKnownPermission(raw: string): raw is Permission {
	return ALL_KNOWN_PERMISSIONS.has(raw);
}
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/index.js";
import {
	applySettingsBatchUpdate,
	resolveEffectiveSettings,
	rollbackSettingsBatch,
	SettingsEngineValidationError,
} from "../../services/settings/clinicSettingsEngine.js";

const SETTINGS_REGISTRY_BY_KEY = new Map<string, SettingDefinition>(
	SETTINGS_REGISTRY.map((def) => [def.key, def]),
);

export class ConfiguratorRbacError extends Error {
	readonly statusCode = 403;
	readonly code = "ERR_CONFIGURATOR_FORBIDDEN";
	constructor(message: string) {
		super(message);
		this.name = "ConfiguratorRbacError";
	}
}

export interface ConfiguratorActorContext {
	organizationId: string;
	userId: string;
	userRole: string;
	actorDisplayName?: string | null | undefined;
	branchId?: string | null | undefined;
	workstationId?: string | null | undefined;
	isSoloDoctor?: boolean | undefined;
}

export interface ConfiguratorDiffEntry {
	key: string;
	titleRu: string;
	scopeType: SettingScopeType;
	scopeId: string | null;
	oldValue: unknown;
	newValue: unknown;
	changed: boolean;
	isSecret: boolean;
	saveMode: string;
}

const IT_CAPABLE_ROLES = new Set(["owner", "system_admin", "head_doctor"]);

function isItCapableRole(role: string): boolean {
	return IT_CAPABLE_ROLES.has(role.trim().toLowerCase());
}

export async function searchClinicSettingsForActor(input: {
	actor: ConfiguratorActorContext;
	query?: string | undefined;
	limit?: number | undefined;
	tx?: TenantDb | undefined;
}) {
	const normalizedRole = input.actor.userRole.trim().toLowerCase();
	const overrides = await fetchRoleMatrixOverrides(
		input.actor.organizationId,
		input.tx,
	);
	const canReadSettings =
		normalizedRole === "owner" ||
		normalizedRole === "system_admin" ||
		roleHasPermissionWithOverrides(normalizedRole, "settings.read", overrides) ||
		Boolean(input.actor.isSoloDoctor && normalizedRole === "doctor");

	if (!canReadSettings) {
		throw new ConfiguratorRbacError(
			"Недостаточно прав для чтения реестра настроек клиники.",
		);
	}

	const matches = searchSettingsRegistry({
		query: input.query,
		role: normalizedRole,
		isSoloDoctor: input.actor.isSoloDoctor,
		showItAdmin: isItCapableRole(normalizedRole),
		includeSecrets: false,
		limit: Math.min(Math.max(input.limit ?? 15, 1), 30),
	});

	const keys = matches.map((m) => m.definition.key);
	const resolved =
		keys.length > 0
			? await resolveEffectiveSettings(input.actor.organizationId, {
					keys,
					branchId: input.actor.branchId ?? undefined,
					workstationId: input.actor.workstationId ?? undefined,
					userId: input.actor.userId,
					tx: input.tx,
				})
			: {};

	return matches.map((entry) => {
		const effective = resolved[entry.definition.key];
		return {
			key: entry.definition.key,
			titleRu: entry.definition.titleRu,
			descriptionRu: entry.definition.descriptionRu,
			section: entry.definition.section,
			domain: entry.definition.domain,
			allowedScopes: entry.definition.allowedScopes,
			currentValue: effective?.value ?? entry.definition.defaultValue,
			effectiveScope: effective?.effectiveScope ?? "default",
			defaultValue: entry.definition.defaultValue,
			saveMode: entry.definition.saveMode,
			score: entry.score,
		};
	});
}

async function assertWritePermissionsForPatches(
	actor: ConfiguratorActorContext,
	patches: ConfiguratorPreviewDiffInput["patches"],
	tx?: TenantDb | undefined,
): Promise<void> {
	const normalizedRole = actor.userRole.trim().toLowerCase();
	const overrides = await fetchRoleMatrixOverrides(actor.organizationId, tx);
	const hasGlobalWrite =
		normalizedRole === "owner" ||
		normalizedRole === "system_admin" ||
		roleHasPermissionWithOverrides(normalizedRole, "settings.write", overrides) ||
		Boolean(actor.isSoloDoctor && normalizedRole === "doctor");

	if (!hasGlobalWrite) {
		throw new ConfiguratorRbacError(
			"Текущая роль не имеет права изменять настройки клиники.",
		);
	}

	const showIt = isItCapableRole(normalizedRole);
	for (const patch of patches) {
		const def = SETTINGS_REGISTRY_BY_KEY.get(patch.key);
		if (!def) {
			throw new SettingsEngineValidationError(
				`Неизвестный ключ настройки: "${patch.key}".`,
			);
		}
		if (def.isSecret) {
			throw new SettingsEngineValidationError(
				`Секретный ключ "${patch.key}" нельзя изменять через обычный diff-батч — используйте защищённый сейф секретов.`,
			);
		}
		if (
			!canRoleAccessSetting(def, {
				role: normalizedRole,
				scope: patch.scopeType,
				isSoloDoctor: actor.isSoloDoctor,
				showItAdmin: showIt,
				includeSecrets: false,
			})
		) {
			throw new ConfiguratorRbacError(
				`Роль "${actor.userRole}" не имеет доступа к настройке "${patch.key}".`,
			);
		}
		const canWriteKey =
			normalizedRole === "owner" ||
			(isKnownPermission(def.writePermission) &&
				roleHasPermissionWithOverrides(
					normalizedRole,
					def.writePermission,
					overrides,
				)) ||
			Boolean(actor.isSoloDoctor && normalizedRole === "doctor" && !def.isItOnly);
		if (!canWriteKey) {
			throw new ConfiguratorRbacError(
				`Роль "${actor.userRole}" не может изменять настройку "${patch.key}" (требуется ${def.writePermission}).`,
			);
		}
		if (!def.allowedScopes.includes(patch.scopeType)) {
			throw new SettingsEngineValidationError(
				`Настройка "${patch.key}" не поддерживает уровень "${patch.scopeType}".`,
			);
		}
		const parsed = def.schema.safeParse(patch.value);
		if (!parsed.success) {
			throw new SettingsEngineValidationError(
				`Некорректное значение для "${patch.key}": ${parsed.error.issues[0]?.message ?? "ошибка схемы"}`,
			);
		}
	}
}

export async function previewSettingsDiff(input: {
	actor: ConfiguratorActorContext;
	payload: ConfiguratorPreviewDiffInput;
	tx?: TenantDb | undefined;
}): Promise<{
	diffs: ConfiguratorDiffEntry[];
	changedCount: number;
}> {
	const normalizedRole = input.actor.userRole.trim().toLowerCase();
	const overrides = await fetchRoleMatrixOverrides(
		input.actor.organizationId,
		input.tx,
	);
	const canReadSettings =
		normalizedRole === "owner" ||
		normalizedRole === "system_admin" ||
		roleHasPermissionWithOverrides(normalizedRole, "settings.read", overrides) ||
		Boolean(input.actor.isSoloDoctor && normalizedRole === "doctor");

	if (!canReadSettings) {
		throw new ConfiguratorRbacError(
			"Недостаточно прав для предпросмотра изменений настроек.",
		);
	}

	const showIt = isItCapableRole(normalizedRole);
	const keysToRead: string[] = [];
	for (const patch of input.payload.patches) {
		const def = SETTINGS_REGISTRY_BY_KEY.get(patch.key);
		if (!def) {
			throw new SettingsEngineValidationError(
				`Неизвестный ключ настройки: "${patch.key}".`,
			);
		}
		if (
			!canRoleAccessSetting(def, {
				role: normalizedRole,
				scope: patch.scopeType,
				isSoloDoctor: input.actor.isSoloDoctor,
				showItAdmin: showIt,
				includeSecrets: false,
			})
		) {
			throw new ConfiguratorRbacError(
				`Роль "${input.actor.userRole}" не имеет доступа к "${patch.key}".`,
			);
		}
		const parsed = def.schema.safeParse(patch.value);
		if (!parsed.success) {
			throw new SettingsEngineValidationError(
				`Некорректное значение для "${patch.key}": ${parsed.error.issues[0]?.message ?? "ошибка схемы"}`,
			);
		}
		keysToRead.push(patch.key);
	}

	const run = async (tx: TenantDb) => {
		const effective = await resolveEffectiveSettings(input.actor.organizationId, {
			keys: keysToRead,
			branchId: input.actor.branchId ?? undefined,
			workstationId: input.actor.workstationId ?? undefined,
			userId: input.actor.userId,
			tx,
		});

		const diffs: ConfiguratorDiffEntry[] = [];
		let changedCount = 0;

		for (const patch of input.payload.patches) {
			const def = SETTINGS_REGISTRY_BY_KEY.get(patch.key);
			if (!def) continue;
			const current = effective[patch.key];
			const oldValue = current ? current.value : def.defaultValue;
			const newValue = def.schema.parse(patch.value);
			const changed = JSON.stringify(oldValue) !== JSON.stringify(newValue);
			if (changed) {
				changedCount += 1;
			}
			diffs.push({
				key: patch.key,
				titleRu: def.titleRu,
				scopeType: patch.scopeType,
				scopeId:
					patch.scopeId ??
					(patch.scopeType === "org" ? input.actor.organizationId : null),
				oldValue,
				newValue,
				changed,
				isSecret: def.isSecret,
				saveMode: def.saveMode,
			});
		}

		return { diffs, changedCount };
	};

	return input.tx
		? run(input.tx)
		: withTenantReadCtx(input.actor.organizationId, run);
}

export async function applySettingsDiffBatch(input: {
	actor: ConfiguratorActorContext;
	payload: ConfiguratorApplyBatchInput;
	tx?: TenantDb | undefined;
}): Promise<{
	batchId: string;
	updatedCount: number;
	updatedKeys: string[];
	diffs: ConfiguratorDiffEntry[];
}> {
	await assertWritePermissionsForPatches(
		input.actor,
		input.payload.patches,
		input.tx,
	);
	const batchId = crypto.randomUUID();

	const run = async (tx: TenantDb) => {
		const preview = await previewSettingsDiff({
			actor: input.actor,
			payload: {
				patches: input.payload.patches,
				reason: input.payload.reason,
			},
			tx,
		});

		const batchResult = await applySettingsBatchUpdate({
			organizationId: input.actor.organizationId,
			batchId,
			items: input.payload.patches.map((p) => ({
				key: p.key,
				value: p.value,
				scopeType: p.scopeType,
				scopeId:
					p.scopeType === "org"
						? input.actor.organizationId
						: (p.scopeId ??
							(p.scopeType === "user" ? input.actor.userId : undefined)),
			})),
			changeSource: "ai_copilot",
			actorUserId: input.actor.userId,
			actorDisplayName: input.actor.actorDisplayName ?? null,
			reason: input.payload.reason,
			tx,
		});

		return {
			batchId: batchResult.batchId,
			updatedCount: batchResult.updatedCount,
			updatedKeys: batchResult.updatedKeys,
			diffs: preview.diffs,
		};
	};

	return input.tx
		? run(input.tx)
		: withTenantWriteCtx(input.actor.organizationId, run);
}

export async function rollbackConfiguratorBatch(input: {
	actor: ConfiguratorActorContext;
	payload: ConfiguratorRollbackInput;
	tx?: TenantDb | undefined;
}) {
	const normalizedRole = input.actor.userRole.trim().toLowerCase();
	const overrides = await fetchRoleMatrixOverrides(
		input.actor.organizationId,
		input.tx,
	);
	const canWrite =
		normalizedRole === "owner" ||
		normalizedRole === "system_admin" ||
		roleHasPermissionWithOverrides(normalizedRole, "settings.write", overrides) ||
		Boolean(input.actor.isSoloDoctor && normalizedRole === "doctor");

	if (!canWrite) {
		throw new ConfiguratorRbacError(
			"Недостаточно прав для отката изменений настроек.",
		);
	}

	const run = async (tx: TenantDb) => {
		const [matchedAudit] = await tx
			.select({ batchId: settingsAuditLog.batchId })
			.from(settingsAuditLog)
			.where(
				and(
					eq(settingsAuditLog.organizationId, input.actor.organizationId),
					or(
						eq(settingsAuditLog.batchId, input.payload.auditId),
						eq(settingsAuditLog.id, input.payload.auditId),
					),
				),
			)
			.limit(1);

		const targetBatchId = matchedAudit?.batchId ?? input.payload.auditId;
		return rollbackSettingsBatch({
			organizationId: input.actor.organizationId,
			batchId: targetBatchId,
			actorUserId: input.actor.userId,
			actorDisplayName: input.actor.actorDisplayName ?? null,
			reason: input.payload.reason,
			tx,
		});
	};

	return input.tx
		? run(input.tx)
		: withTenantWriteCtx(input.actor.organizationId, run);
}
