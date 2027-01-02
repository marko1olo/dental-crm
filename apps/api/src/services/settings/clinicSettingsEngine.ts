/**
 * apps/api/src/services/settings/clinicSettingsEngine.ts
 *
 * Единый движок 4-уровневых настроек DENTE CRM (`User > Workstation > Branch > Org > Default`),
 * атомарных пакетных обновлений с журналом `settings_audit_log`, 1-клик откатом батча,
 * и уведомлениями PostgreSQL (`NOTIFY dente_settings_changed`).
 */

import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	cisCurrencyCodeSchema,
	findCurrencySpec,
	getCisCurrencyConfig,
	isIsoCountryCode,
	isIsoCurrencyCode,
	SETTINGS_BY_KEY,
	SETTINGS_REGISTRY,
	type SettingScopeType,
} from "@dental/shared";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	chairs,
	clinics,
	clinicSettingsV2,
	organizations,
	payments,
	settingsAuditLog,
	workstationProfiles,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/permissionGuards.js";

export const ROLE_MATRIX_OVERRIDES_SETTING_KEY = "team.rbac.role_matrix_overrides";

const ORG_LOCALIZATION_MIRROR_KEYS: ReadonlySet<string> = new Set([
	"clinic.localization.country_code",
	"clinic.localization.default_locale",
	"clinic.localization.currency_code",
]);

export function resolveOrgCurrencyMirrorDigits(
	currencyCode: string,
): { minorUnitDigits: 0 | 2 | 3; displayFractionDigits: 0 | 2 | 3 } | null {
	const parsedCis = cisCurrencyCodeSchema.safeParse(currencyCode);
	if (parsedCis.success) {
		const cisCfg = getCisCurrencyConfig(parsedCis.data);
		return {
			minorUnitDigits: cisCfg.minorUnitDigits,
			displayFractionDigits: cisCfg.displayFractionDigits,
		};
	}
	const spec = findCurrencySpec(currencyCode);
	if (!spec) {
		return null;
	}
	const minorUnitDigits = spec.minorUnitDigits;
	const displayFractionDigits = spec.defaultDisplayFractionDigits;
	if (
		(minorUnitDigits !== 0 && minorUnitDigits !== 2 && minorUnitDigits !== 3) ||
		(displayFractionDigits !== 0 && displayFractionDigits !== 2 && displayFractionDigits !== 3)
	) {
		throw new SettingsEngineValidationError(
			`Недопустимая точность валюты "${currencyCode}" (допустимы 0, 2 или 3 знака после запятой).`,
		);
	}
	return {
		minorUnitDigits,
		displayFractionDigits,
	};
}

function normalizeOrgDefaultLocaleForSettings(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed || trimmed === "ru") return null;
	return trimmed;
}

const SETTINGS_REGISTRY_BY_KEY = SETTINGS_BY_KEY;

const CASCADE_ORDER: readonly SettingScopeType[] = [
	"user",
	"workstation",
	"branch",
	"org",
];

export type SettingsChangeSource =
	| "ui"
	| "onboarding"
	| "ai_copilot"
	| "json_import"
	| "branch_clone"
	| "rollback"
	| "api";

export interface ResolveSettingsContext {
	branchId?: string | null | undefined;
	workstationId?: string | null | undefined;
	userId?: string | null | undefined;
	section?: string | undefined;
	keys?: readonly string[] | undefined;
	tx?: TenantDb | undefined;
}

export interface EffectiveSettingEntry {
	key: string;
	value: unknown;
	effectiveScope: SettingScopeType | "default";
	effectiveScopeId: string | null;
	valueVersion: number;
	updatedAt: string | null;
}

