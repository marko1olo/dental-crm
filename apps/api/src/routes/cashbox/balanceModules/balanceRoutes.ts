/**
 * balanceModules/balanceRoutes.ts — Validated HTTP Endpoints for Patient Balance & Advance Rails.
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../../security/cashboxAccessGuard.js";
import { FamilyWalletError } from "../../../services/familyWallet/familyWalletTypes.js";
import {
	creditPersonalAdvanceOp,
	debitAdvanceOp,
} from "./advanceOperationsService.js";
import { getDetailedPatientBalance } from "./balanceQueryService.js";
import { PatientBalanceError } from "./types.js";

const patientIdParamsSchema = z
	.object({
		patientId: z.string().uuid("Некорректный UUID пациента."),
	})
	.strict();

const creditAdvanceBodySchema = z
	.object({
		amountKopecks: z.number().int().positive("Сумма аванса должна быть положительной."),
		method: z.enum(["cash", "card", "sbp", "bank_transfer"]),
		cashBoxId: z.string().uuid("Некорректный UUID кассы.").optional(),
		operatorId: z.string().uuid("Некорректный UUID оператора.").optional(),
		notes: z.string().trim().max(1000).optional(),
	})
	.strict();

const debitAdvanceBodySchema = z
	.object({
		amountKopecks: z.number().int().positive("Сумма списания должна быть положительной."),
		visitId: z.string().uuid("Некорректный UUID приёма.").optional(),
		invoiceId: z.string().uuid("Некорректный UUID счёта.").optional(),
		allowFamilyFallback: z.boolean().optional(),
		notes: z.string().trim().max(1000).optional(),
	})
	.strict();

function handleDomainError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof PatientBalanceError || err instanceof FamilyWalletError) {
		void reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	return false;
}

export function registerBalanceModuleRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/cashbox/patients/:patientId/balance",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: { requireStaffToken: true },
		paramsSchema: patientIdParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор пациента.",
		handler: async ({ tx, organizationId, params, reply }) => {
			const balance = await getDetailedPatientBalance(tx, organizationId, params.patientId);
			if (!balance) {
				reply.code(404);
				return {
					error: "PatientNotFound",
					message: "Пациент не найден.",
				};
			}
			return { success: true, data: balance, balance };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cashbox/patients/:patientId/advance/credit",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: creditAdvanceBodySchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректные параметры пополнения аванса.",
		onHandlerError: handleDomainError,
		handler: async ({ tx, organizationId, idempotencyKey, params, body, reply }) => {
			if (!idempotencyKey) {
				reply.code(400);
				return {
					error: "IdempotencyKeyRequired",
					message: "Заголовок Idempotency-Key обязателен.",
				};
			}

			const result = await creditPersonalAdvanceOp(tx, {
				organizationId,
				patientId: params.patientId,
				amountKopecks: body.amountKopecks,
				method: body.method,
				idempotencyKey,
				cashBoxId: body.cashBoxId,
				operatorId: body.operatorId,
				notes: body.notes,
			});

			if (result.isDuplicate) {
				reply.header("idempotency-replayed", "true");
				reply.header("x-idempotency-replayed", "true");
			}

			reply.code(201);
			return result;
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cashbox/patients/:patientId/advance/debit",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: debitAdvanceBodySchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректные параметры зачета аванса.",
		onHandlerError: handleDomainError,
		handler: async ({ tx, organizationId, idempotencyKey, params, body, reply }) => {
			if (!idempotencyKey) {
				reply.code(400);
				return {
					error: "IdempotencyKeyRequired",
					message: "Заголовок Idempotency-Key обязателен.",
				};
			}

			const result = await debitAdvanceOp(tx, {
				organizationId,
				patientId: params.patientId,
				amountKopecks: body.amountKopecks,
				idempotencyKey,
				visitId: body.visitId,
				invoiceId: body.invoiceId,
				allowFamilyFallback: body.allowFamilyFallback,
				notes: body.notes,
			});

			if (result.isDuplicate) {
				reply.header("idempotency-replayed", "true");
				reply.header("x-idempotency-replayed", "true");
			}

			reply.code(200);
			return result;
		},
	});
}
