import * as net from "node:net";
import { and, eq, inArray, sql } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { organizations } from "../../../db/schema.js";
import {
	clinicEncryptedSecrets,
	clinicSettingsV2,
} from "../../../db/schema/settingsV2.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	RF_VPBX_LEGACY_FLAG_SECRET_KEYS,
	RF_VPBX_WEBHOOK_SECRET_KEYS,
} from "../providers/rfVpbxFactory.js";
import type { RfVpbxProviderCode } from "../providers/rfVpbxTypes.js";

export interface TelephonyStructuredLogger {
	info(obj: unknown, msg?: string): void;
	warn(obj: unknown, msg?: string): void;
	error(obj: unknown, msg?: string): void;
}

const gatewayLogger = createApiLogger("telephonyGatewayService");
export const defaultStructuredLogger: TelephonyStructuredLogger = {
	info: (obj, msg) => gatewayLogger.info({ details: obj }, msg || ""),
	warn: (obj, msg) => gatewayLogger.warn({ details: obj }, msg || ""),
	error: (obj, msg) => gatewayLogger.error({ details: obj }, msg || ""),
};

export type TelephonyMode =
	| "local_webrtc_sip"
	| "cloud_webhooks"
	| "hybrid_active_fallback";
export type CloudProviderType =
	| "mango"
	| "zadarma"
	| "uis"
	| "asterisk"
	| "megafon"
	| "beeline"
	| "mts_exolve"
	| "sipuni"
	| "rostelecom";

function parseCloudProvider(raw: string | undefined): CloudProviderType | null {
	const normalized = raw?.trim();
	if (
		normalized === "mango" ||
		normalized === "zadarma" ||
		normalized === "uis" ||
		normalized === "asterisk" ||
		normalized === "megafon" ||
		normalized === "beeline" ||
		normalized === "mts_exolve" ||
		normalized === "sipuni" ||
		normalized === "rostelecom"
	) {
		return normalized;
	}
	return null;
}

export interface LocalAsteriskPbxConfig {
	readonly host: string;
	readonly wsPort: number;
	readonly sipPort: number;
	readonly realm: string;
	readonly defaultExtension?: string | undefined;
	readonly stunServer?: string | undefined;
	readonly turnServer?: string | undefined;
	readonly turnUsername?: string | undefined;
	readonly turnCredential?: string | undefined;
}

export interface TelephonyGatewayStatus {
	readonly organizationId: string;
	readonly activeMode: TelephonyMode;
	readonly primaryProvider: "asterisk_local";
	readonly fallbackProvider: CloudProviderType | null;
	readonly localPbxOnline: boolean;
	readonly localPbxLatencyMs: number;
	readonly cloudWebhookActive: boolean;
	readonly lastEvaluatedAt: string;
	readonly fallbackReason?: string | null | undefined;
}

export interface AsteriskAmiEventPayload {
	readonly event: string;
	readonly channel?: string | undefined;
	readonly callerIdNum?: string | undefined;
	readonly callerIdName?: string | undefined;
	readonly exten?: string | undefined;
	readonly uniqueid?: string | undefined;
	readonly linkedid?: string | undefined;
	readonly duration?: number | string | undefined;
	readonly billsec?: number | string | undefined;
	readonly recordingUrl?: string | undefined;
}

const forcedFailoverMap = new BoundedTtlMap<string, boolean>({
	maxEntries: 2000,
	ttlMs: 60 * 60_000,
});
const cloudConfigCache = new BoundedTtlMap<
	string,
	{
		provider: CloudProviderType | null;
		hasCredentials: boolean;
		expiresAt: number;
	}
>({
	maxEntries: 2000,
	ttlMs: 15_000,
});
const localPbxStatusCache = new BoundedTtlMap<
	string,
	{ online: boolean; latencyMs: number; expiresAt: number }
>({
	maxEntries: 2000,
	ttlMs: 60_000,
});

