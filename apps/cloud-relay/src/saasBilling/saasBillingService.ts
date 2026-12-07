import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { BoundedTtlMap } from "../boundedTtlMap.js";
import {
	signBytesEd25519,
	verifyBytesEd25519,
} from "../ed25519Auth.js";
import { createRelayLogger, serializeRelayError } from "../logger.js";
import type {
	B2BPartnerRecord,
	Ed25519SaasLicenseClaims,
	LegalDpaAcceptanceRecord,
	PartnerPayoutInput,
	PartnerPayoutRecord,
	PartnerRegisterInput,
	SaasCheckoutInput,
	SaasPlanCode,
	TradeInCreditRecord,
	WebsiteCheckoutOrderRecord,
} from "../controlPlane/controlPlaneSchema.js";

const logger = createRelayLogger("control-plane-billing", process.env.NODE_ENV === "test");

export class ControlPlaneBillingError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "ControlPlaneBillingError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

const PLAN_MONTHLY_BASE_KOPECKS: Record<SaasPlanCode, number> = {
	solo: 290_000,
	clinic: 790_000,
	network: 1_990_000,
};

const PLAN_INCLUDED_CHAIRS: Record<SaasPlanCode, number> = {
	solo: 3,
	clinic: 5,
	network: 12,
};

const EXTRA_CHAIR_MONTHLY_KOPECKS: Record<SaasPlanCode, number> = {
	solo: 100_000,
	clinic: 150_000,
	network: 120_000,
};

export function calculateSaasOrderPricingKopecks(params: {
	planCode: SaasPlanCode;
	chairsCount: number;
	months: number;
	hasValidTradeIn: boolean;
	partnerCommissionBps: number;
}): {
	grossAmountKopecks: number;
	tradeInDiscountKopecks: number;
	netAmountKopecks: number;
	partnerRewardKopecks: number;
} {
	const baseMonthly = PLAN_MONTHLY_BASE_KOPECKS[params.planCode];
	const extraChairs = Math.max(0, params.chairsCount - PLAN_INCLUDED_CHAIRS[params.planCode]);
	const monthlyTotal = baseMonthly + extraChairs * EXTRA_CHAIR_MONTHLY_KOPECKS[params.planCode];
	let gross = monthlyTotal * params.months;

	// Annual prepay 15% discount (8500 / 10_000 bps in exact integer math)
	if (params.months >= 12) {
		gross = Number((BigInt(Math.trunc(gross)) * 8500n) / 10_000n);
	}

	// Trade-in credit: 20% off (2000 bps) when proof of prior CRM subscription is supplied
	const tradeInDiscountKopecks = params.hasValidTradeIn
		? Number((BigInt(Math.trunc(gross)) * 2000n) / 10_000n)
		: 0;
	const netAmountKopecks = Math.max(0, gross - tradeInDiscountKopecks);

	// 20% B2B partner revenue share (2000 bps)
	const partnerRewardKopecks =
		params.partnerCommissionBps > 0
			? Math.floor((netAmountKopecks * params.partnerCommissionBps) / 10_000)
			: 0;

	return {
		grossAmountKopecks: gross,
		tradeInDiscountKopecks,
		netAmountKopecks,
		partnerRewardKopecks,
	};
}

export function issueEd25519SaasLicense(
	claims: Ed25519SaasLicenseClaims,
	privateKeyPem: string,
): string {
	const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
	const sig = signBytesEd25519(Buffer.from(payloadB64, "utf8"), privateKeyPem);
	return `DENTE1.${payloadB64}.${sig.toString("base64url")}`;
}

