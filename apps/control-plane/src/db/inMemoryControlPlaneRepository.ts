/**
 * Explicit-DI In-Memory ControlPlaneRepository for isolated unit tests and
 * non-production local development when CONTROL_PLANE_DATABASE_URL is unset.
 * NEVER used in production (createControlPlaneRepository fails closed).
 */

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
	bigintToSafeKopecksNumber,
	calculateSaasOrderPricingKopecksBigInt,
	ControlPlaneBillingError,
	hasPublishedLegalRequisites,
	loadControlPlaneLegalOperatorConfig,
	resolveControlPlanePaymentBaseUrl,
	resolveIpHashSalt,
	resolveLegalBasisForCountry,
	resolveOrderTokenHmacSecret,
	type B2BPartnerRecord,
	type ControlPlaneTenantRecord,
	type DeploymentMode,
	type FleetNodeHeartbeatInput,
	type FleetNodeRecord,
	type LegalDpaAcceptanceRecord,
	type LegalOperatorRequisites,
	type PartnerPayoutInput,
	type PartnerPayoutRecord,
	type PartnerRegisterInput,
	type ReserveTenantSlugInput,
	type SaasCheckoutInput,
	type SaasPlanCode,
	type TradeInCreditRecord,
	type TradeInReviewDecision,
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
	deriveIdempotentOrderAccessToken,
	isCheckoutOrderPayloadMatch,
	isPayoutPayloadMatch,
	resolveAndVerifyDpaTextSha256,
} from "./controlPlaneRowMappers.js";
import {
	buildSlugSuggestions,
	hashAccessToken,
	validateOptionalUuid,
	verifyAccessTokenTimingSafe,
	type ConfirmOrderSigningKey,
	type ControlPlaneRepository,
	type CreateCheckoutOrderContext,
	type CreateCheckoutOrderResult,
	type PartnerDashboardResult,
	type ReserveTenantSlugResult,
	type ReviewTradeInCreditResult,
} from "./controlPlaneRepository.js";
import {
	DEFAULT_CHANNEL_ROLLOUT_PCT,
	type CanaryRollbackStatsQuery,
	type FleetCanaryRollbackStats,
	type FleetNodeReleaseHeartbeatInput,
	type FleetNodeReleaseHeartbeatRecord,
	type ListReleaseArtifactsFilter,
	type PublishReleaseArtifactInput,
	type ReleaseArtifactWithRollout,
	type ReleasePlatform,
	type SetReleaseKillSwitchInput,
	type TenantReleasePinRecord,
	type UpsertTenantReleasePinInput,
} from "../types/releaseTypes.js";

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
	private readonly subscriptions = new Map<
		string,
		{
			readonly planCode: SaasPlanCode;
			readonly latestOrderId: string;
			readonly chairsLimit: number;
			readonly startsAt: string;
			readonly expiresAt: string;
			readonly graceUntil: string;
			readonly monthlyAiTokenQuota: number;
		}
	>();
	private readonly releaseArtifacts = new Map<string, ReleaseArtifactWithRollout>();
	private readonly tenantReleasePins = new Map<string, TenantReleasePinRecord>();
	private readonly fleetReleaseHeartbeats = new Map<string, FleetNodeReleaseHeartbeatRecord>();
	private invoiceSeq = 1000;
	private readonly paymentBaseUrl: string;
	private readonly orderTokenHmacSecret: string | undefined;
	private readonly ipHashSalt: string;
	private readonly legalOperatorConfig: LegalOperatorRequisites;

	constructor(options?: {
		readonly paymentBaseUrl?: string | undefined;
		readonly orderTokenHmacSecret?: string | undefined;
		readonly ipHashSalt?: string | undefined;
		readonly legalOperatorConfig?: LegalOperatorRequisites | undefined;
	}) {
		this.paymentBaseUrl = resolveControlPlanePaymentBaseUrl(process.env, options?.paymentBaseUrl);
		this.orderTokenHmacSecret = resolveOrderTokenHmacSecret(
			process.env,
			options?.orderTokenHmacSecret,
		);
		this.ipHashSalt =
			resolveIpHashSalt(process.env, options?.ipHashSalt) ??
			randomBytes(32).toString("hex");
		this.legalOperatorConfig =
			options?.legalOperatorConfig ?? loadControlPlaneLegalOperatorConfig(process.env);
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
		// Server-side fail-closed legal requisites gate (mirrors apps/website LEGAL_OPERATOR_CONFIG).
		if (!hasPublishedLegalRequisites(this.legalOperatorConfig)) {
			throw new ControlPlaneBillingError(
				503,
				"LEGAL_REQUISITES_UNPUBLISHED",
				"Приём заказов временно закрыт до публикации реквизитов оператора.",
			);
		}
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
							existingDpa,
							existingTradeIn,
							existingDeploymentMode: persistedMode,
							input,
							expectedLegalBasis:
								context?.legalBasis?.trim() ||
								resolveLegalBasisForCountry(context?.countryCode ?? input.countryCode).legalBasis,
						})
					) {
						throw new ControlPlaneBillingError(
							409,
							"IDEMPOTENCY_KEY_PAYLOAD_MISMATCH",
							"Ключ идемпотентности уже использован для заказа с другими параметрами.",
						);
					}
					const candidateReplayToken = deriveIdempotentOrderAccessToken(
						this.orderTokenHmacSecret,
						idempotencyKey,
					);
					const replayedToken =
						candidateReplayToken &&
						verifyAccessTokenTimingSafe(candidateReplayToken, existingOrder.accessTokenHash)
							? candidateReplayToken
							: "";
					return {
						order: existingOrder.record,
						orderAccessToken: replayedToken,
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

		const tradeInDiscountEligible =
			hasValidTradeIn && context?.tradeInVerified === true;
		const pricing = calculateSaasOrderPricingKopecksBigInt({
			planCode: input.planCode,
			chairsCount: input.chairsCount,
			months: input.months,
			hasValidTradeIn: tradeInDiscountEligible,
			partnerCommissionBps: partner ? partner.record.commissionBps : 0,
		});

		const orderId = randomUUID();
		const existingTenantId = validateOptionalUuid(context?.existingTenantId, "existingTenantId");
		const resolvedDeploymentMode: DeploymentMode = input.deploymentMode ?? "cloud_saas";
		let tenantId: string;
		const nowIso = new Date().toISOString();
		if (existingTenantId) {
			if (!this.tenantsById.has(existingTenantId)) {
				throw new ControlPlaneBillingError(
					404,
					"TENANT_NOT_FOUND",
					"Указанная клиника для продления подписки не найдена.",
				);
			}
			tenantId = existingTenantId;
		} else {
			tenantId = randomUUID();
			this.tenantsById.set(tenantId, {
				tenantId,
				clinicSlug: null,
				androidPackageId: null,
				deploymentMode: resolvedDeploymentMode,
				relayCellId: "ru-msk-1",
				createdAt: nowIso,
				updatedAt: nowIso,
			});
		}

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

		const orderAccessToken =
			deriveIdempotentOrderAccessToken(this.orderTokenHmacSecret, idempotencyKey) ??
			`dcp_ord_${randomBytes(24).toString("base64url")}`;
		this.orders.set(orderId, {
			record: order,
			rewardBig: pricing.partnerRewardKopecks,
			accessTokenHash: hashAccessToken(orderAccessToken),
		});
		if (idempotencyKey) {
			this.ordersByIdempotency.set(idempotencyKey, orderId);
		}

		const normalizedClientIp = context?.clientIp?.trim();
		const ipHash = createHmac("sha256", this.ipHashSalt)
			.update(normalizedClientIp ? normalizedClientIp : `unprovided:${orderId}`, "utf8")
			.digest("hex");
		const { legalBasis: countryLegalBasis } = resolveLegalBasisForCountry(
			context?.countryCode ?? input.countryCode,
		);
		const resolvedLegalBasis = context?.legalBasis?.trim() || countryLegalBasis;
		const dpa: LegalDpaAcceptanceRecord = {
			id: randomUUID(),
			tenantId,
			orderId,
			inn: input.inn,
			dpaVersion: input.dpaVersion,
			dpaTextSha256: resolveAndVerifyDpaTextSha256(
				input.dpaVersion,
				context?.dpaTextSha256 ?? input.dpaTextSha256,
				resolvedLegalBasis,
			),
			legalBasis: resolvedLegalBasis,
			acceptedByEmail: input.contactEmail,
			ipHash,
			acceptedAt: nowIso,
		};
		this.dpaByOrderId.set(orderId, dpa);

		let tradeIn: TradeInCreditRecord | null = null;
		if (hasValidTradeIn && input.tradeInSourceCrm && input.tradeInProofRef) {
			// 0-DDL fail-closed guard (`0001_control_plane_baseline.sql:169` CHECK allows only
			// 'applied'|'verified'|'rejected'): record unverified claims with discount_kopecks = 0
			// so self-declared proofRef never deducts money until server-side tradeInVerified === true.
			// Switching row status to 'pending_verification' requires future migration 0003+.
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
				status: tradeInDiscountEligible ? "verified" : "applied",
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
		const existingSub = this.subscriptions.get(stored.record.tenantId);
		const existingExpiresMs = existingSub ? Date.parse(existingSub.expiresAt) : Number.NaN;
		const periodBase =
			Number.isFinite(existingExpiresMs) && existingExpiresMs > now.getTime()
				? new Date(existingExpiresMs)
				: now;
		const expires = addUtcMonthsClamped(periodBase, stored.record.months);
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

		this.subscriptions.set(updated.tenantId, {
			planCode: updated.planCode,
			latestOrderId: updated.id,
			chairsLimit: updated.chairsCount,
			startsAt:
				existingSub && Date.parse(existingSub.expiresAt) > now.getTime()
					? existingSub.startsAt
					: issuedAt,
			expiresAt,
			graceUntil,
			monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
		});

		if (updated.referralCode) {
			const partner = this.partners.get(updated.referralCode);
			if (partner) {
				partner.accruedKopecksBig += stored.rewardBig;
				partner.referredTenantsCount += 1;
			}
		}

		return updated;
	}

	async reviewTradeInCredit(
		orderId: string,
		decision: TradeInReviewDecision,
	): Promise<ReviewTradeInCreditResult> {
		const stored = this.orders.get(orderId);
		if (!stored) {
			throw new ControlPlaneBillingError(404, "ORDER_NOT_FOUND", "Заказ не найден.");
		}
		if (stored.record.status !== "pending_payment") {
			throw new ControlPlaneBillingError(
				409,
				"ORDER_INVALID_STATE",
				"Нельзя пересмотреть Trade-In скидку для уже завершённого заказа.",
			);
		}
		const existingTradeIn = this.tradeInByOrderId.get(orderId);
		if (!existingTradeIn) {
			throw new ControlPlaneBillingError(
				404,
				"TRADE_IN_NOT_FOUND",
				"Заявка на скидку Trade-In для этого заказа не найдена.",
			);
		}
		if (existingTradeIn.status !== "applied") {
			throw new ControlPlaneBillingError(
				409,
				"TRADE_IN_ALREADY_REVIEWED",
				"Заявка Trade-In уже прошла проверку и не может быть изменена повторно.",
			);
		}

		const partner = stored.record.referralCode
			? this.partners.get(stored.record.referralCode)
			: undefined;
		const partnerCommissionBps = partner ? partner.record.commissionBps : 0;

		const grossBig = BigInt(stored.record.grossAmountKopecks);
		const discountBig = decision === "verify" ? (grossBig * 2000n) / 10_000n : 0n;
		const netBig = grossBig > discountBig ? grossBig - discountBig : 0n;
		const rewardBig =
			partnerCommissionBps > 0 ? (netBig * BigInt(partnerCommissionBps)) / 10_000n : 0n;

		const updatedTradeIn: TradeInCreditRecord = {
			...existingTradeIn,
			status: decision === "verify" ? "verified" : "rejected",
			discountKopecks: bigintToSafeKopecksNumber(discountBig, "discountKopecks"),
		};
		const updatedOrder: WebsiteCheckoutOrderRecord = {
			...stored.record,
			tradeInDiscountKopecks: bigintToSafeKopecksNumber(discountBig, "tradeInDiscountKopecks"),
			netAmountKopecks: bigintToSafeKopecksNumber(netBig, "netAmountKopecks"),
			partnerRewardKopecks: bigintToSafeKopecksNumber(rewardBig, "partnerRewardKopecks"),
		};

		this.tradeInByOrderId.set(orderId, updatedTradeIn);
		stored.record = updatedOrder;
		this.orders.set(orderId, {
			...stored,
			record: updatedOrder,
			rewardBig,
		});

		return { order: updatedOrder, tradeIn: updatedTradeIn };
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

	async publishReleaseArtifact(
		input: PublishReleaseArtifactInput,
	): Promise<ReleaseArtifactWithRollout> {
		const { manifest } = input;
		let maxSeq = 0;
		for (const entry of this.releaseArtifacts.values()) {
			if (entry.artifact.platform !== manifest.platform || entry.artifact.channel !== manifest.channel) {
				continue;
			}
			if (entry.artifact.versionSeq > maxSeq) {
				maxSeq = entry.artifact.versionSeq;
			}
			if (entry.artifact.version === manifest.version) {
				throw new ControlPlaneBillingError(
					409,
					"RELEASE_ALREADY_EXISTS",
					`Релиз ${manifest.version} для ${manifest.platform}/${manifest.channel} уже опубликован.`,
				);
			}
		}
		if (manifest.versionSeq <= maxSeq) {
			throw new ControlPlaneBillingError(
				409,
				"VERSION_SEQ_DOWNGRADE",
				`Номер последовательности ${manifest.versionSeq} должен быть строго больше текущего ${maxSeq}.`,
				{ currentMaxVersionSeq: maxSeq, receivedVersionSeq: manifest.versionSeq },
			);
		}
		const id = randomUUID();
		const nowIso = new Date().toISOString();
		const metadataCopy: Record<string, unknown> = {};
		if (input.metadata) {
			for (const [k, v] of Object.entries(input.metadata)) {
				metadataCopy[k] = v;
			}
		}
		const stored: ReleaseArtifactWithRollout = {
			artifact: {
				id,
				platform: manifest.platform,
				channel: manifest.channel,
				version: manifest.version,
				versionSeq: manifest.versionSeq,
				sha256: manifest.sha256.toLowerCase(),
				sizeBytes: manifest.sizeBytes,
				minNativeVersionCode: manifest.minNativeVersionCode,
				minSchemaVersion: manifest.minSchemaVersion,
				isDelta: manifest.isDelta,
				mandatory: manifest.mandatory,
				releaseNotesRu: manifest.releaseNotesRu,
				artifactUrl: manifest.artifactUrl,
				blockmapUrl: manifest.blockmapUrl ?? null,
				keyId: manifest.keyId,
				signatureEd25519: manifest.signatureEd25519,
				publishedAtIso: manifest.publishedAtIso,
				expiresAtIso: manifest.expiresAtIso,
				revokedAtIso: null,
				metadataJson: metadataCopy,
				createdAtIso: nowIso,
			},
			rollout: {
				releaseId: id,
				rolloutPct: input.rolloutPct ?? DEFAULT_CHANNEL_ROLLOUT_PCT[manifest.channel],
				killSwitchActive: false,
				killSwitchReason: null,
				updatedAtIso: nowIso,
			},
		};
		this.releaseArtifacts.set(id, stored);
		return stored;
	}

	async listReleaseArtifacts(
		filter?: ListReleaseArtifactsFilter,
	): Promise<readonly ReleaseArtifactWithRollout[]> {
		const out: ReleaseArtifactWithRollout[] = [];
		for (const entry of this.releaseArtifacts.values()) {
			if (filter?.platform && entry.artifact.platform !== filter.platform) continue;
			if (filter?.channel && entry.artifact.channel !== filter.channel) continue;
			if (!filter?.includeRevoked && entry.artifact.revokedAtIso !== null) continue;
			out.push(entry);
		}
		out.sort((a, b) => {
			if (b.artifact.versionSeq !== a.artifact.versionSeq) {
				return b.artifact.versionSeq - a.artifact.versionSeq;
			}
			return b.artifact.createdAtIso.localeCompare(a.artifact.createdAtIso);
		});
		const limit = Math.max(1, Math.min(200, filter?.limit ?? 100));
		return out.slice(0, limit);
	}

	async getReleaseArtifactById(releaseId: string): Promise<ReleaseArtifactWithRollout | null> {
		return this.releaseArtifacts.get(releaseId) ?? null;
	}

	async setReleaseKillSwitch(
		releaseId: string,
		input: SetReleaseKillSwitchInput,
	): Promise<ReleaseArtifactWithRollout> {
		const existing = this.releaseArtifacts.get(releaseId);
		if (!existing) {
			throw new ControlPlaneBillingError(404, "RELEASE_NOT_FOUND", "Релиз не найден.");
		}
		const updated: ReleaseArtifactWithRollout = {
			artifact: existing.artifact,
			rollout: {
				releaseId,
				rolloutPct: input.rolloutPct ?? existing.rollout.rolloutPct,
				killSwitchActive: input.active,
				killSwitchReason: input.active ? (input.reason ?? "Остановка выпуска администратором.") : null,
				updatedAtIso: new Date().toISOString(),
			},
		};
		this.releaseArtifacts.set(releaseId, updated);
		return updated;
	}

	async upsertTenantReleasePin(
		input: UpsertTenantReleasePinInput,
	): Promise<TenantReleasePinRecord> {
		const key = `${input.tenantId}:${input.platform}`;
		const existing = this.tenantReleasePins.get(key);
		const record: TenantReleasePinRecord = {
			id: existing?.id ?? randomUUID(),
			tenantId: input.tenantId,
			platform: input.platform,
			pinnedVersion: input.pinnedVersion,
			channel: input.channel,
			updatedAtIso: new Date().toISOString(),
		};
		this.tenantReleasePins.set(key, record);
		return record;
	}

	async getTenantReleasePin(
		tenantId: string,
		platform: ReleasePlatform,
	): Promise<TenantReleasePinRecord | null> {
		return this.tenantReleasePins.get(`${tenantId}:${platform}`) ?? null;
	}

	async upsertFleetNodeReleaseHeartbeat(
		input: FleetNodeReleaseHeartbeatInput,
		nowIso: string = new Date().toISOString(),
	): Promise<FleetNodeReleaseHeartbeatRecord> {
		const key = `${input.nodeFingerprint}:${input.platform}`;
		const existing = this.fleetReleaseHeartbeats.get(key);
		if (existing && existing.tenantId !== input.tenantId) {
			throw new ControlPlaneBillingError(
				409,
				"FLEET_NODE_OWNERSHIP_CONFLICT",
				"Узел с таким идентификатором уже зарегистрирован за другой клиникой.",
			);
		}
		const windowStartMs = Date.parse(nowIso) - 24 * 60 * 60 * 1000;
		const prevRollbackMs = existing?.lastRollbackAtIso ? Date.parse(existing.lastRollbackAtIso) : Number.NaN;
		const prevInWindow = Number.isFinite(prevRollbackMs) && prevRollbackMs >= windowStartMs;
		const hasRollback = Boolean(input.rolledBackFromVersion);
		const rollbackEvents24h = hasRollback
			? (prevInWindow ? (existing?.rollbackEvents24h ?? 0) + 1 : 1)
			: (prevInWindow ? (existing?.rollbackEvents24h ?? 0) : 0);

		const record: FleetNodeReleaseHeartbeatRecord = {
			id: existing?.id ?? randomUUID(),
			nodeFingerprint: input.nodeFingerprint,
			tenantId: input.tenantId,
			platform: input.platform,
			channel: input.channel,
			currentVersion: input.currentVersion,
			migrationHead: input.migrationHead,
			nativeVersionCode: input.nativeVersionCode,
			rollbackEvents24h,
			lastRollbackAtIso: hasRollback ? nowIso : (existing?.lastRollbackAtIso ?? null),
			rolledBackFromVersion: hasRollback
				? (input.rolledBackFromVersion ?? null)
				: (prevInWindow ? (existing?.rolledBackFromVersion ?? null) : null),
			lastSeenAtIso: nowIso,
		};
		this.fleetReleaseHeartbeats.set(key, record);
		return record;
	}

	async getFleetCanaryRollbackStats(
		params: CanaryRollbackStatsQuery,
	): Promise<FleetCanaryRollbackStats> {
		const windowHours = Math.max(1, Math.min(168, Math.trunc(params.windowHours ?? 24)));
		const thresholdBps = Math.max(1, Math.min(10_000, Math.trunc(params.rollbackThresholdBps ?? 200)));
		const minCanarySample = Math.max(1, Math.min(100_000, Math.trunc(params.minCanarySample ?? 5)));
		const nowMs = params.nowMs ?? Date.now();
		const sinceMs = nowMs - windowHours * 60 * 60 * 1000;

		const activeSet = new Set<string>();
		const rolledBackSet = new Set<string>();
		const activeTenantSet = new Set<string>();
		const rolledBackTenantSet = new Set<string>();
		for (const hb of this.fleetReleaseHeartbeats.values()) {
			if (hb.channel !== "canary") continue;
			if (params.platform && hb.platform !== params.platform) continue;
			const lastSeenMs = Date.parse(hb.lastSeenAtIso);
			if (!Number.isFinite(lastSeenMs) || lastSeenMs < sinceMs) continue;
			activeSet.add(hb.nodeFingerprint);
			activeTenantSet.add(hb.tenantId);
			const lastRbMs = hb.lastRollbackAtIso ? Date.parse(hb.lastRollbackAtIso) : Number.NaN;
			if (hb.rollbackEvents24h > 0 && Number.isFinite(lastRbMs) && lastRbMs >= sinceMs) {
				rolledBackSet.add(hb.nodeFingerprint);
				rolledBackTenantSet.add(hb.tenantId);
			}
		}

		const activeCanaryNodes = activeSet.size;
		const rolledBackCanaryNodes = rolledBackSet.size;
		const activeCanaryTenants = activeTenantSet.size;
		const rolledBackCanaryTenants = rolledBackTenantSet.size;
		const rollbackRateBps =
			activeCanaryNodes > 0
				? Math.round((rolledBackCanaryNodes * 10_000) / activeCanaryNodes)
				: 0;
		const tenantRollbackRateBps =
			activeCanaryTenants > 0
				? Math.round((rolledBackCanaryTenants * 10_000) / activeCanaryTenants)
				: 0;
		return {
			platform: params.platform ?? "all",
			windowHours,
			activeCanaryNodes,
			rolledBackCanaryNodes,
			activeCanaryTenants,
			rolledBackCanaryTenants,
			rollbackRateBps,
			tenantRollbackRateBps,
			thresholdBps,
			minCanarySample,
			// Global kill-switch votes per DISTINCT tenant (one compromised clinic cannot DoS the fleet).
			killSwitchTriggered:
				activeCanaryTenants >= minCanarySample && tenantRollbackRateBps >= thresholdBps,
		};
	}

	async ensureBaselineSchema(): Promise<void> {
		// No DDL required for in-memory DI repository.
	}

	async close(): Promise<void> {
		// Nothing to release for in-memory DI repository.
	}
}