const TELEPHONY_PROVIDER_SETTING_KEY = "integrations.telephony.provider";
const TELEPHONY_GENERIC_API_KEY = "integrations.telephony.api_key";
const RF_VPBX_CODES: readonly RfVpbxProviderCode[] = [
	"megafon",
	"beeline",
	"mts_exolve",
	"sipuni",
	"rostelecom",
];
const TELEPHONY_CLOUD_SECRET_KEYS: readonly string[] = Array.from(
	new Set([
		TELEPHONY_GENERIC_API_KEY,
		"telephony.mango.api_key",
		"telephony.zadarma.api_key",
		"telephony.uis.api_key",
		...Object.values(RF_VPBX_WEBHOOK_SECRET_KEYS).flat(),
	]),
);

function isRfVpbxCode(provider: CloudProviderType): provider is RfVpbxProviderCode {
	return RF_VPBX_CODES.some((code) => code === provider);
}

function hasNonEmptyEnv(name: string): boolean {
	return Boolean(process.env[name]?.trim());
}

function hasEnvCredentialsForProvider(provider: CloudProviderType): boolean {
	switch (provider) {
		case "mango":
			return (
				(hasNonEmptyEnv("MANGO_API_KEY") ||
					hasNonEmptyEnv("MANGO_VPBX_API_KEY")) &&
				(hasNonEmptyEnv("MANGO_API_SALT") ||
					hasNonEmptyEnv("TELEPHONY_WEBHOOK_SECRET"))
			);
		case "zadarma":
			return (
				hasNonEmptyEnv("ZADARMA_API_KEY") &&
				(hasNonEmptyEnv("ZADARMA_API_SECRET") ||
					hasNonEmptyEnv("TELEPHONY_WEBHOOK_SECRET"))
			);
		case "uis":
			return (
				hasNonEmptyEnv("UIS_API_KEY") || hasNonEmptyEnv("COMAGIC_API_KEY")
			);
		case "megafon":
			return (
				hasNonEmptyEnv("MEGAFON_VPBX_CRM_TOKEN") ||
				hasNonEmptyEnv("MEGAFON_CRM_TOKEN")
			);
		case "beeline":
			return (
				hasNonEmptyEnv("BEELINE_OATS_API_TOKEN") ||
				hasNonEmptyEnv("BEELINE_VPBX_TOKEN")
			);
		case "mts_exolve":
			return (
				hasNonEmptyEnv("MTS_EXOLVE_API_KEY") ||
				hasNonEmptyEnv("EXOLVE_API_KEY") ||
				hasNonEmptyEnv("MTS_EXOLVE_WEBHOOK_SECRET") ||
				hasNonEmptyEnv("EXOLVE_API_SECRET")
			);
		case "sipuni":
			return (
				hasNonEmptyEnv("SIPUNI_API_SECRET") && hasNonEmptyEnv("SIPUNI_USER_ID")
			);
		case "rostelecom":
			return (
				hasNonEmptyEnv("ROSTELECOM_VPBX_SIGN_KEY") &&
				hasNonEmptyEnv("ROSTELECOM_VPBX_CLIENT_ID")
			);
		case "asterisk":
			return false;
	}
}

function resolveEnvCloudProvider(): {
	readonly provider: CloudProviderType | null;
	readonly hasCredentials: boolean;
} {
	const explicitRaw = parseCloudProvider(process.env.TELEPHONY_PROVIDER);
	const explicit = explicitRaw === "asterisk" ? null : explicitRaw;
	if (explicit) {
		return {
			provider: explicit,
			hasCredentials: hasEnvCredentialsForProvider(explicit),
		};
	}
	const candidates: readonly CloudProviderType[] = [
		"mango",
		"zadarma",
		"uis",
		"megafon",
		"beeline",
		"mts_exolve",
		"sipuni",
		"rostelecom",
	];
	for (const candidate of candidates) {
		if (hasEnvCredentialsForProvider(candidate)) {
			return { provider: candidate, hasCredentials: true };
		}
	}
	return { provider: null, hasCredentials: false };
}

