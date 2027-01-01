/**
 * installmentTranchePayRoutes.ts — Atomic Tranche Payment & 54-FZ Fiscal Queueing.
 */

import {
	formatKopecksToRub,
	kopecksToRubles,
	positiveMoneyRubSchema,
	rublesToKopecks,
} from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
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
	invoiceItems,
	patientInvoices,
	payments,
	serviceCatalogItems,
} from "../../../db/schema.js";
import {
	recordAuditWithMetaInTx,
	serializeAuditMetaKopecks,
} from "../../../db/auditQuery.js";
import { CASHBOX_WRITE_PERMISSION } from "../../../security/cashboxAccessGuard.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import {
	resolveAcquiringFiscalTaxationInTx,
	resolvePatientFiscalContactInTx,
} from "../../sberbankRoutes/fiscalTaxation.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { reconcileInvoiceBalanceInDb } from "../../billingRoutes/invoiceBalanceReconciler.js";
import {
	bigintToSafeInstallmentKopecks,
	computeContractOverdueSummary,
	normalizeInstallmentPaymentMethod,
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
		paymentMethod: z.enum(["cash", "card", "sbp", "online"]).optional(),
		operatorId: z.string().uuid().optional(),
		amountPaidKopecks: z.number().int().positive().optional(),
		amountRub: positiveMoneyRubSchema.optional(),
		notes: z.string().trim().optional(),
	})
	.strict();

class InstallmentTranchePayError extends Error {
	readonly statusCode: number;
	readonly code: string;
	readonly details?: Record<string, unknown> | undefined;

	constructor(
		statusCode: number,
		code: string,
		message: string,
		details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "InstallmentTranchePayError";
		this.statusCode = statusCode;
		this.code = code;
		this.details = details;
	}
}

function handleTranchePayMutationError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof InstallmentTranchePayError) {
		void reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			...(err.details ? { details: err.details } : {}),
		});
		return true;
	}
	return false;
}

