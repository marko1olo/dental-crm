/**
 * Explicit-DI In-Memory ControlPlaneRepository for isolated unit tests and
 * non-production local development when CONTROL_PLANE_DATABASE_URL is unset.
 * NEVER used in production (createControlPlaneRepository fails closed).
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
	bigintToSafeKopecksNumber,
	calculateSaasOrderPricingKopecksBigInt,
	ControlPlaneBillingError,
	resolveControlPlanePaymentBaseUrl,
	type B2BPartnerRecord,
	type ControlPlaneTenantRecord,
	type DeploymentMode,
	type FleetNodeHeartbeatInput,
	type FleetNodeRecord,
	type LegalDpaAcceptanceRecord,
	type PartnerPayoutInput,
	type PartnerPayoutRecord,
	type PartnerRegisterInput,
	type ReserveTenantSlugInput,
	type SaasCheckoutInput,
	type TradeInCreditRecord,
	type WebsiteCheckoutOrderRecord,
} from "../types/controlPlaneTypes.js";
import {
	computeGraceUntilIso,
	DEFAULT_LICENSE_KEY_ID,
	getPlanEntitlements,
	issueLicenseTokenV2,
} from "../services/licenseTokenV2.js";
import {
	addUtcMonthsClamped,
	isCheckoutOrderPayloadMatch,
	isPayoutPayloadMatch,
} from "./controlPlaneRowMappers.js";
import {
	buildSlugSuggestions,
	computeDefaultDpaTextSha256,
	hashAccessToken,
	validateOptionalUuid,
	verifyAccessTokenTimingSafe,
	type ConfirmOrderSigningKey,
	type ControlPlaneRepository,
	type CreateCheckoutOrderContext,
	type CreateCheckoutOrderResult,
	type PartnerDashboardResult,
	type ReserveTenantSlugResult,
} from "./controlPlaneRepository.js";

interface StoredPartner {
	readonly record: B2BPartnerRecord;
	accruedKopecksBig: bigint;
	paidKopecksBig: bigint;
	referredTenantsCount: number;
	readonly accessTokenHash: string;
}

interface StoredOrder {
	record: WebsiteCheckoutOrderRecord;
	readonly rewardBig: bigint;
	readonly accessTokenHash: string;
}

export class InMemoryControlPlaneRepository implements ControlPlaneRepository {
	private readonly orders = new Map<string, StoredOrder>();
	private readonly ordersByIdempotency = new Map<string, string>();
	private readonly partners = new Map<string, StoredPartner>();
	private readonly dpaByOrderId = new Map<string, LegalDpaAcceptanceRecord>();
	private readonly tradeInByOrderId = new Map<string, TradeInCreditRecord>();
	private readonly payouts: PartnerPayoutRecord[] = [];
	private readonly payoutsByIdempotency = new Map<string, PartnerPayoutRecord>();
	private readonly tenantsById = new Map<string, ControlPlaneTenantRecord>();
	private readonly slugOwners = new Map<string, string>();
	private readonly androidPkgOwners = new Map<string, string>();
	private readonly fleetNodes = new Map<string, FleetNodeRecord>();
	private invoiceSeq = 1000;
	private readonly paymentBaseUrl: string;

	constructor(options?: { readonly paymentBaseUrl?: string | undefined }) {
		this.paymentBaseUrl = resolveControlPlanePaymentBaseUrl(process.env, options?.paymentBaseUrl);
	}

	async registerPartner(
		input: PartnerRegisterInput,
	): Promise<B2BPartnerRecord & { readonly partnerAccessToken: string }> {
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
			commissionBps: 2000,
			totalAccruedKopecks: 0,
			totalPaidKopecks: 0,
			referredTenantsCount: 0,
			createdAt: new Date().toISOString(),
		};
		const partnerAccessToken = `dcp_part_${randomBytes(24).toString("base64url")}`;
		this.partners.set(normalizedCode, {
			record,
			accruedKopecksBig: 0n,
			paidKopecksBig: 0n,
			referredTenantsCount: 0,
			accessTokenHash: hashAccessToken(partnerAccessToken),
		});
		return { ...record, partnerAccessToken };
	}

	async verifyOrderReadToken(orderId: string, token: string | undefined): Promise<boolean> {
		return verifyAccessTokenTimingSafe(token, this.orders.get(orderId)?.accessTokenHash);
	}

	async verifyPartnerReadToken(partnerCode: string, token: string | undefined): Promise<boolean> {
		return verifyAccessTokenTimingSafe(
			token,
			this.partners.get(partnerCode.toUpperCase())?.accessTokenHash,
		);
	}

	async getOrderById(orderId: string): Promise<WebsiteCheckoutOrderRecord | null> {
		return this.orders.get(orderId)?.record ?? null;
	}

	async getTenantById(tenantId: string): Promise<ControlPlaneTenantRecord | null> {
		return this.tenantsById.get(tenantId) ?? null;
	}

	async getDpaByOrderId(orderId: string): Promise<LegalDpaAcceptanceRecord | null> {
		return this.dpaByOrderId.get(orderId) ?? null;
	}

	async getTradeInByOrderId(orderId: string): Promise<TradeInCreditRecord | null> {
		return this.tradeInByOrderId.get(orderId) ?? null;
	}

	async createCheckoutOrder(
		input: SaasCheckoutInput,
		context?: CreateCheckoutOrderContext,
	): Promise<CreateCheckoutOrderResult> {
		const idempotencyKey = validateOptionalUuid(context?.idempotencyKey, "idempotencyKey");
		if (idempotencyKey) {
			const existingOrderId = this.ordersByIdempotency.get(idempotencyKey);
			if (existingOrderId) {
				const existingOrder = this.orders.get(existingOrderId);
				const existingDpa = this.dpaByOrderId.get(existingOrderId);
				if (existingOrder && existingDpa) {
					const existingTenant = this.tenantsById.get(existingOrder.record.tenantId);
					const existingTradeIn = this.tradeInByOrderId.get(existingOrderId) ?? null;
					const persistedMode = existingTenant?.deploymentMode ?? "cloud_saas";
					if (
						!isCheckoutOrderPayloadMatch({
							existingOrder: existingOrder.record,
							existingTradeIn,
							existingDeploymentMode: persistedMode,
							input,
						})
					) {
						throw new ControlPlaneBillingError(
							409,
							"IDEMPOTENCY_KEY_PAYLOAD_MISMATCH",
							"Ключ идемпотентности уже использован для заказа с другими параметрами.",
						);
					}
					return {
						order: existingOrder.record,
						orderAccessToken: "",
						dpa: existingDpa,
						tradeIn: existingTradeIn,
						deploymentMode: persistedMode,
						idempotentReplay: true,
					};
				}
			}
		}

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

		const pricing = calculateSaasOrderPricingKopecksBigInt({
			planCode: input.planCode,
			chairsCount: input.chairsCount,
			months: input.months,
			hasValidTradeIn,
			partnerCommissionBps: partner ? partner.record.commissionBps : 0,
		});

		const orderId = randomUUID();
		const tenantId = randomUUID();
		const nowIso = new Date().toISOString();

		const resolvedDeploymentMode: DeploymentMode = input.deploymentMode ?? "cloud_saas";
		this.tenantsById.set(tenantId, {
			tenantId,
			clinicSlug: null,
			androidPackageId: null,
			deploymentMode: resolvedDeploymentMode,
			relayCellId: "ru-msk-1",
			createdAt: nowIso,
			updatedAt: nowIso,
		});

		let paymentUrl: string | null = null;
		let invoiceNumber: string | null = null;
		if (input.paymentMethod === "invoice_inn") {
			this.invoiceSeq += 1;
			invoiceNumber = `DN-${new Date().getUTCFullYear()}-${this.invoiceSeq}`;
		} else {
			paymentUrl = `${this.paymentBaseUrl}/checkout/${orderId}?method=${input.paymentMethod}`;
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
			grossAmountKopecks: bigintToSafeKopecksNumber(pricing.grossAmountKopecks, "grossAmountKopecks"),
			tradeInDiscountKopecks: bigintToSafeKopecksNumber(
				pricing.tradeInDiscountKopecks,
				"tradeInDiscountKopecks",
			),
			netAmountKopecks: bigintToSafeKopecksNumber(pricing.netAmountKopecks, "netAmountKopecks"),
			partnerRewardKopecks: bigintToSafeKopecksNumber(
				pricing.partnerRewardKopecks,
				"partnerRewardKopecks",
			),
			referralCode: refCode,
			status: "pending_payment",
			paymentUrl,
			invoiceNumber,
			licenseToken: null,
			createdAt: nowIso,
			paidAt: null,
		};

		const orderAccessToken = `dcp_ord_${randomBytes(24).toString("base64url")}`;
		this.orders.set(orderId, {
			record: order,
			rewardBig: pricing.partnerRewardKopecks,
			accessTokenHash: hashAccessToken(orderAccessToken),
		});
		if (idempotencyKey) {
			this.ordersByIdempotency.set(idempotencyKey, orderId);
		}

		const ipHash = createHash("sha256")
			.update(context?.clientIp ?? "unknown", "utf8")
			.digest("hex");
		const dpa: LegalDpaAcceptanceRecord = {
			id: randomUUID(),
			tenantId,
			orderId,
			inn: input.inn,
			dpaVersion: input.dpaVersion,
			dpaTextSha256:
				context?.dpaTextSha256 ??
				input.dpaTextSha256 ??
				computeDefaultDpaTextSha256(input.dpaVersion),
			legalBasis: "152-ФЗ ч. 3 ст. 6",
			acceptedByEmail: input.contactEmail,
			ipHash,
			acceptedAt: nowIso,
		};
		this.dpaByOrderId.set(orderId, dpa);

		let tradeIn: TradeInCreditRecord | null = null;
		if (hasValidTradeIn && input.tradeInSourceCrm && input.tradeInProofRef) {
			tradeIn = {
				id: randomUUID(),
				orderId,
				tenantId,
				sourceCrm: input.tradeInSourceCrm,
				proofRef: input.tradeInProofRef,
				discountKopecks: bigintToSafeKopecksNumber(
					pricing.tradeInDiscountKopecks,
					"discountKopecks",
				),
				status: "applied",
				createdAt: nowIso,
			};
			this.tradeInByOrderId.set(orderId, tradeIn);
		}

		return { order, orderAccessToken, dpa, tradeIn, deploymentMode: resolvedDeploymentMode };
	}

	async confirmOrderPaidAndIssueLicense(
		orderId: string,
		signingKey: ConfirmOrderSigningKey,
	): Promise<WebsiteCheckoutOrderRecord> {
		const stored = this.orders.get(orderId);
		if (!stored) {
			throw new ControlPlaneBillingError(404, "ORDER_NOT_FOUND", "Заказ не найден.");
		}
		if (stored.record.status === "paid" && stored.record.licenseToken) {
			return stored.record;
		}
		if (stored.record.status !== "pending_payment") {
			throw new ControlPlaneBillingError(
				409,
				"ORDER_INVALID_STATE",
				"Заказ не может быть переведён в статус оплаченного.",
			);
		}

		const now = new Date();
		const expires = addUtcMonthsClamped(now, stored.record.months);
		const issuedAt = now.toISOString();
		const expiresAt = expires.toISOString();
		const graceUntil = computeGraceUntilIso(expiresAt);
		const entitlements = getPlanEntitlements(stored.record.planCode);
		const kid = signingKey.kid ?? DEFAULT_LICENSE_KEY_ID;

		const licenseToken = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid,
				tenantId: stored.record.tenantId,
				orderId: stored.record.id,
				clinicName: stored.record.clinicName,
				inn: stored.record.inn,
				planCode: stored.record.planCode,
				chairsLimit: stored.record.chairsCount,
				issuedAt,
				expiresAt,
				graceUntil,
				features: entitlements.features,
				monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
			},
			signingKey.privateKeyPem,
		);

		const updated: WebsiteCheckoutOrderRecord = {
			...stored.record,
			status: "paid",
			paidAt: issuedAt,
			licenseToken,
		};
		stored.record = updated;

		if (updated.referralCode) {
			const partner = this.partners.get(updated.referralCode);
			if (partner) {
				partner.accruedKopecksBig += stored.rewardBig;
				partner.referredTenantsCount += 1;
			}
		}

		return updated;
	}

	async requestPartnerPayout(
		partnerCode: string,
		input: PartnerPayoutInput,
		context?: { readonly idempotencyKey?: string | undefined },
	): Promise<PartnerPayoutRecord> {
		const normalizedCode = partnerCode.toUpperCase();
		const idempotencyKey = validateOptionalUuid(context?.idempotencyKey, "idempotencyKey");
		if (idempotencyKey) {
			const existing = this.payoutsByIdempotency.get(idempotencyKey);
			if (existing) {
				if (
					!isPayoutPayloadMatch({
						existing,
						normalizedPartnerCode: normalizedCode,
						amountKopecks: input.amountKopecks,
						bankBik: input.bankBik,
						accountLast4: input.accountLast4,
					})
				) {
					throw new ControlPlaneBillingError(
						409,
						"IDEMPOTENCY_KEY_PAYLOAD_MISMATCH",
						"Ключ идемпотентности уже использован для выплаты с другими параметрами.",
					);
				}
				return existing;
			}
		}

		const partner = this.partners.get(normalizedCode);
		if (!partner) {
			throw new ControlPlaneBillingError(404, "PARTNER_NOT_FOUND", "Партнёр не найден.");
		}
		const requestedBig = BigInt(input.amountKopecks);
		const availableBig = partner.accruedKopecksBig - partner.paidKopecksBig;
		if (requestedBig > availableBig) {
			throw new ControlPlaneBillingError(
				409,
				"INSUFFICIENT_PARTNER_BALANCE",
				"Недостаточно начисленных средств для выплаты.",
			);
		}
		partner.paidKopecksBig += requestedBig;

		const payout: PartnerPayoutRecord = {
			id: randomUUID(),
			partnerCode: normalizedCode,
			amountKopecks: input.amountKopecks,
			bankBik: input.bankBik,
			accountMasked: `****${input.accountLast4}`,
			status: "requested",
			createdAt: new Date().toISOString(),
			paidAt: null,
		};
		this.payouts.push(payout);
		if (idempotencyKey) {
			this.payoutsByIdempotency.set(idempotencyKey, payout);
		}
		return payout;
	}

	async getPartnerDashboard(partnerCode: string): Promise<PartnerDashboardResult> {
		const normalizedCode = partnerCode.toUpperCase();
		const stored = this.partners.get(normalizedCode);
		if (!stored) {
			throw new ControlPlaneBillingError(404, "PARTNER_NOT_FOUND", "Партнёр не найден.");
		}
		const partner: B2BPartnerRecord = {
			...stored.record,
			totalAccruedKopecks: bigintToSafeKopecksNumber(
				stored.accruedKopecksBig,
				"totalAccruedKopecks",
			),
			totalPaidKopecks: bigintToSafeKopecksNumber(stored.paidKopecksBig, "totalPaidKopecks"),
			referredTenantsCount: stored.referredTenantsCount,
		};
		return {
			partner,
			availableBalanceKopecks: bigintToSafeKopecksNumber(
				stored.accruedKopecksBig - stored.paidKopecksBig,
				"availableBalanceKopecks",
			),
			payouts: this.payouts.filter((p) => p.partnerCode === normalizedCode),
		};
	}

	async reserveTenantSlug(input: ReserveTenantSlugInput): Promise<ReserveTenantSlugResult> {
		const normalizedSlug = input.clinicSlug.trim().toLowerCase();
		const normalizedPkg = input.androidPackageId?.trim().toLowerCase() ?? null;

		const existingSlugOwner = this.slugOwners.get(normalizedSlug);
		if (existingSlugOwner && existingSlugOwner !== input.tenantId) {
			const suggestedSlugs = buildSlugSuggestions(normalizedSlug).filter(
				(candidate) => !this.slugOwners.has(candidate),
			);
			throw new ControlPlaneBillingError(
				409,
				"SLUG_ALREADY_TAKEN",
				`Адрес "${normalizedSlug}" уже занят другой клиникой.`,
				{ suggestedSlugs },
			);
		}

		if (normalizedPkg) {
			const existingPkgOwner = this.androidPkgOwners.get(normalizedPkg);
			if (existingPkgOwner && existingPkgOwner !== input.tenantId) {
				throw new ControlPlaneBillingError(
					409,
					"ANDROID_PACKAGE_ALREADY_TAKEN",
					`Идентификатор приложения "${normalizedPkg}" уже занят.`,
				);
			}
		}

		const prev = this.tenantsById.get(input.tenantId);
		if (prev?.clinicSlug && prev.clinicSlug !== normalizedSlug) {
			this.slugOwners.delete(prev.clinicSlug);
		}
		if (prev?.androidPackageId && normalizedPkg && prev.androidPackageId !== normalizedPkg) {
			this.androidPkgOwners.delete(prev.androidPackageId);
		}
		const nowIso = new Date().toISOString();
		const tenant: ControlPlaneTenantRecord = {
			tenantId: input.tenantId,
			clinicSlug: normalizedSlug,
			androidPackageId: normalizedPkg ?? prev?.androidPackageId ?? null,
			deploymentMode: input.deploymentMode,
			relayCellId: input.relayCellId,
			createdAt: prev?.createdAt ?? nowIso,
			updatedAt: nowIso,
		};
		this.tenantsById.set(input.tenantId, tenant);
		this.slugOwners.set(normalizedSlug, input.tenantId);
		if (normalizedPkg) {
			this.androidPkgOwners.set(normalizedPkg, input.tenantId);
		}
		return {
			tenant,
			clinicSlug: normalizedSlug,
			androidPackageId: tenant.androidPackageId,
		};
	}

	async upsertFleetNodeHeartbeat(input: FleetNodeHeartbeatInput): Promise<FleetNodeRecord> {
		const key = `${input.tenantId}:${input.nodeFingerprint}`;
		const prev = this.fleetNodes.get(key);
		const record: FleetNodeRecord = {
			id: prev?.id ?? randomUUID(),
			tenantId: input.tenantId,
			nodeFingerprint: input.nodeFingerprint,
			appVersion: input.appVersion,
			pgVersion: input.pgVersion ?? prev?.pgVersion ?? null,
			ramTier: input.ramTier ?? prev?.ramTier ?? null,
			lastDrDrillStatus: input.lastDrDrillStatus ?? prev?.lastDrDrillStatus ?? null,
			lastHeartbeatAt: new Date().toISOString(),
		};
		this.fleetNodes.set(key, record);
		return record;
	}

	async ensureBaselineSchema(): Promise<void> {
		// No DDL required for in-memory DI repository.
	}

	async close(): Promise<void> {
		// Nothing to release for in-memory DI repository.
	}
}
