/**
 * balanceModules/advanceRefundOp.ts — Transactional Personal Advance Refund Operation.
 */

import {
	kopecksToNumericString,
	kopecksToRubles,
	parseKopecks,
} from "@dental/shared";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	fiscalReceiptQueue,
	patients,
	payments,
	users,
} from "../../../db/schema.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";
import { resolveSafeKopecks } from "./advanceHelpers.js";
import { getDetailedPatientBalance } from "./balanceQueryService.js";
import { PatientBalanceError, type RefundAdvanceParams } from "./types.js";

export async function refundPersonalAdvanceOp(
	tx: TenantDb,
	params: RefundAdvanceParams,
) {
	const {
		organizationId,
		patientId,
		amountKopecks,
		cashBoxId,
		idempotencyKey,
		operatorId,
		reasonText,
	} = params;

	if (!Number.isInteger(amountKopecks) || amountKopecks <= 0) {
		throw new PatientBalanceError(
			"ValidationError",
			"Сумма возврата аванса должна быть строго больше нуля.",
			400,
		);
	}

	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext(${organizationId} || ':patient_balance:' || ${idempotencyKey}))`,
	);

	const amountRub = kopecksToRubles(amountKopecks);

	const [existingPayment] = await tx
		.select()
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.clientMutationId, idempotencyKey),
			),
		)
		.limit(1);

	if (existingPayment) {
		return {
			success: true,
			payment: existingPayment,
			isDuplicate: true,
		};
	}

	const balance = await getDetailedPatientBalance(tx, organizationId, patientId);
	if (!balance) {
		throw new PatientBalanceError("PatientNotFound", "Пациент не найден.", 404);
	}

	const lockedAdvanceRows = await tx
		.select()
		.from(advanceDepositTaggings)
		.where(
			and(
				eq(advanceDepositTaggings.organizationId, organizationId),
				eq(advanceDepositTaggings.patientId, patientId),
				inArray(advanceDepositTaggings.allocationStatus, ["pinned", "unallocated"]),
				ne(advanceDepositTaggings.taggedTargetType, "family_wallet_refund"),
			),
		)
		.orderBy(asc(advanceDepositTaggings.id))
		.for("update");

	const advanceRows = [...lockedAdvanceRows].sort((a, b) => {
		const diff = (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
		return diff !== 0 ? diff : a.id.localeCompare(b.id);
	});

	const lockedPersonalAdvanceKop = advanceRows.reduce((acc, row) => {
		const kop = toSafeKopecksNumber(row.depositAmountKopecks ?? 0n);
		return acc + Math.max(0, kop);
	}, 0);

	if (lockedPersonalAdvanceKop < amountKopecks) {
		throw new PatientBalanceError(
			"InsufficientAdvanceBalance",
			`Недостаточно личного аванса для возврата. Доступно: ${kopecksToRubles(lockedPersonalAdvanceKop)} ₽, запрошено: ${amountRub} ₽.`,
			400,
		);
	}

	const [targetBox] = await tx
		.select()
		.from(cashBoxes)
		.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, organizationId)))
		.orderBy(asc(cashBoxes.id))
		.for("update")
		.limit(1);

	if (!targetBox) {
		throw new PatientBalanceError("CashBoxNotFound", "Кассовый счет не найден.", 404);
	}

	const beforeKop = resolveSafeKopecks(targetBox.balanceKopecks, null);
	if (beforeKop < amountKopecks) {
		throw new PatientBalanceError(
			"InsufficientFunds",
			`Недостаточно наличных средств в кассе для возврата. В кассе: ${kopecksToRubles(beforeKop)} ₽, запрошено: ${amountRub} ₽.`,
			400,
		);
	}

	const afterKop = beforeKop - amountKopecks;
	const now = new Date();
	await assertAccountingPeriodOpen(tx, organizationId, now);

	const [activeShift] = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, organizationId),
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
			balanceKopecks: BigInt(afterKop),
			updatedAt: now,
		})
		.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, organizationId)));

	if (activeShift) {
		const nextExpenseKop =
			BigInt(activeShift.expenseTotalKopecks ?? 0n) +
			BigInt(amountKopecks);
		await tx
			.update(cashBoxShifts)
			.set({
				expenseTotalKopecks: nextExpenseKop,
				updatedAt: now,
			})
			.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, organizationId)));
	}

	const note = reasonText?.trim() || "Возврат неиспользованного аванса пациенту";

	const cashierFullName = await resolveEffectiveCashierFullName(tx, organizationId);
	let operatorDisplayName: string | null = cashierFullName || null;
	if (operatorId) {
		const [opUser] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(and(eq(users.id, operatorId), eq(users.organizationId, organizationId)))
			.limit(1);
		if (opUser?.fullName?.trim()) operatorDisplayName = opUser.fullName.trim();
	}
	const [patContactRow] = await tx
		.select({ phone: patients.phone, email: patients.email })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);
	const customerContact =
		patContactRow?.phone?.trim() || patContactRow?.email?.trim() || "";

	const [cashOp] = await tx
		.insert(cashOperations)
		.values({
			organizationId,
			cashBoxId: targetBox.id,
			shiftId: activeShift?.id ?? null,
			operationType: "expense",
			amountKopecks: BigInt(amountKopecks),
			balanceBeforeKopecks: BigInt(beforeKop),
			balanceAfterKopecks: BigInt(afterKop),
			reasonText: note,
			patientId,
			operatorId: operatorId ?? null,
			operatorName: operatorDisplayName,
			metadata: { idempotencyKey, type: "advance_refund", isDepositRefund: false },
		})
		.returning();

	if (!cashOp) {
		throw new Error("Не удалось зафиксировать кассовую операцию возврата аванса.");
	}

	const refundMethod =
		targetBox.type === "sbp"
			? "online"
			: targetBox.isCashless || targetBox.type === "cashless"
				? "card"
				: "cash";

	const [payment] = await tx
		.insert(payments)
		.values({
			organizationId,
			patientId,
			amountKopecks: -BigInt(amountKopecks),
			method: refundMethod,
			status: "refunded",
			clientMutationId: idempotencyKey,
			note,
			paidAt: now,
		})
		.returning();

	if (!payment) {
		throw new Error("Не удалось зафиксировать платёж возврата аванса.");
	}

	const taxation = await resolveAcquiringFiscalTaxationInTx(tx, organizationId, null);
	const refundAdvanceFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
		patientId,
		operationType: "income_return",
		taxationSystem: taxation.taxationSystem,
		cashierFullName: operatorDisplayName || cashierFullName,
		customerContact,
		customerName: balance.patientFullName,
		totalKopecks: amountKopecks,
		cashKopecks: refundMethod === "cash" ? amountKopecks : 0,
		electronicCardKopecks: refundMethod === "card" ? amountKopecks : 0,
		sbpKopecks: refundMethod === "online" ? amountKopecks : 0,
		prepaidKopecks: 0,
		items: [
			{
				name: note || "Возврат неизрасходованного личного аванса",
				priceKopecks: amountKopecks,
				quantity: 1,
				amountKopecks,
				subject: "payment",
				method: "advance",
				vatRate: taxation.advanceVatRate,
				measure: "piece",
			},
		],
	});

	await tx.insert(fiscalReceiptQueue).values({
		organizationId,
		paymentId: payment.id,
		clientMutationId: idempotencyKey,
		receiptType: "income_return",
		status: "pending_print",
		payloadJson: {
			...refundAdvanceFfdPayload,
			clientMutationId: idempotencyKey,
			method: refundMethod,
			patientId,
			patientName: balance.patientFullName,
			reasonText: note,
		},
		retryCount: 0,
	});

	let refundAcc = amountKopecks;
	for (const row of advanceRows) {
		if (refundAcc <= 0) break;
		const rowKop = toSafeKopecksNumber(row.depositAmountKopecks ?? 0n);
		if (rowKop <= refundAcc) {
			await tx
				.update(advanceDepositTaggings)
				.set({
					allocationStatus: "spent",
					depositAmountKopecks: 0n,
				})
				.where(
					and(
						eq(advanceDepositTaggings.id, row.id),
						eq(advanceDepositTaggings.organizationId, organizationId),
					),
				);
			refundAcc -= rowKop;
		} else {
			const remainingRowKop = rowKop - refundAcc;
			await tx
				.update(advanceDepositTaggings)
				.set({
					depositAmountKopecks: BigInt(remainingRowKop),
				})
				.where(
					and(
						eq(advanceDepositTaggings.id, row.id),
						eq(advanceDepositTaggings.organizationId, organizationId),
					),
				);
			refundAcc = 0;
		}
	}

	return {
		success: true,
		payment,
		cashOperation: cashOp,
		refundedAmountRub: amountRub,
		isDuplicate: false,
	};
}