function hasLegacyFlagSecret(
	flags: Record<string, unknown>,
	keys: readonly string[],
): boolean {
	for (const key of keys) {
		const val = flags[key];
		if (typeof val === "string" && val.trim().length > 0) {
			return true;
		}
	}
	return false;
}

function resolveDbCloudProvider(params: {
	readonly settingRows: readonly {
		readonly scopeType: string;
		readonly valueJson: unknown;
	}[];
	readonly secretKeys: ReadonlySet<string>;
	readonly legacyFlags: Record<string, unknown>;
}): { readonly provider: CloudProviderType | null; readonly hasCredentials: boolean } {
	let rawProvider: string | undefined;
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		for (const row of params.settingRows) {
			if (row.scopeType === scope && typeof row.valueJson === "string") {
				rawProvider = row.valueJson;
			}
		}
	}
	const parsed = parseCloudProvider(rawProvider);
	const explicitDbProvider = parsed === "asterisk" ? null : parsed;

	if (explicitDbProvider) {
		if (isRfVpbxCode(explicitDbProvider)) {
			const hasVault = RF_VPBX_WEBHOOK_SECRET_KEYS[explicitDbProvider].some((k) =>
				params.secretKeys.has(k),
			);
			const hasLegacy = hasLegacyFlagSecret(
				params.legacyFlags,
				RF_VPBX_LEGACY_FLAG_SECRET_KEYS[explicitDbProvider],
			);
			return {
				provider: explicitDbProvider,
				hasCredentials: hasVault || hasLegacy,
			};
		}
		const hasVault =
			params.secretKeys.has(TELEPHONY_GENERIC_API_KEY) ||
			params.secretKeys.has(`telephony.${explicitDbProvider}.api_key`);
		const hasLegacy = hasLegacyFlagSecret(params.legacyFlags, [
			"telephonyWebhookSecret",
			`${explicitDbProvider}ApiKey`,
		]);
		return {
			provider: explicitDbProvider,
			hasCredentials: hasVault || hasLegacy,
		};
	}

	// Infer only from provider-specific vault keys or legacy flags (never generic integrations.telephony.api_key).
	for (const code of RF_VPBX_CODES) {
		const specificVaultHit = RF_VPBX_WEBHOOK_SECRET_KEYS[code].some(
			(k) => k.startsWith("telephony.") && params.secretKeys.has(k),
		);
		const legacyHit = hasLegacyFlagSecret(
			params.legacyFlags,
			RF_VPBX_LEGACY_FLAG_SECRET_KEYS[code].filter(
				(k) => k !== "telephonyWebhookSecret",
			),
		);
		if (specificVaultHit || legacyHit) {
			return { provider: code, hasCredentials: true };
		}
	}
	for (const legacyCode of ["mango", "zadarma", "uis"] as const) {
		if (params.secretKeys.has(`telephony.${legacyCode}.api_key`)) {
			return { provider: legacyCode, hasCredentials: true };
		}
	}
	return { provider: null, hasCredentials: false };
}

function buildFallbackReason(
	cloudProvider: CloudProviderType | null,
	cloudWebhookActive: boolean,
): string {
	if (cloudWebhookActive && cloudProvider) {
		return `Локальная АТС недоступна. Активен облачный резерв (${cloudProvider}).`;
	}
	return "Локальная АТС недоступна, облачная АТС не настроена.";
}

export function getDefaultAsteriskConfig(): LocalAsteriskPbxConfig {
	const host = process.env.ASTERISK_HOST || "192.168.1.10";
	const wsPort =
		Number.parseInt(process.env.ASTERISK_WS_PORT || "8089", 10) || 8089;
	const sipPort =
		Number.parseInt(process.env.ASTERISK_SIP_PORT || "5060", 10) || 5060;
	const realm = process.env.ASTERISK_REALM || `asterisk.${host}`;
	const stunServer = process.env.STUN_SERVER || "stun:stun.l.google.com:19302";

	return {
		host,
		wsPort,
		sipPort,
		realm,
		defaultExtension: "101",
		stunServer,
	};
}

