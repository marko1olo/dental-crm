import { and, eq } from "drizzle-orm";
import {
	calculateCashbackPoints,
	manualAccrueBodySchema,
	accrueCashbackBodySchema,
	processExpiredBodySchema,
	kopecksToRubles,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantMutation } from "../../core/routeFactories.js";
import { payments } from "../../db/schema.js";
import { executeBonusAccrual, getPatientBonusBalance, processExpiredBonuses } from "./bonusBalanceService.js";
import { extractIdempotencyKey, isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";

const LOYALTY_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;
const LOYALTY_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;
const LOYALTY_READ_PERMISSION = {
	anyOf: ["patients.read", "finance.read", "communications.read"],
} as const;

const patientIdParamSchema = z
	.object({
		patientId: z.string().uuid("Идентификатор пациента должен быть корректным UUID"),
	})
	.strict();

export async function registerLoyaltyBalanceRoutes(app: FastifyInstance) {
	// Uses defineStreamRoute + runWriteTx because getPatientBonusBalance executes lazy JIT TTL expiration.
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/loyalty/balance/:patientId",
		permission: LOYALTY_READ_PERMISSION,
		authOptions: LOYALTY_READ_AUTH,
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
			const paramsParsed = patientIdParamSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID)",
				});
			}
			const { patientId } = paramsParsed.data;

			return runWriteTx(async (tx) => {
				const result = await getPatientBonusBalance({ orgId, patientId, txClient: tx });
				if (!result) return reply.status(404).send({ message: "Пациент не найден" });
				return reply.send(result);
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/accrue",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = manualAccrueBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ message: "Некорректные параметры начисления", errors: parsed.error.format() });

			const { patientId, amountPoints, description, expiresInDays } = parsed.data;
			const res = await executeBonusAccrual(
				{
					orgId,
					patientId,
					amountPoints,
					description,
					txType: "accrual_manual_admin",
					expiresInDays,
					clientMutationId: idempotencyKey,
					createdById: principal.userId ?? null,
				},
				tx,
			);
			if ("notFound" in res) return reply.status(404).send({ message: "Пациент не найден" });
			if ("replayed" in res && res.replayed) {
				reply.header("idempotency-replayed", "true");
				return reply.status(200).send(res);
			}
			return reply.status(201).send(res);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/accrue-cashback",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = accrueCashbackBodySchema.safeParse(request.body);
			if (!parsed.success) return reply.status(400).send({ message: "Некорректные параметры кэшбэка", errors: parsed.error.format() });

			const { patientId, paidAmountRub, invoiceId, paymentId, cashbackPercent, pointRateRub, description, expiresInDays } = parsed.data;
			let verifiedPaidAmountRub = paidAmountRub;
			if (paymentId) {
				const [verifiedPayment] = await tx
					.select({
						id: payments.id,
						patientId: payments.patientId,
						status: payments.status,
						amountKopecks: payments.amountKopecks,
					})
					.from(payments)
					.where(and(eq(payments.organizationId, orgId), eq(payments.id, paymentId)))
					.limit(1);
				if (!verifiedPayment || verifiedPayment.patientId !== patientId) {
					return reply.status(404).send({ message: "Платёж не найден или принадлежит другому пациенту" });
				}
				if (verifiedPayment.status !== "paid" || verifiedPayment.amountKopecks === null || verifiedPayment.amountKopecks <= 0n) {
					return reply.status(400).send({ message: "Кэшбэк начисляется только по подтверждённому положительному платежу" });
				}
				verifiedPaidAmountRub = Math.min(paidAmountRub, kopecksToRubles(verifiedPayment.amountKopecks));
			} else if (invoiceId) {
				const invoicePayments = await tx
					.select({ amountKopecks: payments.amountKopecks })
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							eq(payments.patientId, patientId),
							eq(payments.invoiceId, invoiceId),
							eq(payments.status, "paid"),
						),
					);
				const sumKop = invoicePayments.reduce(
					(acc, row) => acc + (row.amountKopecks !== null && row.amountKopecks > 0n ? row.amountKopecks : 0n),
					0n,
				);
				if (sumKop <= 0n) {
					return reply.status(400).send({ message: "По указанному счёту нет подтверждённых оплат для начисления кэшбэка" });
				}
				verifiedPaidAmountRub = Math.min(paidAmountRub, kopecksToRubles(sumKop));
			} else {
				return reply.status(400).send({
					error: "PaymentVerificationRequired",
					message: "Для начисления кэшбэка укажите paymentId или invoiceId подтверждённой оплаты",
				});
			}
			const pointsToAccrue = calculateCashbackPoints(verifiedPaidAmountRub, cashbackPercent, pointRateRub);
			if (pointsToAccrue <= 0) return reply.send({ success: true, accruedPoints: 0, message: "Сумма кэшбэка равна 0" });

			const res = await executeBonusAccrual(
				{
					orgId,
					patientId,
					amountPoints: pointsToAccrue,
					description: description || "Кэшбэк за оплату услуг",
					txType: "accrual_cashback",
					expiresInDays,
					relatedPaymentId: paymentId,
					relatedInvoiceId: invoiceId,
					clientMutationId: idempotencyKey,
					createdById: principal.userId ?? null,
				},
				tx,
			);
			if ("notFound" in res) return reply.status(404).send({ message: "Пациент не найден" });
			if ("replayed" in res && res.replayed) {
				reply.header("idempotency-replayed", "true");
				return reply.status(200).send(res);
			}
			return reply.status(201).send(res);
		},
	});

	/**
	 * Background / Cron endpoint: Batch expiration of overdue bonuses across the organization [LOY-04].
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/process-expired",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const parsed = processExpiredBodySchema.safeParse(request.body || {});
			if (!parsed.success) {
				return reply.status(400).send({ message: "Некорректные параметры даты", errors: parsed.error.format() });
			}

			const asOfDate = parsed.data?.asOfDate ? new Date(parsed.data.asOfDate) : new Date();
			const res = await processExpiredBonuses(orgId, asOfDate, tx, principal.userId ?? null);
			return reply.status(200).send({ success: true, ...res });
		},
	});
}
