/**
 * apps/api/src/services/settings/clinicSecretVaultService.ts
 *
 * Шифрованный сейф секретов клиники (`clinic_encrypted_secrets`) поверх KeyRing (AES-256-GCM + kid + AAD).
 * Поддерживает 4 скоупа каскада (`user > workstation > branch > org`), ротацию ключей без простоя,
 * строгий запрет записи открытых секретов в `settings_audit_log`, и обратную совместимость
 * с историческими вебхук-секретами `organizations.*WebhookSecret`.
 */

import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { SettingScopeType } from "@dental/shared";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { clinicEncryptedSecrets, settingsAuditLog } from "../../db/schema.js";
import { createApiLogger } from "../../observability/logger.js";
import {
	decryptSecretWithKeyRing,
	encryptSecretWithKeyRing,
	maskSecretHint,
	needsKeyRotation,
	rotateEncryptedSecret,
} from "../../security/keyRing.js";

export type SecretProviderGroup =
	| "ai"
	| "messengers"
	| "telephony"
	| "acquiring"
	| "backup"
	| "gov"
	| "lookup"
	| "network"
	| "mcp";

function normalizeEgressHosts(hosts: readonly string[] | undefined): string[] {
	if (!hosts || hosts.length === 0) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of hosts) {
		const normalized = raw.trim().toLowerCase();
		if (normalized.length > 0 && !seen.has(normalized)) {
			seen.add(normalized);
			out.push(normalized);
		}
	}
	return out;
}

const SCOPE_PRIORITY_ORDER: readonly SettingScopeType[] = [
	"user",
	"workstation",
	"branch",
	"org",
];

function toSettingScopeType(raw: string): SettingScopeType {
	for (const candidate of SCOPE_PRIORITY_ORDER) {
		if (candidate === raw) return candidate;
	}
	return "org";
}

function buildSecretAad(
	organizationId: string,
	scopeType: SettingScopeType,
	scopeId: string,
	secretKey: string,
): string {
	return `${organizationId}:${scopeType}:${scopeId}:${secretKey}`;
}

export interface SecretMetadataView {
	id: string;
	organizationId: string;
	scopeType: SettingScopeType;
	scopeId: string;
	secretKey: string;
	providerGroup: string;
	encryptionKid: string;
	maskedHint: string;
	allowedEgressHosts: string[];
	needsRotation: boolean;
	lastVerifiedAt: string | null;
	lastVerifyOk: boolean | null;
	lastVerifyMessage: string | null;
	createdAt: string;
	updatedAt: string;
}

const logger = createApiLogger("clinicSecretVaultService");

