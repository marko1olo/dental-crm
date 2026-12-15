import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { clinics } from "../../../db/schema/auth.js";
import { clinicSettingsV2 } from "../../../db/schema/settingsV2.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { resolveOperationalVaultSecret } from "../../settings/clinicSecretVaultService.js";
import { DiadocEdoAdapter } from "./diadocEdoAdapter.js";
import type {
	EdoHttpTransportOptions,
	EdoProviderCode,
	IEdoDocumentAdapter,
} from "./edoTypes.js";
import { SbisEdoAdapter } from "./sbisEdoAdapter.js";

const logger = createApiLogger("edoSettingsRepo");

export async function loadClinicEdoAdapterInTx(
	tx: TenantDb,
	organizationId: string,
	providerCode: EdoProviderCode,
	transport?: EdoHttpTransportOptions,
): Promise<IEdoDocumentAdapter> {
	const [settingRows, clinicRows] = await Promise.all([
		tx
			.select({
				scopeType: clinicSettingsV2.scopeType,
				settingKey: clinicSettingsV2.settingKey,
				valueJson: clinicSettingsV2.valueJson,
			})
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, organizationId),
					inArray(clinicSettingsV2.settingKey, [
						"integrations.edo.diadoc.api_client_id",
						"integrations.edo.diadoc.box_id",
						"integrations.edo.diadoc.base_url",
						"integrations.edo.sbis.inn",
						"integrations.edo.sbis.base_url",
					]),
				),
			),
		tx
			.select({ legalInn: clinics.legalInn })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.limit(1),
	]);

	const map = new Map<string, string>();
	for (const row of settingRows) {
		if (typeof row.valueJson === "string" && row.valueJson.trim().length > 0) {
			map.set(row.settingKey, row.valueJson.trim());
		}
	}

	const readVault = async (key: string): Promise<string | undefined> => {
		try {
			const res = await resolveOperationalVaultSecret(organizationId, key, { tx });
			return res?.plaintext?.trim() || undefined;
		} catch (err: unknown) {
			logger.warn(
				{ organizationId, key, err: safeLogError(err) },
				"Failed to resolve EDO secret from vault",
			);
			return undefined;
		}
	};

	if (providerCode === "diadoc") {
		const apiClientId =
			map.get("integrations.edo.diadoc.api_client_id") ??
			(await readVault("edo.diadoc.api_client_id")) ??
			process.env.DIADOC_API_CLIENT_ID?.trim() ??
			"";
		const authToken =
			(await readVault("edo.diadoc.auth_token")) ??
			process.env.DIADOC_AUTH_TOKEN?.trim() ??
			"";
		const boxId =
			map.get("integrations.edo.diadoc.box_id") ??
			process.env.DIADOC_BOX_ID?.trim() ??
			"";
		const baseUrl =
			map.get("integrations.edo.diadoc.base_url") ??
			process.env.DIADOC_BASE_URL?.trim();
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
		process.env.SBIS_SESSION_ID?.trim() ??
		"";
	const ourOrgInn =
		map.get("integrations.edo.sbis.inn") ??
		clinicRows[0]?.legalInn?.trim() ??
		process.env.SBIS_ORG_INN?.trim() ??
		"";
	const baseUrl =
		map.get("integrations.edo.sbis.base_url") ??
		process.env.SBIS_BASE_URL?.trim();

	return new SbisEdoAdapter({
		sessionId,
		ourOrgInn,
		...(baseUrl ? { baseUrl } : {}),
		...(transport ? { transport } : {}),
	});
}
