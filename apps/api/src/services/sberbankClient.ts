import { z } from "zod";
import type { TenantDb } from "../db/client.js";
import { withTenantReadCtx } from "../db/rls.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import {
	AcquiringGatewayError,
	type AcquiringTaxSystem,
	type FiscalizationOwner,
	normalizeFiscalizationOwner,
	SberbankEcomAdapter,
	SberbankEcomConfigError,
} from "./acquiring/index.js";
import { and, eq, inArray, or } from "drizzle-orm";
import { clinicSettingsV2 } from "../db/schema/settingsV2.js";
import { resolveAcquiringFiscalTaxationInTx, mapFfd12ToAcquiringTaxSystem } from "../routes/sberbankRoutes/fiscalTaxation.js";
import { resolveOperationalVaultSecret } from "./settings/clinicSecretVaultService.js";

const logger = createApiLogger("sberbankClient");

const SBERBANK_TEST_URL = "https://3dsec.sberbank.ru/payment/rest";
const SBERBANK_PROD_URL = "https://securepayments.sberbank.ru/payment/rest";

const SberbankRegisterResponseSchema = z.object({
	orderId: z.string().optional(),
	formUrl: z.string().optional(),
	errorCode: z.coerce.string().optional(),
	errorMessage: z.string().optional(),
});

export type SberbankRegisterResponse = z.infer<
	typeof SberbankRegisterResponseSchema
>;

const SberbankOrderStatusResponseSchema = z.object({
	errorCode: z.coerce.string().optional(),
	errorMessage: z.string().optional(),
	orderNumber: z.string().optional(),
	orderStatus: z.coerce.number().optional(),
	actionCode: z.coerce.number().optional(),
	actionCodeDescription: z.string().optional(),
	amount: z.coerce.number().optional(),
	currency: z.string().optional(),
	date: z.coerce.number().optional(),
	ip: z.string().optional(),
	attributes: z
		.array(
			z.object({
				name: z.string(),
				value: z.string(),
			}),
		)
		.optional(),
});

export type SberbankOrderStatusResponse = z.infer<
	typeof SberbankOrderStatusResponseSchema
>;

const SberbankOperationResponseSchema = z.object({
	errorCode: z.coerce.string().optional(),
	errorMessage: z.string().optional(),
});

export type SberbankOperationResponse = z.infer<
	typeof SberbankOperationResponseSchema
>;

export interface SberbankClientConfig {
	readonly userName?: string | undefined;
	readonly password?: string | undefined;
	readonly token?: string | undefined;
	readonly isTestMode?: boolean | undefined;
	readonly baseUrl?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly taxSystem?: AcquiringTaxSystem | undefined;
	readonly fiscalizationOwner?: FiscalizationOwner | undefined;
}

export class SberbankNotConfiguredError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SberbankNotConfiguredError";
	}
}

export class SberbankSecretDecryptError extends Error {
	readonly code = "SBERBANK_SECRET_DECRYPT_FAILED";
	readonly statusCode = 500;
	readonly retryable = false;

	constructor(message: string) {
		super(message);
		this.name = "SberbankSecretDecryptError";
	}
}

/**
 * @deprecated Legacy compatibility wrapper over canonical `SberbankEcomAdapter`.
 * Use `loadSberbankEcomAdapterForOrganization` / `SberbankEcomAdapter` for new code.
 */
export class SberbankClient {
	private readonly adapter: SberbankEcomAdapter;
	private readonly organizationId: string | undefined;
	private readonly taxSystem: AcquiringTaxSystem | undefined;
	private readonly fiscalizationOwner: FiscalizationOwner | undefined;

	constructor(config?: SberbankClientConfig) {
		this.organizationId = config?.organizationId;
		this.taxSystem = config?.taxSystem;
		this.fiscalizationOwner = config?.fiscalizationOwner;
		const isTestMode =
			config?.isTestMode !== undefined
				? config.isTestMode
				: process.env.SBERBANK_IS_TEST_MODE === "true";
		const baseUrl =
			config?.baseUrl?.trim() ||
			(isTestMode ? SBERBANK_TEST_URL : SBERBANK_PROD_URL);

		const user = config?.userName?.trim() || process.env.SBERBANK_TERMINAL_USER?.trim();
		const pass = config?.password?.trim() || process.env.SBERBANK_TERMINAL_PASSWORD?.trim();
		const token = config?.token?.trim() || process.env.SBERBANK_TERMINAL_TOKEN?.trim();

		if (!user && !token) {
			throw new SberbankNotConfiguredError(
				"Не настроены параметры доступа к эквайрингу Сбербанка: задайте логин терминала или токен.",
			);
		}

		try {
			this.adapter = new SberbankEcomAdapter({
				...(token ? { token } : {}),
				...(user ? { userName: user } : {}),
				...(pass ? { password: pass } : {}),
				webhookSecret: "",
				gatewayMode: "legacy_rbs",
				isTestMode,
				baseUrl,
				circuitKey: this.organizationId
					? `acquiring:${this.organizationId}:sberbank`
					: "sberbank",
				transport: { timeoutMs: 15_000 },
			});
		} catch (err) {
			if (err instanceof SberbankEcomConfigError) {
				throw new SberbankNotConfiguredError(err.message);
			}
			throw err;
		}
	}