export async function resolveEffectiveSettings(
	organizationId: string,
	ctx: ResolveSettingsContext = {},
): Promise<Record<string, EffectiveSettingEntry>> {
	const scopeIds = new Map<SettingScopeType, string>([["org", organizationId]]);
	if (ctx.branchId) scopeIds.set("branch", ctx.branchId);
	if (ctx.workstationId) scopeIds.set("workstation", ctx.workstationId);
	if (ctx.userId) scopeIds.set("user", ctx.userId);

	const run = async (tx: TenantDb) => {
		const conditions = [
			eq(clinicSettingsV2.organizationId, organizationId),
			inArray(clinicSettingsV2.scopeId, Array.from(new Set(scopeIds.values()))),
		];
		if (ctx.keys && ctx.keys.length > 0) {
			conditions.push(inArray(clinicSettingsV2.settingKey, [...ctx.keys]));
		}

		const rows = await tx
			.select()
			.from(clinicSettingsV2)
			.where(and(...conditions));

		const rowsByKey = new Map<
			string,
			Array<typeof clinicSettingsV2.$inferSelect>
		>();
		for (const row of rows) {
			const bucket = rowsByKey.get(row.settingKey);
			if (bucket) {
				bucket.push(row);
			} else {
				rowsByKey.set(row.settingKey, [row]);
			}
		}

		const resolved: Record<string, EffectiveSettingEntry> = {};

		const defs = ctx.keys?.length
			? SETTINGS_REGISTRY.filter((def) => ctx.keys?.includes(def.key))
			: ctx.section
				? SETTINGS_REGISTRY.filter((def) => def.section === ctx.section)
				: SETTINGS_REGISTRY;

		const missingOrgLocalizationKeys = defs.some(
			(def) =>
				ORG_LOCALIZATION_MIRROR_KEYS.has(def.key) &&
				(rowsByKey.get(def.key)?.length ?? 0) === 0,
		);
		let orgLocaleMirror: {
			countryCode: string;
			defaultLocale: string;
			currencyCode: string;
			updatedAt: Date;
		} | null = null;
		if (missingOrgLocalizationKeys) {
			const [orgRow] = await tx
				.select({
					countryCode: organizations.countryCode,
					defaultLocale: organizations.defaultLocale,
					currencyCode: organizations.currencyCode,
					updatedAt: organizations.updatedAt,
				})
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			if (orgRow) {
				orgLocaleMirror = orgRow;
			}
		}

		for (const def of defs) {
			const candidates = rowsByKey.get(def.key) ?? [];
			let chosen: typeof clinicSettingsV2.$inferSelect | undefined;
			let chosenScope: SettingScopeType | undefined;
			for (const scopeType of CASCADE_ORDER) {
				const expectedScopeId = scopeIds.get(scopeType);
				if (!expectedScopeId) continue;
				const match = candidates.find(
					(row) => row.scopeType === scopeType && row.scopeId === expectedScopeId,
				);
				if (match) {
					chosen = match;
					chosenScope = scopeType;
					break;
				}
			}

			if (chosen && chosenScope) {
				resolved[def.key] = {
					key: def.key,
					value: chosen.valueJson,
					effectiveScope: chosenScope,
					effectiveScopeId: chosen.scopeId,
					valueVersion: chosen.valueVersion,
					updatedAt: chosen.updatedAt.toISOString(),
				};
				continue;
			}

			let mirroredValue: unknown = undefined;
			if (orgLocaleMirror) {
				if (
					def.key === "clinic.localization.country_code" &&
					orgLocaleMirror.countryCode &&
					orgLocaleMirror.countryCode !== "RU"
				) {
					mirroredValue = orgLocaleMirror.countryCode;
				} else if (def.key === "clinic.localization.default_locale") {
					const normalizedLocale = normalizeOrgDefaultLocaleForSettings(
						orgLocaleMirror.defaultLocale,
					);
					if (normalizedLocale && normalizedLocale !== "ru-RU") {
						mirroredValue = normalizedLocale;
					}
				} else if (
					def.key === "clinic.localization.currency_code" &&
					orgLocaleMirror.currencyCode &&
					orgLocaleMirror.currencyCode !== "RUB"
				) {
					mirroredValue = orgLocaleMirror.currencyCode;
				}
			}

			resolved[def.key] =
				mirroredValue !== undefined
					? {
							key: def.key,
							value: mirroredValue,
							effectiveScope: "org",
							effectiveScopeId: organizationId,
							valueVersion: 1,
							updatedAt: orgLocaleMirror
								? orgLocaleMirror.updatedAt.toISOString()
								: null,
						}
					: {
							key: def.key,
							value: def.defaultValue,
							effectiveScope: "default",
							effectiveScopeId: null,
							valueVersion: 0,
							updatedAt: null,
						};
		}

		// Also include custom persisted keys requested outside static registry if explicitly queried
		for (const [key, list] of rowsByKey.entries()) {
			if (resolved[key]) continue;
			if (ctx.section) continue;
			let chosen: typeof clinicSettingsV2.$inferSelect | undefined;
			let chosenScope: SettingScopeType | undefined;
			for (const scopeType of CASCADE_ORDER) {
				const expectedScopeId = scopeIds.get(scopeType);
				if (!expectedScopeId) continue;
				const match = list.find(
					(row) => row.scopeType === scopeType && row.scopeId === expectedScopeId,
				);
				if (match) {
					chosen = match;
					chosenScope = scopeType;
					break;
				}
			}
			if (chosen && chosenScope) {
				resolved[key] = {
					key,
					value: chosen.valueJson,
					effectiveScope: chosenScope,
					effectiveScopeId: chosen.scopeId,
					valueVersion: chosen.valueVersion,
					updatedAt: chosen.updatedAt.toISOString(),
				};
			}
		}

		return resolved;
	};

	return ctx.tx ? run(ctx.tx) : withTenantReadCtx(organizationId, run);
}

