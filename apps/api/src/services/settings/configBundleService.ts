/**
 * apps/api/src/services/settings/configBundleService.ts
 *
 * Config-as-Code & Branch Clone (S6):
 * - Экспорт санитизированного снимка конфигурации клиники/филиала (без секретов, ПДн и паролей)
 * - Предпросмотр структурированного Diff в READ ONLY транзакции
 * - Атомарное применение выбранных настроек в одной READ WRITE транзакции с единым batch_id для Undo
 */

import {
	clinicConfigBundleV2Schema,
	SETTINGS_BY_KEY,
	SETTINGS_REGISTRY,
	staffRoleSchema,
	type ClinicConfigBundleV2,
	type SettingDefinition,
	type SettingScopeType,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	chairs,
	clinicEncryptedSecrets,
	clinics,
	clinicSettingsV2,
	organizations,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/permissionGuards.js";
import {
	applySettingsBatchUpdate,
	resolveEffectiveSettings,
	type SettingsBatchUpdateItem,
} from "./clinicSettingsEngine.js";

const SENSITIVE_KEY_PATTERN =
	/(secret|token|password|passwd|api_key|apikey|private_key|webhook_secret|credential|auth_key)/i;

const roleMatrixOverrideValueSchema = z.union([
	z.enum(["none", "read", "own", "full"]),
	z.boolean(),
]);

const roleMatrixOverridesSchema = z.record(
	staffRoleSchema,
	z.record(
		z.string().regex(/^[a-z0-9_.]+$/i, "Некорректный ключ права"),
		roleMatrixOverrideValueSchema,
	),
);

export class ConfigBundleNotFoundError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigBundleNotFoundError";
	}
}

export class ConfigBundleValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigBundleValidationError";
	}
}

export type ConfigDiffRiskLevel = "safe" | "critical";

export interface ConfigDiffEntry {
	readonly key: string;
	readonly titleRu: string;
	readonly section: string;
	readonly subsection: string;
	readonly riskLevel: ConfigDiffRiskLevel;
	readonly currentValue: unknown;
	readonly nextValue: unknown;
}

export interface ConfigDiffUnchangedEntry {
	readonly key: string;
	readonly titleRu: string;
	readonly section: string;
	readonly value: unknown;
}

export interface ConfigDiffSkippedEntry {
	readonly key: string;
	readonly titleRu: string;
	readonly reasonRu: string;
}

export interface ConfigBundleDiffReport {
	readonly targetScope: "org" | "branch";
	readonly targetClinicId: string | null;
	readonly targetBranchName: string | null;
	readonly sourceBundle: ClinicConfigBundleV2;
	readonly added: readonly ConfigDiffEntry[];
	readonly changed: readonly ConfigDiffEntry[];
	readonly unchanged: readonly ConfigDiffUnchangedEntry[];
	readonly skippedProtectedKeys: readonly ConfigDiffSkippedEntry[];
	readonly requiredSecretKeys: readonly string[];
	readonly roleMatrixChanged: boolean;
}

export interface ConfigBundleApplyResult {
	readonly batchId: string | null;
	readonly targetScope: "org" | "branch";
	readonly targetClinicId: string | null;
	readonly appliedCount: number;
	readonly appliedKeys: readonly string[];
	readonly roleMatrixUpdated: boolean;
	readonly skippedProtectedKeys: readonly ConfigDiffSkippedEntry[];
}

function isProtectedSettingKey(key: string, def: SettingDefinition | undefined): boolean {
	if (SENSITIVE_KEY_PATTERN.test(key)) return true;
	if (!def) return true;
	if (def.isSecret || !def.exportableInBranchClone) return true;
	return false;
}

function resolveRiskLevel(def: SettingDefinition): ConfigDiffRiskLevel {
	if (
		def.section === "team" ||
		def.section === "finance" ||
		def.section === "clinical" ||
		def.section === "it_admin" ||
		Boolean(def.impactWarningRu)
	) {
		return "critical";
	}
	return "safe";
}

function stableNormalize(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(stableNormalize);
	}
	if (isPlainRecord(value)) {
		const sorted: Record<string, unknown> = {};
		for (const k of Object.keys(value).sort()) {
			sorted[k] = stableNormalize(value[k]);
		}
		return sorted;
	}
	return value;
}

function stableValuesEqual(a: unknown, b: unknown): boolean {
	return JSON.stringify(stableNormalize(a)) === JSON.stringify(stableNormalize(b));
}

