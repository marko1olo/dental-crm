import {
	computePayloadHash,
	generateSbpDynamicQrSchema,
	isDemoOrganizationId,
	SbpNotConfiguredError,
	type SbpBankProvider,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { getApiContainerForRequest } from "../../../di/createApiContainer.js";
import type { SystemClock } from "../../../di/types.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import {
	idempotencyKeys,
	organizations,
	patientInvoices,
	patients,
	sberbankTransactions,
} from "../../../db/schema.js";
import { safeLogError } from "../../../observability/logger.js";
import { isLockStale } from "../../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { isDemoShowcaseMode } from "../../../security/bypass.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { resolveOperationalVaultSecret } from "../../../services/settings/clinicSecretVaultService.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import { reconcileInvoiceBalanceInDb } from "../../billingRoutes/invoiceBalanceReconciler.js";
import { acquireSberTxAdvisoryLock } from "../../sberbankRoutes/sberbankUtils.js";
import {
	generateSbpDynamicQrAsyncService,
	verifySbpPayloadService,
} from "../sbpPaymentService.js";
import { verifyPayloadBodySchema } from "../types.js";

const NON_PAYABLE_INVOICE_STATUSES = new Set([
	"paid",
	"paid_warranty",
	"refunded",
	"voided",
	"cancelled",
	"canceled",
]);

/**
 * 1. POST /api/sbp/generate-qr
 * Генерация полезной нагрузки НСПК СБП (B2C Dynamic QR) с вычислением CRC16
 * и получением векторного SVG-изображения для отображения на кассе/в счёте.
 */
export interface SbpQrRouteDeps {
	readonly allowUnconfiguredFallback?: boolean | undefined;
	readonly clock?: SystemClock | undefined;
}

export class SbpSecretDecryptError extends Error {
	readonly code = "SBP_SECRET_DECRYPT_FAILED";
	readonly statusCode = 500;
	readonly retryable = false;

	constructor(message: string) {
		super(message);
		this.name = "SbpSecretDecryptError";
	}
}

async function releaseInFlightQrKey(orgId: string, storageKey: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.delete(idempotencyKeys)
			.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, storageKey)));
	});
}

