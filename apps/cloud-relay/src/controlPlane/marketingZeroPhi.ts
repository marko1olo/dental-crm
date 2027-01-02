/**
 * Zero-PHI Marketing Telemetry & Plans Catalog SSOT (G-5).
 *
 * Design invariants:
 * - Zero patient PHI and zero personal identifiers (email/phone/FIO/IP/INN) in marketing events.
 * - Plans catalog derives pricing dynamically from `@dental/control-plane` BigInt SSOT
 *   (`calculateSaasOrderPricingKopecksBigInt` + `getPlanEntitlements`) — zero duplicated price constants.
 * - No fake `/api/control-plane/leads` route: website submits directly to `POST /api/control-plane/checkout`.
 */

import {
	bigintToSafeKopecksNumber,
	calculateSaasOrderPricingKopecksBigInt,
	getPlanEntitlements,
	type LicenseFeatureFlag,
	type SaasPlanCode,
} from "@dental/control-plane";
import { z } from "zod";

export const MARKETING_EVENT_MAX_BODY_BYTES = 2048;
export const DEFAULT_MARKETING_EVENT_RATE_LIMIT_PER_MIN = 60;

export const MarketingEventNameSchema = z.enum([
	"lp_view",
	"scroll_50",
	"scroll_90",
	"hero_cta_click",
	"migration_calc_used",
	"demo_modal_open",
	"sandbox_started",
	"lead_submitted",
]);
export type MarketingEventName = z.infer<typeof MarketingEventNameSchema>;

export const MarketingVariantSchema = z.enum(["a", "b", "c", "d", "direct"]);
export type MarketingVariant = z.infer<typeof MarketingVariantSchema>;

const SafeRelativePathSchema = z
	.string()
	.min(1)
	.max(200)
	.refine((val) => val.startsWith("/") && !val.startsWith("//") && !val.includes(".."), {
		message: "Путь должен быть относительным и начинаться с '/'.",
	});

export const MarketingEventInputSchema = z
	.object({
		eventId: z.string().uuid().optional(),
		eventName: MarketingEventNameSchema,
		sessionKey: z.string().uuid(),
		variant: MarketingVariantSchema,
		landingPath: SafeRelativePathSchema,
		deviceClass: z.enum(["pc", "mob", "tablet"]).optional(),
		utmSource: z.string().max(80).optional(),
		utmMedium: z.string().max(80).optional(),
		utmCampaign: z.string().max(120).optional(),
		utmContent: z.string().max(120).optional(),
		utmTerm: z.string().max(120).optional(),
		ctaId: z.enum(["primary", "secondary"]).optional(),
		targetPath: SafeRelativePathSchema.optional(),
		calcType: z.enum(["loss", "migration"]).optional(),
		chairsBucket: z.enum(["1", "2-3", "4-10", "11+"]).optional(),
		sourceCrm: z.string().max(64).optional(),
		demoRole: z.enum(["solo_doctor", "owner", "admin", "doctor"]).optional(),
		leadType: z.enum(["migration_dry_run", "pdf_calc", "callback"]).optional(),
		planCode: z.enum(["start_free", "solo", "clinic", "network"]).optional(),
		tsDay: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
		meta: z
			.record(z.union([z.string().max(120), z.number().finite(), z.boolean()]))
			.refine((obj) => Object.keys(obj).length <= 8, {
				message: "Слишком много полей в meta (максимум 8).",
			})
			.optional(),
	})
	.strict();
export type MarketingEventInput = z.infer<typeof MarketingEventInputSchema>;

const FORBIDDEN_MARKETING_PII_KEYS = new Set([
	"email",
	"contactemail",
	"mail",
	"phone",
	"contactphone",
	"tel",
	"telephone",
	"mobile",
	"fullname",
	"fio",
	"firstname",
	"lastname",
	"middlename",
	"surname",
	"name",
	"patient",
	"patientname",
	"patientid",
	"patientphone",
	"diagnosis",
	"complaints",
	"snils",
	"inn",
	"passport",
	"birthdate",
	"dob",
	"address",
	"ip",
	"clientip",
	"rawip",
	"useragent",
	"fingerprint",
	"cookie",
	"authorization",
	"token",
	"medicalrecord",
	"odontogram",
]);

const EMAIL_VALUE_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_VALUE_RE = /(?:^|[^a-zA-Z0-9])\+?[78][\s().-]*\d{3}[\s().-]*\d{3}[\s().-]*\d{2}[\s().-]*\d{2}(?:$|[^a-zA-Z0-9])/;
const GENERIC_PHONE_DIGITS_RE = /(?:^|[^a-zA-Z0-9-])(?:\+?\d[\s().-]*){10,15}(?:$|[^a-zA-Z0-9-])/;

