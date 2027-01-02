import { z } from "zod";
import { validateRussianInn } from "@dental/shared/finance";

export const SaasPlanCodeSchema = z.enum(["solo", "clinic", "network"]);
export type SaasPlanCode = z.infer<typeof SaasPlanCodeSchema>;

export const SaasPaymentMethodSchema = z.enum(["sbp", "yookassa", "invoice_inn", "trade_in"]);
export type SaasPaymentMethod = z.infer<typeof SaasPaymentMethodSchema>;

export const DeploymentModeSchema = z.enum(["cloud_saas", "desktop_relay", "air_gapped"]);
export type DeploymentMode = z.infer<typeof DeploymentModeSchema>;

export const MarketingAbVariantSchema = z.enum(["a", "b", "c", "d", "direct"]);
export type MarketingAbVariant = z.infer<typeof MarketingAbVariantSchema>;

export const DEFAULT_CONTROL_PLANE_PAYMENT_BASE_URL = "https://pay.dentecrm.ru";

/**
 * Shared operator requisites contract mirroring `LEGAL_OPERATOR_CONFIG` in
 * `apps/website/src/data/legalDocuments.ts`. All 7 fields must be non-empty before
 * `createCheckoutOrder` accepts live orders.
 */
export interface LegalOperatorRequisites {
	readonly fullName: string | null;
	readonly inn: string | null;
	readonly ogrn: string | null;
	readonly legalAddress: string | null;
	readonly privacyEmail: string | null;
	readonly rknRegistryNumber: string | null;
	readonly publishedDate: string | null;
}

export function loadControlPlaneLegalOperatorConfig(
	env: NodeJS.ProcessEnv = process.env,
): LegalOperatorRequisites {
	const read = (key: string): string | null => {
		const val = env[key]?.trim();
		return val && val.length > 0 ? val : null;
	};
	return {
		fullName: read("CONTROL_PLANE_LEGAL_FULL_NAME") ?? read("DENTE_LEGAL_OPERATOR_FULL_NAME"),
		inn: read("CONTROL_PLANE_LEGAL_INN") ?? read("DENTE_LEGAL_OPERATOR_INN"),
		ogrn: read("CONTROL_PLANE_LEGAL_OGRN") ?? read("DENTE_LEGAL_OPERATOR_OGRN"),
		legalAddress:
			read("CONTROL_PLANE_LEGAL_ADDRESS") ?? read("DENTE_LEGAL_OPERATOR_LEGAL_ADDRESS"),
		privacyEmail:
			read("CONTROL_PLANE_LEGAL_PRIVACY_EMAIL") ?? read("DENTE_LEGAL_OPERATOR_PRIVACY_EMAIL"),
		rknRegistryNumber:
			read("CONTROL_PLANE_LEGAL_RKN_REGISTRY_NUMBER") ??
			read("DENTE_LEGAL_OPERATOR_RKN_REGISTRY_NUMBER"),
		publishedDate:
			read("CONTROL_PLANE_LEGAL_PUBLISHED_DATE") ?? read("DENTE_LEGAL_OPERATOR_PUBLISHED_DATE"),
	};
}

export function hasPublishedLegalRequisites(
	config: LegalOperatorRequisites,
): boolean {
	const requiredFields: readonly (string | null)[] = [
		config.fullName,
		config.inn,
		config.ogrn,
		config.legalAddress,
		config.privacyEmail,
		config.rknRegistryNumber,
		config.publishedDate,
	];
	return requiredFields.every((value) => typeof value === "string" && value.trim().length > 0);
}

export function resolveOrderTokenHmacSecret(
	env: NodeJS.ProcessEnv = process.env,
	explicitSecret?: string | undefined,
): string | undefined {
	// Strictly decoupled from CONTROL_PLANE_ADMIN_SECRET / DENTE_CONTROL_PLANE_ADMIN_SECRET!
	const secret = (explicitSecret ?? env.CONTROL_PLANE_ORDER_TOKEN_SECRET)?.trim();
	const isProduction = env.NODE_ENV?.trim().toLowerCase() === "production";
	if (!secret || secret.length < 16) {
		if (isProduction) {
			throw new ControlPlaneConfigError(
				"ORDER_TOKEN_SECRET_REQUIRED",
				"CONTROL_PLANE_ORDER_TOKEN_SECRET (>= 16 chars) is required in production and must not reuse ADMIN_SECRET.",
			);
		}
		return undefined;
	}
	return secret;
}