export async function handleGenerateQr(
	request: FastifyRequest,
	reply: FastifyReply,
	deps?: SbpQrRouteDeps,
): Promise<void> {
	const container = getApiContainerForRequest(request);
	const orgId = await requireResolvedOrganizationId(
		request,
		reply,
		"generate SBP dynamic QR",
	);
	if (reply.sent) return;
	if (!orgId) return;

	const idempotencyKey = extractIdempotencyKey(request);
	if (!idempotencyKey) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message:
				"Для генерации динамического QR-кода СБП обязателен заголовок Idempotency-Key (UUIDv7).",
		});
	}
	const baseKey = idempotencyKey.includes("#")
		? idempotencyKey.split("#")[0]
		: idempotencyKey;
	if (!isValidUuid(baseKey || "")) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				"Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
		});
	}

	const parsed = generateSbpDynamicQrSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "SbpQrValidationError",
			message: "Некорректные параметры генерации QR-кода СБП.",
			details: parsed.error.format(),
		});
	}

	const rawInvoiceId = parsed.data.invoiceId?.trim() || null;
	if (rawInvoiceId && !isValidUuid(rawInvoiceId)) {
		return reply.code(400).send({
			error: "SbpQrValidationError",
			message: "Некорректный формат UUID счёта (invoiceId).",
		});
	}

	const rawPatientId = parsed.data.patientId?.trim() || null;
	if (rawPatientId && !isValidUuid(rawPatientId)) {
		return reply.code(400).send({
			error: "SbpQrValidationError",
			message: "Некорректный формат UUID пациента (patientId).",
		});
	}

	// sberbank_transactions.patient_id is NOT NULL: refusing orphan QR generation
	// guarantees every emitted QR can be matched when the bank webhook arrives.
	if (!rawInvoiceId && !rawPatientId) {
		return reply.code(400).send({
			error: "MissingPatientOrInvoice",
			message: "Для генерации QR-кода СБП укажите patientId или invoiceId.",
		});
	}

	const storageKey = `sbp_qr:${idempotencyKey}`;
	const payloadHash = computePayloadHash({
		method: "POST",
		path: "/api/sbp/generate-qr",
		body: parsed.data,
	});
	const now = new Date();

	let preflight:
		| {
				readonly status: "replay";
				readonly statusCode: number;
				readonly body: Record<string, unknown>;
		  }
		| {
				readonly status: "error";
				readonly statusCode: 404 | 409;
				readonly error: string;
				readonly message: string;
		  }
		| {
				readonly status: "ok";
				readonly validInvoiceId: string | null;
				readonly resolvedPatientId: string;
				readonly resolvedVisitId: string | null;
				readonly providerConfig: {
					readonly provider: SbpBankProvider | undefined;
					readonly qrcEndpoint: string | undefined;
					readonly apiToken: string | undefined;
					readonly merchantId: string | undefined;
					readonly terminalKey: string | undefined;
					readonly secretPassword: string | undefined;
					readonly accountId: string | undefined;
					readonly bankCode: string | undefined;
					readonly accountCode: string | undefined;
					readonly hasClinicMerchantConfig: boolean;
				};
		  };
	try {
		preflight = await withTenantWriteCtx(orgId, async (tx) => {
			// Serialize idempotency check + in_flight claim so concurrent identical requests never hit bank twice.
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':sbp_qr_idem:' || ${storageKey}))`,
			);
			const [existingIdem] = await tx
				.select()
				.from(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, storageKey)))
				.for("update")
				.limit(1);

			if (existingIdem) {
				if (existingIdem.status === "completed" && existingIdem.responseBody) {
					if (existingIdem.payloadHash && existingIdem.payloadHash !== payloadHash) {
						return {
							status: "error" as const,
							statusCode: 409 as const,
							error: "IdempotencyPayloadMismatch",
							message: "Ключ идемпотентности уже использован с другими параметрами QR-кода СБП.",
						};
					}
					return {
						status: "replay" as const,
						statusCode: existingIdem.responseCode || 201,
						body: existingIdem.responseBody,
					};
				}
				if (existingIdem.status === "in_flight" && !isLockStale(existingIdem.lockedAt)) {
					return {
						status: "error" as const,
						statusCode: 409 as const,
						error: "IdempotencyInProgress",
						message: "Генерация QR-кода СБП по этому ключу уже выполняется.",
					};
				}
			}

			let resolvedPatientId: string | null = rawPatientId;
			let resolvedVisitId: string | null = null;
			if (rawInvoiceId) {
				const [invoice] = await tx
					.select({
						patientId: patientInvoices.patientId,
						visitId: patientInvoices.visitId,
						status: patientInvoices.status,
						totalPriceKopecks: patientInvoices.totalPriceKopecks,
					})
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, rawInvoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.limit(1);
				if (!invoice) {
					return {
						status: "error" as const,
						statusCode: 404 as const,
						error: "InvoiceNotFound",
						message: "Счёт не найден в этой клинике.",
					};
				}
				if (rawPatientId && rawPatientId !== invoice.patientId) {
					return {
						status: "error" as const,
						statusCode: 409 as const,
						error: "PatientInvoiceMismatch",
						message: "Указанный пациент не совпадает с пациентом счёта.",
					};
				}
				if (NON_PAYABLE_INVOICE_STATUSES.has((invoice.status ?? "").trim().toLowerCase())) {
					return {
						status: "error" as const,
						statusCode: 409 as const,
						error: "InvoiceNotPayable",
						message: `Счёт находится в статусе '${invoice.status}' — выпуск QR-кода оплаты невозможен.`,
					};
				}
				// Prevent issuing SBP QR exceeding remaining unpaid balance on invoice.
				const invReconciled = await reconcileInvoiceBalanceInDb(tx, orgId, rawInvoiceId);
				if (invReconciled.remainingKopecks <= 0) {
					return {
						status: "error" as const,
						statusCode: 409 as const,
						error: "InvoiceAlreadyPaid",
						message: "Счёт уже оплачен полностью — выпуск QR-кода не требуется.",
					};
				}
				if (parsed.data.amountKopecks > invReconciled.remainingKopecks) {
					return {
						status: "error" as const,
						statusCode: 409 as const,
						error: "InvoiceOverpayment",
						message: `Сумма QR-кода превышает остаток к оплате по счёту (${invReconciled.remainingKopecks} коп.).`,
					};
				}
				resolvedPatientId = invoice.patientId;
				resolvedVisitId = invoice.visitId ?? null;
			}

			if (!resolvedPatientId) {
				return {
					status: "error" as const,
					statusCode: 404 as const,
					error: "PatientNotFound",
					message: "Пациент не найден в этой клинике.",
				};
			}

			const [patientRow] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.id, resolvedPatientId), eq(patients.organizationId, orgId)))
				.limit(1);
			if (!patientRow) {
				return {
					status: "error" as const,
					statusCode: 404 as const,
					error: "PatientNotFound",
					message: "Пациент не найден в этой клинике.",
				};
			}

			const [orgRow] = await tx
				.select({ sbpWebhookSecret: organizations.sbpWebhookSecret })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);

			const readOptionalSbpSecret = async (secretKey: string) => {
				try {
					return await resolveOperationalVaultSecret(orgId, secretKey, { tx });
				} catch (err: unknown) {
					request.log.error(
						{ err: safeLogError(err), organizationId: orgId, secretKey },
						"Failed to decrypt SBP vault secret; refusing legacy fallback",
					);
					throw new SbpSecretDecryptError(
						"Не удалось расшифровать ключ СБП из хранилища клиники. Сохраните его заново в настройках.",
					);
				}
			};
			// Sequential awaits keep vault secret lookups serialized on the single PG18 transaction connection (pg v9 safe).
			const providerSec = await readOptionalSbpSecret("acquiring.sbp.provider");
			const endpointSec = await readOptionalSbpSecret("acquiring.sbp.qrc_endpoint");
			const tokenSec = await readOptionalSbpSecret("acquiring.sbp.api_token");
			const merchantSec = await readOptionalSbpSecret("acquiring.sbp.merchant_id");
			const tbankKeySec = await readOptionalSbpSecret("acquiring.tbank.terminal_key");
			const tbankPassSec = await readOptionalSbpSecret("acquiring.tbank.password");
			const tochkaTokenSec = await readOptionalSbpSecret("acquiring.tochka.bearer_token");
			const tochkaBankCodeSec = await readOptionalSbpSecret("acquiring.tochka.bank_code");
			const tochkaAccountCodeSec = await readOptionalSbpSecret("acquiring.tochka.account_code");

			const rawProvider = providerSec?.plaintext?.trim().toLowerCase();
			const resolvedProvider: SbpBankProvider | undefined =
				rawProvider === "tbank" || rawProvider === "tochka" || rawProvider === "sber"
					? rawProvider
					: undefined;

			// Atomic claim: insert new in_flight OR take over strictly stale in_flight (never overwrite active in_flight).
			const [claimedRow] = await tx
				.insert(idempotencyKeys)
				.values({
					clinicId: orgId,
					key: storageKey,
					status: "in_flight",
					payloadHash,
					responseCode: 102,
					lockedAt: now,
				})
				.onConflictDoNothing({
					target: [idempotencyKeys.clinicId, idempotencyKeys.key],
				})
				.returning({ key: idempotencyKeys.key });

			if (!claimedRow) {
				if (!existingIdem || (existingIdem.status === "in_flight" && !isLockStale(existingIdem.lockedAt))) {
					return {
						status: "error" as const,
						statusCode: 409 as const,
						error: "IdempotencyInProgress",
						message: "Генерация QR-кода СБП по этому ключу уже выполняется.",
					};
				}
				await tx
					.update(idempotencyKeys)
					.set({
						status: "in_flight",
						payloadHash,
						responseCode: 102,
						lockedAt: now,
					})
					.where(
						and(
							eq(idempotencyKeys.clinicId, orgId),
							eq(idempotencyKeys.key, storageKey),
						),
					);
			}

			return {
				status: "ok" as const,
				validInvoiceId: rawInvoiceId,
				resolvedPatientId,
				resolvedVisitId,
				providerConfig: {
					provider: resolvedProvider,
					qrcEndpoint: endpointSec?.plaintext?.trim(),
					apiToken:
						(resolvedProvider === "tochka" ? tochkaTokenSec?.plaintext?.trim() : undefined) ||
						tokenSec?.plaintext?.trim(),
					merchantId: merchantSec?.plaintext?.trim(),
					terminalKey: tbankKeySec?.plaintext?.trim(),
					secretPassword: tbankPassSec?.plaintext?.trim(),
					accountId: undefined,
					bankCode: tochkaBankCodeSec?.plaintext?.trim(),
					accountCode: tochkaAccountCodeSec?.plaintext?.trim(),
					hasClinicMerchantConfig: Boolean(
						endpointSec?.plaintext?.trim() ||
							merchantSec?.plaintext?.trim() ||
							orgRow?.sbpWebhookSecret?.trim(),
					),
				},
			};
		});
	} catch (err: unknown) {
		if (err instanceof SbpSecretDecryptError) {
			return reply.code(err.statusCode).send({
				error: err.code,
				message: err.message,
			});
		}
		throw err;
	}

	if (preflight.status === "replay") {
		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);
		return reply.code(preflight.statusCode).send(preflight.body);
	}
	if (preflight.status === "error") {
		return reply.code(preflight.statusCode).send({
			error: preflight.error,
			message: preflight.message,
		});
	}

	let result;
	try {
		const isDemoOrg = isDemoOrganizationId(orgId);
		const demoBlockedForRealOrg = isDemoShowcaseMode() && !isDemoOrg;
		result = await generateSbpDynamicQrAsyncService(parsed.data, {
			...preflight.providerConfig,
			organizationId: orgId,
			idempotencyKey,
			allowUnconfiguredFallback:
				deps?.allowUnconfiguredFallback !== undefined
					? deps.allowUnconfiguredFallback
					: demoBlockedForRealOrg
						? false
						: container?.policies.allowUnconfiguredSbpQrFallback,
			clock: deps?.clock ?? container?.clock,
		});
	} catch (err: unknown) {
		await releaseInFlightQrKey(orgId, storageKey);
		if (err instanceof SbpNotConfiguredError) {
			return reply.code(501).send({
				error: "SbpNotConfiguredError",
				message: err.message,
			});
		}
		request.log.warn({ err: safeLogError(err) }, "[sbpQrRouteHandlers] SBP QR gateway failed");
		return reply.code(502).send({
			error: "SbpGatewayError",
			message: err instanceof Error ? err.message : "Ошибка банковского шлюза СБП.",
		});
	}

	await withTenantWriteCtx(orgId, async (tx) => {
		await acquireSberTxAdvisoryLock(tx, orgId, result.operationId);
		await tx
			.insert(sberbankTransactions)
			.values({
				organizationId: orgId,
				patientId: preflight.resolvedPatientId,
				visitId: preflight.resolvedVisitId,
				documentId: preflight.validInvoiceId,
				invoiceId: preflight.validInvoiceId,
				orderId: result.operationId,
				amountKopecks: BigInt(parsed.data.amountKopecks),
				status: "pending",
			})
			.onConflictDoNothing({
				target: [
					sberbankTransactions.organizationId,
					sberbankTransactions.orderId,
				],
			});

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: orgId,
				key: storageKey,
				status: "completed",
				payloadHash,
				responseCode: 201,
				responseBody: { ...result },
				lockedAt: new Date(),
			})
			.onConflictDoUpdate({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
				set: {
					status: "completed",
					payloadHash,
					responseCode: 201,
					responseBody: { ...result },
					lockedAt: new Date(),
				},
			});
	});

	reply.header("Idempotency-Key", idempotencyKey);
	reply.header("X-Idempotency-Key", idempotencyKey);

	return reply.code(201).send(result);
}

/**
 * 2. POST /api/billing/sbp/verify-payload
 * Валидация ссылки/штрихкода СБП и сверка CRC16-CCITT контрольной суммы
 */
export async function handleVerifyPayload(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const parsed = verifyPayloadBodySchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Требуется валидный URL СБП.",
		});
	}

	const response = verifySbpPayloadService(parsed.data.payloadUrl);
	return reply.send(response);
}
