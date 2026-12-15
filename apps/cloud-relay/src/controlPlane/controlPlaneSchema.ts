import { readFileSync } from "node:fs";
import { getControlPlaneBaselineDdlPath } from "@dental/control-plane";

/**
 * MINE-02 / MINE-40B Zero-PHI Split:
 * Canonical Control-Plane DDL (`dente_control_plane` database — strictly separated from clinical PG18).
 * Loaded directly from `apps/control-plane/drizzle/0001_control_plane_baseline.sql` (SSOT:
 * native PG18 `DEFAULT uuidv7()`, `BIGINT` kopecks, strictly `ON DELETE RESTRICT`, zero `CASCADE`).
 * Never place these SaaS / B2B / Marketing tables inside `apps/api/drizzle/`.
 */
export const CONTROL_PLANE_DDL_SQL: string = readFileSync(
	getControlPlaneBaselineDdlPath(),
	"utf8",
);

export {
	ClinicSlugSchema,
	DeploymentModeSchema,
	FleetNodeHeartbeatInputSchema,
	LicenseFeatureFlagSchema,
	PartnerPayoutInputSchema,
	PartnerRegisterInputSchema,
	RamTierSchema,
	ReserveTenantSlugInputSchema,
	SaasCheckoutInputSchema,
	SaasPaymentMethodSchema,
	SaasPlanCodeSchema,
	type B2BPartnerRecord,
	type ControlPlaneTenantRecord,
	type DeploymentMode,
	type Ed25519SaasLicenseClaims,
	type Ed25519SaasLicenseClaimsV1,
	type Ed25519SaasLicenseClaimsV2,
	type FleetNodeHeartbeatInput,
	type FleetNodeRecord,
	type LegalDpaAcceptanceRecord,
	type LicenseFeatureFlag,
	type PartnerPayoutInput,
	type PartnerPayoutRecord,
	type PartnerRegisterInput,
	type RamTier,
	type ReserveTenantSlugInput,
	type SaasCheckoutInput,
	type SaasPaymentMethod,
	type SaasPlanCode,
	type TradeInCreditRecord,
	type WebsiteCheckoutOrderRecord,
} from "@dental/control-plane";
