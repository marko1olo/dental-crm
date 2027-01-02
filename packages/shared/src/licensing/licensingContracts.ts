import { z } from "zod";

export const LICENSE_PLAN_TIERS = [
	"solo",
	"small_clinic",
	"network",
	"enterprise",
] as const;

export type LicensePlanTier = (typeof LICENSE_PLAN_TIERS)[number];

export const LICENSE_SUBSCRIPTION_STATUSES = [
	"trial",
	"active",
	"grace_period",
	"expired_soft_warning",
] as const;

export type LicenseSubscriptionStatus =
	(typeof LICENSE_SUBSCRIPTION_STATUSES)[number];

export const DEFAULT_LICENSE_GRACE_PERIOD_DAYS = 14;
export const LICENSE_CERTIFICATE_VERSION = 1 as const;
export const DENTE_LICENSE_TOKEN_V2_PREFIX = "DENTE2" as const;
export const DENTE_LICENSE_TOKEN_V1_PREFIX = "DENTE1" as const;
export const DENTE_LICENSE_V2_ISSUER = "DENTE SaaS Control Plane" as const;

export const DENTE_V2_PLAN_CODES = ["solo", "clinic", "network"] as const;
export type DenteV2PlanCode = (typeof DENTE_V2_PLAN_CODES)[number];

export const DENTE_V2_FEATURE_FLAGS = [
	"ai_cloud",
	"revenue_autopilot",
	"multi_branch",
	"whitelabel_pwa",
] as const;

export const denteV2LicenseClaimsSchema = z
	.object({
		schemaVersion: z.literal(2),
		kid: z.string().trim().min(1).max(64),
		tenantId: z.string().uuid(),
		orderId: z.string().uuid(),
		clinicName: z.string().min(1),
		inn: z.string().min(1),
		planCode: z.enum(DENTE_V2_PLAN_CODES),
		chairsLimit: z.number().int().min(1).max(500),
		issuedAt: z.string().datetime({ offset: true }),
		expiresAt: z.string().datetime({ offset: true }),
		graceUntil: z.string().datetime({ offset: true }),
		features: z.array(z.enum(DENTE_V2_FEATURE_FLAGS)).max(64),
		monthlyAiTokenQuota: z.number().int().nonnegative(),
	})
	.strict();

export type DenteV2LicenseClaims = z.infer<typeof denteV2LicenseClaimsSchema>;

export function mapDenteV2PlanCodeToTier(planCode: DenteV2PlanCode): LicensePlanTier {
	switch (planCode) {
		case "solo":
			return "solo";
		case "clinic":
			return "small_clinic";
		case "network":
			return "network";
	}
}

export function computeMaxStaffForChairsLimit(chairsLimit: number): number {
	const truncated = Math.trunc(chairsLimit);
	if (!Number.isFinite(truncated) || truncated <= 0) {
		throw new RangeError("Лимит кресел должен быть положительным целым числом.");
	}
	const safeChairs = Math.min(500, truncated);
	return Math.min(5000, safeChairs * 5);
}

export const offlineLicenseCertificatePayloadSchema = z
	.object({
		version: z.literal(LICENSE_CERTIFICATE_VERSION),
		licenseId: z.string().uuid(),
		organizationId: z.string().uuid(),
		keyId: z.string().trim().min(1).max(64),
		planTier: z.enum(LICENSE_PLAN_TIERS),
		maxChairs: z.number().int().min(1).max(500),
		maxStaff: z.number().int().min(1).max(5000),
		features: z.array(z.string().trim().min(1).max(64)).max(64),
		monthlyAiTokenQuota: z.number().int().nonnegative().optional(),
		issuedAt: z.string().datetime({ offset: true }),
		expiresAt: z.string().datetime({ offset: true }),
		gracePeriodDays: z
			.number()
			.int()
			.min(0)
			.max(90)
			.default(DEFAULT_LICENSE_GRACE_PERIOD_DAYS),
		issuer: z.string().trim().min(1).max(128).default("DENTE SaaS Control Plane"),
	})
	.strict();

