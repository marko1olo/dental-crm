/**
 * Zero-PHI Control Plane SaaS Billing Facade.
 * Backed by PostgreSQL 18 (`PgControlPlaneRepository`) in production (fail-closed
 * when `isProduction: true` and `CONTROL_PLANE_DATABASE_URL` is missing).
 * Explicit DI accepts `InMemoryControlPlaneRepository` for isolated unit tests.
 */

import {
	createControlPlanePool,
	resolveControlPlaneDatabaseUrl,
	type ControlPlanePgPool,
} from "../db/controlPlanePool.js";
import {
	PgControlPlaneRepository,
	type ConfirmOrderSigningKey,
	type ControlPlaneRepository,
	type CreateCheckoutOrderContext,
	type CreateCheckoutOrderResult,
	type PartnerDashboardResult,
	type ReserveTenantSlugResult,
	type ReviewTradeInCreditResult,
} from "../db/controlPlaneRepository.js";
import { InMemoryControlPlaneRepository } from "../db/inMemoryControlPlaneRepository.js";
import { DEFAULT_LICENSE_KEY_ID } from "./licenseTokenV2.js";
import {
	createControlPlaneLogger,
	loadControlPlaneLegalOperatorConfig,
	resolveControlPlanePaymentBaseUrl,
	type B2BPartnerRecord,
	type ControlPlaneLogger,
	type ControlPlaneTenantRecord,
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

export interface CreateControlPlaneRepositoryConfig {
	readonly repository?: ControlPlaneRepository | undefined;
	readonly pool?: ControlPlanePgPool | undefined;
	readonly connectionString?: string | undefined;
	readonly schemaName?: string | undefined;
	readonly isProduction?: boolean | undefined;
	readonly silentLogs?: boolean | undefined;
	readonly logger?: ControlPlaneLogger | undefined;
	readonly paymentBaseUrl?: string | undefined;
	readonly orderTokenHmacSecret?: string | undefined;
	readonly ipHashSalt?: string | undefined;
	readonly legalOperatorConfig?: LegalOperatorRequisites | undefined;
}

export function createControlPlaneRepository(
	config: CreateControlPlaneRepositoryConfig = {},
	env: NodeJS.ProcessEnv = process.env,
): ControlPlaneRepository {
	if (config.repository) {
		return config.repository;
	}
	const logger = config.logger ?? createControlPlaneLogger(Boolean(config.silentLogs));
	const legalOperatorConfig =
		config.legalOperatorConfig ?? loadControlPlaneLegalOperatorConfig(env);
	if (config.pool) {
		const paymentBaseUrl = resolveControlPlanePaymentBaseUrl(env, config.paymentBaseUrl);
		return new PgControlPlaneRepository({
			pool: config.pool,
			ownsPool: false,
			logger,
			paymentBaseUrl,
			orderTokenHmacSecret: config.orderTokenHmacSecret,
			ipHashSalt: config.ipHashSalt,
			legalOperatorConfig,
		});
	}

	const dbUrl = resolveControlPlaneDatabaseUrl(
		{
			connectionString: config.connectionString,
			isProduction: config.isProduction,
		},
		env,
	);
	const paymentBaseUrl = resolveControlPlanePaymentBaseUrl(env, config.paymentBaseUrl);
	if (dbUrl) {
		const pool = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: config.schemaName,
			isProduction: true,
			logger,
		});
		return new PgControlPlaneRepository({
			pool,
			ownsPool: true,
			logger,
			paymentBaseUrl,
			orderTokenHmacSecret: config.orderTokenHmacSecret,
			ipHashSalt: config.ipHashSalt,
			legalOperatorConfig,
		});
	}

	logger.warn(
		{},
		"CONTROL_PLANE_DATABASE_URL is not configured in non-production mode; using InMemoryControlPlaneRepository",
	);
	return new InMemoryControlPlaneRepository({
		paymentBaseUrl,
		orderTokenHmacSecret: config.orderTokenHmacSecret,
		ipHashSalt: config.ipHashSalt,
		legalOperatorConfig,
	});
}