export interface SettingsBatchUpdateItem {
	scopeType: SettingScopeType;
	scopeId?: string | null | undefined;
	key: string;
	value?: unknown;
}

export class SettingsEngineValidationError extends Error {
	readonly statusCode: number;
	constructor(message: string, statusCode = 400) {
		super(message);
		this.name = "SettingsEngineValidationError";
		this.statusCode = statusCode;
	}
}

const SETTINGS_UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveTargetScopeId(
	organizationId: string,
	scopeType: SettingScopeType,
	explicitScopeId: string | null | undefined,
	actorUserId: string | null | undefined,
): string {
	if (scopeType === "org") {
		return organizationId;
	}
	if (scopeType === "user" && !explicitScopeId && actorUserId) {
		return actorUserId;
	}
	if (!explicitScopeId) {
		throw new SettingsEngineValidationError(
			`Для уровня "${scopeType}" требуется корректный scopeId.`,
		);
	}
	return explicitScopeId;
}

export async function applySettingsBatchUpdate(input: {
	organizationId: string;
	items: readonly SettingsBatchUpdateItem[];
	changeSource: SettingsChangeSource;
	batchId?: string | undefined;
	actorUserId?: string | null | undefined;
	actorDisplayName?: string | null | undefined;
	reason?: string | undefined;
	tx?: TenantDb | undefined;
}): Promise<{
	batchId: string;
	updatedCount: number;
	updatedKeys: string[];
}> {
	const batchId = input.batchId ?? crypto.randomUUID();

	const run = async (tx: TenantDb) => {
		const updatedKeys: string[] = [];
		const verifiedBranchIds = new Set<string>();
		const now = new Date();
		const preparedItems: Array<{
			scopeType: SettingScopeType;
			scopeId: string;
			key: string;
			normalizedValue: unknown;
			currencyDigits: { minorUnitDigits: 0 | 2 | 3; displayFractionDigits: 0 | 2 | 3 } | null;
		}> = [];

		// Phase 1: validate ALL items (incl. branch ownership & ISO codes) before any DB write,
		// so even callers that catch SettingsEngineValidationError inside an outer TX leave zero partial writes.
		for (const item of input.items) {
			const definition = SETTINGS_REGISTRY_BY_KEY.get(item.key);
			let normalizedValue = item.value;
			if (definition) {
				if (!definition.allowedScopes.includes(item.scopeType)) {
					throw new SettingsEngineValidationError(
						`Настройка "${item.key}" не поддерживает уровень "${item.scopeType}".`,
					);
				}
				const parsed = definition.schema.safeParse(item.value);
				if (!parsed.success) {
					throw new SettingsEngineValidationError(
						`Недопустимое значение для "${item.key}": ${parsed.error.issues[0]?.message ?? "ошибка валидации"}`,
					);
				}
				normalizedValue = parsed.data;
			}

			const scopeId = resolveTargetScopeId(
				input.organizationId,
				item.scopeType,
				item.scopeId,
				input.actorUserId,
			);

			if (item.scopeType === "branch" && !verifiedBranchIds.has(scopeId)) {
				if (!SETTINGS_UUID_PATTERN.test(scopeId)) {
					throw new SettingsEngineValidationError(
						`Некорректный идентификатор филиала "${scopeId}".`,
					);
				}
				const [branchRow] = await tx
					.select({ id: clinics.id })
					.from(clinics)
					.where(
						and(
							eq(clinics.id, scopeId),
							eq(clinics.organizationId, input.organizationId),
						),
					)
					.limit(1);
				if (!branchRow) {
					throw new SettingsEngineValidationError(
						`Филиал "${scopeId}" не найден в текущей клинике.`,
					);
				}
				verifiedBranchIds.add(scopeId);
			}

			let currencyDigits: { minorUnitDigits: 0 | 2 | 3; displayFractionDigits: 0 | 2 | 3 } | null = null;
			if (item.scopeType === "org" && ORG_LOCALIZATION_MIRROR_KEYS.has(item.key)) {
				if (item.key === "clinic.localization.country_code" && !isIsoCountryCode(normalizedValue)) {
					throw new SettingsEngineValidationError(
						`Некорректный код страны ISO 3166-1 alpha-2: "${String(normalizedValue)}".`,
					);
				}
				if (item.key === "clinic.localization.currency_code") {
					if (!isIsoCurrencyCode(normalizedValue)) {
						throw new SettingsEngineValidationError(
							`Некорректный код валюты ISO 4217: "${String(normalizedValue)}".`,
						);
					}
					currencyDigits = resolveOrgCurrencyMirrorDigits(normalizedValue);
				}
			}

			preparedItems.push({
				scopeType: item.scopeType,
				scopeId,
				key: item.key,
				normalizedValue,
				currencyDigits,
			});
		}

		// Phase 2: apply validated writes atomically
		for (const item of preparedItems) {
			const [existing] = await tx
				.select()
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, input.organizationId),
						eq(clinicSettingsV2.scopeType, item.scopeType),
						eq(clinicSettingsV2.scopeId, item.scopeId),
						eq(clinicSettingsV2.settingKey, item.key),
					),
				)
				.limit(1);

			const valueJsonToStore =
				item.normalizedValue === null
					? sql`'null'::jsonb`
					: typeof item.normalizedValue === "string"
						? sql`${JSON.stringify(item.normalizedValue)}::jsonb`
						: item.normalizedValue;

			await tx
				.insert(clinicSettingsV2)
				.values({
					organizationId: input.organizationId,
					scopeType: item.scopeType,
					scopeId: item.scopeId,
					settingKey: item.key,
					valueJson: valueJsonToStore,
					valueVersion: (existing?.valueVersion ?? 0) + 1,
					updatedByUserId: input.actorUserId ?? null,
					createdAt: now,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [
						clinicSettingsV2.organizationId,
						clinicSettingsV2.scopeType,
						clinicSettingsV2.scopeId,
						clinicSettingsV2.settingKey,
					],
					set: {
						valueJson: valueJsonToStore,
						valueVersion: (existing?.valueVersion ?? 0) + 1,
						updatedByUserId: input.actorUserId ?? null,
						updatedAt: now,
					},
				});

			await tx.insert(settingsAuditLog).values({
				organizationId: input.organizationId,
				batchId,
				scopeType: item.scopeType,
				scopeId: item.scopeId,
				settingKey: item.key,
				isSecret: false,
				oldValueJson: existing ? existing.valueJson : null,
				newValueJson: item.normalizedValue,
				changeSource: input.changeSource,
				actorUserId: input.actorUserId ?? null,
				actorDisplayName: input.actorDisplayName ?? null,
				reason: input.reason ?? null,
			});

			updatedKeys.push(item.key);

			// Mirror org-level localization columns safely inside the same tx
			// using ISO-3166-1 alpha-2 / ISO-4217 validation (DDL 0357 CHECK) without mutating currency after payments exist.
			if (item.scopeType === "org" && ORG_LOCALIZATION_MIRROR_KEYS.has(item.key)) {
				if (item.key === "clinic.localization.country_code" && typeof item.normalizedValue === "string") {
					await tx
						.update(organizations)
						.set({ countryCode: item.normalizedValue, updatedAt: now })
						.where(eq(organizations.id, input.organizationId));
				} else if (
					item.key === "clinic.localization.default_locale" &&
					typeof item.normalizedValue === "string" &&
					item.normalizedValue.length > 0 &&
					item.normalizedValue.length <= 16
				) {
					await tx
						.update(organizations)
						.set({ defaultLocale: item.normalizedValue, updatedAt: now })
						.where(eq(organizations.id, input.organizationId));
				} else if (item.key === "clinic.localization.currency_code" && typeof item.normalizedValue === "string") {
					const [existingPayment] = await tx
						.select({ id: payments.id })
						.from(payments)
						.where(eq(payments.organizationId, input.organizationId))
						.limit(1);
					if (!existingPayment) {
						await tx
							.update(organizations)
							.set({
								currencyCode: item.normalizedValue,
								...(item.currencyDigits !== null
									? {
											minorUnitDigits: item.currencyDigits.minorUnitDigits,
											displayFractionDigits: item.currencyDigits.displayFractionDigits,
										}
									: {}),
								updatedAt: now,
							})
							.where(eq(organizations.id, input.organizationId));
					}
				}
			}
		}

		if (updatedKeys.length > 0) {
			const notifyPayload = JSON.stringify({
				organizationId: input.organizationId,
				batchId,
				keys: updatedKeys,
			});
			await tx.execute(
				sql`SELECT pg_notify('dente_settings_changed', ${notifyPayload})`,
			);
		}

		return {
			batchId,
			updatedCount: updatedKeys.length,
			updatedKeys,
		};
	};

	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}

