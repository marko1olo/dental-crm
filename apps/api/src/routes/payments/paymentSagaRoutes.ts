/**
 * paymentSagaRoutes.ts — Crash-Safe Payment Saga API Routes (H4 / GAP-02)
 */

import {
	confirmPaymentSagaTerminalInputSchema,
	initiatePaymentSagaInputSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	confirmPaymentSagaTerminal,
	initiatePaymentSaga,
	reconcilePaymentSaga,
} from "../../services/payments/paymentSagaEngine.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";

const PAYMENT_SAGA_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export function registerPaymentSagaRoutes(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/payments/sagas/initiate",
		permission: "finance.write",
		authOptions: PAYMENT_SAGA_AUTH,
		handler: async ({ organizationId, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "InvalidIdempotencyKey",
					message: "Некорректный Idempotency-Key (ожидается UUID).",
				});
			}
			const parsed = initiatePaymentSagaInputSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запуска платёжной саги.",
					issues: parsed.error.issues,
				});
			}
			const result = await initiatePaymentSaga(organizationId, parsed.data);
			return reply.status(200).send(result);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/payments/sagas/:id/confirm-terminal",
		permission: "finance.write",
		authOptions: PAYMENT_SAGA_AUTH,
		handler: async ({ organizationId, request, reply }) => {
			const paramsParsed = z
				.object({ id: z.string().uuid() })
				.strict()
				.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор платёжной саги.",
				});
			}
			const bodyParsed = confirmPaymentSagaTerminalInputSchema.safeParse(
				request.body ?? {},
			);
			if (!bodyParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные данные подтверждения терминала.",
					issues: bodyParsed.error.issues,
				});
			}
			try {
				const saga = await confirmPaymentSagaTerminal(
					organizationId,
					paramsParsed.data.id,
					bodyParsed.data,
				);
				return reply.status(200).send({ saga });
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return reply.status(msg === "PaymentSagaNotFound" ? 404 : 400).send({
					error: msg === "PaymentSagaNotFound" ? "PaymentSagaNotFound" : "PaymentSagaError",
					message: msg === "PaymentSagaNotFound" ? "Платёжная сага не найдена." : msg,
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/payments/sagas/:id/reconcile",
		permission: "finance.write",
		authOptions: PAYMENT_SAGA_AUTH,
		handler: async ({ organizationId, request, reply }) => {
			const paramsParsed = z
				.object({ id: z.string().uuid() })
				.strict()
				.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор платёжной саги.",
				});
			}
			try {
				const saga = await reconcilePaymentSaga(
					organizationId,
					paramsParsed.data.id,
				);
				return reply.status(200).send({ saga });
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return reply.status(msg === "PaymentSagaNotFound" ? 404 : 400).send({
					error: msg === "PaymentSagaNotFound" ? "PaymentSagaNotFound" : "PaymentSagaReconcileError",
					message: msg === "PaymentSagaNotFound" ? "Платёжная сага не найдена." : msg,
				});
			}
		},
	});
}