export async function evaluateTelephonyGatewayStatus(
	organizationId: string,
	config?: Partial<LocalAsteriskPbxConfig>,
): Promise<TelephonyGatewayStatus> {
	const cfg = { ...getDefaultAsteriskConfig(), ...config };
	const now = new Date().toISOString();
	const envCloud = resolveEnvCloudProvider();

	let isForcedFailover = forcedFailoverMap.get(organizationId);
	const cachedCloud = cloudConfigCache.get(organizationId);
	const needsCloudRead = !cachedCloud || Date.now() >= cachedCloud.expiresAt;
	let dbCloud: { provider: CloudProviderType | null; hasCredentials: boolean } =
		cachedCloud && !needsCloudRead
			? {
					provider: cachedCloud.provider,
					hasCredentials: cachedCloud.hasCredentials,
				}
			: { provider: null, hasCredentials: false };

	if (isForcedFailover === undefined || needsCloudRead) {
		try {
			const loaded = await withTenantReadCtx(organizationId, async (tx) => {
				const orgRows = await tx
					.select({ flags: organizations.workspaceFeatureFlags })
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				const rawFlags = orgRows[0]?.flags;
				const rootFlags = isPlainRecord(rawFlags) ? rawFlags : {};
				const nestedTelephony = isPlainRecord(rootFlags.telephony)
					? rootFlags.telephony
					: isPlainRecord(rootFlags.telephonySettings)
						? rootFlags.telephonySettings
						: {};
				const mergedFlags: Record<string, unknown> = {
					...nestedTelephony,
					...rootFlags,
				};

				const settingRows = needsCloudRead
					? await tx
							.select({
								scopeType: clinicSettingsV2.scopeType,
								valueJson: clinicSettingsV2.valueJson,
							})
							.from(clinicSettingsV2)
							.where(
								and(
									eq(clinicSettingsV2.organizationId, organizationId),
									eq(clinicSettingsV2.settingKey, TELEPHONY_PROVIDER_SETTING_KEY),
								),
							)
					: [];

				const secretRows = needsCloudRead
					? await tx
							.select({ secretKey: clinicEncryptedSecrets.secretKey })
							.from(clinicEncryptedSecrets)
							.where(
								and(
									eq(clinicEncryptedSecrets.organizationId, organizationId),
									inArray(clinicEncryptedSecrets.secretKey, [
										...TELEPHONY_CLOUD_SECRET_KEYS,
									]),
									sql`btrim(${clinicEncryptedSecrets.encryptedPayload}) <> ''`,
								),
							)
					: [];

				return {
					forcedFailover: Boolean(rootFlags.telephonyForcedFailover),
					settingRows,
					secretKeys: new Set(secretRows.map((r) => r.secretKey)),
					legacyFlags: mergedFlags,
				};
			});

			if (isForcedFailover === undefined) {
				isForcedFailover = loaded.forcedFailover;
				forcedFailoverMap.set(organizationId, isForcedFailover);
			}
			if (needsCloudRead) {
				dbCloud = resolveDbCloudProvider({
					settingRows: loaded.settingRows,
					secretKeys: loaded.secretKeys,
					legacyFlags: loaded.legacyFlags,
				});
				cloudConfigCache.set(organizationId, {
					provider: dbCloud.provider,
					hasCredentials: dbCloud.hasCredentials,
					expiresAt: Date.now() + 15_000,
				});
			}
		} catch (err) {
			defaultStructuredLogger.warn(
				{ err: safeLogError(err), organizationId },
				"[TelephonyGatewayService] Failed to load telephony config from DB",
			);
			if (isForcedFailover === undefined) {
				isForcedFailover = false;
			}
		}
	}

	let fallbackProvider: CloudProviderType | null = null;
	let cloudWebhookActive = false;
	if (envCloud.provider && envCloud.hasCredentials) {
		fallbackProvider = envCloud.provider;
		cloudWebhookActive = true;
	} else if (dbCloud.provider && dbCloud.hasCredentials) {
		fallbackProvider = dbCloud.provider;
		cloudWebhookActive = true;
	} else if (envCloud.provider) {
		fallbackProvider = envCloud.provider;
		cloudWebhookActive = false;
	} else if (dbCloud.provider) {
		fallbackProvider = dbCloud.provider;
		cloudWebhookActive = false;
	}

	if (isForcedFailover || process.env.PBX_FORCE_OFFLINE === "1") {
		return {
			organizationId,
			activeMode: "cloud_webhooks",
			primaryProvider: "asterisk_local",
			fallbackProvider,
			localPbxOnline: false,
			localPbxLatencyMs: 0,
			cloudWebhookActive,
			lastEvaluatedAt: now,
			fallbackReason: buildFallbackReason(fallbackProvider, cloudWebhookActive),
		};
	}

	let localPbxOnline = process.env.PBX_FORCE_ONLINE === "1";
	let latencyMs = localPbxOnline ? 5 : 0;

	const cacheKey = `${cfg.host}:${cfg.wsPort}`;
	const cached = localPbxStatusCache.get(cacheKey);

	if (!localPbxOnline && cached && Date.now() < cached.expiresAt) {
		localPbxOnline = cached.online;
		latencyMs = cached.latencyMs;
	} else if (!localPbxOnline) {
		const start = Date.now();
		try {
			const socket = new net.Socket();
			localPbxOnline = await new Promise<boolean>((resolve) => {
				socket.setTimeout(400);
				socket.once("connect", () => {
					latencyMs = Date.now() - start;
					socket.destroy();
					resolve(true);
				});
				socket.once("timeout", () => {
					socket.destroy();
					resolve(false);
				});
				socket.once("error", () => {
					socket.destroy();
					resolve(false);
				});
				socket.connect(cfg.wsPort, cfg.host);
			});
		} catch (err) {
			defaultStructuredLogger.warn(
				{ err: safeLogError(err), host: cfg.host, port: cfg.wsPort },
				"[TelephonyGatewayService] Socket probing failed",
			);
			localPbxOnline = false;
		}

		localPbxStatusCache.set(cacheKey, {
			online: localPbxOnline,
			latencyMs,
			expiresAt: Date.now() + 15000,
		});
	}

	const activeMode: TelephonyMode = localPbxOnline
		? "local_webrtc_sip"
		: "cloud_webhooks";

	return {
		organizationId,
		activeMode,
		primaryProvider: "asterisk_local",
		fallbackProvider,
		localPbxOnline,
		localPbxLatencyMs: latencyMs,
		cloudWebhookActive,
		lastEvaluatedAt: now,
		fallbackReason: localPbxOnline
			? null
			: buildFallbackReason(fallbackProvider, cloudWebhookActive),
	};
}

