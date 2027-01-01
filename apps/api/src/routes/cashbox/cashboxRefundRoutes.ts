/**
 * cashboxRefundRoutes.ts — Layer 2 Facade: Cashbox Refund & Fiscal Return Rails.
 *
 * Delegates transactional lookup, over-refund guards, ledger accounting & 54-FZ queueing
 * to modular engines inside ./refundModules/. Preserves 100% export contracts.
 */

import { kopecksToNumericString, rublesToKopecks } from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { CASHBOX_WRITE_PERMISSION } from "../../security/cashboxAccessGuard.js";
import { requireResolvedStaffOrAdminOrganizationId } from "../../security/tenantContext.js";
import { defineTenantMutation } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";
import { cashRefundBodySchema } from "./cashboxSchemas.js";
import { executeCashRefundTransaction } from "./refundModules/index.js";

/**
 * 1. POST /api/cash/refund & POST /api/cashbox/refund
 * Возврат денежных средств из кассы клиники (54-ФЗ возврат прихода / выдача наличных / возврат на депозит).
 */
export async function handleCashRefund(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
): Promise<void> {
	const orgId =
		externalCtx?.organizationId ??
		(await requireResolvedStaffOrAdminOrganizationId(
			request,
			reply,
			"cash refund payout",
		));
	if (reply.sent) return reply;
	if (!orgId) return reply;

	const parsed = cashRefundBodySchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректная сумма или параметры возврата.",
			details: parsed.error.issues,
		});
	}

	const {
		cashBoxId,
		amountRub,
		method,
		reasonText,
		operatorId,
		invoiceId,
		paymentId,
		patientId,
		refundedItemIds,
		cashierFullName,
		refundDate,
	} = parsed.data;
	const refundKop = rublesToKopecks(amountRub);

	const rawIdempHeader =
		request.headers["idempotency-key"] ??
		request.headers["x-idempotency-key"];
	const effectiveMutationId =
		typeof rawIdempHeader === "string" && rawIdempHeader.trim()
			? rawIdempHeader.trim()
			: typeof parsed.data.clientMutationId === "string" && parsed.data.clientMutationId.trim()
				? parsed.data.clientMutationId.trim()
				: typeof parsed.data.idempotencyKey === "string" && parsed.data.idempotencyKey.trim()
					? parsed.data.idempotencyKey.trim()
					: undefined;

	if (!effectiveMutationId) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message:
				"Для проведения возврата обязателен заголовок Idempotency-Key или поле clientMutationId.",
		});
	}

	if (!isValidUuid(effectiveMutationId)) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				"Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
		});
	}

	reply.header("Idempotency-Key", effectiveMutationId);
	reply.header("X-Idempotency-Key", effectiveMutationId);

	const result = await executeCashRefundTransaction(
		orgId,
		{
			cashBoxId,
			refundKop,
			amountRub,
			method,
			reasonText,
			operatorId,
			invoiceId,
			paymentId,
			patientId,
			refundedItemIds,
			cashierFullName,
			refundDate,
			effectiveMutationId,
		},
		externalCtx?.tx,
	);

	if (result.kind === "replay") {
		reply.header("idempotency-replayed", "true");
		reply.header("x-idempotency-replayed", "true");
		return reply.send({
			success: true,
			isReplay: true,
			message: "Мы уже оформили этот возврат ранее (повторный запрос).",
			operation: result.operation,
			cashBox: result.cashBox,
			invoiceId,
			paymentId,
			refundPaymentId: result.refundPaymentId,
			fiscalReceiptQueueId: result.queuedReceiptId,
			fiscalReceiptNumber: result.fiscalReceiptNumber,
		});
	}

	if (result.kind === "payment_not_found") {
		return reply.code(404).send({
			error: "PaymentNotFound",
			message: `Исходный платёж (${result.paymentId}) не найден.`,
		});
	}

	if (result.kind === "invalid_payment_status") {
		return reply.code(409).send({
			error: "InvalidPaymentStatusForRefund",
			message: `Невозможно оформить возврат по платежу (${result.paymentId}) со статусом «${result.status}». Возврат доступен только для проведённых оплат.`,
			status: result.status,
		});
	}

	if (result.kind === "refund_in_progress") {
		return reply.code(409).send({
			error: "RefundInProgress",
			message:
				result.reason ||
				"По этому платежу уже выполняется возврат в банке или требуется сверка. Дождитесь завершения операции.",
		});
	}

	if (result.kind === "invoice_not_found") {
		return reply.code(404).send({
			error: "InvoiceNotFound",
			message: `Счёт для возврата (${result.invoiceId}) не найден.`,
		});
	}

	if (result.kind === "over_refund_forbidden") {
		return reply.code(400).send({
			error: "OverRefundForbidden",
			message: `Сумма возврата превышает фактически оплаченный остаток. Доступно к возврату: ${result.availableRub} ₽, запрошено: ${result.requestedRub} ₽.`,
			availableRub: result.availableRub,
			requestedRub: result.requestedRub,
		});
	}

	if (result.kind === "box_not_found") {
		return reply.code(404).send({
			error: "CashBoxNotFound",
			message: "Кассовый счет для возврата не найден.",
		});
	}

	if (result.kind === "invalid_cashbox_for_method") {
		return reply.code(400).send({
			error: "InvalidCashBoxForRefundMethod",
			message: `Возврат (${result.method}) несовместим с типом выбранного ящика: наличные списываются только с наличной кассы, безналичные — только с безналичного ящика.`,
		});
	}

	if (result.kind === "mixed_refund_requires_split") {
		return reply.code(422).send({
			error: "MixedRefundRequiresSplit",
			message:
				result.message ||
				"Нельзя объединить возврат на депозит или семейный кошелёк с денежным возвратом в одной операции — оформите их раздельно.",
		});
	}

	if (result.kind === "family_group_not_found") {
		return reply.code(409).send({
			error: "FamilyGroupNotFound",
			message:
				"Семейный кошелёк для возврата не найден. Возврат на личный аванс пациента не выполнен.",
		});
	}

	if (result.kind === "insufficient_funds") {
		const availRub = kopecksToNumericString(result.balanceBeforeKop);
		const reqRub = kopecksToNumericString(result.requestedKop);
		return reply.code(400).send({
			error: "InsufficientFunds",
			message: `Недостаточно средств в кассе для возврата. Доступно: ${availRub} ₽, запрошено: ${reqRub} ₽.`,
		});
	}

	return reply.send({
		success: true,
		message: `Возврат ${kopecksToNumericString(refundKop)} ₽ оформлен в кассе.`,
		operation: result.operation,
		cashBox: result.cashBox,
		invoiceId,
		paymentId,
		refundPaymentId: result.refundPaymentId,
		fiscalReceiptQueueId: result.queuedReceiptId,
		fiscalReceiptNumber: result.fiscalReceiptNumber,
		...(result.payrollClawbackAdjustment
			? { payrollClawbackAdjustment: result.payrollClawbackAdjustment }
			: {}),
	});
}

export async function registerCashboxRefundRoutes(app: FastifyInstance): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cashbox/refund",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		handler: async ({ organizationId, tx, request, reply }) =>
			handleCashRefund(request, reply, { organizationId, tx }),
	});
}
