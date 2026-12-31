/**
 * balanceModules/advanceCreditOp.ts — Transactional Personal Advance Credit Operation.
 */

import {
	kopecksToNumericString,
	kopecksToRubles,
	normalizePaymentMethod,
} from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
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
import { type CreditAdvanceParams, PatientBalanceError } from "./types.js";

export async function creditPersonalAdvanceOp(
	tx: TenantDb,
	params: CreditAdvanceParams,
) {
	const {
		organizationId,
		patientId,
		amountKopecks,
		method,
		idempotencyKey,
		cashBoxId,
		operatorId,
		notes,
	} = params;

	if (!Number.isInteger(amountKopecks) || amountKopecks <= 0) {
		throw new PatientBalanceError(
			"ValidationError",
			"Сумма пополнения аванса должна быть строго больше нуля.",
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

	const [patient] = await tx
		.select()
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	if (!patient) {
		throw new PatientBalanceError("PatientNotFound", "Пациент не найден.", 404);
	}

	let lockedBox: typeof cashBoxes.$inferSelect | undefined;
	if (cashBoxId) {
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
		lockedBox = targetBox;
	}

	const now = new Date();
	await assertAccountingPeriodOpen(tx, organizationId, now);
	const defaultNote = `Внесение аванса на лечение (${method === "cash" ? "наличные" : "безналичные"})`;
	const operationNote = notes?.trim() || defaultNote;
	const statutoryMethod = normalizePaymentMethod(method);

	if (lockedBox) {
		const isBoxNonCash = Boolean(
			lockedBox.isCashless ||
			lockedBox.type === "cashless" ||
			lockedBox.type === "sbp" ||
			lockedBox.type === "dms" ||
			lockedBox.type === "account",
		);
		if (statutoryMethod === "cash" && isBoxNonCash) {
			throw new PatientBalanceError(
				"CashBoxMethodMismatch",
				"Наличный аванс нельзя зачислить на безналичную или расчётную кассу.",
				400,
			);
		}
		if (
			(statutoryMethod === "card" || statutoryMethod === "online") &&
			!lockedBox.isCashless &&
			lockedBox.type === "main"
		) {
			throw new PatientBalanceError(
				"CashBoxMethodMismatch",
				"Безналичный аванс (карта или СБП) нельзя зачислить в наличный денежный ящик.",
				400,
			);
		}
	}

	const [payment] = await tx
		.insert(payments)
		.values({
			organizationId,
			patientId,
			amountKopecks: BigInt(amountKopecks),
			method: statutoryMethod,
			status: "paid",
			clientMutationId: idempotencyKey,
			fiscalReceipt: {
				operationType: "income",
				calculationMethod: "advance",
				calculationSubject: "payment",
				depositKopecks: amountKopecks,
			},
			note: operationNote,
			paidAt: now,
		})
		.returning();

	if (!payment) {
		throw new Error("Не удалось создать платёж аванса.");
	}

	const patientName = patient.fullName?.trim() ?? "";
	const [depositTag] = await tx
		.insert(advanceDepositTaggings)
		.values({
			organizationId,
			patientId,
			patientName,
			depositAmountKopecks: BigInt(amountKopecks),
			taggedTargetType: "deposit",
			taggedTargetName: "Аванс на лечение",
			allocationStatus: "unallocated",
		})
		.returning();

	if (!depositTag) {
		throw new Error("Не удалось зафиксировать авансовый депозит.");
	}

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
	const customerContact = patient.phone?.trim() || patient.email?.trim() || "";

	let cashOp: typeof cashOperations.$inferSelect | undefined;
	if (lockedBox) {
		const beforeKop = BigInt(lockedBox.balanceKopecks ?? 0n);
		const amountKopBig = BigInt(amountKopecks);
		const afterKop = beforeKop + amountKopBig;

		const [activeShift] = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, organizationId),
					eq(cashBoxShifts.cashBoxId, lockedBox.id),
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
			.where(and(eq(cashBoxes.id, lockedBox.id), eq(cashBoxes.organizationId, organizationId)));

		if (activeShift) {
			const nextIncomeKop =
				BigInt(activeShift.incomeTotalKopecks ?? 0n) +
				amountKopBig;
			await tx
				.update(cashBoxShifts)
				.set({
					incomeTotalKopecks: nextIncomeKop,
					updatedAt: now,
				})
				.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, organizationId)));
		}

		const [op] = await tx
			.insert(cashOperations)
			.values({
				organizationId,
				cashBoxId: lockedBox.id,
				shiftId: activeShift?.id ?? null,
				operationType: "income",
				amountKopecks: amountKopBig,
				balanceBeforeKopecks: beforeKop,
				balanceAfterKopecks: afterKop,
				reasonText: operationNote,
				patientId,
				operatorId: operatorId ?? null,
				operatorName: operatorDisplayName,
				metadata: {
					idempotencyKey,
					depositTagId: depositTag.id,
					paymentId: payment.id,
					isAdvanceDeposit: true,
				},
			})
			.returning();
		cashOp = op;
	}

	const taxation = await resolveAcquiringFiscalTaxationInTx(tx, organizationId, null);
	const creditFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
		patientId,
		operationType: "income",
		taxationSystem: taxation.taxationSystem,
		cashierFullName: operatorDisplayName || cashierFullName,
		customerContact,
		customerName: patientName,
		totalKopecks: amountKopecks,
		cashKopecks: statutoryMethod === "cash" ? amountKopecks : 0,
		electronicCardKopecks:
			statutoryMethod !== "cash" && statutoryMethod !== "online" ? amountKopecks : 0,
		sbpKopecks: statutoryMethod === "online" ? amountKopecks : 0,
		prepaidKopecks: 0,
		items: [
			{
				name: operationNote || "Внесение личного авансового депозита",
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
		receiptType: "income",
		status: "pending_print",
		payloadJson: {
			...creditFfdPayload,
			clientMutationId: idempotencyKey,
			method: statutoryMethod,
			patientId,
			patientName,
			note: operationNote,
		},
		retryCount: 0,
	});

	return {
		success: true,
		payment,
		depositTag,
		cashOperation: cashOp,
		isDuplicate: false,
	};
}
