/**
 * installmentContractsRoutes.ts — Contract Creation (with 54-FZ Down Payment) & Queries.
 */

import {
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	nonNegativeMoneyRubSchema,
	positiveMoneyRubSchema,
	rublesToKopecks,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { randomInt } from "node:crypto";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantMutationContext,
} from "../../../core/routeFactories.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	fiscalReceiptQueue,
	installmentContracts,
	installmentTranches,
	patientInvoices,
	patients,
	payments,
} from "../../../db/schema.js";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../../security/cashboxAccessGuard.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { reconcileInvoiceBalanceInDb } from "../../billingRoutes/invoiceBalanceReconciler.js";
import {
	buildClinicTzInstallmentSchedule,
	computeContractOverdueSummary,
	resolveCashBoxPaymentMethod,
	resolveLockedCashBoxForInstallment,
	serializeInstallmentContractDto,
	serializeInstallmentTrancheDto,
} from "./installmentHelpers.js";

const createContractBodySchema = z
	.object({
		patientId: z.string().uuid("Идентификатор пациента должен быть корректным UUID"),
		treatmentPlanId: z.string().uuid().optional().nullable(),
		invoiceId: z.string().uuid().optional().nullable(),
		visitId: z.string().uuid().optional().nullable(),
		totalAmountRub: positiveMoneyRubSchema,
		downPaymentRub: nonNegativeMoneyRubSchema.default(0),
		monthsCount: z
			.union([
				z.literal(3),
				z.literal(6),
				z.literal(10),
				z.literal(12),
				z.literal(18),
				z.literal(24),
			])
			.default(6),
		notes: z.string().trim().max(1000).optional().nullable(),
		startDateIso: z.string().optional(),
		paymentMethod: z.enum(["cash", "card", "sbp", "online"]).optional(),
		cashBoxId: z.string().uuid().optional(),
		operatorId: z.string().uuid().optional(),
		clientMutationId: z.string().trim().optional(),
		idempotencyKey: z.string().trim().optional(),
	})
	.strict();

const listContractsQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		status: z.string().trim().max(64).optional(),
	})
	.strict();

const contractIdParamsSchema = z
	.object({ id: z.string().uuid("Идентификатор договора рассрочки должен быть корректным UUID") })
	.strict();

class InstallmentDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "InstallmentDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

function handleInstallmentMutationError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof InstallmentDomainError) {
		reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	if (err instanceof RangeError) {
		reply.request.log.warn(
			{ err },
			"Rejected installment contract creation due to invalid startDateIso",
		);
		reply.code(400).send({
			error: "ValidationError",
			message: err.message || "Некорректная дата начала графика рассрочки.",
		});
		return true;
	}
	return false;
}

