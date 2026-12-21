import { type CreatePaymentInput, paymentSchema } from "@dental/shared";
import type { FastifyReply } from "fastify";
import type { TenantDb } from "../../../db/client.js";
import {
	BillingOverpaymentError,
	findPaymentByClientMutationIdInDb,
} from "../../../db/billingQuery.js";
import {
	isDuplicateClientMutationError,
	paymentRetryMatchesExisting,
	sendBillingPaymentScopeError,
} from "../paymentProcessingService.js";

export async function handlePaymentCreationError(
	error: unknown,
	orgId: string,
	paymentInput: CreatePaymentInput,
	reply: FastifyReply,
	tx?: TenantDb,
) {
	if (
		error &&
		typeof error === "object" &&
		"code" in error &&
		error.code === "UpsellConsentShieldViolationError"
	) {
		const rawStatus = "statusCode" in error ? error.statusCode : undefined;
		const statusCode =
			typeof rawStatus === "number" && Number.isFinite(rawStatus) && rawStatus >= 400 && rawStatus <= 599
				? rawStatus
				: 422;
		const message =
			"message" in error && typeof error.message === "string"
				? error.message
				: "Операция отклонена проверкой согласия на дополнительные услуги.";
		return reply.code(statusCode).send({
			error: error.code,
			message,
		});
	}
	if (error instanceof BillingOverpaymentError) {
		return reply.code(400).send({
			error: "BillingOverpaymentError",
			message: error.message,
			targetKind: error.targetKind,
			targetId: error.targetId,
		});
	}
	if (
		error instanceof Error &&
		(error.message.includes("Попытка подмены прайса") ||
			error.message.includes("не найдена в каталоге") ||
			error.message.includes("не найден") ||
			error.message.includes("должна быть строго больше"))
	) {
		return reply.code(400).send({
			error: "BillingValidationError",
			message: error.message,
		});
	}
	if (isDuplicateClientMutationError(error)) {
		const alreadyStored = await findPaymentByClientMutationIdInDb(
			orgId,
			paymentInput.clientMutationId,
			tx,
		);
		if (alreadyStored) {
			if (
				alreadyStored.patientId !== paymentInput.patientId ||
				!paymentRetryMatchesExisting(alreadyStored, paymentInput)
			) {
				return sendBillingPaymentScopeError(
					reply,
					409,
					"Клиентская операция уже записала другую оплату. Повтор должен совпадать по сумме, счету, чеку, плательщику и коду вычета.",
				);
			}
			return reply.code(200).send(paymentSchema.parse(alreadyStored));
		}
	}
	throw error;
}
