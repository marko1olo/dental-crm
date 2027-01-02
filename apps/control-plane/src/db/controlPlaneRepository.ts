/**
 * PostgreSQL 18 Zero-PHI Control Plane Repository (`dente_control_plane`).
 * Enforces ACID transactions, SELECT ... FOR UPDATE balance/order locks,
 * BigInt kopecks math, Ed25519 LicenseTokenV2 issuance, and ON DELETE RESTRICT integrity.
 */

import { createHash, createHmac, randomBytes } from "node:crypto";
import {
	bigintToSafeKopecksNumber,
	calculateSaasOrderPricingKopecksBigInt,
	ControlPlaneBillingError,
	createControlPlaneLogger,
	hasPublishedLegalRequisites,
	loadControlPlaneLegalOperatorConfig,
	resolveControlPlanePaymentBaseUrl,
	resolveIpHashSalt,
	resolveLegalBasisForCountry,
	resolveOrderTokenHmacSecret,
	type B2BPartnerRecord,
	type ControlPlaneLogger,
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
	applyControlPlaneBaselineDdl,
	type ControlPlanePgClient,
	type ControlPlanePgPool,
} from "./controlPlanePool.js";
import {
	addUtcMonthsClamped,
	buildSlugSuggestions,
	computeDefaultDpaTextSha256,
	deriveIdempotentOrderAccessToken,
	hashAccessToken,
	isCheckoutOrderPayloadMatch,
	isPayoutPayloadMatch,
	mapDpaRow,
	mapOrderRow,
	mapPartnerRow,
	mapPayoutRow,
	mapTenantRow,
	mapTradeInRow,
	readPgErrorCode,
	readRowBigInt,
	readRowInt,
	readRowNullableString,
	readRowString,
	resolveAndVerifyDpaTextSha256,
	UUID_RE,
	validateOptionalUuid,
	verifyAccessTokenTimingSafe,
} from "./controlPlaneRowMappers.js";
import {
	reserveTenantSlugInTx,
	upsertFleetNodeHeartbeatPg,
} from "./controlPlaneTenantQueries.js";
import {
	getFleetCanaryRollbackStatsPg,
	getReleaseArtifactByIdPg,
	getTenantReleasePinPg,
	listReleaseArtifactsPg,
	publishReleaseArtifactInTx,
	setReleaseKillSwitchInTx,
	upsertFleetNodeReleaseHeartbeatPg,
	upsertTenantReleasePinInTx,
} from "./controlPlaneReleaseQueries.js";
import type {
	CanaryRollbackStatsQuery,
	FleetCanaryRollbackStats,
	FleetNodeReleaseHeartbeatInput,
	FleetNodeReleaseHeartbeatRecord,
	ListReleaseArtifactsFilter,
	PublishReleaseArtifactInput,
	ReleaseArtifactWithRollout,
	ReleasePlatform,
	SetReleaseKillSwitchInput,
	TenantReleasePinRecord,
	UpsertTenantReleasePinInput,
} from "../types/releaseTypes.js";

export {
	buildSlugSuggestions,
	computeDefaultDpaTextSha256,
	hashAccessToken,
	validateOptionalUuid,
	verifyAccessTokenTimingSafe,
};

export interface CreateCheckoutOrderContext {
	readonly clientIp?: string | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly dpaTextSha256?: string | undefined;
	readonly countryCode?: string | undefined;
	readonly legalBasis?: string | undefined;
	/** Optional existing tenant UUID for paid renewal orders (server-verified; never trust unauthenticated public payloads). */
	readonly existingTenantId?: string | undefined;
	/** Server-side admin verification flag only; never trust unverified client claims for trade-in discount. */
	readonly tradeInVerified?: boolean | undefined;
}

export interface CreateCheckoutOrderResult {
	readonly order: WebsiteCheckoutOrderRecord;
	readonly orderAccessToken: string;
	readonly dpa: LegalDpaAcceptanceRecord;
	readonly tradeIn: TradeInCreditRecord | null;
	readonly deploymentMode: DeploymentMode;
	readonly idempotentReplay?: boolean | undefined;
}

export interface ConfirmOrderSigningKey {
	readonly privateKeyPem: string;
	readonly kid?: string | undefined;
}

export interface PartnerDashboardResult {
	readonly partner: B2BPartnerRecord;
	readonly availableBalanceKopecks: number;
	readonly payouts: readonly PartnerPayoutRecord[];
}

export interface ReviewTradeInCreditResult {
	readonly order: WebsiteCheckoutOrderRecord;
	readonly tradeIn: TradeInCreditRecord;
}

export interface ReserveTenantSlugResult {
	readonly tenant: ControlPlaneTenantRecord;
	readonly clinicSlug: string;
	readonly androidPackageId: string | null;
}