export function verifyEd25519SaasLicense(
	token: string,
	publicKeyPem: string,
): Ed25519SaasLicenseClaims | null {
	const parts = token.split(".");
	if (parts.length !== 3 || parts[0] !== "DENTE1") {
		return null;
	}
	const payloadB64 = parts[1];
	const sigB64 = parts[2];
	if (!payloadB64 || !sigB64) {
		return null;
	}
	const valid = verifyBytesEd25519(
		Buffer.from(payloadB64, "utf8"),
		Buffer.from(sigB64, "base64url"),
		publicKeyPem,
	);
	if (!valid) {
		return null;
	}
	try {
		const raw: unknown = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
		if (!raw || typeof raw !== "object") return null;
		const tenantId = Reflect.get(raw, "tenantId");
		const orderId = Reflect.get(raw, "orderId");
		const clinicName = Reflect.get(raw, "clinicName");
		const inn = Reflect.get(raw, "inn");
		const planCode = Reflect.get(raw, "planCode");
		const chairsLimit = Reflect.get(raw, "chairsLimit");
		const issuedAt = Reflect.get(raw, "issuedAt");
		const expiresAt = Reflect.get(raw, "expiresAt");
		if (
			typeof tenantId !== "string" ||
			typeof orderId !== "string" ||
			typeof clinicName !== "string" ||
			typeof inn !== "string" ||
			(planCode !== "solo" && planCode !== "clinic" && planCode !== "network") ||
			typeof chairsLimit !== "number" ||
			typeof issuedAt !== "string" ||
			typeof expiresAt !== "string"
		) {
			return null;
		}
		return {
			tenantId,
			orderId,
			clinicName,
			inn,
			planCode,
			chairsLimit,
			issuedAt,
			expiresAt,
		};
	} catch (err) {
		logger.warn({ err: serializeRelayError(err) }, "Failed to parse Ed25519 SaaS license claims");
		return null;
	}
}