export function registerInstallmentTranchePayRoutes(app: FastifyInstance): void {
	const handlePayTranche = async ({
		organizationId,
		principal,
		tx,
		params,
		body: payData,
		request,
		reply,
	}: TenantMutationContext<typeof trancheIdParamsSchema, undefined, typeof payTrancheBodySchema>) => {
		if (!organizationId) {
			throw new InstallmentTranchePayError(401, "AuthRequired", "Требуется авторизация.");
		}
		const orgId = organizationId;

		const idempotencyKey = parseHeaderIdempotencyKey(request);
		if (!idempotencyKey) {
			throw new InstallmentTranchePayError(
				400,
				"IdempotencyKeyRequired",
				"Для оплаты взноса рассрочки обязателен заголовок Idempotency-Key (UUIDv7).",
			);
		}
		if (!isValidUuid(idempotencyKey)) {
			throw new InstallmentTranchePayError(
				400,
				"ValidationError",
				"Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			);
		}

		if (
			payData.operatorId !== undefined &&
			principal.userId !== null &&
			payData.operatorId !== principal.userId
		) {
			throw new InstallmentTranchePayError(
				403,
				"OperatorMismatch",
				"Нельзя оплатить взнос от имени другого сотрудника.",
			);
		}
		const effectiveOperatorId = principal.userId ?? null;

		if (
			payData.amountPaidKopecks !== undefined &&
			payData.amountRub !== undefined &&
			BigInt(payData.amountPaidKopecks) !== BigInt(rublesToKopecks(payData.amountRub))
		) {
			throw new InstallmentTranchePayError(
				400,
				"AmountConflict",
				"Указаны разные значения суммы оплаты в копейках и рублях — оставьте одно поле.",
			);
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

			const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
			const now = new Date();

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

				if (
					(existingPayment &&
						existingPayment.documentId !== currentTranche.contractId &&
						existingPayment.installmentContractId !== currentTranche.contractId) ||
					(existingOp &&
						existingOp.installmentTrancheId !== null &&
						existingOp.installmentTrancheId !== id)
				) {
					return { kind: "idempotency_conflict" as const };
				}

				const currentAllTranches = await tx
					.select()
					.from(installmentTranches)
					.where(
						and(
							eq(installmentTranches.contractId, currentContract.id),
							eq(installmentTranches.organizationId, orgId),
						),
					)
					.orderBy(asc(installmentTranches.trancheNumber), asc(installmentTranches.id));

				const replayAmountKopecks = existingPayment
					? resolveSafeKopecks(existingPayment.amountKopecks)
					: existingOp
						? resolveSafeKopecks(existingOp.amountKopecks)
						: 0;
				const replayAmountRub = kopecksToRubles(replayAmountKopecks);

				const requestedReplayKop =
					payData.amountPaidKopecks !== undefined
						? BigInt(payData.amountPaidKopecks)
						: payData.amountRub !== undefined
							? BigInt(rublesToKopecks(payData.amountRub))
							: null;
				if (
					(requestedReplayKop !== null && requestedReplayKop !== BigInt(replayAmountKopecks)) ||
					(payData.cashBoxId !== undefined && existingOp && existingOp.cashBoxId !== payData.cashBoxId) ||
					(payData.paymentMethod !== undefined &&
						existingPayment &&
						existingPayment.method !== normalizeInstallmentPaymentMethod(payData.paymentMethod))
				) {
					return { kind: "idempotency_conflict" as const };
				}

				return {
					kind: "ok" as const,
					tranche: currentTranche,
					allTranches: currentAllTranches,
					contract: currentContract,
					cashOperation: existingOp,
					payment: existingPayment,
					paymentKop: BigInt(replayAmountKopecks),
					paymentRub: replayAmountRub,
					isTrancheFullyPaid: currentTranche.isPaid,
					clinicTz,
					now,
					isReplay: true,
				};
			}

			// Canonical lock order: advisory -> cashBoxes -> cashBoxShifts -> patientInvoices -> payments -> installmentContracts
			const boxRes = await resolveLockedCashBoxForInstallment(
				tx,
				orgId,
				payData.cashBoxId,
				"cashless",
				payData.paymentMethod,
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

			const [trancheRef] = await tx
				.select({
					id: installmentTranches.id,
					contractId: installmentTranches.contractId,
				})
				.from(installmentTranches)
				.where(and(eq(installmentTranches.id, id), eq(installmentTranches.organizationId, orgId)))
				.limit(1);

			if (!trancheRef) {
				return { kind: "tranche_not_found" as const };
			}

			// Read linked invoice id BEFORE locking contract so we lock patientInvoices -> payments -> installmentContracts
			const [contractHint] = await tx
				.select({
					id: installmentContracts.id,
					invoiceId: installmentContracts.invoiceId,
					notes: installmentContracts.notes,
				})
				.from(installmentContracts)
				.where(
					and(
						eq(installmentContracts.id, trancheRef.contractId),
						eq(installmentContracts.organizationId, orgId),
					),
				)
				.limit(1);

			if (!contractHint) {
				return { kind: "contract_not_found" as const };
			}

			const hintNoteInvoiceMatch =
				/\[invoice:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\]/.exec(
					contractHint.notes || "",
				);
			let preLinkedInvoiceId = contractHint.invoiceId ?? hintNoteInvoiceMatch?.[1];
			if (!preLinkedInvoiceId) {
				const [contractOpHint] = await tx
					.select({ invoiceId: cashOperations.invoiceId })
					.from(cashOperations)
					.where(
						and(
							eq(cashOperations.organizationId, orgId),
							sql`${cashOperations.metadata}->>'contractId' = ${contractHint.id}`,
							sql`${cashOperations.invoiceId} IS NOT NULL`,
						),
					)
					.limit(1);
				preLinkedInvoiceId = contractOpHint?.invoiceId ?? undefined;
			}
			if (preLinkedInvoiceId && isValidUuid(preLinkedInvoiceId)) {
				await tx
					.select({ id: patientInvoices.id })
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, preLinkedInvoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.orderBy(asc(patientInvoices.id))
					.for("update")
					.limit(1);
			}

			const [contract] = await tx
				.select()
				.from(installmentContracts)
				.where(
					and(
						eq(installmentContracts.id, trancheRef.contractId),
						eq(installmentContracts.organizationId, orgId),
					),
				)
				.orderBy(asc(installmentContracts.id))
				.for("update")
				.limit(1);

			if (!contract) {
				return { kind: "contract_not_found" as const };
			}

			if (contract.status === "cancelled") {
				return { kind: "contract_cancelled" as const };
			}

			const lockedTranchesById = await tx
				.select()
				.from(installmentTranches)
				.where(
					and(
						eq(installmentTranches.contractId, contract.id),
						eq(installmentTranches.organizationId, orgId),
					),
				)
				.orderBy(asc(installmentTranches.id))
				.for("update");

			const allTranchesOrdered = [...lockedTranchesById].sort((a, b) =>
				a.trancheNumber !== b.trancheNumber
					? a.trancheNumber - b.trancheNumber
					: a.id.localeCompare(b.id),
			);
			const tranche = allTranchesOrdered.find((t) => t.id === id);
			if (!tranche) {
				return { kind: "tranche_not_found" as const };
			}

			if (tranche.isPaid || tranche.status === "paid") {
				return { kind: "already_paid" as const };
			}

			const trancheNominalKop = BigInt(tranche.amountKopecks ?? 0n);
			const currentPaidKop = BigInt(tranche.paidAmountKopecks ?? 0n);
			const trancheRemainingKop =
				trancheNominalKop > currentPaidKop ? trancheNominalKop - currentPaidKop : 0n;
			if (trancheRemainingKop <= 0n) {
				return { kind: "already_paid" as const };
			}

			const totalOpenTranchesKop = allTranchesOrdered.reduce((acc, item) => {
				if (item.isPaid || item.status === "paid" || item.status === "cancelled") {
					return acc;
				}
				const nom = BigInt(item.amountKopecks ?? 0n);
				const paid = BigInt(item.paidAmountKopecks ?? 0n);
				return acc + (nom > paid ? nom - paid : 0n);
			}, 0n);
			const contractTotalKop = BigInt(contract.totalAmountKopecks ?? 0n);
			const prevContractPaidKop = BigInt(contract.paidAmountKopecks ?? 0n);
			const contractRemainingByTotals =
				contractTotalKop > prevContractPaidKop ? contractTotalKop - prevContractPaidKop : 0n;
			const contractRemainingKop =
				totalOpenTranchesKop < contractRemainingByTotals
					? totalOpenTranchesKop
					: contractRemainingByTotals;

			if (contractRemainingKop <= 0n) {
				return { kind: "already_paid" as const };
			}

			const requestedKop =
				payData.amountPaidKopecks !== undefined
					? BigInt(payData.amountPaidKopecks)
					: payData.amountRub !== undefined
						? BigInt(rublesToKopecks(payData.amountRub))
						: null;

			if (requestedKop !== null && requestedKop <= 0n) {
				return { kind: "invalid_amount" as const };
			}

			// Overpayment above total remaining debt of the contract is strictly rejected (422)
			if (requestedKop !== null && requestedKop > contractRemainingKop) {
				return {
					kind: "overpayment" as const,
					requestedKop,
					remainingContractKop: contractRemainingKop,
					remainingTrancheKop: trancheRemainingKop,
				};
			}

			const paymentKopBig = requestedKop !== null ? requestedKop : trancheRemainingKop;
			const paymentKop = bigintToSafeInstallmentKopecks(paymentKopBig);
			const paymentRub = kopecksToRubles(paymentKop);

			// FIFO allocation starting from the requested tranche, then subsequent open tranches in schedule order
			// (supports partial payment on target tranche, 1.5-tranche payment, and full early payoff with 0 kopeck drift)
			const fifoTargets = [
				tranche,
				...allTranchesOrdered.filter(
					(t) =>
						t.id !== tranche.id &&
						!t.isPaid &&
						t.status !== "paid" &&
						t.status !== "cancelled",
				),
			];

			let unallocatedKop = paymentKopBig;
			const plannedTrancheUpdates: Array<{
				readonly id: string;
				readonly nominalKop: bigint;
				readonly nextPaidKop: bigint;
				readonly isPaid: boolean;
				readonly status: string;
			}> = [];

			for (const target of fifoTargets) {
				if (unallocatedKop <= 0n) break;
				const nom = BigInt(target.amountKopecks ?? 0n);
				const alreadyPaid = BigInt(target.paidAmountKopecks ?? 0n);
				const rem = nom > alreadyPaid ? nom - alreadyPaid : 0n;
				if (rem <= 0n) continue;
				const applied = unallocatedKop >= rem ? rem : unallocatedKop;
				unallocatedKop -= applied;
				const nextPaid = alreadyPaid + applied;
				const fullyPaid = nextPaid >= nom;
				plannedTrancheUpdates.push({
					id: target.id,
					nominalKop: nom,
					nextPaidKop: nextPaid,
					isPaid: fullyPaid,
					status: fullyPaid ? "paid" : "partially_paid",
				});
			}

			if (unallocatedKop > 0n) {
				return {
					kind: "overpayment" as const,
					requestedKop: paymentKopBig,
					remainingContractKop: contractRemainingKop,
					remainingTrancheKop: trancheRemainingKop,
				};
			}

			const targetUpdate = plannedTrancheUpdates.find((u) => u.id === tranche.id);
			const isTrancheFullyPaid = Boolean(targetUpdate?.isPaid);
			const remainingTrancheKopBig = targetUpdate
				? targetUpdate.nominalKop > targetUpdate.nextPaidKop
					? targetUpdate.nominalKop - targetUpdate.nextPaidKop
					: 0n
				: trancheRemainingKop;
			const remainingTrancheKop = bigintToSafeInstallmentKopecks(remainingTrancheKopBig);
			const affectedMultiTranches = plannedTrancheUpdates.length > 1;

			const beforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
			const afterKop = beforeKop + paymentKopBig;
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

			const newPaidKopTotal = prevContractPaidKop + paymentKopBig;
			const newRemainingKopTotal =
				contractTotalKop > newPaidKopTotal ? contractTotalKop - newPaidKopTotal : 0n;
			const isFullyPaid = newRemainingKopTotal <= 0n;

			const operationReasonText = isFullyPaid && affectedMultiTranches
				? `Досрочное погашение договора рассрочки ${contract.contractNumber}`
				: affectedMultiTranches
					? `Оплата взносов по договору рассрочки ${contract.contractNumber} (начиная с взноса №${tranche.trancheNumber})`
					: isTrancheFullyPaid
						? `Оплата взноса №${tranche.trancheNumber} по договору рассрочки ${contract.contractNumber}`
						: `Частичная оплата взноса №${tranche.trancheNumber} по договору рассрочки ${contract.contractNumber} (остаток долга: ${formatKopecksToRub(remainingTrancheKop)})`;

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
					operatorId: effectiveOperatorId,
					metadata: { idempotencyKey },
				})
				.returning();

			if (!operation) {
				throw new Error("Не удалось создать кассовую операцию оплаты транша");
			}

			const paymentMethodCode = payData.paymentMethod
				? normalizeInstallmentPaymentMethod(payData.paymentMethod)
				: resolveCashBoxPaymentMethod(targetBox);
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

			const taxation = await resolveAcquiringFiscalTaxationInTx(tx, orgId, null);
			const cashierFullName = await resolveEffectiveCashierFullName(tx, orgId);
			const patientContact = await resolvePatientFiscalContactInTx(
				tx,
				orgId,
				contract.patientId,
			);
			let trancheVatRate = taxation.advanceVatRate;
			if (linkedInvoiceId) {
				const invCategoryRows = await tx
					.select({
						itemCategory: invoiceItems.fiscalCategory,
						catalogCategory: serviceCatalogItems.fiscalCategory,
					})
					.from(invoiceItems)
					.leftJoin(
						serviceCatalogItems,
						and(
							eq(invoiceItems.priceListItemId, serviceCatalogItems.id),
							eq(serviceCatalogItems.organizationId, orgId),
						),
					)
					.where(
						and(
							eq(invoiceItems.organizationId, orgId),
							eq(invoiceItems.invoiceId, linkedInvoiceId),
						),
					);
				const isPureMedicalInvoice =
					invCategoryRows.length > 0 &&
					invCategoryRows.every((row) => {
						const category =
							row.itemCategory !== "medical_service"
								? row.itemCategory
								: (row.catalogCategory ?? row.itemCategory);
						return category === "medical_service" || category === "lab_work";
					});
				if (isPureMedicalInvoice) {
					trancheVatRate = taxation.vatRate;
				}
			}
			const trancheFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: contract.patientId,
				operationType: "income",
				taxationSystem: taxation.taxationSystem,
				cashierFullName,
				customerContact: patientContact ?? "",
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
						vatRate: trancheVatRate,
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

			// Номинал amountKopecks сохраняется неизменным; факт оплаты фиксируется в paidAmountKopecks по FIFO
			const existingTranchesById = new Map(allTranchesOrdered.map((t) => [t.id, t]));
			const updatedTranchesMap = new Map<string, typeof installmentTranches.$inferSelect>();
			for (const upd of plannedTrancheUpdates) {
				const prevTr = existingTranchesById.get(upd.id);
				const [savedTr] = await tx
					.update(installmentTranches)
					.set({
						amountKopecks: upd.nominalKop,
						paidAmountKopecks: upd.nextPaidKop,
						isPaid: upd.isPaid,
						paidAt: upd.isPaid ? now : (prevTr?.paidAt ?? null),
						status: upd.status,
						cashOperationId: prevTr?.cashOperationId ?? operation.id,
					})
					.where(
						and(
							eq(installmentTranches.id, upd.id),
							eq(installmentTranches.organizationId, orgId),
						),
					)
					.returning();
				if (savedTr) {
					updatedTranchesMap.set(savedTr.id, savedTr);
				}
			}

			const updatedTranche = updatedTranchesMap.get(tranche.id);
			if (!updatedTranche) {
				throw new Error("Не удалось обновить статус транша рассрочки");
			}

			const refreshedAllTranches = allTranchesOrdered.map(
				(t) => updatedTranchesMap.get(t.id) ?? t,
			);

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

			await recordAuditWithMetaInTx(tx, orgId, {
				entityType: "payment",
				entityId: paymentRecord.id,
				action: "installment_tranche_pay",
				reason: operationReasonText,
				actorUserId: effectiveOperatorId,
				patientId: contract.patientId,
				meta: {
					contractId: contract.id,
					trancheId: tranche.id,
					cashBoxId: targetBox.id,
					cashOperationId: operation.id,
					paymentMethod: paymentMethodCode,
					amountKopecks: serializeAuditMetaKopecks(paymentKopBig),
					isFullyPaid: isTrancheFullyPaid,
					affectedTranchesCount: plannedTrancheUpdates.length,
				},
			});

			return {
				kind: "ok" as const,
				tranche: updatedTranche,
				allTranches: refreshedAllTranches,
				contract: updatedContract,
				cashOperation: operation,
				payment: paymentRecord,
				paymentKop: paymentKopBig,
				paymentRub,
				isTrancheFullyPaid,
				clinicTz,
				now,
				isReplay: false,
			};
		})();

		if (result.kind === "tranche_not_found") {
			throw new InstallmentTranchePayError(
				404,
				"TrancheNotFound",
				"Транш рассрочки не найден.",
			);
		}
		if (result.kind === "already_paid") {
			throw new InstallmentTranchePayError(
				409,
				"AlreadyPaid",
				"Этот взнос рассрочки уже оплачен.",
			);
		}
		if (result.kind === "idempotency_conflict") {
			throw new InstallmentTranchePayError(
				409,
				"IdempotencyKeyConflict",
				"Этот Idempotency-Key уже использован для оплаты другого взноса или договора рассрочки.",
			);
		}
		if (result.kind === "contract_cancelled") {
			throw new InstallmentTranchePayError(
				409,
				"ContractCancelled",
				"Договор рассрочки отменён — оплата по нему недоступна.",
			);
		}
		if (result.kind === "invalid_amount") {
			throw new InstallmentTranchePayError(
				400,
				"ValidationError",
				"Сумма оплаты по рассрочке должна быть больше 0 ₽.",
			);
		}
		if (result.kind === "overpayment") {
			throw new InstallmentTranchePayError(
				422,
				"InstallmentOverpayment",
				`Сумма оплаты (${formatKopecksToRub(result.requestedKop)}) превышает остаток по договору рассрочки (${formatKopecksToRub(result.remainingContractKop)}).`,
				{
					requestedKopecks: bigintToSafeInstallmentKopecks(result.requestedKop),
					remainingContractKopecks: bigintToSafeInstallmentKopecks(result.remainingContractKop),
					remainingTrancheKopecks: bigintToSafeInstallmentKopecks(result.remainingTrancheKop),
				},
			);
		}
		if (result.kind === "contract_not_found") {
			throw new InstallmentTranchePayError(
				404,
				"ContractNotFound",
				"Договор рассрочки не найден.",
			);
		}
		if (result.kind === "explicit_box_not_found") {
			throw new InstallmentTranchePayError(
				404,
				"CashBoxNotFound",
				"Указанный кассовый счёт не найден.",
			);
		}
		if (result.kind === "cash_box_method_mismatch") {
			throw new InstallmentTranchePayError(
				422,
				"CashBoxPaymentMethodMismatch",
				"Выбранный кассовый счёт не подходит для указанного способа оплаты.",
			);
		}
		if (result.kind === "no_compatible_cash_box") {
			throw new InstallmentTranchePayError(
				422,
				"NoCompatibleCashBox",
				"Для выбранного способа оплаты нет подходящего открытого кассового счёта.",
			);
		}
		if (result.kind === "no_cash_box") {
			throw new InstallmentTranchePayError(
				400,
				"NoCashBox",
				"Кассовые счета организации не найдены.",
			);
		}
		if (result.kind !== "ok") {
			throw new InstallmentTranchePayError(
				500,
				"InstallmentPayError",
				"Не удалось оплатить транш рассрочки.",
			);
		}

		if (result.isReplay) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}

		const remainingTrancheDebtKopBig =
			BigInt(result.tranche.amountKopecks ?? 0n) > BigInt(result.tranche.paidAmountKopecks ?? 0n)
				? BigInt(result.tranche.amountKopecks ?? 0n) -
					BigInt(result.tranche.paidAmountKopecks ?? 0n)
				: 0n;
		const remainingTrancheDebtKop = bigintToSafeInstallmentKopecks(remainingTrancheDebtKopBig);
		const overdueSummary = computeContractOverdueSummary(
			result.allTranches,
			result.clinicTz,
			result.now,
			result.contract.status,
		);

		return {
			success: true,
			message: result.isTrancheFullyPaid
				? `Платёж по рассрочке на сумму ${formatKopecksToRub(result.paymentKop)} проведён.`
				: `Частичный платёж на сумму ${formatKopecksToRub(result.paymentKop)} принят. Остаток по взносу: ${formatKopecksToRub(remainingTrancheDebtKop)}.`,
			tranche: serializeInstallmentTrancheDto(
				result.tranche,
				result.clinicTz,
				result.now,
				result.contract.status,
			),
			tranches: result.allTranches.map((t) =>
				serializeInstallmentTrancheDto(t, result.clinicTz, result.now, result.contract.status),
			),
			contract: serializeInstallmentContractDto(result.contract, overdueSummary),
			cashOperation: result.cashOperation
				? {
						...result.cashOperation,
						amountRub: kopecksToRubles(
							bigintToSafeInstallmentKopecks(BigInt(result.cashOperation.amountKopecks ?? 0n)),
						),
					}
				: result.cashOperation,
			payment: result.payment,
			paymentKopecks: bigintToSafeInstallmentKopecks(result.paymentKop),
			paymentRub: result.paymentRub,
			isFullyPaid: result.isTrancheFullyPaid,
			isDuplicate: result.isReplay,
		};
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/installments/tranches/:id/pay",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "domain_managed",
		paramsSchema: trancheIdParamsSchema,
		bodySchema: payTrancheBodySchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректные параметры оплаты транша рассрочки.",
		onHandlerError: handleTranchePayMutationError,
		handler: handlePayTranche,
	});
}