function toSecretMetadataView(
	row: typeof clinicEncryptedSecrets.$inferSelect,
): SecretMetadataView {
	let needsRot = false;
	try {
		needsRot = needsKeyRotation(row.encryptedPayload);
	} catch (error) {
		logger.warn(
			{ error, secretId: row.id, secretKey: row.secretKey },
			"Failed to evaluate secret key rotation status",
		);
		needsRot = false;
	}
	return {
		id: row.id,
		organizationId: row.organizationId,
		scopeType: toSettingScopeType(row.scopeType),
		scopeId: row.scopeId,
		secretKey: row.secretKey,
		providerGroup: row.providerGroup,
		encryptionKid: row.encryptionKid,
		maskedHint: row.maskedHint,
		allowedEgressHosts: Array.isArray(row.allowedEgressHosts)
			? row.allowedEgressHosts
			: [],
		needsRotation: needsRot,
		lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
		lastVerifyOk: row.lastVerifyOk,
		lastVerifyMessage: row.lastVerifyMessage,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function listClinicSecretMetadata(
	organizationId: string,
	options: {
		providerGroup?: string | undefined;
		tx?: TenantDb | undefined;
	} = {},
): Promise<SecretMetadataView[]> {
	const run = async (tx: TenantDb) => {
		const conditions = [eq(clinicEncryptedSecrets.organizationId, organizationId)];
		if (options.providerGroup) {
			conditions.push(eq(clinicEncryptedSecrets.providerGroup, options.providerGroup));
		}
		const rows = await tx
			.select()
			.from(clinicEncryptedSecrets)
			.where(and(...conditions))
			.orderBy(desc(clinicEncryptedSecrets.updatedAt));
		return rows.map(toSecretMetadataView);
	};
	return options.tx ? run(options.tx) : withTenantReadCtx(organizationId, run);
}

export async function upsertClinicSecret(input: {
	organizationId: string;
	scopeType: SettingScopeType;
	scopeId: string;
	secretKey: string;
	providerGroup: SecretProviderGroup;
	plaintextValue: string;
	allowedEgressHosts?: string[] | undefined;
	actorUserId?: string | null | undefined;
	actorDisplayName?: string | null | undefined;
	changeSource?: "ui" | "onboarding" | "ai_copilot" | "json_import" | "branch_clone" | "rollback" | "api" | undefined;
	reason?: string | undefined;
	tx?: TenantDb | undefined;
}): Promise<SecretMetadataView> {
	const aad = buildSecretAad(
		input.organizationId,
		input.scopeType,
		input.scopeId,
		input.secretKey,
	);
	const encrypted = encryptSecretWithKeyRing(input.plaintextValue, aad, {
		purpose: "clinic-secret-vault",
	});
	const maskedHint = maskSecretHint(input.plaintextValue);
	const normalizedEgressHosts = normalizeEgressHosts(input.allowedEgressHosts);

	const run = async (tx: TenantDb): Promise<SecretMetadataView> => {
		const now = new Date();
		const [saved] = await tx
			.insert(clinicEncryptedSecrets)
			.values({
				organizationId: input.organizationId,
				scopeType: input.scopeType,
				scopeId: input.scopeId,
				secretKey: input.secretKey,
				providerGroup: input.providerGroup,
				encryptedPayload: encrypted.payload,
				encryptionKid: encrypted.kid,
				maskedHint,
				allowedEgressHosts: normalizedEgressHosts,
				updatedByUserId: input.actorUserId ?? null,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [
					clinicEncryptedSecrets.organizationId,
					clinicEncryptedSecrets.scopeType,
					clinicEncryptedSecrets.scopeId,
					clinicEncryptedSecrets.secretKey,
				],
				set: {
					providerGroup: input.providerGroup,
					encryptedPayload: encrypted.payload,
					encryptionKid: encrypted.kid,
					maskedHint,
					...(input.allowedEgressHosts !== undefined
						? { allowedEgressHosts: normalizedEgressHosts }
						: {}),
					lastVerifiedAt: null,
					lastVerifyOk: null,
					lastVerifyMessage: null,
					updatedByUserId: input.actorUserId ?? null,
					updatedAt: now,
				},
			})
			.returning();

		if (!saved) {
			throw new Error("Не удалось сохранить секрет в сейфе.");
		}

		await tx.insert(settingsAuditLog).values({
			organizationId: input.organizationId,
			batchId: crypto.randomUUID(),
			scopeType: input.scopeType,
			scopeId: input.scopeId,
			settingKey: input.secretKey,
			isSecret: true,
			// В аудит НИКОГДА не пишутся ни открытый секрет, ни зашифрованный payload.
			oldValueJson: null,
			newValueJson: null,
			changeSource: input.changeSource ?? "api",
			actorUserId: input.actorUserId ?? null,
			actorDisplayName: input.actorDisplayName ?? null,
			reason: input.reason ?? `Секрет ${input.secretKey} сохранён (${maskedHint})`,
		});

		return toSecretMetadataView(saved);
	};

	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}

export async function deleteClinicSecret(input: {
	organizationId: string;
	secretId: string;
	actorUserId?: string | null | undefined;
	actorDisplayName?: string | null | undefined;
	tx?: TenantDb | undefined;
}): Promise<boolean> {
	const run = async (tx: TenantDb): Promise<boolean> => {
		const [deleted] = await tx
			.delete(clinicEncryptedSecrets)
			.where(
				and(
					eq(clinicEncryptedSecrets.id, input.secretId),
					eq(clinicEncryptedSecrets.organizationId, input.organizationId),
				),
			)
			.returning();
		if (!deleted) return false;

		await tx.insert(settingsAuditLog).values({
			organizationId: input.organizationId,
			batchId: crypto.randomUUID(),
			scopeType: deleted.scopeType,
			scopeId: deleted.scopeId,
			settingKey: deleted.secretKey,
			isSecret: true,
			oldValueJson: null,
			newValueJson: null,
			changeSource: "api",
			actorUserId: input.actorUserId ?? null,
			actorDisplayName: input.actorDisplayName ?? null,
			reason: `Секрет ${deleted.secretKey} удалён из сейфа`,
		});
		return true;
	};

	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}

export async function resolveOperationalVaultSecret(
	organizationId: string,
	secretKey: string,
	options: {
		branchId?: string | null | undefined;
		workstationId?: string | null | undefined;
		userId?: string | null | undefined;
		tx?: TenantDb | undefined;
	} = {},
): Promise<{
	plaintext: string;
	scopeType: SettingScopeType;
	scopeId: string;
	kid: string;
	allowedEgressHosts: string[];
} | null> {
	const scopeIds = new Map<SettingScopeType, string>([["org", organizationId]]);
	if (options.branchId) scopeIds.set("branch", options.branchId);
	if (options.workstationId) scopeIds.set("workstation", options.workstationId);
	if (options.userId) scopeIds.set("user", options.userId);

	const run = async (tx: TenantDb) => {
		const rows = await tx
			.select()
			.from(clinicEncryptedSecrets)
			.where(
				and(
					eq(clinicEncryptedSecrets.organizationId, organizationId),
					eq(clinicEncryptedSecrets.secretKey, secretKey),
					inArray(
						clinicEncryptedSecrets.scopeId,
						Array.from(new Set(scopeIds.values())),
					),
				),
			);

		for (const scopeType of SCOPE_PRIORITY_ORDER) {
			const expectedScopeId = scopeIds.get(scopeType);
			if (!expectedScopeId) continue;
			const match = rows.find(
				(row) => row.scopeType === scopeType && row.scopeId === expectedScopeId,
			);
			if (!match) continue;
			const aad = buildSecretAad(
				organizationId,
				scopeType,
				expectedScopeId,
				secretKey,
			);
			const plaintext = decryptSecretWithKeyRing(match.encryptedPayload, aad, {
				purpose: "clinic-secret-vault",
			});
			return {
				plaintext,
				scopeType,
				scopeId: expectedScopeId,
				kid: match.encryptionKid,
				allowedEgressHosts: Array.isArray(match.allowedEgressHosts)
					? match.allowedEgressHosts
					: [],
			};
		}
		return null;
	};

	return options.tx ? run(options.tx) : withTenantReadCtx(organizationId, run);
}

/**
 * Перешифровывает все секреты клиники актуальным активным ключом KeyRing
 * после ротации (без инвалидации секретов, зашифрованных предыдущим ключом).
 */
export async function rotateClinicVaultSecrets(input: {
	organizationId: string;
	actorUserId?: string | null | undefined;
	actorDisplayName?: string | null | undefined;
	tx?: TenantDb | undefined;
}): Promise<{ totalCount: number; rotatedCount: number }> {
	const run = async (tx: TenantDb) => {
		const rows = await tx
			.select()
			.from(clinicEncryptedSecrets)
			.where(eq(clinicEncryptedSecrets.organizationId, input.organizationId));

		let rotatedCount = 0;
		const batchId = crypto.randomUUID();
		for (const row of rows) {
			const scopeType = toSettingScopeType(row.scopeType);
			const aad = buildSecretAad(
				input.organizationId,
				scopeType,
				row.scopeId,
				row.secretKey,
			);
			const result = rotateEncryptedSecret(row.encryptedPayload, aad, {
				purpose: "clinic-secret-vault",
			});
			if (!result.rotated) continue;

			await tx
				.update(clinicEncryptedSecrets)
				.set({
					encryptedPayload: result.payload,
					encryptionKid: result.kid,
					maskedHint: result.maskedHint,
					updatedByUserId: input.actorUserId ?? null,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(clinicEncryptedSecrets.id, row.id),
						eq(clinicEncryptedSecrets.organizationId, input.organizationId),
					),
				);

			await tx.insert(settingsAuditLog).values({
				organizationId: input.organizationId,
				batchId,
				scopeType,
				scopeId: row.scopeId,
				settingKey: row.secretKey,
				isSecret: true,
				oldValueJson: null,
				newValueJson: null,
				changeSource: "api",
				actorUserId: input.actorUserId ?? null,
				actorDisplayName: input.actorDisplayName ?? null,
				reason: `Ротация ключа шифрования на kid=${result.kid}`,
			});
			rotatedCount += 1;
		}
		return { totalCount: rows.length, rotatedCount };
	};

	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}