export function resolveIpHashSalt(
	env: NodeJS.ProcessEnv = process.env,
	explicitSalt?: string | undefined,
): string | undefined {
	const salt = (explicitSalt ?? env.CONTROL_PLANE_IP_HASH_SALT)?.trim();
	const isProduction = env.NODE_ENV?.trim().toLowerCase() === "production";
	if (!salt || salt.length < 16) {
		if (isProduction) {
			throw new ControlPlaneConfigError(
				"IP_HASH_SALT_REQUIRED",
				"CONTROL_PLANE_IP_HASH_SALT (>= 16 chars) is required in production.",
			);
		}
		return undefined;
	}
	return salt;
}

export function resolveControlPlanePaymentBaseUrl(
	env: NodeJS.ProcessEnv = process.env,
	explicitBaseUrl?: string | undefined,
): string {
	const candidate = (
		explicitBaseUrl ??
		env.APP_PAYMENT_BASE_URL ??
		env.CONTROL_PLANE_PAYMENT_BASE_URL
	)?.trim();
	const isProduction = env.NODE_ENV?.trim().toLowerCase() === "production";
	if (!candidate) {
		if (isProduction) {
			throw new ControlPlaneConfigError(
				"PAYMENT_BASE_URL_REQUIRED",
				"APP_PAYMENT_BASE_URL is required in production (no silent fallback to unrouted pay.dentecrm.ru).",
			);
		}
		return DEFAULT_CONTROL_PLANE_PAYMENT_BASE_URL;
	}
	let parsed: URL;
	try {
		parsed = new URL(candidate);
	} catch {
		throw new ControlPlaneConfigError(
			"INVALID_PAYMENT_BASE_URL",
			"APP_PAYMENT_BASE_URL must be a valid HTTPS URL.",
		);
	}
	if (parsed.protocol !== "https:") {
		throw new ControlPlaneConfigError(
			"INVALID_PAYMENT_BASE_URL",
			"APP_PAYMENT_BASE_URL must use https://.",
		);
	}
	return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
}

export const RamTierSchema = z.enum(["potato", "standard", "pro"]);
export type RamTier = z.infer<typeof RamTierSchema>;

export const LicenseFeatureFlagSchema = z.enum([
	"ai_cloud",
	"revenue_autopilot",
	"multi_branch",
	"whitelabel_pwa",
]);
export type LicenseFeatureFlag = z.infer<typeof LicenseFeatureFlagSchema>;

export const PLAN_CHAIR_LIMITS: Readonly<
	Record<SaasPlanCode, { readonly min: number; readonly max: number }>
> = {
	solo: { min: 1, max: 3 },
	clinic: { min: 1, max: 10 },
	network: { min: 11, max: 200 },
};

export function resolveLegalBasisForCountry(countryCode?: string): {
	readonly countryCode: string;
	readonly legalBasis: string;
} {
	const normalized = (countryCode ?? "RU").trim().toUpperCase() || "RU";
	return {
		countryCode: normalized,
		legalBasis: normalized === "RU" ? "152-ФЗ ч. 3 ст. 6" : "contract_dpa",
	};
}

const CountryCodeSchema = z
	.string()
	.trim()
	.regex(/^[A-Za-z]{2}$/, "Код страны должен содержать 2 латинские буквы (например, RU, KZ, DE)")
	.transform((v) => v.toUpperCase());

function validateTaxIdentifierForCountry(
	value: string,
	countryCode: string | undefined,
	ctx: z.RefinementCtx,
	path: readonly (string | number)[],
): void {
	const resolvedCountry = (countryCode ?? "RU").toUpperCase();
	if (resolvedCountry === "RU") {
		if (!/^\d{10}(\d{2})?$/.test(value)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: [...path],
				message: "ИНН РФ должен содержать 10 цифр (ООО) или 12 цифр (ИП).",
			});
			return;
		}
		const check = validateRussianInn(value);
		if (!check.isValid) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: [...path],
				message: check.errorMessageRu ?? "Неверная контрольная сумма ИНН РФ.",
			});
		}
		return;
	}
	if (!/^[A-Za-z0-9-]{4,32}$/.test(value)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: [...path],
			message: "Налоговый идентификатор должен содержать от 4 до 32 символов (латиница, цифры, дефис).",
		});
	}
}