	/**
	 * Resolves Sberbank acquiring credentials from per-tenant `ClinicSecretVaultService`
	 * (`acquiring.sberbank.*`) with compatible fallback to `process.env.SBERBANK_TERMINAL_*`.
	 */
	public static async forOrganization(
		organizationId: string,
		options?: {
			tx?: TenantDb | undefined;
			clinicId?: string | null | undefined;
			workstationId?: string | null | undefined;
			userId?: string | null | undefined;
		},
	): Promise<SberbankClient> {
		const clinicId = options?.clinicId?.trim() || null;
		const workstationId = options?.workstationId?.trim() || null;
		const userId = options?.userId?.trim() || null;
		const resolveInTx = async (tx: TenantDb) => {
			const safeGet = async (key: string) => {
				try {
					const found = await resolveOperationalVaultSecret(organizationId, key, { tx });
					return found?.plaintext?.trim() || undefined;
				} catch (err: unknown) {
					logger.error(
						{ err: safeLogError(err), organizationId, secretKey: key },
						"Failed to decrypt Sberbank secret from ClinicSecretVaultService; refusing env fallback",
					);
					throw new SberbankSecretDecryptError(
						"Не удалось расшифровать ключ эквайринга Сбербанка из хранилища клиники. Сохраните его заново в настройках.",
					);
				}
			};
			// Sequential awaits keep queries serialized on the single PG18 transaction connection (pg v9 safe).
			const userName = await safeGet("acquiring.sberbank.user");
			const password = await safeGet("acquiring.sberbank.password");
			const token = await safeGet("acquiring.sberbank.token");
			const isTestModeRaw = await safeGet("acquiring.sberbank.is_test_mode");
			const baseUrl = await safeGet("acquiring.sberbank.base_url");
			const taxation = await resolveAcquiringFiscalTaxationInTx(
				tx,
				organizationId,
				clinicId,
			);
			const scopePredicates = [
				and(
					eq(clinicSettingsV2.scopeType, "org"),
					eq(clinicSettingsV2.scopeId, organizationId),
				),
				...(clinicId
					? [
							and(
								eq(clinicSettingsV2.scopeType, "branch"),
								eq(clinicSettingsV2.scopeId, clinicId),
							),
						]
					: []),
				...(workstationId
					? [
							and(
								eq(clinicSettingsV2.scopeType, "workstation"),
								eq(clinicSettingsV2.scopeId, workstationId),
							),
						]
					: []),
				...(userId
					? [
							and(
								eq(clinicSettingsV2.scopeType, "user"),
								eq(clinicSettingsV2.scopeId, userId),
							),
						]
					: []),
			];
			const ownerRows = await tx
				.select({
					scopeType: clinicSettingsV2.scopeType,
					scopeId: clinicSettingsV2.scopeId,
					valueJson: clinicSettingsV2.valueJson,
				})
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, organizationId),
						inArray(clinicSettingsV2.settingKey, ["finance.acquiring.fiscalization_owner"]),
						or(...scopePredicates),
					),
				);
			const expectedScopeIds: Readonly<
				Record<"org" | "branch" | "workstation" | "user", string | null>
			> = {
				org: organizationId,
				branch: clinicId,
				workstation: workstationId,
				user: userId,
			};
			let configuredOwner: string | undefined;
			for (const scope of ["org", "branch", "workstation", "user"] as const) {
				const targetScopeId = expectedScopeIds[scope];
				if (!targetScopeId) continue;
				for (const row of ownerRows) {
					if (
						row.scopeType === scope &&
						row.scopeId === targetScopeId &&
						typeof row.valueJson === "string" &&
						row.valueJson.trim().length > 0
					) {
						configuredOwner = row.valueJson.trim();
					}
				}
			}
			const fiscalizationOwner = normalizeFiscalizationOwner(configuredOwner);
			return {
				userName,
				password,
				token,
				baseUrl,
				organizationId,
				taxSystem: mapFfd12ToAcquiringTaxSystem(taxation.taxationSystem),
				fiscalizationOwner,
				isTestMode:
					isTestModeRaw !== undefined
						? isTestModeRaw.toLowerCase() === "true" || isTestModeRaw === "1"
						: undefined,
			};
		};

		const resolved = options?.tx
			? await resolveInTx(options.tx)
			: await withTenantReadCtx(organizationId, resolveInTx);

		return new SberbankClient(resolved);
	}

	async registerOrder(
		orderNumber: string,
		amount: number,
		returnUrl: string,
		taxOptions?: {
			readonly taxSystem?: AcquiringTaxSystem | undefined;
			readonly fiscalizationOwner?: FiscalizationOwner | undefined;
		},
	): Promise<SberbankRegisterResponse> {
		const taxSystem = taxOptions?.taxSystem ?? this.taxSystem;
		const fiscalizationOwner = taxOptions?.fiscalizationOwner ?? this.fiscalizationOwner;
		if (!taxSystem || !fiscalizationOwner) {
			throw new SberbankNotConfiguredError(
				"Для регистрации заказа Сбербанка требуется явно заданная система налогообложения и режим фискализации (используйте SberbankClient.forOrganization или передайте taxOptions).",
			);
		}
		const created = await this.adapter.createPaymentLink({
			organizationId: this.organizationId ?? "legacy-client",
			patientId: "legacy-client",
			idempotencyKeyUuidV7: orderNumber,
			orderNumber,
			amountKopecks: BigInt(Math.round(amount)),
			currencyCode: "RUB",
			fiscalizationOwner,
			taxSystem,
			description: `Оплата заказа ${orderNumber}`,
			returnUrl,
			receiptLines: [],
		});
		return SberbankRegisterResponseSchema.parse({
			orderId: created.providerPaymentId,
			formUrl: created.confirmationUrl,
			errorCode: "0",
		});
	}

	async getOrderStatusExtended(
		orderId: string,
	): Promise<SberbankOrderStatusResponse> {
		const st = await this.adapter.checkPaymentStatus({
			organizationId: "legacy-client",
			providerPaymentId: orderId,
		});
		const parsedStatus = Number.parseInt(st.rawStatus ?? "", 10);
		return SberbankOrderStatusResponseSchema.parse({
			errorCode: "0",
			orderStatus: Number.isFinite(parsedStatus) ? parsedStatus : undefined,
			amount: Number(st.paidKopecks),
		});
	}

	async reverseOrder(orderId: string): Promise<SberbankOperationResponse> {
		try {
			await this.adapter.reversePayment({
				organizationId: "legacy-client",
				providerPaymentId: orderId,
			});
			return SberbankOperationResponseSchema.parse({ errorCode: "0" });
		} catch (err) {
			if (err instanceof AcquiringGatewayError) {
				throw new Error(`Ошибка отмены заказа в Сбербанке: ${err.message}`);
			}
			throw err;
		}
	}

	async refundOrder(
		orderId: string,
		amount: number,
		taxOptions?: {
			readonly taxSystem?: AcquiringTaxSystem | undefined;
			readonly fiscalizationOwner?: FiscalizationOwner | undefined;
		},
	): Promise<SberbankOperationResponse> {
		const taxSystem = taxOptions?.taxSystem ?? this.taxSystem;
		const fiscalizationOwner = taxOptions?.fiscalizationOwner ?? this.fiscalizationOwner;
		if (!taxSystem || !fiscalizationOwner) {
			throw new SberbankNotConfiguredError(
				"Для возврата заказа Сбербанка требуется явно заданная система налогообложения и режим фискализации (используйте SberbankClient.forOrganization или передайте taxOptions).",
			);
		}
		try {
			await this.adapter.refundPayment({
				organizationId: this.organizationId ?? "legacy-client",
				providerPaymentId: orderId,
				idempotencyKeyUuidV7: `legacy-refund-${orderId}`,
				refundKopecks: BigInt(Math.round(amount)),
				currencyCode: "RUB",
				fiscalizationOwner,
				taxSystem,
				refundItems: [],
				reason: "Возврат через legacy SberbankClient",
			});
			return SberbankOperationResponseSchema.parse({ errorCode: "0" });
		} catch (err) {
			if (err instanceof AcquiringGatewayError) {
				throw new Error(`Ошибка возврата средств в Сбербанке: ${err.message}`);
			}
			throw err;
		}
	}
}

