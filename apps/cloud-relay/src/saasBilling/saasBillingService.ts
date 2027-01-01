/**
 * Cloud Relay SaaS Billing integration layer backed by `@dental/control-plane` (PostgreSQL 18).
 * Zero RAM-only production state, zero test-environment sniffing.
 */

import {
	computeGraceUntilIso,
	DEFAULT_LICENSE_KEY_ID,
	getPlanEntitlements,
	issueLicenseTokenV2,
	verifyEd25519SaasLicenseAny,
	type ControlPlaneLogger,
	type Ed25519PublicKeySource,
	type Ed25519SaasLicenseClaims,
	type Ed25519SaasLicenseClaimsV1,
	type Ed25519SaasLicenseClaimsV2,
} from "@dental/control-plane";

export {
	calculateSaasOrderPricingKopecks,
	calculateSaasOrderPricingKopecksBigInt,
	computeGraceUntilIso,
	ControlPlaneBillingError,
	ControlPlaneConfigError,
	ControlPlaneSaasBillingService,
	createControlPlanePool,
	createControlPlaneRepository,
	DEFAULT_LICENSE_KEY_ID,
	getPlanEntitlements,
	InMemoryControlPlaneRepository,
	issueLicenseTokenV1Legacy,
	issueLicenseTokenV2,
	LICENSE_GRACE_PERIOD_DAYS,
	PgControlPlaneRepository,
	verifyEd25519SaasLicenseAny,
	verifyLicenseTokenV2,
	type ConfirmOrderSigningKey,
	type ControlPlaneRepository,
	type ControlPlaneSaasBillingServiceOptions,
	type CreateCheckoutOrderContext,
	type CreateCheckoutOrderResult,
	type CreateControlPlaneRepositoryConfig,
	type Ed25519PublicKeySource,
	type LicenseLifecycleStatus,
	type PartnerDashboardResult,
	type PlanEntitlements,
	type ReserveTenantSlugResult,
	type VerifyLicenseTokenV2Result,
} from "@dental/control-plane";

/**
 * Issues a signed `DENTE2.` LicenseTokenV2 from either V2 or V1 claims (filling
 * `schemaVersion`, `kid`, `graceUntil` +14d, `features`, and `monthlyAiTokenQuota`).
 */
export function issueEd25519SaasLicense(
	claims: Ed25519SaasLicenseClaimsV1 | Ed25519SaasLicenseClaimsV2,
	privateKeyPem: string,
	kid = DEFAULT_LICENSE_KEY_ID,
): string {
	if ("schemaVersion" in claims && claims.schemaVersion === 2) {
		return issueLicenseTokenV2(claims, privateKeyPem);
	}
	const entitlements = getPlanEntitlements(claims.planCode);
	return issueLicenseTokenV2(
		{
			schemaVersion: 2,
			kid,
			tenantId: claims.tenantId,
			orderId: claims.orderId,
			clinicName: claims.clinicName,
			inn: claims.inn,
			planCode: claims.planCode,
			chairsLimit: claims.chairsLimit,
			issuedAt: claims.issuedAt,
			expiresAt: claims.expiresAt,
			graceUntil: computeGraceUntilIso(claims.expiresAt),
			features: entitlements.features,
			monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
		},
		privateKeyPem,
	);
}

/**
 * Offline Ed25519 verifier accepting both `DENTE2.` (with KeyRing `kid` lookup) and legacy `DENTE1.`.
 */
export function verifyEd25519SaasLicense(
	token: string,
	publicKeyOrKeyRing: Ed25519PublicKeySource,
	options?: {
		readonly now?: Date | undefined;
		readonly logger?: ControlPlaneLogger | undefined;
		readonly rejectExpired?: boolean | undefined;
	},
): Ed25519SaasLicenseClaims | null {
	return verifyEd25519SaasLicenseAny(token, publicKeyOrKeyRing, options);
}
