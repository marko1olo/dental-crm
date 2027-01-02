import { readFileSync } from "node:fs";
import { getControlPlaneBaselineDdlPath } from "@dental/control-plane";

/**
 * MINE-02 / MINE-40B Zero-PHI Split:
 * Canonical Control-Plane DDL (`dente_control_plane` database — strictly separated from clinical PG18).
 * Loaded directly from `apps/control-plane/drizzle/0001_control_plane_baseline.sql` (SSOT:
 * native PG18 `DEFAULT uuidv7()`, `BIGINT` kopecks, strictly `ON DELETE RESTRICT`, zero `CASCADE`).
 * Never place these SaaS / B2B / Marketing tables inside `apps/api/drizzle/`.
 *
 * S5-P0: the DDL is read LAZILY, not at module load. The prod runner image
 * ships only `package.json` + `dist` per workspace plus the `drizzle/` DDL
 * directory; a top-level `readFileSync` crashed EVERY import of this module
 * inside the runner container (ENOENT → crash-loop, control-plane node never
 * came up). Module load must stay side-effect free; the read fails closed
 * with a path-naming error at first use instead.
 */
let cachedControlPlaneDdlSql: string | undefined;

export function getControlPlaneDdlSql(): string {
	if (cachedControlPlaneDdlSql === undefined) {
		const ddlPath = getControlPlaneBaselineDdlPath();
		try {
			cachedControlPlaneDdlSql = readFileSync(ddlPath, "utf8");
		} catch (err) {
			throw new Error(
				`Control-plane baseline DDL is not readable at ${ddlPath}. ` +
					"The cloud-relay runner image must copy apps/control-plane/drizzle/ " +
					"(see apps/cloud-relay/Dockerfile).",
				{ cause: err instanceof Error ? err : undefined },
			);
		}
	}
	return cachedControlPlaneDdlSql;
}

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
	TradeInReviewDecisionSchema,
	TradeInReviewInputSchema,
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
	type TradeInReviewDecision,
	type TradeInReviewInput,
	type WebsiteCheckoutOrderRecord,
} from "@dental/control-plane";
