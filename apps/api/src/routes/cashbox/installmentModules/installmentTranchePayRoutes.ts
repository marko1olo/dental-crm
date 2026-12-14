/**
 * installmentTranchePayRoutes.ts — Atomic Tranche Payment & 54-FZ Fiscal Queueing.
 */

import { kopecksToRubles, positiveMoneyRubSchema, rublesToKopecks } from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	type TenantMutationContext,
} from "../../../core/routeFactories.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	fiscalReceiptQueue,
	installmentContracts,
	installmentTranches,
	payments,
} from "../../../db/schema.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { reconcileInvoiceBalanceInDb } from "../../billingRoutes/invoiceBalanceReconciler.js";
import {
	parseHeaderIdempotencyKey,
	resolveCashBoxPaymentMethod,
	resolveLockedCashBoxForInstallment,
	resolveSafeKopecks,
	serializeInstallmentContractDto,
	serializeInstallmentTrancheDto,
} from "./installmentHelpers.js";

const trancheIdParamsSchema = z
	.object({ id: z.string().uuid("Идентификатор транша должен быть корректным UUID") })
	.strict();

const payTrancheBodySchema = z
	.object({
		cashBoxId: z.string().uuid().optional(),
		operatorId: z.string().uuid().optional(),
		amountPaidKopecks: z.number().int().positive().optional(),
		amountRub: positiveMoneyRubSchema.optional(),
		notes: z.string().trim().optional(),
		clientMutationId: z.string().trim().optional(),
		idempotencyKey: z.string().trim().optional(),
	})
	.strict();