export interface ControlPlaneSaasBillingServiceOptions extends CreateControlPlaneRepositoryConfig {
	readonly defaultLicenseKeyId?: string | undefined;
}

export class ControlPlaneSaasBillingService {
	readonly repository: ControlPlaneRepository;
	private readonly defaultLicenseKeyId: string;

	constructor(
		options: ControlPlaneSaasBillingServiceOptions = {},
		env: NodeJS.ProcessEnv = process.env,
	) {
		this.repository = createControlPlaneRepository(options, env);
		this.defaultLicenseKeyId = options.defaultLicenseKeyId ?? DEFAULT_LICENSE_KEY_ID;
	}

	registerPartner(
		input: PartnerRegisterInput,
	): Promise<B2BPartnerRecord & { readonly partnerAccessToken: string }> {
		return this.repository.registerPartner(input);
	}

	verifyOrderReadToken(orderId: string, token: string | undefined): Promise<boolean> {
		return this.repository.verifyOrderReadToken(orderId, token);
	}

	verifyPartnerReadToken(partnerCode: string, token: string | undefined): Promise<boolean> {
		return this.repository.verifyPartnerReadToken(partnerCode, token);
	}

	getOrderById(orderId: string): Promise<WebsiteCheckoutOrderRecord | null> {
		return this.repository.getOrderById(orderId);
	}

	getTenantById(tenantId: string): Promise<ControlPlaneTenantRecord | null> {
		return this.repository.getTenantById(tenantId);
	}

	getDpaByOrderId(orderId: string): Promise<LegalDpaAcceptanceRecord | null> {
		return this.repository.getDpaByOrderId(orderId);
	}

	getTradeInByOrderId(orderId: string): Promise<TradeInCreditRecord | null> {
		return this.repository.getTradeInByOrderId(orderId);
	}

	createCheckoutOrder(
		input: SaasCheckoutInput,
		serverClientIpOrContext?: string | CreateCheckoutOrderContext,
	): Promise<CreateCheckoutOrderResult> {
		const context: CreateCheckoutOrderContext | undefined =
			typeof serverClientIpOrContext === "string"
				? { clientIp: serverClientIpOrContext }
				: serverClientIpOrContext;
		return this.repository.createCheckoutOrder(input, context);
	}

	confirmOrderPaidAndIssueLicense(
		orderId: string,
		signingKeyOrPem: string | ConfirmOrderSigningKey,
	): Promise<WebsiteCheckoutOrderRecord> {
		const signingKey: ConfirmOrderSigningKey =
			typeof signingKeyOrPem === "string"
				? { privateKeyPem: signingKeyOrPem, kid: this.defaultLicenseKeyId }
				: {
						privateKeyPem: signingKeyOrPem.privateKeyPem,
						kid: signingKeyOrPem.kid ?? this.defaultLicenseKeyId,
					};
		return this.repository.confirmOrderPaidAndIssueLicense(orderId, signingKey);
	}

	reviewTradeInCredit(
		orderId: string,
		decision: TradeInReviewDecision,
	): Promise<ReviewTradeInCreditResult> {
		return this.repository.reviewTradeInCredit(orderId, decision);
	}

	requestPartnerPayout(
		partnerCode: string,
		input: PartnerPayoutInput,
		context?: { readonly idempotencyKey?: string | undefined },
	): Promise<PartnerPayoutRecord> {
		return this.repository.requestPartnerPayout(partnerCode, input, context);
	}

	getPartnerDashboard(partnerCode: string): Promise<PartnerDashboardResult> {
		return this.repository.getPartnerDashboard(partnerCode);
	}

	reserveTenantSlug(input: ReserveTenantSlugInput): Promise<ReserveTenantSlugResult> {
		return this.repository.reserveTenantSlug(input);
	}

	upsertFleetNodeHeartbeat(input: FleetNodeHeartbeatInput): Promise<FleetNodeRecord> {
		return this.repository.upsertFleetNodeHeartbeat(input);
	}

	ensureBaselineSchema(): Promise<void> {
		return this.repository.ensureBaselineSchema();
	}

	close(): Promise<void> {
		return this.repository.close();
	}
}