export async function listSettingsAuditLog(
	organizationId: string,
	options: {
		limit?: number | undefined;
		settingKey?: string | undefined;
		tx?: TenantDb | undefined;
	} = {},
) {
	const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
	const run = async (tx: TenantDb) => {
		const conditions = [eq(settingsAuditLog.organizationId, organizationId)];
		if (options.settingKey) {
			conditions.push(eq(settingsAuditLog.settingKey, options.settingKey));
		}
		const rows = await tx
			.select()
			.from(settingsAuditLog)
			.where(and(...conditions))
			.orderBy(desc(settingsAuditLog.createdAt), desc(settingsAuditLog.id))
			.limit(limit);

		return rows.map((row) => ({
			id: row.id,
			batchId: row.batchId,
			scopeType: row.scopeType,
			scopeId: row.scopeId,
			settingKey: row.settingKey,
			isSecret: row.isSecret,
			oldValueJson: row.isSecret ? null : row.oldValueJson,
			newValueJson: row.isSecret ? null : row.newValueJson,
			changeSource: row.changeSource,
			actorUserId: row.actorUserId,
			actorDisplayName: row.actorDisplayName,
			reason: row.reason,
			revertedAt: row.revertedAt ? row.revertedAt.toISOString() : null,
			revertedByUserId: row.revertedByUserId,
			revertBatchId: row.revertBatchId,
			createdAt: row.createdAt.toISOString(),
		}));
	};
	return options.tx ? run(options.tx) : withTenantReadCtx(organizationId, run);
}