export const SaasCheckoutInputSchema = z.object({
	clinicName: z.string().min(2).max(160),
	countryCode: CountryCodeSchema.optional(),
	inn: z.string().trim().min(4).max(32),
	contactEmail: z.string().email().max(160),
	contactPhone: z.string().min(7).max(32),
	planCode: SaasPlanCodeSchema,
	chairsCount: z.number().int().min(1).max(200),
	months: z.number().int().min(1).max(36).default(12),
	paymentMethod: SaasPaymentMethodSchema,
	deploymentMode: DeploymentModeSchema.optional(),
	referralCode: z.string().regex(/^[A-Z0-9_-]{3,32}$/).optional(),
	tradeInSourceCrm: z.string().min(2).max(80).optional(),
	tradeInProofRef: z.string().min(4).max(256).optional(),
	abVariant: MarketingAbVariantSchema.optional(),
	utmSource: z.string().trim().min(1).max(80).optional(),
	utmMedium: z.string().trim().min(1).max(80).optional(),
	utmCampaign: z.string().trim().min(1).max(120).optional(),
	utmContent: z.string().trim().min(1).max(120).optional(),
	utmTerm: z.string().trim().min(1).max(120).optional(),
	dpaAccepted: z.literal(true),
	dpaVersion: z.string().min(1).max(32).default("152fz-art6-2026.1"),
	dpaTextSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
}).strict().superRefine((data, ctx) => {
	const limits = PLAN_CHAIR_LIMITS[data.planCode];
	if (data.chairsCount < limits.min || data.chairsCount > limits.max) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["chairsCount"],
			message: `Для тарифа "${data.planCode}" допустимо от ${limits.min} до ${limits.max} кресел.`,
		});
	}
	validateTaxIdentifierForCountry(data.inn, data.countryCode, ctx, ["inn"]);
});
export type SaasCheckoutInput = z.infer<typeof SaasCheckoutInputSchema>;

export const PartnerRegisterInputSchema = z.object({
	partnerCode: z.string().regex(/^[A-Z0-9_-]{3,32}$/),
	partnerName: z.string().min(2).max(160),
	countryCode: CountryCodeSchema.optional(),
	partnerInn: z.string().trim().min(4).max(32),
}).strict().superRefine((data, ctx) => {
	validateTaxIdentifierForCountry(data.partnerInn, data.countryCode, ctx, ["partnerInn"]);
});
export type PartnerRegisterInput = z.infer<typeof PartnerRegisterInputSchema>;

export const PartnerPayoutInputSchema = z.object({
	amountKopecks: z.number().int().positive(),
	bankBik: z.string().regex(/^\d{9}$/),
	accountLast4: z.string().regex(/^\d{4}$/),
}).strict();
export type PartnerPayoutInput = z.infer<typeof PartnerPayoutInputSchema>;

export const TradeInReviewDecisionSchema = z.enum(["verify", "reject"]);
export type TradeInReviewDecision = z.infer<typeof TradeInReviewDecisionSchema>;

export const TradeInReviewInputSchema = z.object({
	decision: TradeInReviewDecisionSchema,
}).strict();
export type TradeInReviewInput = z.infer<typeof TradeInReviewInputSchema>;

export const ClinicSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/);

export const ReserveTenantSlugInputSchema = z.object({
	tenantId: z.string().uuid(),
	clinicSlug: ClinicSlugSchema,
	androidPackageId: z
		.string()
		.regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+){2,}$/)
		.max(128)
		.optional(),
	appDisplayName: z.string().min(2).max(120).optional(),
	deploymentMode: DeploymentModeSchema.default("cloud_saas"),
	tunnelPublicKeyEd25519: z.string().min(32).max(2048).optional(),
	relayCellId: z.string().min(2).max(64).default("ru-msk-1"),
}).strict();
export type ReserveTenantSlugInput = z.infer<typeof ReserveTenantSlugInputSchema>;

export const FleetNodeHeartbeatInputSchema = z.object({
	tenantId: z.string().uuid(),
	nodeFingerprint: z.string().min(8).max(128),
	appVersion: z.string().min(1).max(64),
	pgVersion: z.string().max(64).optional(),
	ramTier: RamTierSchema.optional(),
	lastDrDrillStatus: z.string().max(64).optional(),
}).strict();
export type FleetNodeHeartbeatInput = z.infer<typeof FleetNodeHeartbeatInputSchema>;

export interface WebsiteCheckoutOrderRecord {
	readonly id: string;
	readonly tenantId: string;
	readonly clinicName: string;
	readonly inn: string;
	readonly contactEmail: string;
	readonly contactPhone: string;
	readonly planCode: SaasPlanCode;
	readonly chairsCount: number;
	readonly months: number;
	readonly paymentMethod: SaasPaymentMethod;
	readonly grossAmountKopecks: number;
	readonly tradeInDiscountKopecks: number;
	readonly netAmountKopecks: number;
	readonly partnerRewardKopecks: number;
	readonly referralCode: string | null;
	readonly status: "pending_payment" | "paid" | "failed" | "refunded";
	readonly paymentUrl: string | null;
	readonly invoiceNumber: string | null;
	readonly licenseToken: string | null;
	readonly createdAt: string;
	readonly paidAt: string | null;
}

