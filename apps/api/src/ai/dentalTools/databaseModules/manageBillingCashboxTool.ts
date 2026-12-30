/**
 * manageBillingCashboxTool.ts — Domain multiplexer for cashboxes, shifts, operations,
 * split-tender payments (`processCashboxPayment`), strict refunds (`executeCashRefundTransaction`),
 * clinic expenses, installment contracts, and family wallet reconciliation.
 *
 * Mandate 8bm:
 * - Strict integer *Kopecks (BIGINT), zero float `/ 100`.
 * - Refunds strictly in status `"refunded"`, cashless refunds NEVER hit `"main"`,
 *   100% refund reverts `treatment_items` via SSOT `executeCashRefundTransaction`.
 * - Non-solo doctor strictly denied (403 FORBIDDEN_ROLE).
 * - Payment, refund, shift close, and expense recording are HARD_LOCK actions (2-phase confirm).
 */

import { basisPointsFromPercent, kopecksToRubles } from "@dental/shared";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashBoxShifts,
	cashExpenseReasons,
	cashOperations,
	dmsBillingRegistries,
	dmsGuaranteeLetters,
	familyGroups,
	installmentContracts,
	installmentTranches,
	insuranceContracts,
	patientInvoices,
	patients,
} from "../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import { processCashboxPayment } from "../../../routes/cashbox/cashboxPaymentProcessor.js";
import { reconcileSingleShift } from "../../../routes/cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import { executeCashRefundTransaction } from "../../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { checkAndAutoCloseExpiredShifts } from "../../../routes/shifts/shiftAutoCloseService.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	buildConflictOutcome,
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkCashboxStaffAllowed,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	createMutationIdempotencyKey,
	formatMoney,
	readActionName,
	resolvePatientId,
} from "./domainToolGuards.js";

const READ_ACTIONS = new Set([
	"list_cashboxes",
	"list_shifts",
	"list_operations",
	"list_expenses",
	"list_installments",
	"get_family_wallet",
	"insurance_registry",
]);

const HARD_LOCK_ACTIONS = new Set([
	"record_payment",
	"refund_payment",
	"close_shift",
	"record_expense",
	"apply_discount",
	"issue_invoice",
	"void_invoice",
]);

export const manageBillingCashboxSchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("list_cashboxes") }).strict(),
	z.object({
		action: z.literal("list_shifts"),
		limit: z.number().int().min(1).max(30).default(15),
	}).strict(),
	z.object({
		action: z.literal("list_operations"),
		cashBoxId: z.string().uuid().optional(),
		operationType: z.enum(["income", "expense", "introduction", "withdrawal", "transfer"]).optional(),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("open_shift"),
		idempotencyKey: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("close_shift"),
		countedCashKopecks: z.number().int().nonnegative().optional(),
		note: z.string().max(400).optional(),
		idempotencyKey: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("record_payment"),
		patientId: z.string().uuid().optional(),
		invoiceId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		amountKopecks: z.number().int().nonnegative(),
		method: z.enum(["cash", "card", "sbp", "deposit", "family_wallet", "split", "warranty"]),
		splitTenders: z.array(z.object({
			method: z.enum(["cash", "card", "sbp", "deposit", "family_wallet", "loyalty"]),
			amountKopecks: z.number().int().positive(),
		}).strict()).max(6).optional(),
		note: z.string().max(400).optional(),
		idempotencyKey: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("refund_payment"),
		patientId: z.string().uuid().optional(),
		invoiceId: z.string().uuid().optional(),
		paymentId: z.string().uuid().optional(),
		cashBoxId: z.string().uuid().optional(),
		amountKopecks: z.number().int().positive(),
		method: z.enum(["cash", "card", "sbp", "advance_deposit", "bank_transfer"]),
		reasonText: z.string().trim().min(2).max(400),
		refundedItemIds: z.array(z.string().uuid()).max(30).optional(),
		idempotencyKey: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_expenses"),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("record_expense"),
		amountKopecks: z.number().int().positive(),
		paymentMethod: z.enum(["cash", "bank_transfer"]).default("cash"),
		reasonCode: z.number().int().min(1).max(999).default(10),
		reasonText: z.string().trim().min(2).max(400),
		idempotencyKey: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_installments"),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(30).default(20),
	}).strict(),
	z.object({
		action: z.literal("get_family_wallet"),
		patientId: z.string().uuid().optional(),
	}).strict(),
	z.object({
		action: z.literal("apply_discount"),
		invoiceId: z.string().uuid(),
		discountPercent: z.number().min(0).max(100).optional(),
		discountKopecks: z.number().int().nonnegative().optional(),
		reason: z.string().trim().min(2).max(400),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("issue_invoice"),
		invoiceId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("void_invoice"),
		invoiceId: z.string().uuid(),
		reason: z.string().trim().min(2).max(400),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("insurance_registry"),
		patientId: z.string().uuid().optional(),
		insurerId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(40).default(20),
	}).strict(),
]);