export interface ControlPlaneRepository {
	registerPartner(
		input: PartnerRegisterInput,
	): Promise<B2BPartnerRecord & { readonly partnerAccessToken: string }>;
	verifyOrderReadToken(orderId: string, token: string | undefined): Promise<boolean>;
	verifyPartnerReadToken(partnerCode: string, token: string | undefined): Promise<boolean>;
	getOrderById(orderId: string): Promise<WebsiteCheckoutOrderRecord | null>;
	getTenantById(tenantId: string): Promise<ControlPlaneTenantRecord | null>;
	getDpaByOrderId(orderId: string): Promise<LegalDpaAcceptanceRecord | null>;
	getTradeInByOrderId(orderId: string): Promise<TradeInCreditRecord | null>;
	createCheckoutOrder(
		input: SaasCheckoutInput,
		context?: CreateCheckoutOrderContext,
	): Promise<CreateCheckoutOrderResult>;
	confirmOrderPaidAndIssueLicense(
		orderId: string,
		signingKey: ConfirmOrderSigningKey,
	): Promise<WebsiteCheckoutOrderRecord>;
	reviewTradeInCredit(
		orderId: string,
		decision: TradeInReviewDecision,
	): Promise<ReviewTradeInCreditResult>;
	requestPartnerPayout(
		partnerCode: string,
		input: PartnerPayoutInput,
		context?: { readonly idempotencyKey?: string | undefined },
	): Promise<PartnerPayoutRecord>;
	getPartnerDashboard(partnerCode: string): Promise<PartnerDashboardResult>;
	reserveTenantSlug(input: ReserveTenantSlugInput): Promise<ReserveTenantSlugResult>;
	upsertFleetNodeHeartbeat(input: FleetNodeHeartbeatInput): Promise<FleetNodeRecord>;
	publishReleaseArtifact(input: PublishReleaseArtifactInput): Promise<ReleaseArtifactWithRollout>;
	listReleaseArtifacts(filter?: ListReleaseArtifactsFilter): Promise<readonly ReleaseArtifactWithRollout[]>;
	getReleaseArtifactById(releaseId: string): Promise<ReleaseArtifactWithRollout | null>;
	setReleaseKillSwitch(
		releaseId: string,
		input: SetReleaseKillSwitchInput,
	): Promise<ReleaseArtifactWithRollout>;
	upsertTenantReleasePin(input: UpsertTenantReleasePinInput): Promise<TenantReleasePinRecord>;
	getTenantReleasePin(
		tenantId: string,
		platform: ReleasePlatform,
	): Promise<TenantReleasePinRecord | null>;
	upsertFleetNodeReleaseHeartbeat(
		input: FleetNodeReleaseHeartbeatInput,
		nowIso?: string,
	): Promise<FleetNodeReleaseHeartbeatRecord>;
	getFleetCanaryRollbackStats(params: CanaryRollbackStatsQuery): Promise<FleetCanaryRollbackStats>;
	ensureBaselineSchema(): Promise<void>;
	close(): Promise<void>;
}

export class PgControlPlaneRepository implements ControlPlaneRepository {
	private readonly pool: ControlPlanePgPool;
	private readonly ownsPool: boolean;
	private readonly logger: ControlPlaneLogger;
	private readonly paymentBaseUrl: string;
	private readonly orderTokenHmacSecret: string | undefined;
	private readonly ipHashSalt: string;
	private readonly legalOperatorConfig: LegalOperatorRequisites;

	constructor(options: {
		readonly pool: ControlPlanePgPool;
		readonly ownsPool?: boolean | undefined;
		readonly logger?: ControlPlaneLogger | undefined;
		readonly paymentBaseUrl?: string | undefined;
		readonly orderTokenHmacSecret?: string | undefined;
		readonly ipHashSalt?: string | undefined;
		readonly legalOperatorConfig?: LegalOperatorRequisites | undefined;
	}) {
		this.pool = options.pool;
		this.ownsPool = options.ownsPool ?? false;
		this.logger = options.logger ?? createControlPlaneLogger(true);
		this.paymentBaseUrl = resolveControlPlanePaymentBaseUrl(process.env, options.paymentBaseUrl);
		this.orderTokenHmacSecret = resolveOrderTokenHmacSecret(
			process.env,
			options.orderTokenHmacSecret,
		);
		this.ipHashSalt =
			resolveIpHashSalt(process.env, options.ipHashSalt) ??
			randomBytes(32).toString("hex");
		this.legalOperatorConfig =
			options.legalOperatorConfig ?? loadControlPlaneLegalOperatorConfig(process.env);
	}

