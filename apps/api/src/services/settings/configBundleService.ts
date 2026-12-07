/**
 * apps/api/src/services/settings/configBundleService.ts
 *
 * Config-as-Code & Branch Clone (S6):
 * - Экспорт санитизированного снимка конфигурации клиники/филиала (без секретов, ПДн и паролей)
 * - Предпросмотр структурированного Diff в READ ONLY транзакции
 * - Атомарное применение выбранных настроек в одной READ WRITE транзакции с единым batch_id для Undo
 */

import crypto from "node:crypto";
import {
	buildConfigAuditSummaryLineRu,
	clinicConfigBundleV2Schema,
	configAuditSnapshotSchema,
	formatConfigSettingValueRu,
	isConfigAuditSensitiveKey,
	SETTINGS_BY_KEY,
	SETTINGS_REGISTRY,
	staffRoleSchema,
	type ClinicConfigBundleV2,
	type ConfigAuditSnapshot,
	type ConfigAuditSnapshotDiffItem,
	type SettingDefinition,
	type SettingScopeType,
} from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	chairs,
	clinicalAuditLogs,
	clinicEncryptedSecrets,
	clinics,
	clinicSettingsV2,
	organizations,
	settingsAuditLog,
	users,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/permissionGuards.js";
import {
	applySettingsBatchUpdate,
	resolveEffectiveSettings,
	ROLE_MATRIX_OVERRIDES_SETTING_KEY,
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
	readonly summaryLineRu: string | null;
	readonly auditSnapshot: ConfigAuditSnapshot | null;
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

		let targetBranchName: string | null = null;
		if (targetClinicId) {
			const branch = await assertBranchInOrg(tx, input.organizationId, targetClinicId);
			targetBranchName = branch.name;
		}

		const effectiveBefore = await resolveEffectiveSettings(input.organizationId, {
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

		const items: SettingsBatchUpdateItem[] = [];
		const skippedProtectedKeys: ConfigDiffSkippedEntry[] = [];
		const addedSnapshotItems: ConfigAuditSnapshotDiffItem[] = [];
		const changedSnapshotItems: ConfigAuditSnapshotDiffItem[] = [];
		const seenKeys = new Set<string>();

		for (const key of input.selectedKeys) {
			if (seenKeys.has(key)) continue;
			seenKeys.add(key);

			const def = SETTINGS_BY_KEY.get(key);
			if (isProtectedSettingKey(key, def) || isConfigAuditSensitiveKey(key)) {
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

			const currentEntry = effectiveBefore[key];
			const beforeValue = currentEntry ? currentEntry.value : def.defaultValue;
			const afterValue = parsed.data;
			const diffItem: ConfigAuditSnapshotDiffItem = {
				key,
				titleRu: def.titleRu,
				section: def.section,
				subsection: def.subsection,
				riskLevel: resolveRiskLevel(def),
				beforeValue,
				afterValue,
				beforeTextRu: formatConfigSettingValueRu(beforeValue),
				afterTextRu: formatConfigSettingValueRu(afterValue),
			};
			if (explicitTargetKeys.has(key)) {
				changedSnapshotItems.push(diffItem);
			} else {
				addedSnapshotItems.push(diffItem);
			}

			items.push({
				scopeType: targetScope,
				scopeId: targetScopeId,
				key,
				value: afterValue,
			});
		}

		const willAttemptRoleMatrix =
			input.applyRoleMatrix === true &&
			targetScope === "org" &&
			Boolean(input.bundle.roleMatrixOverrides);

		const batchId =
			items.length > 0 || willAttemptRoleMatrix ? crypto.randomUUID() : null;
		const resolvedReason =
			input.reason ??
			(targetBranchName
				? `Клонирование конфигурации в филиал «${targetBranchName}» (${input.bundle.sourceOrganizationName})`
				: targetClinicId
					? `Клонирование конфигурации в филиал (${input.bundle.sourceOrganizationName})`
					: `Применение конфигурации организации (${input.bundle.sourceOrganizationName})`);

		let appliedKeys: string[] = [];

		if (items.length > 0 && batchId) {
			const batchResult = await applySettingsBatchUpdate({
				organizationId: input.organizationId,
				items,
				changeSource: "branch_clone",
				batchId,
				actorUserId: input.actorUserId,
				actorDisplayName: input.actorDisplayName,
				reason: resolvedReason,
				tx,
			});
			appliedKeys = batchResult.updatedKeys;
		}

		let roleMatrixUpdated = false;
		if (
			input.applyRoleMatrix === true &&
			targetScope === "org" &&
			input.bundle.roleMatrixOverrides &&
			batchId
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
				const previousRoleMatrix = readSanitizedRoleMatrixOverrides(
					org.workspaceFeatureFlags,
				);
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

				await tx.insert(settingsAuditLog).values({
					organizationId: input.organizationId,
					batchId,
					scopeType: "org",
					scopeId: input.organizationId,
					settingKey: ROLE_MATRIX_OVERRIDES_SETTING_KEY,
					isSecret: false,
					oldValueJson: previousRoleMatrix ?? null,
					newValueJson: parsedMatrix.data,
					changeSource: "branch_clone",
					actorUserId: input.actorUserId ?? null,
					actorDisplayName: input.actorDisplayName ?? null,
					reason: resolvedReason,
				});

				roleMatrixUpdated = true;
			}
		}

		let summaryLineRu: string | null = null;
		let auditSnapshot: ConfigAuditSnapshot | null = null;
		const effectiveBatchId =
			batchId && (appliedKeys.length > 0 || roleMatrixUpdated) ? batchId : null;

		if (effectiveBatchId) {
			const appliedAt = new Date();
			let validAuditActorId: string | null = null;
			if (input.actorUserId) {
				const [existingActor] = await tx
					.select({ id: users.id })
					.from(users)
					.where(
						and(
							eq(users.id, input.actorUserId),
							eq(users.organizationId, input.organizationId),
						),
					)
					.limit(1);
				if (existingActor) {
					validAuditActorId = existingActor.id;
				}
			}

			summaryLineRu = buildConfigAuditSummaryLineRu({
				targetScope,
				targetBranchName,
				added: addedSnapshotItems,
				changed: changedSnapshotItems,
				roleMatrixUpdated,
			});

			auditSnapshot = configAuditSnapshotSchema.parse({
				batchId: effectiveBatchId,
				targetScope,
				targetClinicId,
				targetBranchName,
				sourceOrganizationName: input.bundle.sourceOrganizationName,
				sourceBranchName: input.bundle.sourceBranchName ?? null,
				actorUserId: validAuditActorId,
				actorDisplayName: input.actorDisplayName ?? null,
				appliedAt: appliedAt.toISOString(),
				appliedCount: appliedKeys.length,
				roleMatrixUpdated,
				revertedAt: null,
				revertBatchId: null,
				reason: resolvedReason,
				summaryLineRu,
				added: addedSnapshotItems,
				changed: changedSnapshotItems,
				skippedProtectedCount: skippedProtectedKeys.length,
			});

			await recordAuditEventInDb(
				input.organizationId,
				{
					entityType: "config_bundle",
					entityId: effectiveBatchId,
					action: "config_bundle.apply",
					reason: summaryLineRu,
					actorUserId: validAuditActorId,
				},
				tx,
			);

			await tx.insert(clinicalAuditLogs).values({
				id: crypto.randomUUID(),
				organizationId: input.organizationId,
				actorUserId: validAuditActorId,
				userId: validAuditActorId,
				actorLogin: input.actorDisplayName ?? null,
				eventType: "CONFIG_BUNDLE_APPLY",
				action: "CONFIG_BUNDLE_APPLY",
				resourceType: "config_bundle",
				entityType: "config_bundle",
				entityId: effectiveBatchId,
				meta: auditSnapshot,
				createdAt: appliedAt,
			});
		}

		return {
			batchId: effectiveBatchId,
			targetScope,
			targetClinicId,
			appliedCount: appliedKeys.length,
			appliedKeys,
			roleMatrixUpdated,
			skippedProtectedKeys,
			summaryLineRu,
			auditSnapshot,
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

function sanitizeAuditSnapshotDiffItems(
	items: readonly ConfigAuditSnapshotDiffItem[],
): ConfigAuditSnapshotDiffItem[] {
	return items.filter((item) => {
		const def = SETTINGS_BY_KEY.get(item.key);
		return !isProtectedSettingKey(item.key, def) && !isConfigAuditSensitiveKey(item.key);
	});
}

function buildFallbackSnapshotFromSettingsAuditRows(input: {
	readonly batchId: string;
	readonly rows: ReadonlyArray<typeof settingsAuditLog.$inferSelect>;
	readonly orgName: string;
	readonly branchNamesById: ReadonlyMap<string, string>;
}): ConfigAuditSnapshot | null {
	const first = input.rows[0];
	if (!first) return null;

	const targetScope: "org" | "branch" =
		first.scopeType === "branch" ? "branch" : "org";
	const targetClinicId = targetScope === "branch" ? first.scopeId : null;
	const targetBranchName =
		targetClinicId ? (input.branchNamesById.get(targetClinicId) ?? null) : null;

	const added: ConfigAuditSnapshotDiffItem[] = [];
	const changed: ConfigAuditSnapshotDiffItem[] = [];
	let roleMatrixUpdated = false;
	let revertedAt: string | null = null;
	let revertBatchId: string | null = null;

	for (const row of input.rows) {
		if (row.revertedAt && !revertedAt) {
			revertedAt = row.revertedAt.toISOString();
			revertBatchId = row.revertBatchId ?? null;
		}
		if (row.settingKey === ROLE_MATRIX_OVERRIDES_SETTING_KEY) {
			roleMatrixUpdated = true;
			continue;
		}
		const def = SETTINGS_BY_KEY.get(row.settingKey);
		if (row.isSecret || isProtectedSettingKey(row.settingKey, def) || isConfigAuditSensitiveKey(row.settingKey)) {
			continue;
		}
		if (!def) continue;

		const item: ConfigAuditSnapshotDiffItem = {
			key: row.settingKey,
			titleRu: def.titleRu,
			section: def.section,
			subsection: def.subsection,
			riskLevel: resolveRiskLevel(def),
			beforeValue: row.oldValueJson ?? def.defaultValue,
			afterValue: row.newValueJson,
			beforeTextRu: formatConfigSettingValueRu(row.oldValueJson, {
				isSecret: row.isSecret,
				emptyLabel: "По умолчанию",
			}),
			afterTextRu: formatConfigSettingValueRu(row.newValueJson, {
				isSecret: row.isSecret,
				emptyLabel: "По умолчанию",
			}),
		};
		if (row.oldValueJson === null) {
			added.push(item);
		} else {
			changed.push(item);
		}
	}

	const summaryLineRu = buildConfigAuditSummaryLineRu({
		targetScope,
		targetBranchName,
		added,
		changed,
		roleMatrixUpdated,
	});

	return configAuditSnapshotSchema.parse({
		batchId: input.batchId,
		targetScope,
		targetClinicId,
		targetBranchName,
		sourceOrganizationName: input.orgName,
		sourceBranchName: null,
		actorUserId: first.actorUserId ?? null,
		actorDisplayName: first.actorDisplayName ?? null,
		appliedAt: first.createdAt.toISOString(),
		appliedCount: added.length + changed.length,
		roleMatrixUpdated,
		revertedAt,
		revertBatchId,
		reason: first.reason ?? null,
		summaryLineRu,
		added,
		changed,
		skippedProtectedCount: 0,
	});
}

export async function listConfigBundleAuditSnapshots(input: {
	readonly organizationId: string;
	readonly limit?: number | undefined;
	readonly targetClinicId?: string | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigAuditSnapshot[]> {
	const limit = Math.min(Math.max(input.limit ?? 30, 1), 100);

	const run = async (tx: TenantDb): Promise<ConfigAuditSnapshot[]> => {
		const clinicalRows = await tx
			.select()
			.from(clinicalAuditLogs)
			.where(
				and(
					eq(clinicalAuditLogs.organizationId, input.organizationId),
					eq(clinicalAuditLogs.entityType, "config_bundle"),
					eq(clinicalAuditLogs.action, "CONFIG_BUNDLE_APPLY"),
				),
			)
			.orderBy(desc(clinicalAuditLogs.createdAt), desc(clinicalAuditLogs.id))
			.limit(limit * 2);

		const snapshotsByBatch = new Map<string, ConfigAuditSnapshot>();
		const snapshotBatchIds: string[] = [];

		for (const row of clinicalRows) {
			const parsed = configAuditSnapshotSchema.safeParse(row.meta);
			if (!parsed.success) continue;
			const snap = parsed.data;
			if (input.targetClinicId && snap.targetClinicId !== input.targetClinicId) {
				continue;
			}
			const cleanAdded = sanitizeAuditSnapshotDiffItems(snap.added);
			const cleanChanged = sanitizeAuditSnapshotDiffItems(snap.changed);
			const cleaned: ConfigAuditSnapshot = {
				...snap,
				added: cleanAdded,
				changed: cleanChanged,
				summaryLineRu: buildConfigAuditSummaryLineRu({
					targetScope: snap.targetScope,
					targetBranchName: snap.targetBranchName,
					added: cleanAdded,
					changed: cleanChanged,
					roleMatrixUpdated: snap.roleMatrixUpdated,
				}),
			};
			snapshotsByBatch.set(cleaned.batchId, cleaned);
			snapshotBatchIds.push(cleaned.batchId);
		}

		// Подтягиваем актуальный статус отката (revertedAt / revertBatchId) из settings_audit_log.
		if (snapshotBatchIds.length > 0) {
			const auditStatusRows = await tx
				.select({
					batchId: settingsAuditLog.batchId,
					revertedAt: settingsAuditLog.revertedAt,
					revertBatchId: settingsAuditLog.revertBatchId,
				})
				.from(settingsAuditLog)
				.where(
					and(
						eq(settingsAuditLog.organizationId, input.organizationId),
						inArray(settingsAuditLog.batchId, snapshotBatchIds),
					),
				);

			for (const statusRow of auditStatusRows) {
				if (!statusRow.revertedAt) continue;
				const currentSnap = snapshotsByBatch.get(statusRow.batchId);
				if (currentSnap && !currentSnap.revertedAt) {
					snapshotsByBatch.set(statusRow.batchId, {
						...currentSnap,
						revertedAt: statusRow.revertedAt.toISOString(),
						revertBatchId: statusRow.revertBatchId ?? null,
					});
				}
			}
		}

		// Добираем исторические пакеты branch_clone из settings_audit_log, если снимков меньше лимита.
		if (snapshotsByBatch.size < limit) {
			const legacyRows = await tx
				.select()
				.from(settingsAuditLog)
				.where(
					and(
						eq(settingsAuditLog.organizationId, input.organizationId),
						eq(settingsAuditLog.changeSource, "branch_clone"),
					),
				)
				.orderBy(desc(settingsAuditLog.createdAt), desc(settingsAuditLog.id))
				.limit(limit * 10);

			const missingByBatch = new Map<string, Array<typeof settingsAuditLog.$inferSelect>>();
			for (const row of legacyRows) {
				if (snapshotsByBatch.has(row.batchId)) continue;
				if (input.targetClinicId && (row.scopeType !== "branch" || row.scopeId !== input.targetClinicId)) {
					continue;
				}
				const list = missingByBatch.get(row.batchId);
				if (list) {
					list.push(row);
				} else {
					missingByBatch.set(row.batchId, [row]);
				}
			}

			if (missingByBatch.size > 0) {
				const [orgRow] = await tx
					.select({ name: organizations.name })
					.from(organizations)
					.where(eq(organizations.id, input.organizationId))
					.limit(1);
				const branchRows = await tx
					.select({ id: clinics.id, name: clinics.name })
					.from(clinics)
					.where(eq(clinics.organizationId, input.organizationId));
				const branchNamesById = new Map<string, string>(
					branchRows.map((b) => [b.id, b.name]),
				);

				for (const [batchId, rows] of missingByBatch.entries()) {
					const built = buildFallbackSnapshotFromSettingsAuditRows({
						batchId,
						rows,
						orgName: orgRow?.name ?? "Организация",
						branchNamesById,
					});
					if (built) {
						snapshotsByBatch.set(batchId, built);
					}
				}
			}
		}

		return Array.from(snapshotsByBatch.values())
			.sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
			.slice(0, limit);
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

export async function getConfigBundleAuditSnapshotByBatchId(input: {
	readonly organizationId: string;
	readonly batchId: string;
	readonly tx?: TenantDb | undefined;
}): Promise<ConfigAuditSnapshot | null> {
	const run = async (tx: TenantDb): Promise<ConfigAuditSnapshot | null> => {
		const [clinicalRow] = await tx
			.select()
			.from(clinicalAuditLogs)
			.where(
				and(
					eq(clinicalAuditLogs.organizationId, input.organizationId),
					eq(clinicalAuditLogs.entityType, "config_bundle"),
					eq(clinicalAuditLogs.action, "CONFIG_BUNDLE_APPLY"),
					eq(clinicalAuditLogs.entityId, input.batchId),
				),
			)
			.orderBy(desc(clinicalAuditLogs.createdAt))
			.limit(1);

		const auditRows = await tx
			.select()
			.from(settingsAuditLog)
			.where(
				and(
					eq(settingsAuditLog.organizationId, input.organizationId),
					eq(settingsAuditLog.batchId, input.batchId),
				),
			)
			.orderBy(desc(settingsAuditLog.createdAt));

		if (clinicalRow) {
			const parsed = configAuditSnapshotSchema.safeParse(clinicalRow.meta);
			if (parsed.success) {
				const snap = parsed.data;
				const cleanAdded = sanitizeAuditSnapshotDiffItems(snap.added);
				const cleanChanged = sanitizeAuditSnapshotDiffItems(snap.changed);
				const revertedRow = auditRows.find((r) => r.revertedAt !== null);
				return {
					...snap,
					added: cleanAdded,
					changed: cleanChanged,
					revertedAt: revertedRow?.revertedAt
						? revertedRow.revertedAt.toISOString()
						: snap.revertedAt,
					revertBatchId: revertedRow?.revertBatchId ?? snap.revertBatchId,
					summaryLineRu: buildConfigAuditSummaryLineRu({
						targetScope: snap.targetScope,
						targetBranchName: snap.targetBranchName,
						added: cleanAdded,
						changed: cleanChanged,
						roleMatrixUpdated: snap.roleMatrixUpdated,
					}),
				};
			}
		}

		const branchCloneRows = auditRows.filter((r) => r.changeSource === "branch_clone");
		if (branchCloneRows.length === 0) {
			return null;
		}

		const [orgRow] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.limit(1);
		const branchRows = await tx
			.select({ id: clinics.id, name: clinics.name })
			.from(clinics)
			.where(eq(clinics.organizationId, input.organizationId));
		const branchNamesById = new Map<string, string>(
			branchRows.map((b) => [b.id, b.name]),
		);

		return buildFallbackSnapshotFromSettingsAuditRows({
			batchId: input.batchId,
			rows: branchCloneRows,
			orgName: orgRow?.name ?? "Организация",
			branchNamesById,
		});
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}