export function registerInstallmentTranchePayRoutes(app: FastifyInstance): void {
	const handlePayTranche = async ({
		organizationId,
		tx,
		params,
		body: payData,
		request,
		reply,
	}: TenantMutationContext<typeof trancheIdParamsSchema, undefined, typeof payTrancheBodySchema>) => {
		if (!organizationId) {
			return reply.code(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
		}
		const orgId = organizationId;

		const idempotencyKey = parseHeaderIdempotencyKey(request);
		if (!idempotencyKey) {
			return reply.code(400).send({
				error: "IdempotencyKeyRequired",
				message:
					"Для проведения оплаты транша рассрочки обязателен заголовок Idempotency-Key (UUIDv7).",
			});
		}
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}

		const { id } = params;
		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);

		const result = await (async () => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':installment_tranche_pay:' || ${idempotencyKey}))`,
			);

			const [existingPayment] = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.clientMutationId, idempotencyKey),
					),
				)
				.limit(1);

			const [existingOp] = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						sql`${cashOperations.metadata}->>'idempotencyKey' = ${idempotencyKey}`,
					),
				)
				.limit(1);

			if (existingPayment || existingOp) {
				const [currentTranche] = await tx
					.select()
					.from(installmentTranches)
					.where(and(eq(installmentTranches.id, id), eq(installmentTranches.organizationId, orgId)))
					.limit(1);

				if (!currentTranche) {
					return { kind: "tranche_not_found" as const };
				}

				const [currentContract] = await tx
					.select()
					.from(installmentContracts)
					.where(
						and(
							eq(installmentContracts.id, currentTranche.contractId),
							eq(installmentContracts.organizationId, orgId),
						),
					)
					.limit(1);

				if (!currentContract) {
					return { kind: "contract_not_found" as const };
				}

				const replayAmountKopecks = existingPayment
					? resolveSafeKopecks(existingPayment.amountKopecks)
					: existingOp
						? resolveSafeKopecks(existingOp.amountKopecks)
						: 0;
				const replayAmountRub = kopecksToRubles(replayAmountKopecks);

				return {
					kind: "ok" as const,
					tranche: currentTranche,
					contract: currentContract,
					cashOperation: existingOp,
					payment: existingPayment,
					paymentRub: replayAmountRub,
					isTrancheFullyPaid: currentTranche.isPaid,
					isReplay: true,
				};
			}

			const [tranche] = await tx
				.select()
				.from(installmentTranches)
				.where(and(eq(installmentTranches.id, id), eq(installmentTranches.organizationId, orgId)))
				.orderBy(asc(installmentTranches.id))
				.for("update")
				.limit(1);

			if (!tranche) {
				return { kind: "tranche_not_found" as const };
			}

			if (tranche.isPaid) {
				return { kind: "already_paid" as const };
			}

			const trancheNominalKop = Number(tranche.amountKopecks ?? 0);
			const currentPaidKop =
				tranche.paidAmountKopecks !== null && tranche.paidAmountKopecks !== undefined
					? Number(tranche.paidAmountKopecks)
					: tranche.isPaid
						? trancheNominalKop
						: 0;

			const trancheRemainingKop = Math.max(0, trancheNominalKop - currentPaidKop);
			if (trancheRemainingKop <= 0) {
				return { kind: "already_paid" as const };
			}

			const requestedKop =
				payData.amountPaidKopecks ??
				(payData.amountRub ? rublesToKopecks(payData.amountRub) : null);
			const paymentKop =
				requestedKop !== null ? Math.min(trancheRemainingKop, requestedKop) : trancheRemainingKop;
			const paymentRub = kopecksToRubles(paymentKop);

			const newPaidKop = currentPaidKop + paymentKop;
			const remainingTrancheKop = Math.max(0, trancheNominalKop - newPaidKop);
			const isTrancheFullyPaid = remainingTrancheKop === 0;

			const [contract] = await tx
				.select()
				.from(installmentContracts)
				.where(
					and(
						eq(installmentContracts.id, tranche.contractId),
						eq(installmentContracts.organizationId, orgId),
					),
				)
				.orderBy(asc(installmentContracts.id))
				.for("update")
				.limit(1);

			if (!contract) {
				return { kind: "contract_not_found" as const };
			}

			const boxRes = await resolveLockedCashBoxForInstallment(
				tx,
				orgId,
				payData.cashBoxId,
				"cashless",
			);
			if (!boxRes.ok) {
				return { kind: boxRes.kind };
			}
			const targetBox = boxRes.box;

			const [activeShift] = await tx
				.select()
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, orgId),
						eq(cashBoxShifts.cashBoxId, targetBox.id),
						eq(cashBoxShifts.status, "open"),
					),
				)
				.orderBy(asc(cashBoxShifts.id))
				.for("update")
				.limit(1);

			const paymentKopBig = BigInt(paymentKop);
			const beforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
			const afterKop = beforeKop + paymentKopBig;
			const now = new Date();
			await assertAccountingPeriodOpen(tx, orgId, now);

			await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: afterKop,
					updatedAt: now,
				})
				.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)));

			if (activeShift) {
				const prevIncomeKop = BigInt(activeShift.incomeTotalKopecks ?? 0n);
				const nextIncomeKop = prevIncomeKop + paymentKopBig;
				await tx
					.update(cashBoxShifts)
					.set({
						incomeTotalKopecks: nextIncomeKop,
						updatedAt: now,
					})
					.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
			}

			const operationReasonText = isTrancheFullyPaid
				? `Оплата взноса №${tranche.trancheNumber} по договору рассрочки ${contract.contractNumber}`
				: `Частичная оплата взноса №${tranche.trancheNumber} по договору рассрочки ${contract.contractNumber} (остаток долга: ${kopecksToRubles(remainingTrancheKop)} ₽)`;

			const noteInvoiceMatch = /\[invoice:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\]/.exec(
				contract.notes || "",
			);
			let linkedInvoiceId = contract.invoiceId ?? noteInvoiceMatch?.[1];
			if (!linkedInvoiceId) {
				const [contractOp] = await tx
					.select({ invoiceId: cashOperations.invoiceId })
					.from(cashOperations)
					.where(
						and(
							eq(cashOperations.organizationId, orgId),
							sql`${cashOperations.metadata}->>'contractId' = ${contract.id}`,
							sql`${cashOperations.invoiceId} IS NOT NULL`,
						),
					)
					.limit(1);
				linkedInvoiceId = contractOp?.invoiceId ?? undefined;
			}

			const [operation] = await tx
				.insert(cashOperations)
				.values({
					organizationId: orgId,
					cashBoxId: targetBox.id,
					shiftId: activeShift?.id ?? null,
					operationType: "income",
					amountKopecks: paymentKopBig,
					balanceBeforeKopecks: beforeKop,
					balanceAfterKopecks: afterKop,
					reasonText: operationReasonText,
					patientId: contract.patientId,
					invoiceId: linkedInvoiceId ?? null,
					installmentTrancheId: tranche.id,
					operatorId: payData.operatorId ?? null,
					metadata: { idempotencyKey },
				})
				.returning();

			if (!operation) {
				throw new Error("Не удалось создать кассовую операцию оплаты транша");
			}

			const paymentMethodCode = resolveCashBoxPaymentMethod(targetBox);
			const [paymentRecord] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: contract.patientId,
					amountKopecks: paymentKopBig,
					method: paymentMethodCode,
					status: "paid",
					documentId: contract.id,
					invoiceId: linkedInvoiceId ?? null,
					installmentContractId: contract.id,
					clientMutationId: idempotencyKey,
					note: operationReasonText,
					paidAt: now,
				})
				.returning();

			if (!paymentRecord) {
				throw new Error("Не удалось создать платёж транша рассрочки");
			}

			const trancheFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: contract.patientId,
				operationType: "income",
				taxationSystem: "usn_income",
				cashierFullName: "Кассир-администратор",
				customerContact: "",
				totalKopecks: paymentKop,
				cashKopecks: paymentMethodCode === "cash" ? paymentKop : 0,
				electronicCardKopecks: paymentMethodCode === "card" ? paymentKop : 0,
				sbpKopecks: paymentMethodCode === "online" ? paymentKop : 0,
				prepaidKopecks: 0,
				items: [
					{
						name: `Оплата транша №${tranche.trancheNumber} по договору рассрочки ${contract.contractNumber}`,
						priceKopecks: paymentKop,
						quantity: 1,
						amountKopecks: paymentKop,
						subject: "payment",
						method: "credit_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			});

			await tx.insert(fiscalReceiptQueue).values({
				organizationId: orgId,
				paymentId: paymentRecord.id,
				clientMutationId: idempotencyKey,
				receiptType: "income",
				status: "pending_print",
				payloadJson: {
					...trancheFfdPayload,
					clientMutationId: idempotencyKey,
					method: paymentMethodCode,
					patientId: contract.patientId,
					contractNumber: contract.contractNumber,
					trancheNumber: tranche.trancheNumber,
					note: operationReasonText,
				},
				retryCount: 0,
			});

			// Номинал amountKopecks сохраняется неизменным; факт оплаты фиксируется в paidAmountKopecks
			const [updatedTranche] = await tx
				.update(installmentTranches)
				.set({
					amountKopecks: BigInt(trancheNominalKop),
					paidAmountKopecks: BigInt(newPaidKop),
					isPaid: isTrancheFullyPaid,
					paidAt: now,
					status: isTrancheFullyPaid ? "paid" : "partially_paid",
					cashOperationId: operation.id,
				})
				.where(and(eq(installmentTranches.id, tranche.id), eq(installmentTranches.organizationId, orgId)))
				.returning();

			if (!updatedTranche) {
				throw new Error("Не удалось обновить статус транша рассрочки");
			}

			const prevPaidKop = BigInt(contract.paidAmountKopecks ?? 0n);
			const contractTotalKop = BigInt(contract.totalAmountKopecks ?? 0n);
			const newPaidKopTotal = prevPaidKop + paymentKopBig;
			const newRemainingKopTotal =
				contractTotalKop > newPaidKopTotal ? contractTotalKop - newPaidKopTotal : 0n;
			const isFullyPaid = newRemainingKopTotal <= 0n;

			const [updatedContract] = await tx
				.update(installmentContracts)
				.set({
					paidAmountKopecks: newPaidKopTotal,
					remainingAmountKopecks: newRemainingKopTotal,
					status: isFullyPaid ? "completed" : contract.status,
					completedAt: isFullyPaid ? now : null,
					updatedAt: now,
				})
				.where(and(eq(installmentContracts.id, contract.id), eq(installmentContracts.organizationId, orgId)))
				.returning();

			if (!updatedContract) {
				throw new Error("Не удалось обновить баланс договора рассрочки");
			}

			if (linkedInvoiceId) {
				await reconcileInvoiceBalanceInDb(tx, orgId, linkedInvoiceId);
			}

			return {
				kind: "ok" as const,
				tranche: updatedTranche,
				contract: updatedContract,
				cashOperation: operation,
				payment: paymentRecord,
				paymentRub,
				isTrancheFullyPaid,
				isReplay: false,
			};
		})();

		if (result.kind === "tranche_not_found") {
			return reply.code(404).send({
				error: "TrancheNotFound",
				message: "Транш рассрочки не найден.",
			});
		}
		if (result.kind === "already_paid") {
			return reply.code(400).send({
				error: "AlreadyPaid",
				message: "Данный взнос рассрочки уже оплачен.",
			});
		}
		if (result.kind === "contract_not_found") {
			return reply.code(404).send({
				error: "ContractNotFound",
				message: "Договор рассрочки не найден.",
			});
		}
		if (result.kind === "explicit_box_not_found") {
			return reply.code(404).send({
				error: "CashBoxNotFound",
				message: "Указанный кассовый счет не найден.",
			});
		}
		if (result.kind === "no_cash_box") {
			return reply.code(400).send({
				error: "NoCashBox",
				message: "Кассовые счета организации не найдены.",
			});
		}
		if (result.kind !== "ok") {
			return reply.code(500).send({
				error: "InstallmentPayError",
				message: "Не удалось провести оплату транша рассрочки.",
			});
		}

		if (result.isReplay) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}

		const remainingTrancheDebtRub = kopecksToRubles(
			Math.max(
				0,
				Number(result.tranche.amountKopecks ?? 0) -
					Number(result.tranche.paidAmountKopecks ?? 0),
			),
		);

		return {
			success: true,
			message: result.isTrancheFullyPaid
				? `Платеж по рассрочке на сумму ${result.paymentRub} ₽ успешно проведен.`
				: `Частичный платеж на сумму ${result.paymentRub} ₽ принят. Остаток долга по взносу: ${remainingTrancheDebtRub} ₽.`,
			tranche: serializeInstallmentTrancheDto(result.tranche),
			contract: serializeInstallmentContractDto(result.contract),
			cashOperation: result.cashOperation
				? {
						...result.cashOperation,
						amountRub: kopecksToRubles(
							Number(result.cashOperation.amountKopecks ?? 0),
						),
					}
				: result.cashOperation,
			payment: result.payment,
			paymentRub: result.paymentRub,
			isFullyPaid: result.isTrancheFullyPaid,
			isDuplicate: result.isReplay,
		};
	};

	for (const path of ["/api/installments/tranches/:id/pay", "/api/installment-payments/:id/pay"] as const) {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: { requireStaffToken: true },
			idempotency: "domain_managed",
			paramsSchema: trancheIdParamsSchema,
			bodySchema: payTrancheBodySchema,
			validationErrorCode: "ValidationError",
			validationErrorMessage: "Некорректные параметры оплаты транша рассрочки.",
			handler: handlePayTranche,
		});
	}
}