	private async withTransaction<T>(fn: (client: ControlPlanePgClient) => Promise<T>): Promise<T> {
		const client = await this.pool.connect();
		try {
			await client.query("BEGIN");
			const result = await fn(client);
			await client.query("COMMIT");
			return result;
		} catch (err) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackErr) {
				this.logger.error(
					{ err: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr) },
					"Control plane PG transaction rollback failed",
				);
			}
			throw err;
		} finally {
			client.release();
		}
	}

	async registerPartner(
		input: PartnerRegisterInput,
	): Promise<B2BPartnerRecord & { readonly partnerAccessToken: string }> {
		const normalizedCode = input.partnerCode.toUpperCase();
		const partnerAccessToken = `dcp_part_${randomBytes(24).toString("base64url")}`;
		const accessHash = hashAccessToken(partnerAccessToken);

		try {
			const res = await this.pool.query(
				`INSERT INTO "b2b_clinic_referrals" (
					"partner_code", "partner_name", "partner_inn",
					"partner_access_token_hash", "commission_bps"
				) VALUES ($1, $2, $3, $4, 2000) RETURNING *`,
				[normalizedCode, input.partnerName, input.partnerInn, accessHash],
			);
			const row = res.rows[0];
			if (!row) throw new Error("Failed to insert B2B partner row");
			return { ...mapPartnerRow(row), partnerAccessToken };
		} catch (err) {
			if (readPgErrorCode(err) === "23505") {
				throw new ControlPlaneBillingError(
					409,
					"PARTNER_ALREADY_EXISTS",
					"Партнёр с таким реферальным кодом уже зарегистрирован.",
				);
			}
			throw err;
		}
	}

	async verifyOrderReadToken(orderId: string, token: string | undefined): Promise<boolean> {
		if (!token || !UUID_RE.test(orderId)) return false;
		const res = await this.pool.query(
			`SELECT "order_access_token_hash" FROM "website_checkout_orders" WHERE "id" = $1`,
			[orderId],
		);
		const row = res.rows[0];
		return row ? verifyAccessTokenTimingSafe(token, readRowNullableString(row, "order_access_token_hash")) : false;
	}

	async verifyPartnerReadToken(partnerCode: string, token: string | undefined): Promise<boolean> {
		if (!token) return false;
		const res = await this.pool.query(
			`SELECT "partner_access_token_hash" FROM "b2b_clinic_referrals" WHERE "partner_code" = $1`,
			[partnerCode.toUpperCase()],
		);
		const row = res.rows[0];
		return row ? verifyAccessTokenTimingSafe(token, readRowNullableString(row, "partner_access_token_hash")) : false;
	}

	async getOrderById(orderId: string): Promise<WebsiteCheckoutOrderRecord | null> {
		if (!UUID_RE.test(orderId)) return null;
		const res = await this.pool.query(
			`SELECT * FROM "website_checkout_orders" WHERE "id" = $1`,
			[orderId],
		);
		const row = res.rows[0];
		return row ? mapOrderRow(row) : null;
	}

	async getTenantById(tenantId: string): Promise<ControlPlaneTenantRecord | null> {
		if (!UUID_RE.test(tenantId)) return null;
		const res = await this.pool.query(
			`SELECT * FROM "control_plane_tenants" WHERE "tenant_id" = $1`,
			[tenantId],
		);
		const row = res.rows[0];
		return row ? mapTenantRow(row) : null;
	}

	async getDpaByOrderId(orderId: string): Promise<LegalDpaAcceptanceRecord | null> {
		if (!UUID_RE.test(orderId)) return null;
		const res = await this.pool.query(
			`SELECT * FROM "legal_dpa_acceptances" WHERE "order_id" = $1 ORDER BY "accepted_at" DESC LIMIT 1`,
			[orderId],
		);
		const row = res.rows[0];
		return row ? mapDpaRow(row) : null;
	}

	async getTradeInByOrderId(orderId: string): Promise<TradeInCreditRecord | null> {
		if (!UUID_RE.test(orderId)) return null;
		const res = await this.pool.query(
			`SELECT * FROM "trade_in_credits" WHERE "order_id" = $1 ORDER BY "created_at" DESC LIMIT 1`,
			[orderId],
		);
		const row = res.rows[0];
		return row ? mapTradeInRow(row) : null;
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
		const refCode = input.referralCode?.toUpperCase() ?? null;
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

		return this.withTransaction(async (client) => {
			if (idempotencyKey) {
				await client.query(
					`SELECT pg_advisory_xact_lock(hashtext('cp_order_idem:' || $1))`,
					[idempotencyKey],
				);
				const existingRes = await client.query(
					`SELECT * FROM "website_checkout_orders" WHERE "idempotency_key" = $1`,
					[idempotencyKey],
				);
				const existingOrderRow = existingRes.rows[0];
				if (existingOrderRow) {
					const existingOrder = mapOrderRow(existingOrderRow);
					const dpaRes = await client.query(
						`SELECT * FROM "legal_dpa_acceptances" WHERE "order_id" = $1 LIMIT 1`,
						[existingOrder.id],
					);
					const dpaRow = dpaRes.rows[0];
					if (!dpaRow) throw new Error(`Missing DPA record for order ${existingOrder.id}`);
					const tiRes = await client.query(
						`SELECT * FROM "trade_in_credits" WHERE "order_id" = $1 LIMIT 1`,
						[existingOrder.id],
					);
					const tiRow = tiRes.rows[0];
					const tenantModeRes = await client.query(
						`SELECT "deployment_mode" FROM "control_plane_tenants" WHERE "tenant_id" = $1 LIMIT 1`,
						[existingOrder.tenantId],
					);
					const rawMode = tenantModeRes.rows[0]
						? readRowString(tenantModeRes.rows[0], "deployment_mode")
						: "cloud_saas";
					const persistedMode: DeploymentMode =
						rawMode === "desktop_relay" || rawMode === "air_gapped" ? rawMode : "cloud_saas";
					const existingDpa = mapDpaRow(dpaRow);
					const existingTradeIn = tiRow ? mapTradeInRow(tiRow) : null;
					if (
						!isCheckoutOrderPayloadMatch({
							existingOrder,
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
					const storedHash = readRowNullableString(existingOrderRow, "order_access_token_hash");
					const replayedToken =
						candidateReplayToken && verifyAccessTokenTimingSafe(candidateReplayToken, storedHash)
							? candidateReplayToken
							: "";
					return {
						order: existingOrder,
						orderAccessToken: replayedToken,
						dpa: existingDpa,
						tradeIn: existingTradeIn,
						deploymentMode: persistedMode,
						idempotentReplay: true,
					};
				}
			}

			let partnerCommissionBps = 0;
			if (refCode) {
				const partnerRes = await client.query(
					`SELECT "commission_bps" FROM "b2b_clinic_referrals" WHERE "partner_code" = $1`,
					[refCode],
				);
				const partnerRow = partnerRes.rows[0];
				if (!partnerRow) {
					throw new ControlPlaneBillingError(
						404,
						"REFERRAL_PARTNER_NOT_FOUND",
						"Указанный партнёрский код не найден.",
					);
				}
				partnerCommissionBps = readRowInt(partnerRow, "commission_bps");
			}

			const tradeInDiscountEligible =
				hasValidTradeIn && context?.tradeInVerified === true;
			const pricing = calculateSaasOrderPricingKopecksBigInt({
				planCode: input.planCode,
				chairsCount: input.chairsCount,
				months: input.months,
				hasValidTradeIn: tradeInDiscountEligible,
				partnerCommissionBps,
			});

			const existingTenantId = validateOptionalUuid(context?.existingTenantId, "existingTenantId");
			const resolvedDeploymentMode: DeploymentMode = input.deploymentMode ?? "cloud_saas";
			let tenantId: string;
			if (existingTenantId) {
				const existingTenantRes = await client.query(
					`SELECT "tenant_id" FROM "control_plane_tenants" WHERE "tenant_id" = $1 FOR UPDATE`,
					[existingTenantId],
				);
				if (!existingTenantRes.rows[0]) {
					throw new ControlPlaneBillingError(
						404,
						"TENANT_NOT_FOUND",
						"Указанная клиника для продления подписки не найдена.",
					);
				}
				tenantId = existingTenantId;
			} else {
				const tenantRes = await client.query(
					`INSERT INTO "control_plane_tenants" ("deployment_mode") VALUES ($1) RETURNING "tenant_id"`,
					[resolvedDeploymentMode],
				);
				const tenantRow = tenantRes.rows[0];
				if (!tenantRow) throw new Error("Failed to allocate control_plane_tenants row");
				tenantId = readRowString(tenantRow, "tenant_id");
			}

			let invoiceNumber: string | null = null;
			if (input.paymentMethod === "invoice_inn") {
				const seqRes = await client.query(
					`SELECT nextval('"control_plane_invoice_seq"')::text AS seq`,
				);
				const seqRow = seqRes.rows[0];
				if (!seqRow) throw new Error("Failed to advance control_plane_invoice_seq");
				invoiceNumber = `DN-${new Date().getUTCFullYear()}-${readRowString(seqRow, "seq")}`;
			}

			const orderAccessToken =
				deriveIdempotentOrderAccessToken(this.orderTokenHmacSecret, idempotencyKey) ??
				`dcp_ord_${randomBytes(24).toString("base64url")}`;
			const orderInsertRes = await client.query(
				`INSERT INTO "website_checkout_orders" (
					"tenant_id", "clinic_name", "inn", "contact_email", "contact_phone",
					"plan_code", "chairs_count", "months", "payment_method",
					"gross_amount_kopecks", "trade_in_discount_kopecks",
					"net_amount_kopecks", "partner_reward_kopecks",
					"referral_code", "order_access_token_hash", "invoice_number",
					"status", "payment_url", "idempotency_key"
				) VALUES (
					$1, $2, $3, $4, $5, $6, $7, $8, $9,
					$10::bigint, $11::bigint, $12::bigint, $13::bigint,
					$14, $15, $16, 'pending_payment', NULL, $17
				) RETURNING *`,
				[
					tenantId, input.clinicName, input.inn, input.contactEmail, input.contactPhone,
					input.planCode, input.chairsCount, input.months, input.paymentMethod,
					pricing.grossAmountKopecks.toString(), pricing.tradeInDiscountKopecks.toString(),
					pricing.netAmountKopecks.toString(), pricing.partnerRewardKopecks.toString(),
					refCode, hashAccessToken(orderAccessToken), invoiceNumber, idempotencyKey,
				],
			);
			const insertedOrderRow = orderInsertRes.rows[0];
			if (!insertedOrderRow) throw new Error("Failed to insert website_checkout_orders row");
			const orderId = readRowString(insertedOrderRow, "id");

			let finalOrderRow = insertedOrderRow;
			if (input.paymentMethod !== "invoice_inn") {
				const paymentUrl = `${this.paymentBaseUrl}/checkout/${orderId}?method=${input.paymentMethod}`;
				const urlUpdateRes = await client.query(
					`UPDATE "website_checkout_orders" SET "payment_url" = $2 WHERE "id" = $1 RETURNING *`,
					[orderId, paymentUrl],
				);
				finalOrderRow = urlUpdateRes.rows[0] ?? insertedOrderRow;
			}

			const normalizedClientIp = context?.clientIp?.trim();
			const ipHash = createHmac("sha256", this.ipHashSalt)
				.update(normalizedClientIp ? normalizedClientIp : `unprovided:${orderId}`, "utf8")
				.digest("hex");
			const { legalBasis: countryLegalBasis } = resolveLegalBasisForCountry(
				context?.countryCode ?? input.countryCode,
			);
			const resolvedLegalBasis = context?.legalBasis?.trim() || countryLegalBasis;
			const dpaSha256 = resolveAndVerifyDpaTextSha256(
				input.dpaVersion,
				context?.dpaTextSha256 ?? input.dpaTextSha256,
				resolvedLegalBasis,
			);

			const dpaRes = await client.query(
				`INSERT INTO "legal_dpa_acceptances" (
					"tenant_id", "order_id", "inn", "dpa_version", "dpa_text_sha256",
					"legal_basis", "accepted_by_email", "ip_hash"
				) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
				[
					tenantId,
					orderId,
					input.inn,
					input.dpaVersion,
					dpaSha256,
					resolvedLegalBasis,
					input.contactEmail,
					ipHash,
				],
			);
			const dpaRow = dpaRes.rows[0];
			if (!dpaRow) throw new Error("Failed to insert legal_dpa_acceptances row");

			let tradeIn: TradeInCreditRecord | null = null;
			if (hasValidTradeIn && input.tradeInSourceCrm && input.tradeInProofRef) {
				// 0-DDL fail-closed guard (`0001_control_plane_baseline.sql:169` CHECK allows only
				// 'applied'|'verified'|'rejected'): record unverified claims with discount_kopecks = 0
				// so self-declared proofRef never deducts money until server-side tradeInVerified === true.
				// Switching row status to 'pending_verification' requires future migration 0003+.
				const tradeInStatus = tradeInDiscountEligible ? "verified" : "applied";
				const tiRes = await client.query(
					`INSERT INTO "trade_in_credits" (
						"order_id", "tenant_id", "source_crm", "proof_ref", "discount_kopecks", "status"
					) VALUES ($1, $2, $3, $4, $5::bigint, $6) RETURNING *`,
					[
						orderId, tenantId, input.tradeInSourceCrm, input.tradeInProofRef,
						pricing.tradeInDiscountKopecks.toString(),
						tradeInStatus,
					],
				);
				const tiRow = tiRes.rows[0];
				if (!tiRow) throw new Error("Failed to insert trade_in_credits row");
				tradeIn = mapTradeInRow(tiRow);
			}

			return {
				order: mapOrderRow(finalOrderRow),
				orderAccessToken,
				dpa: mapDpaRow(dpaRow),
				tradeIn,
				deploymentMode: resolvedDeploymentMode,
			};
		});
	}

	async confirmOrderPaidAndIssueLicense(
		orderId: string,
		signingKey: ConfirmOrderSigningKey,
	): Promise<WebsiteCheckoutOrderRecord> {
		if (!UUID_RE.test(orderId)) {
			throw new ControlPlaneBillingError(404, "ORDER_NOT_FOUND", "Заказ не найден.");
		}
		return this.withTransaction(async (client) => {
			const orderRes = await client.query(
				`SELECT * FROM "website_checkout_orders" WHERE "id" = $1 FOR UPDATE`,
				[orderId],
			);
			const row = orderRes.rows[0];
			if (!row) throw new ControlPlaneBillingError(404, "ORDER_NOT_FOUND", "Заказ не найден.");
			const existing = mapOrderRow(row);
			if (existing.status === "paid" && existing.licenseToken) return existing;
			if (existing.status !== "pending_payment") {
				throw new ControlPlaneBillingError(
					409,
					"ORDER_INVALID_STATE",
					"Заказ не может быть переведён в статус оплаченного.",
				);
			}

			const now = new Date();
			const existingSubRes = await client.query(
				`SELECT "expires_at" FROM "control_plane_subscriptions" WHERE "tenant_id" = $1 FOR UPDATE`,
				[existing.tenantId],
			);
			const existingSubRow = existingSubRes.rows[0];
			const existingExpiresMs = existingSubRow
				? Date.parse(readRowString(existingSubRow, "expires_at"))
				: Number.NaN;
			const periodBase =
				Number.isFinite(existingExpiresMs) && existingExpiresMs > now.getTime()
					? new Date(existingExpiresMs)
					: now;
			const expires = addUtcMonthsClamped(periodBase, existing.months);
			const issuedAt = now.toISOString();
			const expiresAt = expires.toISOString();
			const graceUntil = computeGraceUntilIso(expiresAt);
			const entitlements = getPlanEntitlements(existing.planCode);
			const kid = signingKey.kid ?? DEFAULT_LICENSE_KEY_ID;

			const licenseToken = issueLicenseTokenV2(
				{
					schemaVersion: 2,
					kid,
					tenantId: existing.tenantId,
					orderId: existing.id,
					clinicName: existing.clinicName,
					inn: existing.inn,
					planCode: existing.planCode,
					chairsLimit: existing.chairsCount,
					issuedAt,
					expiresAt,
					graceUntil,
					features: entitlements.features,
					monthlyAiTokenQuota: entitlements.monthlyAiTokenQuota,
				},
				signingKey.privateKeyPem,
			);

			const updatedOrderRes = await client.query(
				`UPDATE "website_checkout_orders"
				SET "status" = 'paid', "paid_at" = $2::timestamptz, "license_token" = $3
				WHERE "id" = $1 RETURNING *`,
				[orderId, issuedAt, licenseToken],
			);
			const updatedRow = updatedOrderRes.rows[0];
			if (!updatedRow) throw new Error("Failed to update paid website_checkout_orders row");

			const tokenSha256 = createHash("sha256").update(licenseToken, "utf8").digest("hex");
			await client.query(
				`INSERT INTO "license_tokens_v2" (
					"tenant_id", "order_id", "kid", "schema_version", "token_sha256", "token_raw",
					"issued_at", "expires_at", "grace_until", "monthly_ai_token_quota", "features_json"
				) VALUES (
					$1, $2, $3, 2, $4, $5,
					$6::timestamptz, $7::timestamptz, $8::timestamptz, $9::bigint, $10::jsonb
				)`,
				[
					existing.tenantId, existing.id, kid, tokenSha256, licenseToken,
					issuedAt, expiresAt, graceUntil, String(entitlements.monthlyAiTokenQuota),
					JSON.stringify(entitlements.features),
				],
			);

			await client.query(
				`INSERT INTO "control_plane_subscriptions" (
					"tenant_id", "plan_code", "latest_order_id", "chairs_limit", "status",
					"starts_at", "expires_at", "grace_until", "monthly_ai_token_quota"
				) VALUES (
					$1, $2, $3, $4, 'active',
					$5::timestamptz, $6::timestamptz, $7::timestamptz, $8::bigint
				)
				ON CONFLICT ("tenant_id") DO UPDATE SET
					"plan_code" = EXCLUDED."plan_code",
					"latest_order_id" = EXCLUDED."latest_order_id",
					"chairs_limit" = EXCLUDED."chairs_limit",
					"status" = 'active',
					"starts_at" = CASE
						WHEN "control_plane_subscriptions"."expires_at" > EXCLUDED."starts_at"
							THEN "control_plane_subscriptions"."starts_at"
						ELSE EXCLUDED."starts_at"
					END,
					"expires_at" = GREATEST("control_plane_subscriptions"."expires_at", EXCLUDED."expires_at"),
					"grace_until" = GREATEST("control_plane_subscriptions"."grace_until", EXCLUDED."grace_until"),
					"monthly_ai_token_quota" = EXCLUDED."monthly_ai_token_quota",
					"updated_at" = now()`,
				[
					existing.tenantId, existing.planCode, existing.id, existing.chairsCount,
					issuedAt, expiresAt, graceUntil, String(entitlements.monthlyAiTokenQuota),
				],
			);

			if (existing.referralCode) {
				const rewardBig = readRowBigInt(row, "partner_reward_kopecks");
				const partnerLockRes = await client.query(
					`SELECT "partner_code" FROM "b2b_clinic_referrals" WHERE "partner_code" = $1 FOR UPDATE`,
					[existing.referralCode],
				);
				if (partnerLockRes.rows[0]) {
					await client.query(
						`UPDATE "b2b_clinic_referrals"
						SET "total_accrued_kopecks" = "total_accrued_kopecks" + $2::bigint,
							"referred_tenants_count" = "referred_tenants_count" + 1
						WHERE "partner_code" = $1`,
						[existing.referralCode, rewardBig.toString()],
					);
				}
			}

			return mapOrderRow(updatedRow);
		});
	}

	async reviewTradeInCredit(
		orderId: string,
		decision: TradeInReviewDecision,
	): Promise<ReviewTradeInCreditResult> {
		if (!UUID_RE.test(orderId)) {
			throw new ControlPlaneBillingError(404, "ORDER_NOT_FOUND", "Заказ не найден.");
		}
		return this.withTransaction(async (client) => {
			// Consistent lock order with confirmOrderPaidAndIssueLicense: order row first, then trade_in_credits.
			const orderRes = await client.query(
				`SELECT * FROM "website_checkout_orders" WHERE "id" = $1 FOR UPDATE`,
				[orderId],
			);
			const orderRow = orderRes.rows[0];
			if (!orderRow) {
				throw new ControlPlaneBillingError(404, "ORDER_NOT_FOUND", "Заказ не найден.");
			}
			const existingOrder = mapOrderRow(orderRow);
			if (existingOrder.status !== "pending_payment") {
				throw new ControlPlaneBillingError(
					409,
					"ORDER_INVALID_STATE",
					"Нельзя пересмотреть Trade-In скидку для уже завершённого заказа.",
				);
			}

			const tradeInRes = await client.query(
				`SELECT * FROM "trade_in_credits" WHERE "order_id" = $1 ORDER BY "created_at" DESC LIMIT 1 FOR UPDATE`,
				[orderId],
			);
			const tradeInRow = tradeInRes.rows[0];
			if (!tradeInRow) {
				throw new ControlPlaneBillingError(
					404,
					"TRADE_IN_NOT_FOUND",
					"Заявка на скидку Trade-In для этого заказа не найдена.",
				);
			}
			const existingTradeIn = mapTradeInRow(tradeInRow);
			if (existingTradeIn.status !== "applied") {
				throw new ControlPlaneBillingError(
					409,
					"TRADE_IN_ALREADY_REVIEWED",
					"Заявка Trade-In уже прошла проверку и не может быть изменена повторно.",
				);
			}

			let partnerCommissionBps = 0;
			if (existingOrder.referralCode) {
				const partnerRes = await client.query(
					`SELECT "commission_bps" FROM "b2b_clinic_referrals" WHERE "partner_code" = $1`,
					[existingOrder.referralCode],
				);
				const partnerRow = partnerRes.rows[0];
				if (partnerRow) {
					partnerCommissionBps = readRowInt(partnerRow, "commission_bps");
				}
			}

			const grossBig = readRowBigInt(orderRow, "gross_amount_kopecks");
			const discountBig = decision === "verify" ? (grossBig * 2000n) / 10_000n : 0n;
			const netBig = grossBig > discountBig ? grossBig - discountBig : 0n;
			const rewardBig =
				partnerCommissionBps > 0 ? (netBig * BigInt(partnerCommissionBps)) / 10_000n : 0n;
			const nextStatus: TradeInCreditRecord["status"] =
				decision === "verify" ? "verified" : "rejected";

			const updatedTradeInRes = await client.query(
				`UPDATE "trade_in_credits"
				SET "status" = $2, "discount_kopecks" = $3::bigint
				WHERE "id" = $1 RETURNING *`,
				[existingTradeIn.id, nextStatus, discountBig.toString()],
			);
			const updatedTradeInRow = updatedTradeInRes.rows[0];
			if (!updatedTradeInRow) {
				throw new Error("Failed to update trade_in_credits review status");
			}

			const updatedOrderRes = await client.query(
				`UPDATE "website_checkout_orders"
				SET "trade_in_discount_kopecks" = $2::bigint,
					"net_amount_kopecks" = $3::bigint,
					"partner_reward_kopecks" = $4::bigint
				WHERE "id" = $1 RETURNING *`,
				[orderId, discountBig.toString(), netBig.toString(), rewardBig.toString()],
			);
			const updatedOrderRow = updatedOrderRes.rows[0];
			if (!updatedOrderRow) {
				throw new Error("Failed to recalculate website_checkout_orders for Trade-In review");
			}

			return {
				order: mapOrderRow(updatedOrderRow),
				tradeIn: mapTradeInRow(updatedTradeInRow),
			};
		});
	}

	async requestPartnerPayout(
		partnerCode: string,
		input: PartnerPayoutInput,
		context?: { readonly idempotencyKey?: string | undefined },
	): Promise<PartnerPayoutRecord> {
		const normalizedCode = partnerCode.toUpperCase();
		const idempotencyKey = validateOptionalUuid(context?.idempotencyKey, "idempotencyKey");
		const requestedBig = BigInt(input.amountKopecks);

		return this.withTransaction(async (client) => {
			if (idempotencyKey) {
				await client.query(
					`SELECT pg_advisory_xact_lock(hashtext('cp_payout_idem:' || $1))`,
					[idempotencyKey],
				);
				const existingRes = await client.query(
					`SELECT * FROM "partner_payouts" WHERE "idempotency_key" = $1`,
					[idempotencyKey],
				);
				if (existingRes.rows[0]) {
					const existingPayout = mapPayoutRow(existingRes.rows[0]);
					if (
						!isPayoutPayloadMatch({
							existing: existingPayout,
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
					return existingPayout;
				}
			}

			const partnerRes = await client.query(
				`SELECT "partner_code", "total_accrued_kopecks", "total_paid_kopecks"
				FROM "b2b_clinic_referrals" WHERE "partner_code" = $1 FOR UPDATE`,
				[normalizedCode],
			);
			const partnerRow = partnerRes.rows[0];
			if (!partnerRow) {
				throw new ControlPlaneBillingError(404, "PARTNER_NOT_FOUND", "Партнёр не найден.");
			}

			const availableBig =
				readRowBigInt(partnerRow, "total_accrued_kopecks") -
				readRowBigInt(partnerRow, "total_paid_kopecks");
			if (requestedBig > availableBig) {
				throw new ControlPlaneBillingError(
					409,
					"INSUFFICIENT_PARTNER_BALANCE",
					"Недостаточно начисленных средств для выплаты.",
				);
			}

			await client.query(
				`UPDATE "b2b_clinic_referrals"
				SET "total_paid_kopecks" = "total_paid_kopecks" + $2::bigint
				WHERE "partner_code" = $1`,
				[normalizedCode, requestedBig.toString()],
			);

			const payoutRes = await client.query(
				`INSERT INTO "partner_payouts" (
					"partner_code", "amount_kopecks", "bank_bik", "account_masked", "status", "idempotency_key"
				) VALUES ($1, $2::bigint, $3, $4, 'requested', $5) RETURNING *`,
				[normalizedCode, requestedBig.toString(), input.bankBik, `****${input.accountLast4}`, idempotencyKey],
			);
			const payoutRow = payoutRes.rows[0];
			if (!payoutRow) throw new Error("Failed to insert partner_payouts row");
			return mapPayoutRow(payoutRow);
		});
	}

	async getPartnerDashboard(partnerCode: string): Promise<PartnerDashboardResult> {
		const normalizedCode = partnerCode.toUpperCase();
		const partnerRes = await this.pool.query(
			`SELECT * FROM "b2b_clinic_referrals" WHERE "partner_code" = $1`,
			[normalizedCode],
		);
		const partnerRow = partnerRes.rows[0];
		if (!partnerRow) {
			throw new ControlPlaneBillingError(404, "PARTNER_NOT_FOUND", "Партнёр не найден.");
		}
		const availableBig =
			readRowBigInt(partnerRow, "total_accrued_kopecks") -
			readRowBigInt(partnerRow, "total_paid_kopecks");
		const payoutsRes = await this.pool.query(
			`SELECT * FROM "partner_payouts" WHERE "partner_code" = $1 ORDER BY "created_at" DESC LIMIT 200`,
			[normalizedCode],
		);
		return {
			partner: mapPartnerRow(partnerRow),
			availableBalanceKopecks: bigintToSafeKopecksNumber(availableBig, "availableBalanceKopecks"),
			payouts: payoutsRes.rows.map((row) => mapPayoutRow(row)),
		};
	}

	reserveTenantSlug(input: ReserveTenantSlugInput): Promise<ReserveTenantSlugResult> {
		return this.withTransaction((client) => reserveTenantSlugInTx(client, input));
	}

	upsertFleetNodeHeartbeat(input: FleetNodeHeartbeatInput): Promise<FleetNodeRecord> {
		return upsertFleetNodeHeartbeatPg(this.pool, input);
	}

	publishReleaseArtifact(input: PublishReleaseArtifactInput): Promise<ReleaseArtifactWithRollout> {
		return this.withTransaction((client) => publishReleaseArtifactInTx(client, input));
	}

	listReleaseArtifacts(
		filter?: ListReleaseArtifactsFilter,
	): Promise<readonly ReleaseArtifactWithRollout[]> {
		return listReleaseArtifactsPg(this.pool, filter);
	}

	getReleaseArtifactById(releaseId: string): Promise<ReleaseArtifactWithRollout | null> {
		return getReleaseArtifactByIdPg(this.pool, releaseId);
	}

	setReleaseKillSwitch(
		releaseId: string,
		input: SetReleaseKillSwitchInput,
	): Promise<ReleaseArtifactWithRollout> {
		return this.withTransaction((client) => setReleaseKillSwitchInTx(client, releaseId, input));
	}

	upsertTenantReleasePin(input: UpsertTenantReleasePinInput): Promise<TenantReleasePinRecord> {
		return this.withTransaction((client) => upsertTenantReleasePinInTx(client, input));
	}

	getTenantReleasePin(
		tenantId: string,
		platform: ReleasePlatform,
	): Promise<TenantReleasePinRecord | null> {
		return getTenantReleasePinPg(this.pool, tenantId, platform);
	}

	upsertFleetNodeReleaseHeartbeat(
		input: FleetNodeReleaseHeartbeatInput,
		nowIso?: string,
	): Promise<FleetNodeReleaseHeartbeatRecord> {
		return upsertFleetNodeReleaseHeartbeatPg(this.pool, input, nowIso);
	}

	getFleetCanaryRollbackStats(params: CanaryRollbackStatsQuery): Promise<FleetCanaryRollbackStats> {
		return getFleetCanaryRollbackStatsPg(this.pool, params);
	}

	async ensureBaselineSchema(): Promise<void> {
		await applyControlPlaneBaselineDdl(this.pool);
	}

	async close(): Promise<void> {
		if (this.ownsPool) {
			await this.pool.end();
		}
	}
}
