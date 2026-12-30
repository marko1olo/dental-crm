import { isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { patientInvoices } from "../../../db/schema.js";
import { isCircuitBreakerOpenError } from "../../../lib/outboundCircuitBreaker.js";
import {
	AcquiringConfigError,
	AcquiringGatewayError,
	loadSberbankEcomAdapterForOrganization,
	SberbankEcomConfigError,
} from "../../../services/acquiring/index.js";
import { extractPortalPatient } from "../portalAuthStore.js";
import {
	isPortalSbpTxConfirmedStatus,
	readHeaderString,
} from "../portalPaymentsHelpers.js";
import { confirmSbpBodySchema } from "../types.js";
import { settleConfirmedSbpPaymentTx } from "./confirmSbpSettlement.js";
import { findSberbankTxByOrderOrIdInTx } from "./portalPaymentQueries.js";

function isTransientBankTimeoutError(err: unknown): boolean {
	if (isCircuitBreakerOpenError(err)) return true;
	if (!(err instanceof Error)) return false;
	if (err.name === "AbortError" || err.name === "TimeoutError") return true;
	const causeCode =
		err.cause && typeof err.cause === "object"
			? Reflect.get(err.cause, "code")
			: undefined;
	return (
		causeCode === "ETIMEDOUT" ||
		causeCode === "ECONNABORTED" ||
		causeCode === "ESOCKETTIMEDOUT"
	);
}

/**
 * 12. Confirm SBP Payment & Enqueue 54-FZ Fiscal Receipt (Protected)
 * Runs under definePublicRoute so PG connection is unheld during external Sberbank HTTP check.
 */
export async function handleConfirmSbp(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const auth = await extractPortalPatient(request);
	if (!auth) {
		reply.status(401);
		return { error: "Unauthorized" };
	}

	const idempotencyKey =
		readHeaderString(request.headers["idempotency-key"]) ??
		readHeaderString(request.headers["x-idempotency-key"]);
	if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message: "Для подтверждения оплаты СБП требуется валидный заголовок Idempotency-Key (UUID).",
		});
	}
	reply.header("Idempotency-Key", idempotencyKey);
	reply.header("X-Idempotency-Key", idempotencyKey);

	const parsedBody = confirmSbpBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры подтверждения оплаты СБП.",
			details: parsedBody.error.format(),
		});
	}

	const invoiceId = parsedBody.data.invoiceId?.trim() ?? "";
	const stageId = parsedBody.data.stageId?.trim() ?? "";
	const sbpTxId = parsedBody.data.sbpTransactionId?.trim() ?? "";

	if (!invoiceId) {
		return reply.code(400).send({ error: "ValidationError", message: "Параметр invoiceId обязателен для подтверждения оплаты." });
	}
	if (!sbpTxId) {
		return reply.code(400).send({ error: "ValidationError", message: "Идентификатор транзакции СБП (sbpTransactionId) обязателен." });
	}

	const explicitAmount = parsedBody.data.amountRub;

	// Pre-flight ownership verification in a short READ TX BEFORE querying external bank gateway
	const preflight = await withTenantReadCtx(auth.organizationId, async (tx) => {
		const [preInv] = await tx
			.select({ id: patientInvoices.id })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, invoiceId),
					eq(patientInvoices.organizationId, auth.organizationId),
					eq(patientInvoices.patientId, auth.patientId),
				),
			)
			.limit(1);
		if (!preInv) {
			return {
				ok: false as const,
				status: 404 as const,
				error: "InvoiceNotFound",
				message: "Счёт на оплату не найден в клинике или не принадлежит пациенту.",
			};
		}
		const preSberTx = await findSberbankTxByOrderOrIdInTx(tx, auth.organizationId, sbpTxId);
		// RT-6 / 404 anti-enumeration: return 404 (not 403) when SBP tx belongs to another patient
		if (preSberTx) {
			if (preSberTx.patientId !== auth.patientId) {
				return {
					ok: false as const,
					status: 404 as const,
					error: "SbpTransactionNotFound",
					message: "Транзакция СБП не найдена.",
				};
			}
			if (preSberTx.invoiceId !== preInv.id) {
				return {
					ok: false as const,
					status: 400 as const,
					error: "InvoiceMismatch",
					message: "Транзакция СБП не соответствует оплачиваемому счёту.",
				};
			}
		}
		return {
			ok: true as const,
			isDbBankConfirmed: isPortalSbpTxConfirmedStatus(preSberTx?.status),
		};
	});
	if (!preflight.ok) {
		return reply.code(preflight.status).send({ error: preflight.error, message: preflight.message });
	}

	// External bank gateway check runs BEFORE opening the write transaction (after ownership check)
	let externalBankConfirmed = false;
	let externalBankAmountKopecks: number | undefined;
	try {
		const sberAdapter = await loadSberbankEcomAdapterForOrganization(auth.organizationId);
		const bankStatus = await sberAdapter.checkPaymentStatus({
			organizationId: auth.organizationId,
			providerPaymentId: sbpTxId,
		});
		if (bankStatus.status === "succeeded") {
			externalBankConfirmed = true;
			if (bankStatus.paidKopecks > 0n) {
				externalBankAmountKopecks = toSafeKopecksNumber(bankStatus.paidKopecks);
			}
		}
	} catch (bankErr) {
		if (
			bankErr instanceof AcquiringGatewayError &&
			bankErr.code === "ACQUIRING_SECRET_DECRYPT_FAILED"
		) {
			request.log.error(
				{ err: bankErr, organizationId: auth.organizationId, sbpTxId },
				"Acquiring secret decryption failed during SBP payment confirmation",
			);
			return reply.code(500).send({
				error: "ACQUIRING_SECRET_DECRYPT_FAILED",
				message: "Не удалось расшифровать ключ эквайринга из хранилища клиники. Сохраните его заново в настройках.",
			});
		}
		if (
			!(bankErr instanceof AcquiringConfigError) &&
			!(bankErr instanceof SberbankEcomConfigError)
		) {
			request.log.warn(
				{ err: bankErr, sbpTxId, isDbBankConfirmed: preflight.isDbBankConfirmed },
				"Failed to query bank gateway for SBP transaction status",
			);
			if (!preflight.isDbBankConfirmed) {
				if (isTransientBankTimeoutError(bankErr)) {
					return reply.code(503).send({
						error: "PaymentGatewayUnavailable",
						message:
							"Не удалось связаться с банком — платёж не списан повторно. Подождите несколько секунд и нажмите «Повторить».",
					});
				}
				return reply.code(502).send({
					error: "PaymentGatewayError",
					message:
						"Банк временно не подтвердил статус операции — платёж не списан повторно. Нажмите «Повторить» через пару секунд.",
				});
			}
		}
	}

	return settleConfirmedSbpPaymentTx({
		reply,
		logger: request.log,
		auth,
		invoiceId,
		stageId,
		sbpTxId,
		explicitAmount,
		externalBankConfirmed,
		externalBankAmountKopecks,
		now: new Date(),
	});
}