export async function setForcedFailover(
	organizationId: string,
	forceCloudFallback: boolean,
): Promise<void> {
	forcedFailoverMap.set(organizationId, forceCloudFallback);
	try {
		await withTenantWriteCtx(organizationId, async (tx) => {
			const orgRows = await tx
				.select({ flags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			const rawFlags = orgRows[0]?.flags;
			const flags = isPlainRecord(rawFlags) ? rawFlags : {};
			const updatedFlags = {
				...flags,
				telephonyForcedFailover: forceCloudFallback,
			};
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: updatedFlags,
					updatedAt: new Date(),
				})
				.where(eq(organizations.id, organizationId));
		});
	} catch (err) {
		defaultStructuredLogger.error(
			{ err: safeLogError(err), organizationId },
			"[TelephonyGatewayService] Failed to persist failover status",
		);
	}
}

export function clearLocalPbxCache(): void {
	localPbxStatusCache.clear();
}

export function invalidateTelephonyGatewayCache(organizationId: string): void {
	forcedFailoverMap.delete(organizationId);
	cloudConfigCache.delete(organizationId);
	clearLocalPbxCache();
}

export function clearForcedFailoverCache(): void {
	forcedFailoverMap.clear();
	cloudConfigCache.clear();
	clearLocalPbxCache();
}
