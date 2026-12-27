import { generateSbpDynamicQrSchema, SbpNotConfiguredError } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { getApiContainerForRequest } from "../../../di/createApiContainer.js";
import type { SystemClock } from "../../../di/types.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { organizations, patientInvoices, sberbankTransactions } from "../../../db/schema.js";
import { safeLogError } from "../../../observability/logger.js";
import { resolveOperationalVaultSecret } from "../../../services/settings/clinicSecretVaultService.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import { acquireSberTxAdvisoryLock } from "../../sberbankRoutes/sberbankUtils.js";
import {
	generateSbpDynamicQrAsyncService,
	verifySbpPayloadService,
} from "../sbpPaymentService.js";
import { verifyPayloadBodySchema } from "../types.js";

/**
 * 1. POST /api/billing/sbp/generate-qr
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

	let preflight:
		| { readonly status: "invoice_not_found" }
		| {
				readonly status: "ok";
				readonly validInvoiceId: string | null;
				readonly resolvedPatientId: string | null;
				readonly resolvedVisitId: string | null;
				readonly providerConfig: {
					readonly qrcEndpoint: string | undefined;
					readonly apiToken: string | undefined;
					readonly merchantId: string | undefined;
					readonly hasClinicMerchantConfig: boolean;
				};
		  };
	try {
		preflight = await withTenantReadCtx(orgId, async (tx) => {
			const bodyPatientId =
				parsed.data.patientId && isValidUuid(parsed.data.patientId)
					? parsed.data.patientId
					: null;
			const validInvoiceId = rawInvoiceId;

			let resolvedPatientId = bodyPatientId;
			let resolvedVisitId: string | null = null;
			if (validInvoiceId) {
				const [invoice] = await tx
					.select({
						patientId: patientInvoices.patientId,
						visitId: patientInvoices.visitId,
					})
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, validInvoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.limit(1);
				if (!invoice) {
					return { status: "invoice_not_found" as const };
				}
				resolvedPatientId = resolvedPatientId ?? invoice.patientId;
				resolvedVisitId = invoice.visitId ?? null;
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
			const endpointSec = await readOptionalSbpSecret("acquiring.sbp.qrc_endpoint");
			const tokenSec = await readOptionalSbpSecret("acquiring.sbp.api_token");
			const merchantSec = await readOptionalSbpSecret("acquiring.sbp.merchant_id");

			return {
				status: "ok" as const,
				validInvoiceId,
				resolvedPatientId,
				resolvedVisitId,
				providerConfig: {
					qrcEndpoint: endpointSec?.plaintext?.trim(),
					apiToken: tokenSec?.plaintext?.trim(),
					merchantId: merchantSec?.plaintext?.trim(),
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

	if (preflight.status === "invoice_not_found") {
		return reply.code(404).send({
			error: "InvoiceNotFound",
			message: "Счёт не найден в этой клинике.",
		});
	}

	let result;
	try {
		result = await generateSbpDynamicQrAsyncService(parsed.data, {
			...preflight.providerConfig,
			allowUnconfiguredFallback:
				deps?.allowUnconfiguredFallback ??
				container?.policies.allowUnconfiguredSbpQrFallback,
			clock: deps?.clock ?? container?.clock,
		});
	} catch (err: unknown) {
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

	if (preflight.resolvedPatientId) {
		const patientIdToSave = preflight.resolvedPatientId;
		await withTenantWriteCtx(orgId, async (tx) => {
			await acquireSberTxAdvisoryLock(tx, orgId, result.operationId);
			await tx
				.insert(sberbankTransactions)
				.values({
					organizationId: orgId,
					patientId: patientIdToSave,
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
		});
	}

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