export function registerInstallmentContractsRoutes(app: FastifyInstance): void {
	const handleCreateContract = async ({
		tx,
		organizationId: orgId,
		idempotencyKey: headerIdempotencyKey,
		body,
		request,
		reply,
	}: TenantMutationContext<undefined, undefined, typeof createContractBodySchema>) => {
		const {
			patientId,
			treatmentPlanId,
			invoiceId,
			visitId,
			totalAmountRub,
			downPaymentRub,
			monthsCount,
			notes,
			startDateIso,
			paymentMethod,
			cashBoxId,
			operatorId,
			clientMutationId,
			idempotencyKey: bodyIdempotencyKey,
		} = body;

		const rawKey =
			headerIdempotencyKey ||
			clientMutationId ||
			bodyIdempotencyKey;

		if (!rawKey) {
			reply.code(400);
			return {
				error: "IdempotencyKeyRequired",
				message:
					"Для оформления договора рассрочки обязателен заголовок Idempotency-Key или поле clientMutationId.",
			};
		}

		if (!isValidUuid(rawKey)) {
			reply.code(400);
			return {
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			};
		}
		const idempotencyKey = rawKey;

		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);

		if (downPaymentRub >= totalAmountRub) {
			reply.code(400);
			return {
				error: "InvalidDownPayment",
				message: "Первоначальный взнос не может быть равен или превышать полную стоимость рассрочки.",
			};
		}

		const totalKop = rublesToKopecks(totalAmountRub);
		const downPaymentKop = rublesToKopecks(downPaymentRub);
		const remainingKop = totalKop - downPaymentKop;

		const result = await (async () => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':installment_contract:' || ${idempotencyKey}))`,
			);

			const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
			const now = new Date();

			const idempTag = `[idempotency:${idempotencyKey}]`;
			const [existingContract] = await tx
				.select()
				.from(installmentContracts)
				.where(
					and(
						eq(installmentContracts.organizationId, orgId),
						sql`starts_with(coalesce(${installmentContracts.notes}, ''), ${idempTag})`,
					),
				)
				.limit(1);

			if (existingContract) {
				const existingTranches = await tx
					.select()
					.from(installmentTranches)
					.where(
						and(
							eq(installmentTranches.contractId, existingContract.id),
							eq(installmentTranches.organizationId, orgId),
						),
					)
					.orderBy(installmentTranches.trancheNumber);

				return {
					kind: "ok" as const,
					contract: existingContract,
					tranches: existingTranches,
					downPaymentOperation: undefined,
					downPaymentPayment: undefined,
					clinicTz,
					now,
					isDuplicate: true,
				};
			}

		const schedule = buildClinicTzInstallmentSchedule(
			BigInt(remainingKop),
			monthsCount,
			clinicTz,
			startDateIso,
			now,
		);

			const [patient] = await tx
				.select()
				.from(patients)
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
				.limit(1);

			if (!patient) {
				return { kind: "patient_not_found" as const };
			}

			// Canonical lock order: cashBoxes -> cashBoxShifts -> patientInvoices -> payments -> installmentContracts
			let targetBox: typeof cashBoxes.$inferSelect | undefined;
			if (downPaymentKop > 0) {
				const boxRes = await resolveLockedCashBoxForInstallment(
					tx,
					orgId,
					cashBoxId,
					"main",
					paymentMethod,
				);
				if (!boxRes.ok) {
					return { kind: boxRes.kind };
				}
				targetBox = boxRes.box;
			}

			let lockedInvoice: {
				id: string;
				patientId: string;
				status: string;
				totalPriceKopecks: bigint | null;
			} | null = null;
			if (invoiceId) {
				const [inv] = await tx
					.select({
						id: patientInvoices.id,
						patientId: patientInvoices.patientId,
						status: patientInvoices.status,
						totalPriceKopecks: patientInvoices.totalPriceKopecks,
					})
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, invoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.orderBy(asc(patientInvoices.id))
					.for("update")
					.limit(1);
				if (!inv || inv.patientId !== patientId) {
					return { kind: "invoice_not_found" as const, invoiceId };
				}
				if (
					inv.status === "paid" ||
					inv.status === "paid_warranty" ||
					inv.status === "refunded" ||
					inv.status === "voided" ||
					inv.status === "cancelled"
				) {
					return {
						kind: "invoice_already_settled" as const,
						invoiceId: inv.id,
						status: inv.status,
					};
				}
				lockedInvoice = inv;
			}

			await assertAccountingPeriodOpen(tx, orgId, now);
			const contractYear = getClinicWallClockParts(now, clinicTz).year;
			const contractNumber = `РАСС-${contractYear}-${randomInt(100000, 1000000)}`;
			const invoiceTag = lockedInvoice ? ` [invoice:${lockedInvoice.id}]` : "";
			const compositeNotes = `[idempotency:${idempotencyKey}]${invoiceTag} ${notes || ""}`.trim();

			const [contract] = await tx
				.insert(installmentContracts)
				.values({
					organizationId: orgId,
					patientId,
					treatmentPlanId: treatmentPlanId ?? null,
					invoiceId: lockedInvoice?.id ?? null,
					contractNumber,
					totalAmountKopecks: BigInt(totalKop),
					downPaymentKopecks: BigInt(downPaymentKop),
					monthsCount,
					paidAmountKopecks: BigInt(downPaymentKop),
					remainingAmountKopecks: BigInt(remainingKop),
					status: "active",
					signedAt: now,
					notes: compositeNotes,
				})
				.returning();

			if (!contract) {
				throw new Error("Не удалось создать договор рассрочки");
			}

			const tranchesToInsert: Array<typeof installmentTranches.$inferInsert> = [];

			if (downPaymentKop > 0) {
				tranchesToInsert.push({
					contractId: contract.id,
					organizationId: orgId,
					trancheNumber: 0,
					amountKopecks: BigInt(downPaymentKop),
					paidAmountKopecks: BigInt(downPaymentKop),
					dueDate: now,
					paidAt: now,
					isPaid: true,
					status: "paid",
				});
			}

			tranchesToInsert.push(
				...schedule.map((item) => ({
					contractId: contract.id,
					organizationId: orgId,
					trancheNumber: item.monthIndex,
					amountKopecks: item.amountKopecks,
					paidAmountKopecks: 0n,
					dueDate: item.dueDate,
					isPaid: false,
					status: "pending",
				})),
			);

			const createdTranches = await tx
				.insert(installmentTranches)
				.values(tranchesToInsert)
				.returning();

			let downPaymentOperation: typeof cashOperations.$inferSelect | undefined;
			let downPaymentPayment: typeof payments.$inferSelect | undefined;

			if (downPaymentKop > 0 && targetBox) {
				const downPaymentKopBig = BigInt(downPaymentKop);
				const beforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
				const afterKop = beforeKop + downPaymentKopBig;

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

				await tx
					.update(cashBoxes)
					.set({
						balanceKopecks: afterKop,
						updatedAt: now,
					})
					.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)));

				if (activeShift) {
					const prevIncomeKop = BigInt(activeShift.incomeTotalKopecks ?? 0n);
					const nextIncomeKop = prevIncomeKop + downPaymentKopBig;
					await tx
						.update(cashBoxShifts)
						.set({
							incomeTotalKopecks: nextIncomeKop,
							updatedAt: now,
						})
						.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
				}

				const reasonText = `Первоначальный взнос по договору рассрочки ${contractNumber}`;

				const [op] = await tx
					.insert(cashOperations)
					.values({
						organizationId: orgId,
						cashBoxId: targetBox.id,
						shiftId: activeShift?.id ?? null,
						operationType: "income",
						amountKopecks: downPaymentKopBig,
						balanceBeforeKopecks: beforeKop,
						balanceAfterKopecks: afterKop,
						reasonText,
						patientId,
						invoiceId: lockedInvoice?.id ?? null,
						operatorId: operatorId ?? null,
						metadata: {
							contractId: contract.id,
							type: "down_payment",
							idempotencyKey,
						},
					})
					.returning();
				downPaymentOperation = op;

				const paymentMethodCode = resolveCashBoxPaymentMethod(targetBox);
				const [payRecord] = await tx
					.insert(payments)
					.values({
						organizationId: orgId,
						patientId,
						visitId: visitId ?? null,
						amountKopecks: downPaymentKopBig,
						method: paymentMethodCode,
						status: "paid",
						documentId: contract.id,
						invoiceId: lockedInvoice?.id ?? null,
						installmentContractId: contract.id,
						clientMutationId: `downpay-${contract.id}`,
						note: reasonText,
						paidAt: now,
					})
					.returning();
				if (payRecord) {
					downPaymentPayment = payRecord;

					const taxation = await resolveAcquiringFiscalTaxationInTx(tx, orgId, null);
					const cashierFullName = await resolveEffectiveCashierFullName(tx, orgId);
					const downpayFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
						patientId,
						operationType: "income",
						taxationSystem: taxation.taxationSystem,
						cashierFullName,
						customerContact: "",
						customerName: patient.fullName,
						totalKopecks: downPaymentKop,
						cashKopecks: paymentMethodCode === "cash" ? downPaymentKop : 0,
						electronicCardKopecks: paymentMethodCode === "card" ? downPaymentKop : 0,
						sbpKopecks: paymentMethodCode === "online" ? downPaymentKop : 0,
						prepaidKopecks: 0,
						items: [
							{
								name: `Первоначальный взнос по договору рассрочки ${contractNumber}`,
								priceKopecks: downPaymentKop,
								quantity: 1,
								amountKopecks: downPaymentKop,
								subject: "payment",
								method: "prepayment",
								vatRate: taxation.advanceVatRate,
								measure: "piece",
							},
						],
					});

					await tx.insert(fiscalReceiptQueue).values({
						organizationId: orgId,
						paymentId: payRecord.id,
						visitId: visitId ?? null,
						clientMutationId: `downpay-${contract.id}`,
						receiptType: "income",
						status: "pending_print",
						payloadJson: {
							...downpayFfdPayload,
							clientMutationId: `downpay-${contract.id}`,
							method: paymentMethodCode,
							patientId,
							contractNumber,
							note: reasonText,
						},
						retryCount: 0,
					});
				}
			}

			if (downPaymentOperation && downPaymentKop > 0) {
				await tx
					.update(installmentTranches)
					.set({ cashOperationId: downPaymentOperation.id })
					.where(
						and(
							eq(installmentTranches.contractId, contract.id),
							eq(installmentTranches.organizationId, orgId),
							eq(installmentTranches.trancheNumber, 0),
						),
					);
				const tr0 = createdTranches.find((t) => t.trancheNumber === 0);
				if (tr0) {
					tr0.cashOperationId = downPaymentOperation.id;
				}
			}

			if (lockedInvoice && downPaymentKop > 0) {
				await reconcileInvoiceBalanceInDb(tx, orgId, lockedInvoice.id);
			}

			return {
				kind: "ok" as const,
				contract,
				tranches: createdTranches,
				downPaymentOperation,
				downPaymentPayment,
				clinicTz,
				now,
				isDuplicate: false,
			};
		})();

		if (result.kind === "patient_not_found") {
			throw new InstallmentDomainError(
				404,
				"PatientNotFound",
				"Пациент для оформления рассрочки не найден.",
			);
		}
		if (result.kind === "invoice_not_found") {
			throw new InstallmentDomainError(
				404,
				"InvoiceNotFound",
				`Счёт (${result.invoiceId}) для привязки рассрочки не найден.`,
			);
		}
		if (result.kind === "invoice_already_settled") {
			throw new InstallmentDomainError(
				409,
				"InvoiceAlreadySettled",
				`Невозможно оформить рассрочку на счёт со статусом «${result.status}».`,
			);
		}
		if (result.kind === "cash_box_method_mismatch") {
			throw new InstallmentDomainError(
				422,
				"CashBoxPaymentMethodMismatch",
				"Выбранный кассовый счёт не подходит для указанного способа оплаты.",
			);
		}
		if (result.kind === "no_compatible_cash_box") {
			throw new InstallmentDomainError(
				422,
				"NoCompatibleCashBox",
				"Для выбранного способа оплаты нет подходящего открытого кассового счёта.",
			);
		}
		if (result.kind === "explicit_box_not_found" || result.kind === "no_cash_box") {
			throw new InstallmentDomainError(
				404,
				"CashBoxNotFound",
				"Указанный кассовый счет для первоначального взноса не найден.",
			);
		}
		if (result.kind !== "ok") {
			throw new InstallmentDomainError(
				500,
				"InstallmentCreateError",
				"Не удалось оформить договор рассрочки.",
			);
		}

		if (result.isDuplicate) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}

		const overdueSummary = computeContractOverdueSummary(
			result.tranches,
			result.clinicTz,
			result.now,
			result.contract.status,
		);

		return {
			success: true,
			message: `Договор рассрочки ${result.contract.contractNumber} на ${monthsCount} мес. оформлен.`,
			contract: serializeInstallmentContractDto(result.contract, overdueSummary),
			tranches: result.tranches.map((t) =>
				serializeInstallmentTrancheDto(t, result.clinicTz, result.now, result.contract.status),
			),
			downPaymentOperation: result.downPaymentOperation,
			downPaymentPayment: result.downPaymentPayment,
			isDuplicate: Boolean(result.isDuplicate),
		};
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/installments",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createContractBodySchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректные параметры договора рассрочки.",
		onHandlerError: handleInstallmentMutationError,
		handler: async (ctx) => {
			const out = await handleCreateContract(ctx);
			if (!ctx.reply.sent && out !== undefined) {
				ctx.reply.code(out.isDuplicate ? 200 : 201);
			}
			return out;
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/installments",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: { requireStaffToken: true },
		querySchema: listContractsQuerySchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректные параметры фильтрации договоров рассрочки.",
		handler: async ({ tx, organizationId: orgId, query: filter }) => {
			const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
			const now = new Date();
			const filterWantsOverdue = filter.status === "overdue";

			const conditions = [eq(installmentContracts.organizationId, orgId)];
			if (filter.patientId) {
				conditions.push(eq(installmentContracts.patientId, filter.patientId));
			}
			if (filter.status && !filterWantsOverdue) {
				conditions.push(eq(installmentContracts.status, filter.status));
			}

			const contractsList = await tx
				.select({
					contract: installmentContracts,
					patientName: patients.fullName,
					patientPhone: patients.phone,
				})
				.from(installmentContracts)
				.innerJoin(
					patients,
					and(
						eq(patients.id, installmentContracts.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.where(and(...conditions))
				.orderBy(desc(installmentContracts.createdAt));

			const contractIds = contractsList.map((row) => row.contract.id);
			const tranchesByContract = new Map<string, Array<typeof installmentTranches.$inferSelect>>();
			if (contractIds.length > 0) {
				const allTranches = await tx
					.select()
					.from(installmentTranches)
					.where(
						and(
							eq(installmentTranches.organizationId, orgId),
							inArray(installmentTranches.contractId, contractIds),
						),
					)
					.orderBy(asc(installmentTranches.trancheNumber), asc(installmentTranches.id));
				for (const tr of allTranches) {
					const bucket = tranchesByContract.get(tr.contractId);
					if (bucket) {
						bucket.push(tr);
					} else {
						tranchesByContract.set(tr.contractId, [tr]);
					}
				}
			}

			const serializedContracts = contractsList
				.map((row) => {
					const rowTranches = tranchesByContract.get(row.contract.id) ?? [];
					const overdueSummary = computeContractOverdueSummary(
						rowTranches,
						clinicTz,
						now,
						row.contract.status,
					);
					return {
						...row,
						contract: serializeInstallmentContractDto(row.contract, overdueSummary),
					};
				})
				.filter((row) => (!filterWantsOverdue ? true : row.contract.status === "overdue"));

			return { success: true, data: serializedContracts, total: serializedContracts.length };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/installments/:id",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: { requireStaffToken: true },
		paramsSchema: contractIdParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор договора рассрочки.",
		handler: async ({ tx, organizationId: orgId, params, reply }) => {
			const [contract] = await tx
				.select({
					contract: installmentContracts,
					patientName: patients.fullName,
					patientPhone: patients.phone,
				})
				.from(installmentContracts)
				.innerJoin(
					patients,
					and(
						eq(patients.id, installmentContracts.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.where(and(eq(installmentContracts.id, params.id), eq(installmentContracts.organizationId, orgId)))
				.limit(1);

			if (!contract) {
				reply.code(404);
				return {
					error: "InstallmentNotFound",
					message: "Договор рассрочки не найден.",
				};
			}

			const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
			const now = new Date();
			const tranches = await tx
				.select()
				.from(installmentTranches)
				.where(
					and(
						eq(installmentTranches.contractId, contract.contract.id),
						eq(installmentTranches.organizationId, orgId),
					),
				)
				.orderBy(asc(installmentTranches.trancheNumber), asc(installmentTranches.id));

			const overdueSummary = computeContractOverdueSummary(
				tranches,
				clinicTz,
				now,
				contract.contract.status,
			);

			return {
				success: true,
				data: {
					...contract,
					contract: serializeInstallmentContractDto(contract.contract, overdueSummary),
					tranches: tranches.map((t) =>
						serializeInstallmentTrancheDto(t, clinicTz, now, contract.contract.status),
					),
				},
			};
		},
	});
}