export async function rollbackSettingsBatch(input: {
	organizationId: string;
	batchId: string;
	actorUserId?: string | null | undefined;
	actorDisplayName?: string | null | undefined;
	reason?: string | undefined;
	tx?: TenantDb | undefined;
}): Promise<{
	revertedCount: number;
	revertBatchId: string;
	revertedKeys: string[];
}> {
	const revertBatchId = crypto.randomUUID();
	const now = new Date();

	const run = async (tx: TenantDb) => {
		const entries = await tx
			.select()
			.from(settingsAuditLog)
			.where(
				and(
					eq(settingsAuditLog.organizationId, input.organizationId),
					eq(settingsAuditLog.batchId, input.batchId),
					isNull(settingsAuditLog.revertedAt),
				),
			)
			.orderBy(desc(settingsAuditLog.createdAt));

		const revertedKeys: string[] = [];

		for (const entry of entries) {
			if (entry.isSecret) continue;

			if (entry.settingKey === ROLE_MATRIX_OVERRIDES_SETTING_KEY) {
				const [orgRow] = await tx
					.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
					.from(organizations)
					.where(eq(organizations.id, input.organizationId))
					.orderBy(asc(organizations.id))
					.for("no key update")
					.limit(1);

				if (orgRow) {
					const existingFlags = isPlainRecord(orgRow.workspaceFeatureFlags)
						? { ...orgRow.workspaceFeatureFlags }
						: {};
					if (entry.oldValueJson === null) {
						delete existingFlags.roleMatrixOverrides;
					} else {
						existingFlags.roleMatrixOverrides = entry.oldValueJson;
					}
					await tx
						.update(organizations)
						.set({
							workspaceFeatureFlags: existingFlags,
							updatedAt: now,
						})
						.where(eq(organizations.id, input.organizationId));
				}
			} else {
				const [current] = await tx
					.select()
					.from(clinicSettingsV2)
					.where(
						and(
							eq(clinicSettingsV2.organizationId, input.organizationId),
							eq(clinicSettingsV2.scopeType, entry.scopeType),
							eq(clinicSettingsV2.scopeId, entry.scopeId),
							eq(clinicSettingsV2.settingKey, entry.settingKey),
						),
					)
					.limit(1);

				if (entry.oldValueJson === null) {
					await tx
						.delete(clinicSettingsV2)
						.where(
							and(
								eq(clinicSettingsV2.organizationId, input.organizationId),
								eq(clinicSettingsV2.scopeType, entry.scopeType),
								eq(clinicSettingsV2.scopeId, entry.scopeId),
								eq(clinicSettingsV2.settingKey, entry.settingKey),
							),
						);
				} else {
					await tx
						.insert(clinicSettingsV2)
						.values({
							organizationId: input.organizationId,
							scopeType: entry.scopeType,
							scopeId: entry.scopeId,
							settingKey: entry.settingKey,
							valueJson: entry.oldValueJson,
							valueVersion: (current?.valueVersion ?? 0) + 1,
							updatedByUserId: input.actorUserId ?? null,
							createdAt: now,
							updatedAt: now,
						})
						.onConflictDoUpdate({
							target: [
								clinicSettingsV2.organizationId,
								clinicSettingsV2.scopeType,
								clinicSettingsV2.scopeId,
								clinicSettingsV2.settingKey,
							],
							set: {
								valueJson: entry.oldValueJson,
								valueVersion: (current?.valueVersion ?? 0) + 1,
								updatedByUserId: input.actorUserId ?? null,
								updatedAt: now,
							},
						});
				}
			}

			await tx
				.update(settingsAuditLog)
				.set({
					revertedAt: now,
					revertedByUserId: input.actorUserId ?? null,
					revertBatchId,
				})
				.where(
					and(
						eq(settingsAuditLog.id, entry.id),
						eq(settingsAuditLog.organizationId, input.organizationId),
					),
				);

			await tx.insert(settingsAuditLog).values({
				organizationId: input.organizationId,
				batchId: revertBatchId,
				scopeType: entry.scopeType,
				scopeId: entry.scopeId,
				settingKey: entry.settingKey,
				isSecret: false,
				oldValueJson: entry.newValueJson,
				newValueJson: entry.oldValueJson,
				changeSource: "rollback",
				actorUserId: input.actorUserId ?? null,
				actorDisplayName: input.actorDisplayName ?? null,
				reason: input.reason ?? `Откат пакета ${input.batchId}`,
			});

			revertedKeys.push(entry.settingKey);
		}

		if (revertedKeys.length > 0) {
			const notifyPayload = JSON.stringify({
				organizationId: input.organizationId,
				batchId: revertBatchId,
				keys: revertedKeys,
				rollbackOf: input.batchId,
			});
			await tx.execute(
				sql`SELECT pg_notify('dente_settings_changed', ${notifyPayload})`,
			);
		}

		return {
			revertedCount: revertedKeys.length,
			revertBatchId,
			revertedKeys,
		};
	};

	const result = input.tx
		? await run(input.tx)
		: await withTenantWriteCtx(input.organizationId, run);

	if (result.revertedKeys.includes(ROLE_MATRIX_OVERRIDES_SETTING_KEY)) {
		invalidateRoleMatrixCache(input.organizationId);
		invalidateStaffSessionCache(undefined, input.organizationId);
	}

	return result;
}