export type ManageBillingCashboxInput = z.infer<typeof manageBillingCashboxSchema>;

function calculatePercentDiscountKopecksBigInt(
	amountKopecks: bigint,
	percent: number,
): bigint {
	if (amountKopecks <= 0n || !Number.isFinite(percent) || percent <= 0) {
		return 0n;
	}
	const safePercent = Math.min(100, percent);
	if (safePercent >= 100) {
		return amountKopecks;
	}
	const basisPoints = BigInt(basisPointsFromPercent(safePercent));
	if (basisPoints <= 0n) {
		return 0n;
	}
	if (basisPoints >= 10_000n) {
		return amountKopecks;
	}
	return (amountKopecks * basisPoints + 5_000n) / 10_000n;
}

export async function handleManageBillingCashbox(
	args: ManageBillingCashboxInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;
	const isRead = READ_ACTIONS.has(args.action);

	// Mandate 8n: non-solo doctor has zero access to cashbox shifts/POS/expenses/refunds.
	const staffDenied = checkCashboxStaffAllowed(context, args.action);
	if (staffDenied) return staffDenied;

	const permDenied = await checkToolPermissionWithOverrides(
		context,
		isRead ? "finance.read" : "finance.write",
		{ allowSoloDoctorOverride: true },
	);
	if (permDenied) return permDenied;

	switch (args.action) {
		case "list_cashboxes": {
			return withTenantReadCtx(orgId, async (tx) => {
					const boxes = await tx
						.select()
						.from(cashBoxes)
						.where(eq(cashBoxes.organizationId, orgId))
						.orderBy(asc(cashBoxes.displayOrder));
					return {
						success: true,
						count: boxes.length,
						cashBoxes: boxes.map((b) => {
							const money = formatMoney(b.balanceKopecks);
							return {
								id: b.id,
								name: b.name,
								type: b.type,
								isMain: b.isMain,
								isCashless: b.isCashless,
								balanceKopecks: money.kopecks,
								balanceFormatted: money.formatted,
							};
						}),
						message: `Активных кассовых счетов: ${boxes.length}.`,
					};
				});
		}

		case "list_shifts": {
			return withTenantReadCtx(orgId, async (tx) => {
					const rows = await tx
						.select()
						.from(cashBoxShifts)
						.where(eq(cashBoxShifts.organizationId, orgId))
						.orderBy(desc(cashBoxShifts.openedAt))
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						shifts: rows.map((s) => ({
							id: s.id,
							cashBoxId: s.cashBoxId,
							shiftNumber: s.shiftNumber,
							status: s.status,
							openedAt: s.openedAt.toISOString(),
							closedAt: s.closedAt ? s.closedAt.toISOString() : null,
							startBalanceKopecks: s.startBalanceKopecks.toString(),
							incomeTotalKopecks: s.incomeTotalKopecks.toString(),
							incomeTotalFormatted: formatMoney(s.incomeTotalKopecks).formatted,
							expenseTotalKopecks: s.expenseTotalKopecks.toString(),
							expenseTotalFormatted: formatMoney(s.expenseTotalKopecks).formatted,
							zReportNumber: s.zReportNumber,
						})),
						message: `Найдено кассовых смен: ${rows.length}.`,
					};
				});
		}

		case "list_operations": {
			return withTenantReadCtx(orgId, async (tx) => {
					const conds = [eq(cashOperations.organizationId, orgId)];
					if (args.cashBoxId) conds.push(eq(cashOperations.cashBoxId, args.cashBoxId));
					if (args.operationType) conds.push(eq(cashOperations.operationType, args.operationType));
					const rows = await tx
						.select()
						.from(cashOperations)
						.where(and(...conds))
						.orderBy(desc(cashOperations.createdAt))
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						operations: rows.map((op) => ({
							id: op.id,
							cashBoxId: op.cashBoxId,
							shiftId: op.shiftId,
							operationType: op.operationType,
							amountKopecks: op.amountKopecks.toString(),
							amountFormatted: formatMoney(op.amountKopecks).formatted,
							balanceAfterKopecks: op.balanceAfterKopecks.toString(),
							reasonCode: op.reasonCode,
							reasonText: op.reasonText,
							createdAt: op.createdAt.toISOString(),
						})),
						message: `Найдено кассовых операций: ${rows.length}.`,
					};
				});
		}

		case "open_shift": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"открытие кассовых смен клиники",
			);
			if (guard) return guard;
			const operatorId = context.userId ?? context.doctorId;
			if (!operatorId) {
				return buildValidationOutcome("Для открытия кассовой смены нужен идентификатор сотрудника.");
			}
			return withTenantWriteCtx(orgId, async (tx) => {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_box_shifts_lock'))`,
				);
				await checkAndAutoCloseExpiredShifts(tx, orgId);
				await ensureOrganizationCashBoxes(tx, orgId);
				const boxes = await tx
					.select()
					.from(cashBoxes)
					.where(eq(cashBoxes.organizationId, orgId));
				const boxIds = boxes.map((b) => b.id);
				const openShifts =
					boxIds.length > 0
						? await tx
								.select()
								.from(cashBoxShifts)
								.where(
									and(
										eq(cashBoxShifts.organizationId, orgId),
										eq(cashBoxShifts.status, "open"),
										inArray(cashBoxShifts.cashBoxId, boxIds),
									),
								)
						: [];
				const openByBox = new Map(openShifts.map((s) => [s.cashBoxId, s]));
				const opened: Array<{ id: string; cashBoxId: string; shiftNumber: number; status: string }> = [];
				for (const box of boxes) {
					const existing = openByBox.get(box.id);
					if (existing) {
						opened.push({
							id: existing.id,
							cashBoxId: existing.cashBoxId,
							shiftNumber: existing.shiftNumber,
							status: existing.status,
						});
						continue;
					}
					const [last] = await tx
						.select({ shiftNumber: cashBoxShifts.shiftNumber })
						.from(cashBoxShifts)
						.where(and(eq(cashBoxShifts.organizationId, orgId), eq(cashBoxShifts.cashBoxId, box.id)))
						.orderBy(desc(cashBoxShifts.shiftNumber))
						.limit(1);
					const [created] = await tx
						.insert(cashBoxShifts)
						.values({
							organizationId: orgId,
							cashBoxId: box.id,
							shiftNumber: (last?.shiftNumber ?? 0) + 1,
							status: "open",
							openedAt: new Date(),
							openedByUserId: operatorId,
							startBalanceKopecks: box.balanceKopecks,
							incomeTotalKopecks: 0n,
							expenseTotalKopecks: 0n,
						})
						.returning();
					if (created) {
						opened.push({
							id: created.id,
							cashBoxId: created.cashBoxId,
							shiftNumber: created.shiftNumber,
							status: created.status,
						});
					}
				}
				return {
					success: true,
					openedShiftsCount: opened.length,
					shifts: opened,
					message: `Кассовые смены открыты (${opened.length} счетов).`,
				};
			});
		}

		case "close_shift": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"закрытие открытых кассовых смен и формирование отчёта",
			);
			if (guard) return guard;
			const operatorId = context.userId ?? context.doctorId ?? null;
			return withTenantWriteCtx(orgId, async (tx) => {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_box_shifts_lock'))`,
				);
				const openShifts = await tx
					.select()
					.from(cashBoxShifts)
					.where(and(eq(cashBoxShifts.organizationId, orgId), eq(cashBoxShifts.status, "open")));
				if (openShifts.length === 0) {
					return {
						success: true,
						closedShiftsCount: 0,
						message: "Открытых кассовых смен нет.",
					};
				}
				const boxes = await tx
					.select()
					.from(cashBoxes)
					.where(eq(cashBoxes.organizationId, orgId));
				const boxById = new Map(boxes.map((b) => [b.id, b]));
				const now = new Date();
				const closedSummaries: Array<{
					id: string;
					cashBoxId: string;
					zReportNumber: string;
					isBalanced: boolean;
					incomeCashKopecks: string;
					incomeElectronicKopecks: string;
					incomeSbpKopecks: string;
					returnTotalKopecks: string;
				}> = [];
				for (const shift of openShifts) {
					const box = boxById.get(shift.cashBoxId);
					const reconciled = await reconcileSingleShift(
						tx,
						orgId,
						shift,
						box,
						{
							...(box?.type === "main" && args.countedCashKopecks !== undefined
								? { countedCashRub: kopecksToRubles(args.countedCashKopecks) }
								: {}),
						},
						operatorId,
						now,
					);
					const closingBal =
						box?.type === "main" && args.countedCashKopecks !== undefined
							? BigInt(args.countedCashKopecks)
							: (box?.balanceKopecks ?? shift.startBalanceKopecks);
					const totalIncomeKop =
						reconciled.totalsKopecks.incomeCashKop +
						reconciled.totalsKopecks.incomeElectronicKop +
						reconciled.totalsKopecks.incomeSbpKop +
						reconciled.totalsKopecks.advanceOffsetKop +
						reconciled.totalsKopecks.insuranceTotalKop;
					const totalExpenseKop =
						reconciled.totalsKopecks.returnTotalKop +
						reconciled.totalsKopecks.operationalExpenseKop;
					await tx
						.update(cashBoxShifts)
						.set({
							status: "closed",
							closedAt: now,
							closedByUserId: operatorId,
							closingBalanceKopecks: closingBal,
							incomeTotalKopecks: totalIncomeKop > 0n ? totalIncomeKop : shift.incomeTotalKopecks,
							expenseTotalKopecks: totalExpenseKop > 0n ? totalExpenseKop : shift.expenseTotalKopecks,
							zReportNumber: reconciled.zReportNumber,
							zReportData: {
								...reconciled.zReportData,
								...(args.note ? { note: args.note } : {}),
								closedVia: "assistant",
							},
							updatedAt: now,
						})
						.where(and(eq(cashBoxShifts.id, shift.id), eq(cashBoxShifts.organizationId, orgId)));
					closedSummaries.push({
						id: shift.id,
						cashBoxId: shift.cashBoxId,
						zReportNumber: reconciled.zReportNumber,
						isBalanced: reconciled.isBalanced,
						incomeCashKopecks: reconciled.totalsKopecks.incomeCashKop.toString(),
						incomeElectronicKopecks: reconciled.totalsKopecks.incomeElectronicKop.toString(),
						incomeSbpKopecks: reconciled.totalsKopecks.incomeSbpKop.toString(),
						returnTotalKopecks: reconciled.totalsKopecks.returnTotalKop.toString(),
					});
				}
				return {
					success: true,
					closedShiftsCount: closedSummaries.length,
					closedShiftIds: closedSummaries.map((s) => s.id),
					reconciliation: closedSummaries,
					message: `Закрыто кассовых смен: ${closedSummaries.length}. Итоги сверены по кассовой книге без блокировок.`,
				};
			});
		}

		case "record_payment": {
			const money = formatMoney(args.amountKopecks);
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`приём оплаты ${money.formatted} (способ: ${args.method})`,
			);
			if (guard) return guard;
			const idempKey = createMutationIdempotencyKey(args.idempotencyKey);
			const patientId = resolvePatientId(args.patientId, context);
			const payload = {
				...(patientId ? { patientId } : { isRetailSale: true }),
				...(args.invoiceId ? { invoiceId: args.invoiceId } : {}),
				...(args.visitId ? { visitId: args.visitId } : {}),
				amountKopecks: args.amountKopecks,
				method: args.method,
				...(args.splitTenders ? { splitTenders: args.splitTenders } : {}),
				...(args.note ? { note: args.note } : {}),
				idempotencyKey: idempKey,
				clientMutationId: idempKey,
				cashierUserId: context.userId ?? context.doctorId,
			};
			const outcome = await processCashboxPayment(orgId, payload, idempKey);
			if (outcome.statusCode !== 200) {
				return {
					success: false,
					code: "CONFLICT",
					statusCode: outcome.statusCode,
					error: outcome.body.error,
					message: outcome.body.message,
					recoverable: true,
				};
			}
			return {
				success: true,
				patientId: patientId ?? undefined,
				idempotencyKey: idempKey,
				amountKopecks: money.kopecks,
				amountFormatted: money.formatted,
				paymentData: outcome.body.data,
				message: `Оплата ${money.formatted} проведена через кассу.`,
			};
		}

		case "refund_payment": {
			const money = formatMoney(args.amountKopecks);
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`возврат ${money.formatted} (${args.method}, причина: «${args.reasonText}»)`,
			);
			if (guard) return guard;
			const idempKey = createMutationIdempotencyKey(args.idempotencyKey);
			const refundRes = await executeCashRefundTransaction(orgId, {
				cashBoxId: args.cashBoxId,
				refundKop: args.amountKopecks,
				amountRub: kopecksToRubles(args.amountKopecks),
				method: args.method,
				reasonText: args.reasonText,
				operatorId: context.userId ?? context.doctorId,
				invoiceId: args.invoiceId,
				paymentId: args.paymentId,
				patientId: resolvePatientId(args.patientId, context) ?? undefined,
				refundedItemIds: args.refundedItemIds,
				effectiveMutationId: idempKey,
			});
			if (refundRes.kind !== "ok" && refundRes.kind !== "replay") {
				return buildConflictOutcome(`Возврат не выполнен (${refundRes.kind}). Проверьте остаток и счёт списания.`);
			}
			return {
				success: true,
				refundKind: refundRes.kind,
				refundPaymentId: refundRes.refundPaymentId,
				queuedReceiptId: refundRes.queuedReceiptId,
				amountKopecks: money.kopecks,
				amountFormatted: money.formatted,
				cashBoxId: refundRes.cashBox?.id,
				cashBoxType: refundRes.cashBox?.type,
				message: `Возврат ${money.formatted} выполнен в статусе refunded.`,
			};
		}

		case "list_expenses": {
			return withTenantReadCtx(orgId, async (tx) => {
					const rows = await tx
						.select()
						.from(cashOperations)
						.where(
							and(
								eq(cashOperations.organizationId, orgId),
								eq(cashOperations.operationType, "expense"),
							),
						)
						.orderBy(desc(cashOperations.createdAt))
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						expenses: rows.map((r) => ({
							id: r.id,
							cashBoxId: r.cashBoxId,
							reasonCode: r.reasonCode,
							reasonText: r.reasonText,
							amountKopecks: r.amountKopecks.toString(),
							amountFormatted: formatMoney(r.amountKopecks).formatted,
							createdAt: r.createdAt.toISOString(),
						})),
						message: `Найдено расходных операций: ${rows.length}.`,
					};
				});
		}

		case "record_expense": {
			const money = formatMoney(args.amountKopecks);
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`внесение расхода ${money.formatted} («${args.reasonText}»)`,
			);
			if (guard) return guard;
			const idempKey = createMutationIdempotencyKey(args.idempotencyKey);
			return withTenantWriteCtx(orgId, async (tx) => {
				await ensureOrganizationCashBoxes(tx, orgId);
				const isCashExpense = args.paymentMethod === "cash";
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(
						isCashExpense
							? and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, "main"))
							: and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.isCashless, true)),
					)
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				if (!box) {
					return buildNotFoundOutcome(
						isCashExpense
							? "Наличная касса не найдена."
							: "Безналичный расчётный счёт не найден.",
					);
				}
				const expKop = BigInt(args.amountKopecks);
				if (box.balanceKopecks < expKop) {
					return buildConflictOutcome(
						`Недостаточно средств в кассе «${box.name}»: доступно ${formatMoney(box.balanceKopecks).formatted}.`,
					);
				}
				const [reason] = await tx
					.select({ id: cashExpenseReasons.id })
					.from(cashExpenseReasons)
					.where(
						and(
							eq(cashExpenseReasons.code, args.reasonCode),
							or(eq(cashExpenseReasons.organizationId, orgId), sql`${cashExpenseReasons.organizationId} IS NULL`),
						),
					)
					.limit(1);
				const [activeShift] = await tx
					.select()
					.from(cashBoxShifts)
					.where(
						and(
							eq(cashBoxShifts.organizationId, orgId),
							eq(cashBoxShifts.cashBoxId, box.id),
							eq(cashBoxShifts.status, "open"),
						),
					)
					.orderBy(asc(cashBoxShifts.id))
					.for("update")
					.limit(1);
				const nextBalance = box.balanceKopecks >= expKop ? box.balanceKopecks - expKop : 0n;
				await tx
					.update(cashBoxes)
					.set({ balanceKopecks: nextBalance, updatedAt: new Date() })
					.where(and(eq(cashBoxes.id, box.id), eq(cashBoxes.organizationId, orgId)));
				if (activeShift) {
					await tx
						.update(cashBoxShifts)
						.set({
							expenseTotalKopecks: activeShift.expenseTotalKopecks + expKop,
							updatedAt: new Date(),
						})
						.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
				}
				const [op] = await tx
					.insert(cashOperations)
					.values({
						organizationId: orgId,
						cashBoxId: box.id,
						shiftId: activeShift?.id ?? null,
						operationType: "expense",
						amountKopecks: expKop,
						balanceBeforeKopecks: box.balanceKopecks,
						balanceAfterKopecks: nextBalance,
						reasonId: reason?.id ?? null,
						reasonCode: args.reasonCode,
						reasonText: args.reasonText,
						operatorId: context.userId ?? context.doctorId ?? null,
						metadata: { idempotencyKey: idempKey, source: "assistant" },
					})
					.returning();
				if (!op) return buildConflictOutcome("Не удалось записать расходную операцию.");
				return {
					success: true,
					operationId: op.id,
					cashBoxId: box.id,
					amountKopecks: money.kopecks,
					amountFormatted: money.formatted,
					balanceAfterKopecks: nextBalance.toString(),
					message: `Расход ${money.formatted} («${args.reasonText}») проведён.`,
				};
			});
		}

		case "list_installments": {
			return withTenantReadCtx(orgId, async (tx) => {
					const conds = [eq(installmentContracts.organizationId, orgId)];
					if (args.patientId) conds.push(eq(installmentContracts.patientId, args.patientId));
					const contracts = await tx
						.select()
						.from(installmentContracts)
						.where(and(...conds))
						.orderBy(desc(installmentContracts.createdAt))
						.limit(args.limit);
					const ids = contracts.map((c) => c.id);
					const tranches =
						ids.length > 0
							? await tx
									.select()
									.from(installmentTranches)
									.where(
										and(
											eq(installmentTranches.organizationId, orgId),
											inArray(installmentTranches.contractId, ids),
										),
									)
									.orderBy(asc(installmentTranches.trancheNumber))
							: [];
					const tranchesByContract = new Map<string, typeof tranches>();
					for (const t of tranches) {
						const list = tranchesByContract.get(t.contractId) ?? [];
						list.push(t);
						tranchesByContract.set(t.contractId, list);
					}
					return {
						success: true,
						count: contracts.length,
						contracts: contracts.map((c) => ({
							id: c.id,
							patientId: c.patientId,
							contractNumber: c.contractNumber,
							status: c.status,
							totalAmountKopecks: c.totalAmountKopecks.toString(),
							paidAmountKopecks: c.paidAmountKopecks.toString(),
							remainingAmountKopecks: c.remainingAmountKopecks.toString(),
							remainingFormatted: formatMoney(c.remainingAmountKopecks).formatted,
							tranches: (tranchesByContract.get(c.id) ?? []).map((t) => ({
								trancheNumber: t.trancheNumber,
								amountKopecks: t.amountKopecks.toString(),
								status: t.status,
								dueDate: t.dueDate.toISOString(),
							})),
						})),
						message: `Найдено договоров рассрочки: ${contracts.length}.`,
					};
				});
		}

		case "get_family_wallet": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для сверки семейного депозита.");
			return withTenantReadCtx(orgId, async (tx) => {
					const [pat] = await tx
						.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
						.from(patients)
						.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
						.limit(1);
					if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
					let group: typeof familyGroups.$inferSelect | null = null;
					if (pat.familyGroupId) {
						const [fg] = await tx
							.select()
							.from(familyGroups)
							.where(and(eq(familyGroups.id, pat.familyGroupId), eq(familyGroups.organizationId, orgId)))
							.limit(1);
						group = fg ?? null;
					}
					const taggings = await tx
						.select()
						.from(advanceDepositTaggings)
						.where(
							and(
								eq(advanceDepositTaggings.organizationId, orgId),
								eq(advanceDepositTaggings.patientId, patientId),
							),
						)
						.limit(20);
					const walletKop = group?.balanceKopecks ?? 0n;
					let unallocatedAdvanceKop = 0n;
					for (const t of taggings) {
						if (t.allocationStatus === "unallocated") {
							unallocatedAdvanceKop += t.depositAmountKopecks;
						}
					}
					const totalKop = walletKop + unallocatedAdvanceKop;
					return {
						success: true,
						patientId,
						familyGroupId: group?.id ?? null,
						familyWalletBalanceKopecks: walletKop.toString(),
						familyWalletBalanceFormatted: formatMoney(walletKop).formatted,
						personalAdvanceKopecks: unallocatedAdvanceKop.toString(),
						personalAdvanceFormatted: formatMoney(unallocatedAdvanceKop).formatted,
						totalAvailableKopecks: totalKop.toString(),
						totalAvailableFormatted: formatMoney(totalKop).formatted,
						message: `Доступно на семейном и личном депозите: ${formatMoney(totalKop).formatted}.`,
					};
				});
		}

		case "apply_discount": {
			if (args.discountPercent === undefined && args.discountKopecks === undefined) {
				return buildValidationOutcome("Укажите discountPercent (0–100) или discountKopecks для применения скидки.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`применение скидки к счёту (${args.reason})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [inv] = await tx
					.select()
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, args.invoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.orderBy(asc(patientInvoices.id))
					.for("update")
					.limit(1);
				if (!inv) return buildNotFoundOutcome("Счёт пациента не найден в текущей клинике.");
				if (inv.status === "paid" || inv.status === "refunded" || inv.status === "voided" || inv.status === "cancelled") {
					return buildConflictOutcome(`Нельзя применить скидку к счёту в статусе «${inv.status}».`);
				}
				if (inv.status !== "draft") {
					return buildConflictOutcome(
						"Скидку можно применить только к счёту в статусе черновика. Выставленный счёт сначала аннулируйте и создайте новый с нужной суммой.",
					);
				}
				const originalKop = inv.totalPriceKopecks;
				let discountKop: bigint;
				if (args.discountKopecks !== undefined) {
					const safeDiscountKop = requireSafeKopecksNumber(
						args.discountKopecks,
						"discountKopecks",
					);
					if (safeDiscountKop < 0) {
						return buildValidationOutcome("discountKopecks не может быть отрицательным.");
					}
					discountKop = BigInt(safeDiscountKop);
				} else {
					discountKop = calculatePercentDiscountKopecksBigInt(
						originalKop,
						args.discountPercent ?? 0,
					);
				}
				const clampedDiscount = discountKop > originalKop ? originalKop : discountKop;
				const nextTotalKop = originalKop - clampedDiscount;
				await tx
					.update(patientInvoices)
					.set({
						totalPriceKopecks: nextTotalKop,
						version: sql`${patientInvoices.version} + 1`,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientInvoices.id, inv.id),
							eq(patientInvoices.organizationId, orgId),
						),
					);
				return {
					success: true,
					invoiceId: inv.id,
					patientId: inv.patientId,
					previousTotalKopecks: originalKop.toString(),
					discountKopecks: clampedDiscount.toString(),
					totalPriceKopecks: nextTotalKop.toString(),
					totalPriceFormatted: formatMoney(nextTotalKop).formatted,
					message: `Скидка ${formatMoney(clampedDiscount).formatted} применена. Итого по счёту: ${formatMoney(nextTotalKop).formatted}.`,
				};
			});
		}

		case "issue_invoice": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"перевод счёта в статус выставленного",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [inv] = await tx
					.select()
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, args.invoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.orderBy(asc(patientInvoices.id))
					.for("update")
					.limit(1);
				if (!inv) return buildNotFoundOutcome("Счёт пациента не найден в текущей клинике.");
				if (inv.status === "paid" || inv.status === "refunded" || inv.status === "voided") {
					return buildConflictOutcome(`Счёт уже в финальном статусе «${inv.status}».`);
				}
				if (inv.status === "issued") {
					return {
						success: true,
						invoiceId: inv.id,
						patientId: inv.patientId,
						status: inv.status,
						totalPriceKopecks: inv.totalPriceKopecks.toString(),
						message: "Счёт уже выставлен к оплате.",
					};
				}
				const now = new Date();
				await tx
					.update(patientInvoices)
					.set({
						status: "issued",
						issuedAt: now,
						updatedAt: now,
					})
					.where(
						and(
							eq(patientInvoices.id, inv.id),
							eq(patientInvoices.organizationId, orgId),
						),
					);
				return {
					success: true,
					invoiceId: inv.id,
					patientId: inv.patientId,
					status: "issued",
					issuedAt: now.toISOString(),
					totalPriceKopecks: inv.totalPriceKopecks.toString(),
					totalPriceFormatted: formatMoney(inv.totalPriceKopecks).formatted,
					message: `Счёт выставлен на сумму ${formatMoney(inv.totalPriceKopecks).formatted}.`,
				};
			});
		}

		case "insurance_registry": {
			const patientId = resolvePatientId(args.patientId, context);
			return withTenantReadCtx(orgId, async (tx) => {
				const contractConds = [eq(insuranceContracts.organizationId, orgId)];
				if (args.insurerId) contractConds.push(eq(insuranceContracts.id, args.insurerId));
				const contracts = await tx
					.select()
					.from(insuranceContracts)
					.where(and(...contractConds))
					.orderBy(desc(insuranceContracts.createdAt))
					.limit(args.limit);

				const letterConds = [eq(dmsGuaranteeLetters.organizationId, orgId)];
				if (patientId) letterConds.push(eq(dmsGuaranteeLetters.patientId, patientId));
				if (args.insurerId) letterConds.push(eq(dmsGuaranteeLetters.contractId, args.insurerId));
				const letters = await tx
					.select()
					.from(dmsGuaranteeLetters)
					.where(and(...letterConds))
					.orderBy(desc(dmsGuaranteeLetters.createdAt))
					.limit(args.limit);

				const regConds = [eq(dmsBillingRegistries.organizationId, orgId)];
				if (args.insurerId) regConds.push(eq(dmsBillingRegistries.contractId, args.insurerId));
				const registries = await tx
					.select()
					.from(dmsBillingRegistries)
					.where(and(...regConds))
					.orderBy(desc(dmsBillingRegistries.createdAt))
					.limit(args.limit);

				return {
					success: true,
					contractsCount: contracts.length,
					guaranteeLettersCount: letters.length,
					registriesCount: registries.length,
					contracts: contracts.map((c) => ({
						id: c.id,
						companyName: c.companyName,
						isActive: c.isActive,
						annualLimitKopecks: c.annualLimitKopecks.toString(),
						annualLimitFormatted: formatMoney(c.annualLimitKopecks).formatted,
					})),
					guaranteeLetters: letters.map((l) => ({
						id: l.id,
						patientId: l.patientId,
						insurerName: l.insurerName,
						letterNumber: l.letterNumber,
						status: l.status,
						validFrom: l.validFrom,
						validUntil: l.validUntil,
						maxCoverageKopecks: l.maxCoverageKopecks.toString(),
						usedAmountKopecks: l.usedAmountKopecks.toString(),
					})),
					registries: registries.map((r) => ({
						id: r.id,
						insurerName: r.insurerName,
						registryNumber: r.registryNumber,
						status: r.status,
						periodStart: r.periodStart,
						periodEnd: r.periodEnd,
						totalInsurerClaimedKopecks: r.totalInsurerClaimedKopecks.toString(),
						totalPaidKopecks: r.totalPaidKopecks.toString(),
					})),
					message: `ДМС: договоров ${contracts.length}, гарантийных писем ${letters.length}, реестров ${registries.length}.`,
				};
			});
		}

		case "void_invoice": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`аннулирование счёта ${args.invoiceId} (${args.reason})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [existing] = await tx
					.select()
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, args.invoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.orderBy(asc(patientInvoices.id))
					.for("update")
					.limit(1);
				if (!existing) {
					return buildNotFoundOutcome("Счёт не найден в текущей клинике.");
				}
				if (existing.status === "voided") {
					return buildConflictOutcome("Счёт уже аннулирован.");
				}
				if (existing.status === "paid" || existing.status === "refunded") {
					return buildConflictOutcome(
						"Оплаченный счёт нельзя аннулировать напрямую. Сначала оформите возврат платежа в кассе.",
					);
				}
				const [updated] = await tx
					.update(patientInvoices)
					.set({
						status: "voided",
						version: sql`${patientInvoices.version} + 1`,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientInvoices.id, existing.id),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.returning();
				if (!updated) {
					return buildConflictOutcome("Не удалось аннулировать счёт.");
				}
				return {
					success: true,
					invoiceId: updated.id,
					previousStatus: existing.status,
					status: updated.status,
					reason: args.reason,
					totalPriceKopecks: updated.totalPriceKopecks.toString(),
					totalPriceFormatted: formatMoney(updated.totalPriceKopecks).formatted,
					message: `Счёт ${updated.id} на сумму ${formatMoney(updated.totalPriceKopecks).formatted} аннулирован.`,
				};
			});
		}
	}
}

export const manageBillingCashboxTool: DentalToolEntry<typeof manageBillingCashboxSchema> = {
	name: "manage_billing_and_cashbox",
	description:
		"Касса и финансы: кассовые счета, смены (открытие/закрытие без блокировок), оплаты и сплиты, строгие возвраты в refunded, расходы, рассрочки и сверка семейного депозита.",
	titleRu: "Управление кассой, оплатами, возвратами и расходами",
	schema: manageBillingCashboxSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_billing_and_cashbox",
		"Кассовые счета, открытие/закрытие смен, приём оплаты/сплитов, возвраты, расходы, рассрочки и семейный депозит (в копейках).",
		manageBillingCashboxSchema,
	),
	handler: handleManageBillingCashbox,
};