function normalizeKeyForPhiCheck(key: string): string {
	return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findForbiddenKeyOrValue(
	value: unknown,
	forbiddenKeys: ReadonlySet<string>,
	pathPrefix: string,
	depth = 0,
): string | null {
	if (depth > 4 || value === null || value === undefined) {
		return null;
	}
	if (typeof value === "string") {
		if (EMAIL_VALUE_RE.test(value)) {
			return `Обнаружен email в поле "${pathPrefix}"`;
		}
		if (PHONE_VALUE_RE.test(value) || GENERIC_PHONE_DIGITS_RE.test(value)) {
			return `Обнаружен номер телефона в поле "${pathPrefix}"`;
		}
		return null;
	}
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i += 1) {
			const hit = findForbiddenKeyOrValue(
				value[i],
				forbiddenKeys,
				`${pathPrefix}[${i}]`,
				depth + 1,
			);
			if (hit) return hit;
		}
		return null;
	}
	if (typeof value === "object") {
		for (const [key, nested] of Object.entries(value)) {
			const normKey = normalizeKeyForPhiCheck(key);
			const nextPath = pathPrefix ? `${pathPrefix}.${key}` : key;
			if (forbiddenKeys.has(normKey)) {
				return `Запрещённое поле ПДн "${nextPath}"`;
			}
			const nestedHit = findForbiddenKeyOrValue(nested, forbiddenKeys, nextPath, depth + 1);
			if (nestedHit) return nestedHit;
		}
	}
	return null;
}

export function detectZeroPhiMarketingViolation(rawPayload: unknown): string | null {
	return findForbiddenKeyOrValue(rawPayload, FORBIDDEN_MARKETING_PII_KEYS, "", 0);
}

export interface ControlPlanePlanCatalogItem {
	readonly planCode: SaasPlanCode;
	readonly displayName: string;
	readonly monthlyBaseKopecks: number;
	readonly includedChairs: number;
	readonly extraChairMonthlyKopecks: number;
	readonly annualDiscountBps: number;
	readonly tradeInDiscountBps: number;
	readonly monthlyAiTokenQuota: number;
	readonly features: readonly LicenseFeatureFlag[];
}

export interface ControlPlanePlansCatalog {
	readonly currency: "RUB";
	readonly unit: "kopecks";
	readonly partnerCommissionBps: number;
	readonly plans: readonly ControlPlanePlanCatalogItem[];
}

const PLAN_DISPLAY_NAMES: Readonly<Record<SaasPlanCode, string>> = {
	solo: "DENTE Solo",
	clinic: "DENTE Clinic",
	network: "DENTE Network",
};

const MAX_PROBE_INCLUDED_CHAIRS = 64;

function derivePlanPricingFromSsot(planCode: SaasPlanCode): ControlPlanePlanCatalogItem {
	const base = calculateSaasOrderPricingKopecksBigInt({
		planCode,
		chairsCount: 1,
		months: 1,
		hasValidTradeIn: false,
		partnerCommissionBps: 0,
	});
	const monthlyBaseBig = base.grossAmountKopecks;

	let includedChairs = 1;
	let extraChairBig = 0n;
	for (let chairs = 2; chairs <= MAX_PROBE_INCLUDED_CHAIRS; chairs += 1) {
		const probe = calculateSaasOrderPricingKopecksBigInt({
			planCode,
			chairsCount: chairs,
			months: 1,
			hasValidTradeIn: false,
			partnerCommissionBps: 0,
		});
		if (probe.grossAmountKopecks > monthlyBaseBig) {
			includedChairs = chairs - 1;
			extraChairBig = probe.grossAmountKopecks - monthlyBaseBig;
			break;
		}
	}

	const annual = calculateSaasOrderPricingKopecksBigInt({
		planCode,
		chairsCount: 1,
		months: 12,
		hasValidTradeIn: false,
		partnerCommissionBps: 0,
	});
	const undiscountedAnnual = monthlyBaseBig * 12n;
	const annualDiscountBps =
		undiscountedAnnual > 0n
			? Number(((undiscountedAnnual - annual.grossAmountKopecks) * 10_000n) / undiscountedAnnual)
			: 0;

	const tradeIn = calculateSaasOrderPricingKopecksBigInt({
		planCode,
		chairsCount: 1,
		months: 1,
		hasValidTradeIn: true,
		partnerCommissionBps: 0,
	});
	const tradeInDiscountBps =
		monthlyBaseBig > 0n ? Number((tradeIn.tradeInDiscountKopecks * 10_000n) / monthlyBaseBig) : 0;

	const entitlements = getPlanEntitlements(planCode);
	return {
		planCode,
		displayName: PLAN_DISPLAY_NAMES[planCode],
		monthlyBaseKopecks: bigintToSafeKopecksNumber(monthlyBaseBig, `${planCode}.monthlyBaseKopecks`),
		includedChairs,
		extraChairMonthlyKopecks: bigintToSafeKopecksNumber(
			extraChairBig,
			`${planCode}.extraChairMonthlyKopecks`,
		),
		annualDiscountBps,
		tradeInDiscountBps,
		monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
		features: entitlements.features,
	};
}

let cachedPlansCatalog: ControlPlanePlansCatalog | undefined;

export function buildControlPlanePlansCatalog(): ControlPlanePlansCatalog {
	if (!cachedPlansCatalog) {
		cachedPlansCatalog = {
			currency: "RUB",
			unit: "kopecks",
			partnerCommissionBps: 2000,
			plans: [
				derivePlanPricingFromSsot("solo"),
				derivePlanPricingFromSsot("clinic"),
				derivePlanPricingFromSsot("network"),
			],
		};
	}
	return cachedPlansCatalog;
}

export interface MarketingEventCounters {
	accepted: number;
	deduplicated: number;
	rejectedPhi: number;
	rejectedValidation: number;
	rateLimited: number;
}

export function createMarketingEventCounters(): MarketingEventCounters {
	return {
		accepted: 0,
		deduplicated: 0,
		rejectedPhi: 0,
		rejectedValidation: 0,
		rateLimited: 0,
	};
}