export interface B2BPartnerRecord {
	readonly id: string;
	readonly partnerCode: string;
	readonly partnerName: string;
	readonly partnerInn: string;
	readonly commissionBps: number;
	readonly totalAccruedKopecks: number;
	readonly totalPaidKopecks: number;
	readonly referredTenantsCount: number;
	readonly createdAt: string;
}

export interface LegalDpaAcceptanceRecord {
	readonly id: string;
	readonly tenantId: string;
	readonly orderId: string;
	readonly inn: string;
	readonly dpaVersion: string;
	readonly dpaTextSha256: string;
	readonly legalBasis: string;
	readonly acceptedByEmail: string;
	readonly ipHash: string;
	readonly acceptedAt: string;
}

export interface TradeInCreditRecord {
	readonly id: string;
	readonly orderId: string;
	readonly tenantId: string;
	readonly sourceCrm: string;
	readonly proofRef: string;
	readonly discountKopecks: number;
	readonly status: "applied" | "verified" | "rejected";
	readonly createdAt: string;
}

export interface PartnerPayoutRecord {
	readonly id: string;
	readonly partnerCode: string;
	readonly amountKopecks: number;
	readonly bankBik: string;
	readonly accountMasked: string;
	readonly status: "requested" | "paid" | "rejected";
	readonly createdAt: string;
	readonly paidAt: string | null;
}

export interface ControlPlaneTenantRecord {
	readonly tenantId: string;
	readonly clinicSlug: string | null;
	readonly androidPackageId: string | null;
	readonly deploymentMode: DeploymentMode;
	readonly relayCellId: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface FleetNodeRecord {
	readonly id: string;
	readonly tenantId: string;
	readonly nodeFingerprint: string;
	readonly appVersion: string;
	readonly pgVersion: string | null;
	readonly ramTier: RamTier | null;
	readonly lastDrDrillStatus: string | null;
	readonly lastHeartbeatAt: string;
}

export interface Ed25519SaasLicenseClaimsV1 {
	readonly tenantId: string;
	readonly orderId: string;
	readonly clinicName: string;
	readonly inn: string;
	readonly planCode: SaasPlanCode;
	readonly chairsLimit: number;
	readonly issuedAt: string;
	readonly expiresAt: string;
}

export interface Ed25519SaasLicenseClaimsV2 extends Ed25519SaasLicenseClaimsV1 {
	readonly schemaVersion: 2;
	readonly kid: string;
	readonly graceUntil: string;
	readonly features: readonly LicenseFeatureFlag[];
	readonly monthlyAiTokenQuota: number;
}

export type Ed25519SaasLicenseClaims = Ed25519SaasLicenseClaimsV1 | Ed25519SaasLicenseClaimsV2;

export interface ControlPlaneLogger {
	readonly debug: (meta: Record<string, unknown>, message: string) => void;
	readonly info: (meta: Record<string, unknown>, message: string) => void;
	readonly warn: (meta: Record<string, unknown>, message: string) => void;
	readonly error: (meta: Record<string, unknown>, message: string) => void;
}

export function createControlPlaneLogger(silent = false): ControlPlaneLogger {
	if (silent) {
		const noop = (): void => {};
		return { debug: noop, info: noop, warn: noop, error: noop };
	}
	const emit = (
		level: "debug" | "info" | "warn" | "error",
		meta: Record<string, unknown>,
		message: string,
	): void => {
		const line = JSON.stringify({
			ts: new Date().toISOString(),
			level,
			service: "control-plane",
			msg: message,
			...meta,
		});
		if (level === "warn" || level === "error") {
			process.stderr.write(`${line}\n`);
			return;
		}
		process.stdout.write(`${line}\n`);
	};
	return {
		debug: (meta, message) => emit("debug", meta, message),
		info: (meta, message) => emit("info", meta, message),
		warn: (meta, message) => emit("warn", meta, message),
		error: (meta, message) => emit("error", meta, message),
	};
}

export class ControlPlaneBillingError extends Error {
	readonly statusCode: number;
	readonly code: string;
	readonly details: Readonly<Record<string, unknown>> | undefined;

	constructor(
		statusCode: number,
		code: string,
		message: string,
		details?: Readonly<Record<string, unknown>>,
	) {
		super(message);
		this.name = "ControlPlaneBillingError";
		this.statusCode = statusCode;
		this.code = code;
		this.details = details;
	}
}

export class ControlPlaneConfigError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "ControlPlaneConfigError";
		this.code = code;
	}
}

