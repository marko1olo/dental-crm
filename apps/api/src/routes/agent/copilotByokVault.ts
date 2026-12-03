/**
 * copilotByokVault.ts — Шифрованное хранение персональных/клинических BYOK API-ключей
 * ИИ-ассистента через ClinicSecretVaultService (KeyRing v1:<kid>:... в clinic_encrypted_secrets).
 * Гарантирует 0 plaintext ключей в JSONB `doctor_preferences`.
 */

import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { SettingScopeType } from "@dental/shared";
import { maskApiKey } from "../../ai/agentRouterClient.js";
import { type TenantDb } from "../../db/client.js";
import {
	getDoctorPreferencesFromDb,
	saveDoctorPreferencesInDb,
} from "../../db/doctorPreferencesQuery.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { clinicEncryptedSecrets, settingsAuditLog } from "../../db/schema.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import {
	resolveOperationalVaultSecret,
	upsertClinicSecret,
} from "../../services/settings/clinicSecretVaultService.js";

export const COPILOT_BYOK_SECRET_KEY = "ai.copilot.byok_api_key";

export async function saveCopilotByokKeyInVault(input: {
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
	readonly apiKey: string;
	readonly tx?: TenantDb | undefined;
}): Promise<{ configured: boolean; apiKeyMasked: string | null }> {
	const cleanUserId =
		typeof input.userId === "string" && input.userId.trim().length > 0
			? input.userId.trim()
			: null;
	const scopeType: SettingScopeType = cleanUserId ? "user" : "org";
	const scopeId = cleanUserId ?? input.organizationId;
	const trimmedKey = input.apiKey.trim();

	if (trimmedKey.length > 0) {
		await upsertClinicSecret({
			organizationId: input.organizationId,
			scopeType,
			scopeId,
			secretKey: COPILOT_BYOK_SECRET_KEY,
			providerGroup: "ai",
			plaintextValue: trimmedKey,
			actorUserId: cleanUserId,
			changeSource: "ui",
			reason: "Сохранение персонального API-ключа ИИ-ассистента",
			...(input.tx ? { tx: input.tx } : {}),
		});
		return {
			configured: true,
			apiKeyMasked: maskApiKey(trimmedKey),
		};
	}

	const runDelete = async (tx: TenantDb): Promise<void> => {
		const deleted = await tx
			.delete(clinicEncryptedSecrets)
			.where(
				and(
					eq(clinicEncryptedSecrets.organizationId, input.organizationId),
					eq(clinicEncryptedSecrets.scopeType, scopeType),
					eq(clinicEncryptedSecrets.scopeId, scopeId),
					eq(clinicEncryptedSecrets.secretKey, COPILOT_BYOK_SECRET_KEY),
				),
			)
			.returning({ id: clinicEncryptedSecrets.id });

		if (deleted.length > 0) {
			await tx.insert(settingsAuditLog).values({
				organizationId: input.organizationId,
				batchId: crypto.randomUUID(),
				scopeType,
				scopeId,
				settingKey: COPILOT_BYOK_SECRET_KEY,
				isSecret: true,
				oldValueJson: null,
				newValueJson: null,
				changeSource: "ui",
				actorUserId: cleanUserId,
				actorDisplayName: null,
				reason: "Персональный API-ключ ИИ-ассистента удалён из сейфа",
			});
		}
	};

	if (input.tx) {
		await runDelete(input.tx);
	} else {
		await withTenantWriteCtx(input.organizationId, runDelete);
	}

	return {
		configured: false,
		apiKeyMasked: null,
	};
}

export async function resolveCopilotByokKeyFromVault(input: {
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
	readonly tx?: TenantDb | undefined;
}): Promise<{ plaintext: string; apiKeyMasked: string; kid: string } | null> {
	const resolved = await resolveOperationalVaultSecret(
		input.organizationId,
		COPILOT_BYOK_SECRET_KEY,
		{
			userId: input.userId ?? null,
			...(input.tx ? { tx: input.tx } : {}),
		},
	);
	if (!resolved || !resolved.plaintext.trim()) {
		return null;
	}
	return {
		plaintext: resolved.plaintext.trim(),
		apiKeyMasked: maskApiKey(resolved.plaintext.trim()),
		kid: resolved.kid,
	};
}

export async function getCopilotByokStatusFromVault(input: {
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
	readonly tx: TenantDb;
}): Promise<{ configured: boolean; apiKeyMasked: string | null }> {
	const scopeIds = [input.organizationId];
	const cleanUserId =
		typeof input.userId === "string" && input.userId.trim().length > 0
			? input.userId.trim()
			: null;
	if (cleanUserId && cleanUserId !== input.organizationId) {
		scopeIds.push(cleanUserId);
	}

	const rows = await input.tx
		.select({
			scopeType: clinicEncryptedSecrets.scopeType,
			scopeId: clinicEncryptedSecrets.scopeId,
			maskedHint: clinicEncryptedSecrets.maskedHint,
		})
		.from(clinicEncryptedSecrets)
		.where(
			and(
				eq(clinicEncryptedSecrets.organizationId, input.organizationId),
				eq(clinicEncryptedSecrets.secretKey, COPILOT_BYOK_SECRET_KEY),
				inArray(clinicEncryptedSecrets.scopeId, scopeIds),
			),
		);

	const userMatch = cleanUserId
		? rows.find((r) => r.scopeType === "user" && r.scopeId === cleanUserId)
		: undefined;
	const orgMatch = rows.find(
		(r) => r.scopeType === "org" && r.scopeId === input.organizationId,
	);
	const chosen = userMatch ?? orgMatch;
	if (!chosen) {
		return { configured: false, apiKeyMasked: null };
	}
	return {
		configured: true,
		apiKeyMasked: chosen.maskedHint,
	};
}

/**
 * Мягкая одноразовая авто-миграция легаси open-text `byokApiKey` из `doctor_preferences`
 * в шифрованный сейф `clinic_encrypted_secrets`.
 */
export async function migrateLegacyCopilotByokToVault(input: {
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
	readonly legacyApiKey: string;
}): Promise<void> {
	const trimmed = input.legacyApiKey.trim();
	if (!trimmed) return;

	await withTenantWriteCtx(input.organizationId, async (tx) => {
		const existingVault = await resolveOperationalVaultSecret(
			input.organizationId,
			COPILOT_BYOK_SECRET_KEY,
			{ userId: input.userId ?? null, tx },
		);
		if (!existingVault) {
			await saveCopilotByokKeyInVault({
				organizationId: input.organizationId,
				userId: input.userId ?? null,
				apiKey: trimmed,
				tx,
			});
		}

		const prefRecord = await getDoctorPreferencesFromDb(
			input.organizationId,
			input.userId ?? null,
			tx,
		);
		if (!prefRecord) return;
		const existingPrefs = toPlainRecord(prefRecord.preferences);
		const currentSettings = toPlainRecord(existingPrefs.copilotSettings);
		if (typeof currentSettings.byokApiKey !== "string") return;

		const { byokApiKey: _removed, ...restSettings } = currentSettings;
		await saveDoctorPreferencesInDb(
			input.organizationId,
			prefRecord.doctorId,
			{
				...existingPrefs,
				copilotSettings: {
					...restSettings,
					hasByokApiKey: true,
					apiKeyMasked: maskApiKey(trimmed),
				},
			},
			prefRecord.specialty || "therapist",
			tx,
		);
	});
}
