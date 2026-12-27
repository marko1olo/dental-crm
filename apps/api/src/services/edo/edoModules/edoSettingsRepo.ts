import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { clinics } from "../../../db/schema/auth.js";
import { clinicSettingsV2 } from "../../../db/schema/settingsV2.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { resolveOperationalVaultSecret } from "../../settings/clinicSecretVaultService.js";
import { DiadocEdoAdapter } from "./diadocEdoAdapter.js";
import {
	EdoDocumentError,
	type EdoHttpTransportOptions,
	type EdoProviderCode,
	type IEdoDocumentAdapter,
} from "./edoTypes.js";
import { SbisEdoAdapter } from "./sbisEdoAdapter.js";

const logger = createApiLogger("edoSettingsRepo");

export async function loadClinicEdoAdapterInTx(
	tx: TenantDb,
	organizationId: string,
	providerCode: EdoProviderCode,
	transport?: EdoHttpTransportOptions,
	options?: {
		readonly allowEnvFallback?: boolean | undefined;
	},
): Promise<IEdoDocumentAdapter> {
	const allowEnvFallback = options?.allowEnvFallback ?? true;
	const readEnvFallback = (envVarName: string, settingName: string): string | undefined => {
		if (!allowEnvFallback) return undefined;
		const envVal = process.env[envVarName]?.trim();
		if (!envVal) return undefined;
		logger.warn(
			{ organizationId, providerCode, settingName, envVarName },
			"Clinic EDO setting missing in DB/vault; falling back to process.env",
		);
		return envVal;
	};
	const settingRows = await tx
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
				inArray(clinicSettingsV2.scopeType, ["org", "branch"]),
				inArray(clinicSettingsV2.settingKey, [
					"integrations.edo.diadoc.api_client_id",
					"integrations.edo.diadoc.box_id",
					"integrations.edo.diadoc.base_url",
					"integrations.edo.sbis.inn",
					"integrations.edo.sbis.base_url",
				]),
			),
		);
	const clinicRows = await tx
		.select({ legalInn: clinics.legalInn })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);

	// Canonical scope priority: org -> branch (never mix scopes nondeterministically).
	const orgMap = new Map<string, string>();
	const branchRows = settingRows
		.filter((row) => row.scopeType === "branch")
		.sort((a, b) => String(a.scopeId ?? "").localeCompare(String(b.scopeId ?? "")));
	const branchMap = new Map<string, string>();
	for (const row of settingRows) {
		if (row.scopeType === "org" && typeof row.valueJson === "string" && row.valueJson.trim().length > 0) {
			orgMap.set(row.settingKey, row.valueJson.trim());
		}
	}
	for (const row of branchRows) {
		if (!branchMap.has(row.settingKey) && typeof row.valueJson === "string" && row.valueJson.trim().length > 0) {
			branchMap.set(row.settingKey, row.valueJson.trim());
		}
	}
	const map = new Map<string, string>([...branchMap, ...orgMap]);

	const readVault = async (key: string): Promise<string | undefined> => {
		try {
			const res = await resolveOperationalVaultSecret(organizationId, key, { tx });
			return res?.plaintext?.trim() || undefined;
		} catch (err: unknown) {
			// Fail closed: never silently fall back to process.env when a clinic's vaulted secret is corrupted.
			logger.error(
				{ organizationId, key, err: safeLogError(err) },
				"Failed to decrypt clinic EDO secret from vault; refusing env fallback",
			);
			throw new EdoDocumentError(
				"EDO_SECRET_DECRYPT_FAILED",
				`Не удалось расшифровать секрет ЭДО (${key}) из хранилища клиники. Пересохраните ключ в настройках.`,
				500,
			);
		}
	};

	if (providerCode === "diadoc") {
		const apiClientId =
			map.get("integrations.edo.diadoc.api_client_id") ??
			(await readVault("edo.diadoc.api_client_id")) ??
			readEnvFallback("DIADOC_API_CLIENT_ID", "integrations.edo.diadoc.api_client_id") ??
			"";
		const authToken =
			(await readVault("edo.diadoc.auth_token")) ??
			readEnvFallback("DIADOC_AUTH_TOKEN", "edo.diadoc.auth_token") ??
			"";
		const boxId =
			map.get("integrations.edo.diadoc.box_id") ??
			readEnvFallback("DIADOC_BOX_ID", "integrations.edo.diadoc.box_id") ??
			"";
		const baseUrl =
			map.get("integrations.edo.diadoc.base_url") ??
			readEnvFallback("DIADOC_BASE_URL", "integrations.edo.diadoc.base_url");
		return new DiadocEdoAdapter({
			apiClientId,
			authToken,
			boxId,
			...(baseUrl ? { baseUrl } : {}),
			...(transport ? { transport } : {}),
		});
	}

	const sessionId =
		(await readVault("edo.sbis.session_id")) ??
		readEnvFallback("SBIS_SESSION_ID", "edo.sbis.session_id") ??
		"";
	const ourOrgInn =
		map.get("integrations.edo.sbis.inn") ??
		clinicRows[0]?.legalInn?.trim() ??
		readEnvFallback("SBIS_ORG_INN", "integrations.edo.sbis.inn") ??
		"";
	const baseUrl =
		map.get("integrations.edo.sbis.base_url") ??
		readEnvFallback("SBIS_BASE_URL", "integrations.edo.sbis.base_url");

	return new SbisEdoAdapter({
		sessionId,
		ourOrgInn,
		...(baseUrl ? { baseUrl } : {}),
		...(transport ? { transport } : {}),
	});
}