const PLAN_MONTHLY_BASE_KOPECKS_BIGINT: Readonly<Record<SaasPlanCode, bigint>> = {
	solo: 290_000n,
	clinic: 790_000n,
	network: 1_990_000n,
};

const PLAN_INCLUDED_CHAIRS: Readonly<Record<SaasPlanCode, number>> = {
	solo: 3,
	clinic: 5,
	network: 12,
};

const EXTRA_CHAIR_MONTHLY_KOPECKS_BIGINT: Readonly<Record<SaasPlanCode, bigint>> = {
	solo: 100_000n,
	clinic: 150_000n,
	network: 120_000n,
};

export interface SaasPricingBigInt {
	readonly grossAmountKopecks: bigint;
	readonly tradeInDiscountKopecks: bigint;
	readonly netAmountKopecks: bigint;
	readonly partnerRewardKopecks: bigint;
}

export interface SaasPricingNumbers {
	readonly grossAmountKopecks: number;
	readonly tradeInDiscountKopecks: number;
	readonly netAmountKopecks: number;
	readonly partnerRewardKopecks: number;
}

export function bigintToSafeKopecksNumber(value: bigint, fieldName: string): number {
	const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
	const minSafe = BigInt(Number.MIN_SAFE_INTEGER);
	if (value > maxSafe || value < minSafe) {
		throw new ControlPlaneBillingError(
			422,
			"KOPECKS_EXCEEDS_SAFE_INTEGER",
			`Сумма ${fieldName} выходит за пределы безопасного JSON-числа.`,
		);
	}
	return Number(value);
}

/**
 * Exact BigInt kopecks pricing calculation (zero float / Math.floor rounding drift).
 */
export function calculateSaasOrderPricingKopecksBigInt(params: {
	readonly planCode: SaasPlanCode;
	readonly chairsCount: number;
	readonly months: number;
	readonly hasValidTradeIn: boolean;
	readonly partnerCommissionBps: number;
}): SaasPricingBigInt {
	const baseMonthly = PLAN_MONTHLY_BASE_KOPECKS_BIGINT[params.planCode];
	const includedChairs = PLAN_INCLUDED_CHAIRS[params.planCode];
	const extraChairs = BigInt(Math.max(0, Math.trunc(params.chairsCount) - includedChairs));
	const monthlyTotal = baseMonthly + extraChairs * EXTRA_CHAIR_MONTHLY_KOPECKS_BIGINT[params.planCode];
	const monthsBig = BigInt(Math.max(1, Math.trunc(params.months)));
	let gross = monthlyTotal * monthsBig;

	// Annual prepay 15% discount (8500 / 10_000 bps in exact BigInt math)
	if (params.months >= 12) {
		gross = (gross * 8500n) / 10_000n;
	}

	// Trade-in credit: 20% off (2000 bps) when proof of prior CRM subscription is supplied
	const tradeInDiscountKopecks = params.hasValidTradeIn ? (gross * 2000n) / 10_000n : 0n;
	const netAmountKopecks = gross > tradeInDiscountKopecks ? gross - tradeInDiscountKopecks : 0n;

	// B2B partner revenue share in exact BigInt basis points
	const bps = BigInt(Math.max(0, Math.trunc(params.partnerCommissionBps)));
	const partnerRewardKopecks = bps > 0n ? (netAmountKopecks * bps) / 10_000n : 0n;

	return {
		grossAmountKopecks: gross,
		tradeInDiscountKopecks,
		netAmountKopecks,
		partnerRewardKopecks,
	};
}

export function calculateSaasOrderPricingKopecks(params: {
	readonly planCode: SaasPlanCode;
	readonly chairsCount: number;
	readonly months: number;
	readonly hasValidTradeIn: boolean;
	readonly partnerCommissionBps: number;
}): SaasPricingNumbers {
	const exact = calculateSaasOrderPricingKopecksBigInt(params);
	return {
		grossAmountKopecks: bigintToSafeKopecksNumber(exact.grossAmountKopecks, "grossAmountKopecks"),
		tradeInDiscountKopecks: bigintToSafeKopecksNumber(
			exact.tradeInDiscountKopecks,
			"tradeInDiscountKopecks",
		),
		netAmountKopecks: bigintToSafeKopecksNumber(exact.netAmountKopecks, "netAmountKopecks"),
		partnerRewardKopecks: bigintToSafeKopecksNumber(
			exact.partnerRewardKopecks,
			"partnerRewardKopecks",
		),
	};
}
