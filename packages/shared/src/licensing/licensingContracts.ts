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
		organizationId: payload.organizationId,
		planTier: payload.planTier,
		version: payload.version,
	});
}