function readSanitizedRoleMatrixOverrides(
	rawFlags: unknown,
): Record<string, Record<string, unknown>> | undefined {
	if (!isPlainRecord(rawFlags)) return undefined;
	const rawOverrides = rawFlags.roleMatrixOverrides;
	if (!isPlainRecord(rawOverrides)) return undefined;
	const parsed = roleMatrixOverridesSchema.safeParse(rawOverrides);
	if (!parsed.success) return undefined;
	const out: Record<string, Record<string, unknown>> = {};
	for (const [role, rules] of Object.entries(parsed.data)) {
		out[role] = { ...rules };
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

async function assertBranchInOrg(
	tx: TenantDb,
	organizationId: string,
	clinicId: string,
): Promise<{ id: string; name: string }> {
	const [branch] = await tx
		.select({ id: clinics.id, name: clinics.name })
		.from(clinics)
		.where(and(eq(clinics.id, clinicId), eq(clinics.organizationId, organizationId)))
		.limit(1);

	if (!branch) {
		throw new ConfigBundleNotFoundError("Выбранный филиал не найден в текущей организации.");
	}
	return branch;
}

export async function exportClinicConfigBundle(input: {
	readonly organizationId: string;
	readonly clinicId?: string | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ClinicConfigBundleV2> {
	const run = async (tx: TenantDb): Promise<ClinicConfigBundleV2> => {
		const [org] = await tx
			.select({
				id: organizations.id,
				name: organizations.name,
				workspaceFeatureFlags: organizations.workspaceFeatureFlags,
			})
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.limit(1);

		if (!org) {
			throw new ConfigBundleNotFoundError("Организация не найдена.");
		}

		let branchName: string | null = null;
		if (input.clinicId) {
			const branch = await assertBranchInOrg(tx, input.organizationId, input.clinicId);
			branchName = branch.name;
		}

		const resolved = await resolveEffectiveSettings(input.organizationId, {
			branchId: input.clinicId,
			tx,
		});

		const exportedSettings: Record<string, unknown> = {};
		const requiredSecretKeysSet = new Set<string>();

		for (const def of SETTINGS_REGISTRY) {
			if (def.isSecret) {
				requiredSecretKeysSet.add(def.key);
				continue;
			}
			if (isProtectedSettingKey(def.key, def)) {
				continue;
			}
			const entry = resolved[def.key];
			exportedSettings[def.key] = entry ? entry.value : def.defaultValue;
		}

		// Собираем ТОЛЬКО имена секретных ключей из сейфа (без ciphertext, maskedHint и значений).
		const secretKeyRows = await tx
			.select({ secretKey: clinicEncryptedSecrets.secretKey })
			.from(clinicEncryptedSecrets)
			.where(eq(clinicEncryptedSecrets.organizationId, input.organizationId));

		for (const row of secretKeyRows) {
			if (row.secretKey.trim().length > 0) {
				requiredSecretKeysSet.add(row.secretKey);
			}
		}

		const chairConditions = [
			eq(chairs.organizationId, input.organizationId),
			eq(chairs.isActive, true),
		];
		if (input.clinicId) {
			chairConditions.push(eq(chairs.clinicId, input.clinicId));
		}

		const chairRows = await tx
			.select({
				name: chairs.name,
				specializations: chairs.specializations,
				workingHours: chairs.workingHours,
			})
			.from(chairs)
			.where(and(...chairConditions))
			.orderBy(asc(chairs.name));

		const exportedChairs = chairRows.map((row) => ({
			name: row.name,
			...(row.specializations ? { specialty: row.specializations } : {}),
			...(row.workingHours !== null && row.workingHours !== undefined
				? { workingHours: row.workingHours }
				: {}),
		}));

		const roleMatrixOverrides = readSanitizedRoleMatrixOverrides(org.workspaceFeatureFlags);

		return clinicConfigBundleV2Schema.parse({
			schemaVersion: 2,
			exportedAt: new Date().toISOString(),
			sourceOrganizationName: org.name,
			sourceBranchName: branchName,
			scope: input.clinicId ? "branch" : "org",
			settings: exportedSettings,
			...(roleMatrixOverrides ? { roleMatrixOverrides } : {}),
			...(exportedChairs.length > 0 ? { chairs: exportedChairs } : {}),
			requiredSecretKeys: Array.from(requiredSecretKeysSet).sort(),
		});
	};

	return input.tx
		? run(input.tx)
		: withTenantReadCtx(input.organizationId, run);
}

export async function previewConfigBundleDiff(input: {
	readonly organizationId: string;
	readonly sourceClinicId?: string | undefined;
	readonly sourceBundle?: ClinicConfigBundleV2 | undefined;
	readonly targetClinicId?: string | null | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigBundleDiffReport> {
	const run = async (tx: TenantDb): Promise<ConfigBundleDiffReport> => {
		let sourceBundle: ClinicConfigBundleV2;
		if (input.sourceBundle) {
			sourceBundle = input.sourceBundle;
		} else if (input.sourceClinicId) {
			sourceBundle = await exportClinicConfigBundle({
				organizationId: input.organizationId,
				clinicId: input.sourceClinicId,
				tx,
			});
		} else {
			sourceBundle = await exportClinicConfigBundle({
				organizationId: input.organizationId,
				tx,
			});
		}

		const targetClinicId = input.targetClinicId ?? null;
		const targetScope: SettingScopeType = targetClinicId ? "branch" : "org";
		let targetBranchName: string | null = null;
		if (targetClinicId) {
			const branch = await assertBranchInOrg(tx, input.organizationId, targetClinicId);
			targetBranchName = branch.name;
		}

		const targetScopeId = targetClinicId ?? input.organizationId;

		const [targetOrg] = await tx
			.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.limit(1);

		const targetResolved = await resolveEffectiveSettings(input.organizationId, {
			branchId: targetClinicId ?? undefined,
			tx,
		});

		const explicitTargetRows = await tx
			.select({
				settingKey: clinicSettingsV2.settingKey,
			})
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, input.organizationId),
					eq(clinicSettingsV2.scopeType, targetScope),
					eq(clinicSettingsV2.scopeId, targetScopeId),
				),
			);
		const explicitTargetKeys = new Set(explicitTargetRows.map((r) => r.settingKey));

		const added: ConfigDiffEntry[] = [];
		const changed: ConfigDiffEntry[] = [];
		const unchanged: ConfigDiffUnchangedEntry[] = [];
		const skippedProtectedKeys: ConfigDiffSkippedEntry[] = [];

		for (const [key, nextValue] of Object.entries(sourceBundle.settings)) {
			const def = SETTINGS_BY_KEY.get(key);
			if (isProtectedSettingKey(key, def)) {
				skippedProtectedKeys.push({
					key,
					titleRu: def?.titleRu ?? key,
					reasonRu: def?.isSecret
						? "Секретный ключ переносится вручную через защищённый сейф."
						: "Параметр исключён из шаблона конфигурации для безопасности.",
				});
				continue;
			}
			if (!def) continue;

			if (!def.allowedScopes.includes(targetScope)) {
				skippedProtectedKeys.push({
					key,
					titleRu: def.titleRu,
					reasonRu:
						targetScope === "branch"
							? "Параметр задаётся на уровне организации или рабочего места, а не филиала."
							: "Параметр не применим к уровню организации.",
				});
				continue;
			}

			const parsedValue = def.schema.safeParse(nextValue);
			if (!parsedValue.success) {
				skippedProtectedKeys.push({
					key,
					titleRu: def.titleRu,
					reasonRu: "Значение не прошло проверку схемы параметра.",
				});
				continue;
			}

			const currentEntry = targetResolved[key];
			const currentValue = currentEntry ? currentEntry.value : def.defaultValue;
			if (stableValuesEqual(currentValue, parsedValue.data)) {
				unchanged.push({
					key,
					titleRu: def.titleRu,
					section: def.section,
					value: currentValue,
				});
				continue;
			}

			const diffEntry: ConfigDiffEntry = {
				key,
				titleRu: def.titleRu,
				section: def.section,
				subsection: def.subsection,
				riskLevel: resolveRiskLevel(def),
				currentValue,
				nextValue: parsedValue.data,
			};

			if (explicitTargetKeys.has(key)) {
				changed.push(diffEntry);
			} else {
				added.push(diffEntry);
			}
		}

		const currentRoleMatrix = readSanitizedRoleMatrixOverrides(
			targetOrg?.workspaceFeatureFlags,
		);
		const roleMatrixChanged =
			targetScope === "org" &&
			Boolean(sourceBundle.roleMatrixOverrides) &&
			!stableValuesEqual(currentRoleMatrix ?? {}, sourceBundle.roleMatrixOverrides ?? {});

		return {
			targetScope,
			targetClinicId,
			targetBranchName,
			sourceBundle,
			added,
			changed,
			unchanged,
			skippedProtectedKeys,
			requiredSecretKeys: sourceBundle.requiredSecretKeys,
			roleMatrixChanged,
		};
	};

	return input.tx
		? run(input.tx)
		: withTenantReadCtx(input.organizationId, run);
}

export async function applyConfigBundleInTx(input: {
	readonly organizationId: string;
	readonly targetClinicId?: string | null | undefined;
	readonly selectedKeys: readonly string[];
	readonly bundle: ClinicConfigBundleV2;
	readonly applyRoleMatrix?: boolean | undefined;
	readonly reason?: string | undefined;
	readonly actorUserId?: string | null | undefined;
	readonly actorDisplayName?: string | null | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigBundleApplyResult> {
	const run = async (tx: TenantDb): Promise<ConfigBundleApplyResult> => {
		const targetClinicId = input.targetClinicId ?? null;
		const targetScope: SettingScopeType = targetClinicId ? "branch" : "org";
		const targetScopeId = targetClinicId ?? input.organizationId;

		if (targetClinicId) {
			await assertBranchInOrg(tx, input.organizationId, targetClinicId);
		}

		const items: SettingsBatchUpdateItem[] = [];
		const skippedProtectedKeys: ConfigDiffSkippedEntry[] = [];
		const seenKeys = new Set<string>();

		for (const key of input.selectedKeys) {
			if (seenKeys.has(key)) continue;
			seenKeys.add(key);

			const def = SETTINGS_BY_KEY.get(key);
			if (isProtectedSettingKey(key, def)) {
				skippedProtectedKeys.push({
					key,
					titleRu: def?.titleRu ?? key,
					reasonRu: "Секретный или защищённый параметр не может быть перезаписан через конфигурационный пакет.",
				});
				continue;
			}
			if (!def) continue;

			if (!def.allowedScopes.includes(targetScope)) {
				skippedProtectedKeys.push({
					key,
					titleRu: def.titleRu,
					reasonRu:
						targetScope === "branch"
							? "Параметр задаётся на уровне организации и пропущен при применении к филиалу."
							: "Параметр не применим к уровню организации.",
				});
				continue;
			}

			if (!(key in input.bundle.settings)) {
				skippedProtectedKeys.push({
					key,
					titleRu: def.titleRu,
					reasonRu: "Ключ отсутствует в переданном конфигурационном пакете.",
				});
				continue;
			}

			const rawValue = input.bundle.settings[key];
			const parsed = def.schema.safeParse(rawValue);
			if (!parsed.success) {
				throw new ConfigBundleValidationError(
					`Недопустимое значение для "${def.titleRu}" (${key}): ${parsed.error.issues[0]?.message ?? "ошибка схемы"}`,
				);
			}

			items.push({
				scopeType: targetScope,
				scopeId: targetScopeId,
				key,
				value: parsed.data,
			});
		}

		let batchId: string | null = null;
		let appliedKeys: string[] = [];

		if (items.length > 0) {
			const batchResult = await applySettingsBatchUpdate({
				organizationId: input.organizationId,
				items,
				changeSource: "branch_clone",
				actorUserId: input.actorUserId,
				actorDisplayName: input.actorDisplayName,
				reason:
					input.reason ??
					(targetClinicId
						? `Клонирование конфигурации в филиал (${input.bundle.sourceOrganizationName})`
						: `Импорт конфигурации организации (${input.bundle.sourceOrganizationName})`),
				tx,
			});
			batchId = batchResult.batchId;
			appliedKeys = batchResult.updatedKeys;
		}

		let roleMatrixUpdated = false;
		if (
			input.applyRoleMatrix === true &&
			targetScope === "org" &&
			input.bundle.roleMatrixOverrides
		) {
			const parsedMatrix = roleMatrixOverridesSchema.safeParse(
				input.bundle.roleMatrixOverrides,
			);
			if (!parsedMatrix.success) {
				throw new ConfigBundleValidationError(
					"Некорректная структура матрицы прав доступа в конфигурационном пакете.",
				);
			}
			const [org] = await tx
				.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, input.organizationId))
				.orderBy(asc(organizations.id))
				.for("update")
				.limit(1);

			if (org) {
				const existingFlags = isPlainRecord(org.workspaceFeatureFlags)
					? org.workspaceFeatureFlags
					: {};
				await tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							...existingFlags,
							roleMatrixOverrides: parsedMatrix.data,
						},
						updatedAt: new Date(),
					})
					.where(eq(organizations.id, input.organizationId));
				roleMatrixUpdated = true;
			}
		}

		return {
			batchId,
			targetScope,
			targetClinicId,
			appliedCount: appliedKeys.length,
			appliedKeys,
			roleMatrixUpdated,
			skippedProtectedKeys,
		};
	};

	const result = input.tx
		? await run(input.tx)
		: await withTenantWriteCtx(input.organizationId, run);

	if (result.roleMatrixUpdated) {
		invalidateRoleMatrixCache(input.organizationId);
		invalidateStaffSessionCache(undefined, input.organizationId);
	}

	return result;
}