export type OfflineLicenseCertificatePayload = z.infer<
	typeof offlineLicenseCertificatePayloadSchema
>;

export const signedOfflineLicenseCertificateSchema = z
	.object({
		payload: offlineLicenseCertificatePayloadSchema,
		algorithm: z.literal("Ed25519"),
		signatureBase64Url: z.string().trim().min(16).max(512),
	})
	.strict();

export type SignedOfflineLicenseCertificate = z.infer<
	typeof signedOfflineLicenseCertificateSchema
>;

export const denteV2StoredEnvelopeSchema = z
	.object({
		format: z.literal("DENTE2"),
		token: z.string().min(16),
		payload: offlineLicenseCertificatePayloadSchema,
	})
	.strict();

export type DenteV2StoredEnvelope = z.infer<typeof denteV2StoredEnvelopeSchema>;
export type StoredOfflineLicenseRecord =
	| SignedOfflineLicenseCertificate
	| DenteV2StoredEnvelope;

export const activateOfflineLicenseBodySchema = z
	.object({
		certificate: signedOfflineLicenseCertificateSchema,
	})
	.strict();

export type ActivateOfflineLicenseBody = z.infer<
	typeof activateOfflineLicenseBodySchema
>;

export const upsertSubscriptionBodySchema = z
	.object({
		planTier: z.enum(LICENSE_PLAN_TIERS),
		maxChairs: z.number().int().min(1).max(500),
		maxStaff: z.number().int().min(1).max(5000),
		monthlyPriceKopecks: z.number().int().nonnegative(),
		features: z.array(z.string().trim().min(1).max(64)).max(64).optional(),
		expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
		gracePeriodDays: z.number().int().min(0).max(90).optional(),
		lastOnlineSyncAt: z.string().datetime({ offset: true }).nullable().optional(),
	})
	.strict();

export type UpsertSubscriptionBody = z.infer<typeof upsertSubscriptionBodySchema>;

export interface EvaluatedLicenseState {
	readonly organizationId: string;
	readonly status: LicenseSubscriptionStatus;
	readonly planTier: LicensePlanTier;
	readonly isOfflineVerified: boolean;
	readonly signatureValid: boolean;
	readonly licenseId: string | null;
	readonly keyId: string | null;
	readonly issuedAt: string | null;
	readonly expiresAt: string | null;
	readonly graceEndsAt: string | null;
	readonly daysRemaining: number;
	readonly graceDaysRemaining: number;
	readonly maxChairs: number;
	readonly maxStaff: number;
	readonly monthlyAiTokenQuota?: number | null | undefined;
	readonly features: readonly string[];
	readonly monthlyPriceKopecks: number;
	/**
	 * Врач и кассир никогда не блокируются при истёкшей или офлайн-лицензии.
	 */
	readonly canReadClinical: true;
	readonly canWriteClinical: true;
	readonly canCheckoutCashbox: true;
	readonly cloudSyncEnabled: boolean;
	readonly aiCloudEnabled: boolean;
	readonly softBannerRequired: boolean;
	readonly bannerMessageRu: string | null;
	readonly evaluatedAt: string;
}

/**
 * Детерминированная каноническая сериализация полезной нагрузки сертификата
 * для подписи и верификации Ed25519 без зависимости от порядка ключей.
 */
export function canonicalizeLicensePayload(
	payload: OfflineLicenseCertificatePayload,
): string {
	const normalizedFeatures = [...payload.features].sort();
	return JSON.stringify({
		expiresAt: payload.expiresAt,
		features: normalizedFeatures,
		gracePeriodDays: payload.gracePeriodDays,
		issuedAt: payload.issuedAt,
		issuer: payload.issuer,
		keyId: payload.keyId,
		licenseId: payload.licenseId,
		maxChairs: payload.maxChairs,
		maxStaff: payload.maxStaff,
		...(payload.monthlyAiTokenQuota !== undefined
			? { monthlyAiTokenQuota: payload.monthlyAiTokenQuota }
			: {}),
		organizationId: payload.organizationId,
		planTier: payload.planTier,
		version: payload.version,
	});
}