export async function listWorkstationProfiles(
	organizationId: string,
	tx?: TenantDb,
) {
	const run = (dbTx: TenantDb) =>
		dbTx
			.select()
			.from(workstationProfiles)
			.where(eq(workstationProfiles.organizationId, organizationId))
			.orderBy(desc(workstationProfiles.lastSeenAt));
	return tx ? run(tx) : withTenantReadCtx(organizationId, run);
}

export async function upsertWorkstationHeartbeat(input: {
	organizationId: string;
	deviceFingerprint: string;
	displayName: string;
	platform:
		| "electron_win"
		| "electron_mac"
		| "electron_linux"
		| "web_desktop"
		| "android_apk"
		| "ios_web";
	clinicId?: string | null | undefined;
	chairId?: string | null | undefined;
	nodeRole?:
		| "server_host"
		| "client_workstation"
		| "kiosk"
		| "lounge_display"
		| "second_monitor"
		| undefined;
	hardwareTier?: "potato" | "low" | "balanced" | "ultra" | undefined;
	lowSpecOverride?: "auto" | "force_low_spec" | "force_full" | undefined;
	peripheralsJson?: Record<string, unknown> | undefined;
	localBridgesJson?: Record<string, unknown> | undefined;
	lanIp?: string | null | undefined;
	appVersion?: string | null | undefined;
	restrictToTelemetryOnly?: boolean | undefined;
	tokenDeviceFingerprint?: string | null | undefined;
	tx?: TenantDb | undefined;
}) {
	const MAX_CLINIC_TOKEN_WORKSTATIONS = 50;
	const now = new Date();
	const run = async (tx: TenantDb) => {
		if (input.restrictToTelemetryOnly === true) {
			if (
				input.tokenDeviceFingerprint !== undefined &&
				input.tokenDeviceFingerprint !== null &&
				input.tokenDeviceFingerprint !== input.deviceFingerprint
			) {
				throw new SettingsEngineValidationError(
					"Токен устройства не соответствует указанному идентификатору рабочей станции.",
					403,
				);
			}
			if (
				input.nodeRole === "server_host" ||
				input.localBridgesJson !== undefined ||
				input.peripheralsJson !== undefined ||
				input.lowSpecOverride !== undefined ||
				input.clinicId !== undefined ||
				input.chairId !== undefined
			) {
				throw new SettingsEngineValidationError(
					"Изменение роли сервера, оборудования или привязки рабочего места требует входа сотрудника.",
					403,
				);
			}
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ws_fp:${input.organizationId}:${input.deviceFingerprint}`}, 0))`,
			);
			const [existingWs] = await tx
				.select({
					id: workstationProfiles.id,
					nodeRole: workstationProfiles.nodeRole,
					hardwareTier: workstationProfiles.hardwareTier,
				})
				.from(workstationProfiles)
				.where(
					and(
						eq(workstationProfiles.organizationId, input.organizationId),
						eq(workstationProfiles.deviceFingerprint, input.deviceFingerprint),
					),
				)
				.orderBy(asc(workstationProfiles.id))
				.for("update")
				.limit(1);
			if (existingWs) {
				if (
					input.tokenDeviceFingerprint !== undefined &&
					input.tokenDeviceFingerprint !== input.deviceFingerprint
				) {
					throw new SettingsEngineValidationError(
						"Обновление существующей рабочей станции требует входа сотрудника или токена, привязанного к этому устройству.",
						403,
					);
				}
				if (existingWs.nodeRole === "server_host") {
					throw new SettingsEngineValidationError(
						"Обновление профиля главного сервера требует входа сотрудника.",
						403,
					);
				}
				if (input.nodeRole !== undefined && input.nodeRole !== existingWs.nodeRole) {
					throw new SettingsEngineValidationError(
						"Изменение роли существующей рабочей станции требует входа сотрудника.",
						403,
					);
				}
				if (
					input.hardwareTier !== undefined &&
					input.hardwareTier !== existingWs.hardwareTier
				) {
					throw new SettingsEngineValidationError(
						"Изменение класса производительности рабочей станции требует входа сотрудника.",
						403,
					);
				}
			} else if (input.tokenDeviceFingerprint === null) {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ws_cap:${input.organizationId}`}, 0))`,
				);
				const [countRow] = await tx
					.select({ total: sql<number>`count(*)::int` })
					.from(workstationProfiles)
					.where(eq(workstationProfiles.organizationId, input.organizationId));
				const currentCount =
					typeof countRow?.total === "number"
						? countRow.total
						: Number.parseInt(String(countRow?.total ?? ""), 10);
				if (!Number.isFinite(currentCount) || currentCount >= MAX_CLINIC_TOKEN_WORKSTATIONS) {
					throw new SettingsEngineValidationError(
						"Превышен лимит автоматической регистрации рабочих станций. Выполните вход сотрудника.",
						403,
					);
				}
			}
		}
		if (input.clinicId) {
			const [ownedClinic] = await tx
				.select({ id: clinics.id })
				.from(clinics)
				.where(
					and(
						eq(clinics.id, input.clinicId),
						eq(clinics.organizationId, input.organizationId),
					),
				)
				.limit(1);
			if (!ownedClinic) {
				throw new SettingsEngineValidationError(
					"Указанный филиал не принадлежит текущей организации.",
					403,
				);
			}
		}
		if (input.chairId) {
			const [ownedChair] = await tx
				.select({ id: chairs.id, clinicId: chairs.clinicId })
				.from(chairs)
				.where(
					and(
						eq(chairs.id, input.chairId),
						eq(chairs.organizationId, input.organizationId),
					),
				)
				.limit(1);
			if (!ownedChair) {
				throw new SettingsEngineValidationError(
					"Указанный кабинет (кресло) не принадлежит текущей организации.",
					403,
				);
			}
			if (input.clinicId && ownedChair.clinicId !== input.clinicId) {
				throw new SettingsEngineValidationError(
					"Указанный кабинет (кресло) относится к другому филиалу.",
					400,
				);
			}
		}
		const [saved] = await tx
			.insert(workstationProfiles)
			.values({
				organizationId: input.organizationId,
				clinicId: input.clinicId ?? null,
				chairId: input.chairId ?? null,
				deviceFingerprint: input.deviceFingerprint,
				displayName: input.displayName,
				platform: input.platform,
				nodeRole: input.nodeRole ?? "client_workstation",
				hardwareTier: input.hardwareTier ?? "balanced",
				lowSpecOverride: input.lowSpecOverride ?? "auto",
				peripheralsJson: input.peripheralsJson ?? {},
				localBridgesJson: input.localBridgesJson ?? {},
				lanIp: input.lanIp ?? null,
				appVersion: input.appVersion ?? null,
				isActive: true,
				lastSeenAt: now,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [
					workstationProfiles.organizationId,
					workstationProfiles.deviceFingerprint,
				],
				set: {
					displayName: input.displayName,
					platform: input.platform,
					...(input.clinicId !== undefined ? { clinicId: input.clinicId } : {}),
					...(input.chairId !== undefined ? { chairId: input.chairId } : {}),
					...(input.nodeRole !== undefined ? { nodeRole: input.nodeRole } : {}),
					...(input.hardwareTier !== undefined
						? { hardwareTier: input.hardwareTier }
						: {}),
					...(input.lowSpecOverride !== undefined
						? { lowSpecOverride: input.lowSpecOverride }
						: {}),
					...(input.peripheralsJson !== undefined
						? { peripheralsJson: input.peripheralsJson }
						: {}),
					...(input.localBridgesJson !== undefined
						? { localBridgesJson: input.localBridgesJson }
						: {}),
					...(input.lanIp !== undefined ? { lanIp: input.lanIp } : {}),
					...(input.appVersion !== undefined
						? { appVersion: input.appVersion }
						: {}),
					isActive: true,
					lastSeenAt: now,
					updatedAt: now,
				},
			})
			.returning();
		return saved;
	};
	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}
