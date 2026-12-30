/**
 * whatsappBotConfigSelector.ts — SSOT selector for multi-provider `dente_whatsapp_bot_configs` rows.
 *
 * Until DDL enforces UNIQUE (organization_id, provider), a clinic may store simultaneous
 * `cloud_api` and `green_api` rows (and potentially duplicate rows for the same provider).
 * Cloud API / WABA / Green-API callers must filter explicitly by `provider` and sort
 * deterministically (`updated_at DESC NULLS LAST, id ASC`) to match `botConfigs.ts`.
 */

import { and, asc, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { denteWhatsappBotConfigs } from "../../db/schema.js";

export const WHATSAPP_CLOUD_API_PROVIDER = "cloud_api" as const;
export const WHATSAPP_GREEN_API_PROVIDER = "green_api" as const;

export type WhatsappBotConfigProvider =
	| typeof WHATSAPP_CLOUD_API_PROVIDER
	| typeof WHATSAPP_GREEN_API_PROVIDER;

export type WhatsappBotConfigRow = typeof denteWhatsappBotConfigs.$inferSelect;

export function sortWhatsappBotConfigs(
	rows: readonly WhatsappBotConfigRow[],
): WhatsappBotConfigRow[] {
	return [...rows].sort((a, b) => {
		const aPrimary = a.provider === WHATSAPP_CLOUD_API_PROVIDER ? 0 : 1;
		const bPrimary = b.provider === WHATSAPP_CLOUD_API_PROVIDER ? 0 : 1;
		if (aPrimary !== bPrimary) return aPrimary - bPrimary;
		const aTime = a.updatedAt?.getTime() ?? 0;
		const bTime = b.updatedAt?.getTime() ?? 0;
		if (aTime !== bTime) return bTime - aTime;
		return a.id.localeCompare(b.id);
	});
}

export function pickWhatsappProviderConfigs(
	rows: readonly WhatsappBotConfigRow[],
): {
	waPhone: WhatsappBotConfigRow | undefined;
	waWaba: WhatsappBotConfigRow | undefined;
} {
	const sorted = sortWhatsappBotConfigs(rows);
	const waPhone =
		sorted.find((c) => c.provider === WHATSAPP_GREEN_API_PROVIDER) ??
		sorted.find((c) => Boolean(c.greenApiInstanceId));
	const waWaba =
		sorted.find((c) => c.provider === WHATSAPP_CLOUD_API_PROVIDER) ??
		sorted.find(
			(c) =>
				c.provider !== WHATSAPP_GREEN_API_PROVIDER &&
				!c.greenApiInstanceId &&
				Boolean(c.phoneNumberId),
		);
	return { waPhone, waWaba };
}

export async function selectWhatsappBotConfigInTx(
	tx: TenantDb,
	organizationId: string,
	provider: WhatsappBotConfigProvider,
): Promise<WhatsappBotConfigRow | null> {
	const [row] = await tx
		.select()
		.from(denteWhatsappBotConfigs)
		.where(
			and(
				eq(denteWhatsappBotConfigs.organizationId, organizationId),
				eq(denteWhatsappBotConfigs.provider, provider),
			),
		)
		.orderBy(
			sql`${denteWhatsappBotConfigs.updatedAt} DESC NULLS LAST`,
			asc(denteWhatsappBotConfigs.id),
		)
		.limit(1);

	return row ?? null;
}

export function resolveWabaAccessToken(
	config: Pick<WhatsappBotConfigRow, "accessToken" | "tokenSecretRef">,
): string | null {
	const accessToken = config.accessToken?.trim();
	if (accessToken) return accessToken;
	const tokenSecretRef = config.tokenSecretRef?.trim();
	return tokenSecretRef ? tokenSecretRef : null;
}

export function hasValidWabaCredentials(
	config:
		| Pick<
				WhatsappBotConfigRow,
				"phoneNumberId" | "accessToken" | "tokenSecretRef"
		  >
		| null
		| undefined,
): boolean {
	if (!config) return false;
	return Boolean(config.phoneNumberId?.trim() && resolveWabaAccessToken(config));
}