function hashAccessToken(rawToken: string): string {
	return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function verifyAccessTokenTimingSafe(rawToken: string | undefined, expectedHashHex: string | undefined): boolean {
	if (!rawToken || !expectedHashHex) return false;
	const candidateHex = hashAccessToken(rawToken);
	const left = Buffer.from(candidateHex, "utf8");
	const right = Buffer.from(expectedHashHex, "utf8");
	if (left.byteLength !== right.byteLength) return false;
	return timingSafeEqual(left, right);
}

/**
 * Bounded Zero-PHI Control-Plane Store (backed by CONTROL_PLANE_DDL_SQL in separate DB in prod).
 */
export class ControlPlaneSaasBillingService {
	readonly orders = new BoundedTtlMap<string, WebsiteCheckoutOrderRecord>({ maxEntries: 50_000 });
	readonly partners = new BoundedTtlMap<string, B2BPartnerRecord>({ maxEntries: 10_000 });
	readonly dpaAcceptances = new BoundedTtlMap<string, LegalDpaAcceptanceRecord>({ maxEntries: 50_000 });
	readonly tradeInCredits = new BoundedTtlMap<string, TradeInCreditRecord>({ maxEntries: 50_000 });
	private readonly orderAccessHashes = new BoundedTtlMap<string, string>({ maxEntries: 50_000 });
	private readonly partnerAccessHashes = new BoundedTtlMap<string, string>({ maxEntries: 10_000 });
	readonly payouts: PartnerPayoutRecord[] = [];
	private invoiceSeq = 1000;

	registerPartner(input: PartnerRegisterInput): B2BPartnerRecord & { readonly partnerAccessToken: string } {
		const normalizedCode = input.partnerCode.toUpperCase();
		if (this.partners.has(normalizedCode)) {
			throw new ControlPlaneBillingError(
				409,
				"PARTNER_ALREADY_EXISTS",
				"Партнёр с таким реферальным кодом уже зарегистрирован.",
			);
		}
		const record: B2BPartnerRecord = {
			id: randomUUID(),
			partnerCode: normalizedCode,
			partnerName: input.partnerName,
			partnerInn: input.partnerInn,
			commissionBps: 2000, // 20% B2B partner revenue share
			totalAccruedKopecks: 0,
			totalPaidKopecks: 0,
			referredTenantsCount: 0,
			createdAt: new Date().toISOString(),
		};
		const partnerAccessToken = `dcp_part_${randomBytes(24).toString("base64url")}`;
		this.partners.set(normalizedCode, record);
		this.partnerAccessHashes.set(normalizedCode, hashAccessToken(partnerAccessToken));
		return { ...record, partnerAccessToken };
	}

	verifyOrderReadToken(orderId: string, token: string | undefined): boolean {
		return verifyAccessTokenTimingSafe(token, this.orderAccessHashes.get(orderId));
	}

	verifyPartnerReadToken(partnerCode: string, token: string | undefined): boolean {
		return verifyAccessTokenTimingSafe(token, this.partnerAccessHashes.get(partnerCode.toUpperCase()));
	}

	createCheckoutOrder(
		input: SaasCheckoutInput,
		serverClientIp?: string,
	): {
		order: WebsiteCheckoutOrderRecord;
		orderAccessToken: string;
		dpa: LegalDpaAcceptanceRecord;
		tradeIn: TradeInCreditRecord | null;
	} {
		const refCode = input.referralCode?.toUpperCase() ?? null;
		const partner = refCode ? this.partners.get(refCode) : undefined;
		if (refCode && !partner) {
			throw new ControlPlaneBillingError(
				404,
				"REFERRAL_PARTNER_NOT_FOUND",
				"Указанный партнёрский код не найден.",
			);
		}

		const hasValidTradeIn = Boolean(
			(input.paymentMethod === "trade_in" || input.tradeInSourceCrm) &&
				input.tradeInSourceCrm &&
				input.tradeInProofRef,
		);
		if (input.paymentMethod === "trade_in" && !hasValidTradeIn) {
			throw new ControlPlaneBillingError(
				400,
				"TRADE_IN_PROOF_REQUIRED",
				"Для скидки Trade-In укажите текущую систему и номер договора/счёта.",
			);
		}

		const pricing = calculateSaasOrderPricingKopecks({
			planCode: input.planCode,
			chairsCount: input.chairsCount,
			months: input.months,
			hasValidTradeIn,
			partnerCommissionBps: partner ? partner.commissionBps : 0,
		});

		const orderId = randomUUID();
		const tenantId = randomUUID();
		const nowIso = new Date().toISOString();

		let paymentUrl: string | null = null;
		let invoiceNumber: string | null = null;
		if (input.paymentMethod === "invoice_inn") {
			this.invoiceSeq += 1;
			invoiceNumber = `DN-${new Date().getUTCFullYear()}-${this.invoiceSeq}`;
		} else {
			paymentUrl = `https://pay.dente-crm.ru/checkout/${orderId}?method=${input.paymentMethod}`;
		}

		const order: WebsiteCheckoutOrderRecord = {
			id: orderId,
			tenantId,
			clinicName: input.clinicName,
			inn: input.inn,
			contactEmail: input.contactEmail,
			contactPhone: input.contactPhone,
			planCode: input.planCode,
			chairsCount: input.chairsCount,
			months: input.months,
			paymentMethod: input.paymentMethod,
			grossAmountKopecks: pricing.grossAmountKopecks,
			tradeInDiscountKopecks: pricing.tradeInDiscountKopecks,
			netAmountKopecks: pricing.netAmountKopecks,
			partnerRewardKopecks: pricing.partnerRewardKopecks,
			referralCode: refCode,
			status: "pending_payment",
			paymentUrl,
			invoiceNumber,
			licenseToken: null,
			createdAt: nowIso,
			paidAt: null,
		};
		const orderAccessToken = `dcp_ord_${randomBytes(24).toString("base64url")}`;
		this.orders.set(orderId, order);
		this.orderAccessHashes.set(orderId, hashAccessToken(orderAccessToken));

		const ipHash = createHash("sha256")
			.update(serverClientIp ?? "unknown")
			.digest("hex");
		const dpa: LegalDpaAcceptanceRecord = {
			id: randomUUID(),
			tenantId,
			orderId,
			inn: input.inn,
			dpaVersion: input.dpaVersion,
			legalBasis: "152-ФЗ ч. 3 ст. 6",
			acceptedByEmail: input.contactEmail,
			ipHash,
			acceptedAt: nowIso,
		};
		this.dpaAcceptances.set(orderId, dpa);

		let tradeIn: TradeInCreditRecord | null = null;
		if (hasValidTradeIn && input.tradeInSourceCrm && input.tradeInProofRef) {
			tradeIn = {
				id: randomUUID(),
				orderId,
				tenantId,
				sourceCrm: input.tradeInSourceCrm,
				proofRef: input.tradeInProofRef,
				discountKopecks: pricing.tradeInDiscountKopecks,
				status: "applied",
				createdAt: nowIso,
			};
			this.tradeInCredits.set(orderId, tradeIn);
		}

		return { order, orderAccessToken, dpa, tradeIn };
	}

	confirmOrderPaidAndIssueLicense(
		orderId: string,
		licenseSigningPrivateKeyPem: string,
	): WebsiteCheckoutOrderRecord {
		const order = this.orders.get(orderId);
		if (!order) {
			throw new ControlPlaneBillingError(404, "ORDER_NOT_FOUND", "Заказ не найден.");
		}
		if (order.status === "paid" && order.licenseToken) {
			return order;
		}
		if (order.status !== "pending_payment") {
			throw new ControlPlaneBillingError(
				409,
				"ORDER_INVALID_STATE",
				"Заказ не может быть переведён в статус оплаченного.",
			);
		}

		const now = new Date();
		const expires = new Date(now.getTime());
		expires.setUTCMonth(expires.getUTCMonth() + order.months);

		const licenseToken = issueEd25519SaasLicense(
			{
				tenantId: order.tenantId,
				orderId: order.id,
				clinicName: order.clinicName,
				inn: order.inn,
				planCode: order.planCode,
				chairsLimit: order.chairsCount,
				issuedAt: now.toISOString(),
				expiresAt: expires.toISOString(),
			},
			licenseSigningPrivateKeyPem,
		);

		order.status = "paid";
		order.paidAt = now.toISOString();
		order.licenseToken = licenseToken;

		if (order.referralCode) {
			const partner = this.partners.get(order.referralCode);
			if (partner) {
				partner.totalAccruedKopecks += order.partnerRewardKopecks;
				partner.referredTenantsCount += 1;
			}
		}

		return order;
	}

	requestPartnerPayout(
		partnerCode: string,
		input: PartnerPayoutInput,
	): PartnerPayoutRecord {
		const partner = this.partners.get(partnerCode.toUpperCase());
		if (!partner) {
			throw new ControlPlaneBillingError(404, "PARTNER_NOT_FOUND", "Партнёр не найден.");
		}
		const available = partner.totalAccruedKopecks - partner.totalPaidKopecks;
		if (input.amountKopecks > available) {
			throw new ControlPlaneBillingError(
				409,
				"INSUFFICIENT_PARTNER_BALANCE",
				"Недостаточно начисленных средств для выплаты.",
			);
		}
		partner.totalPaidKopecks += input.amountKopecks;
		const payout: PartnerPayoutRecord = {
			id: randomUUID(),
			partnerCode: partner.partnerCode,
			amountKopecks: input.amountKopecks,
			bankBik: input.bankBik,
			accountMasked: `****${input.accountLast4}`,
			status: "requested",
			createdAt: new Date().toISOString(),
			paidAt: null,
		};
		if (this.payouts.length >= 25_000) {
			this.payouts.shift();
		}
		this.payouts.push(payout);
		return payout;
	}

	getPartnerDashboard(partnerCode: string): {
		partner: B2BPartnerRecord;
		availableBalanceKopecks: number;
		payouts: readonly PartnerPayoutRecord[];
	} {
		const partner = this.partners.get(partnerCode.toUpperCase());
		if (!partner) {
			throw new ControlPlaneBillingError(404, "PARTNER_NOT_FOUND", "Партнёр не найден.");
		}
		return {
			partner,
			availableBalanceKopecks: partner.totalAccruedKopecks - partner.totalPaidKopecks,
			payouts: this.payouts.filter((p) => p.partnerCode === partner.partnerCode),
		};
	}
}
