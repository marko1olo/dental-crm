/**
 * apps/api/src/routes/cashbox/paymentStages/cashboxLedgerStage.ts
 *
 * Stage 9: Cash Desk / Cashless Ledger Postings, Shift 24h Verification & Balance Updates.
 * Governed by Mandate 8e, 8n, 8bm, 8bo (54-FZ & Cashbox Shifts).
 */

import { and, asc, eq, sql } from "drizzle-orm";
import {
	kopecksToRubles,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
} from "../../../db/schema.js";
import { withSavepoint } from "../../../db/rls.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import { serializeBigIntValue } from "../../../core/safeJson.js";
import type { PaymentProcessingContext, StageStepResult, TenantDb } from "./types.js";

export async function processCashboxLedgerStage(
	tx: TenantDb,
	ctx: PaymentProcessingContext,
): Promise<StageStepResult> {
	if (ctx.isWarrantyPayment) {
		return { success: true };
	}

	const {
		orgId,
		body,
		effectiveMutationId,
		resolvedPatientId,
		receiptNumber,
		resolvedCashKop,
		resolvedElecKop,
		requiredDepositKopecks,
		requiredBonusKopecks,
		requiredCertificateKopecks,
		requiredDmsKopecks,
		certificateNumber,
		lockedDmsLetter,
		isEmergencyLetterAlias,
	} = ctx;

	// 1. Поиск и блокировка касс клиники
	let boxes = await tx
		.select()
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, orgId))
		.orderBy(cashBoxes.id)
		.for("update");

	if (boxes.length === 0) {
		const isRealTransaction =
			"rollback" in tx ||
			"query" in tx ||
			"_" in tx;
		if (isRealTransaction) {
			try {
				await withSavepoint(tx, async (spTx) => {
					const seeded = await ensureOrganizationCashBoxes(spTx, orgId);
					boxes = seeded.boxes;
				});
			} catch (err) {
				ctx.logger?.error({ err, orgId }, "[cashboxLedgerStage] Failed to ensure cash boxes");
			}
		}
	}

	if (boxes.length === 0) {
		ctx.logger?.error({ orgId }, "[cashboxLedgerStage] Cashbox ledger unavailable: no cash boxes found for organization");
		throw new Error("CASHBOX_LEDGER_UNAVAILABLE");
	}

	const cashDeskBox =
		boxes.find((b) => b.type === "main" || b.type === "cash_desk") ||
		boxes.find((b) => b.isMain && !b.isCashless) ||
		boxes.find((b) => !b.isCashless) ||
		boxes[0];
	const cashlessBox =
		boxes.find((b) => b.type === "cashless" || b.type === "bank_account") ||
		boxes.find((b) => b.isCashless) ||
		boxes[1] ||
		cashDeskBox;
	const dmsBox =
		boxes.find((b) => b.type === "dms" || b.type === "insurance") ||
		cashlessBox;

	ctx.cashDeskBox = cashDeskBox;
	ctx.cashlessBox = cashlessBox;
	ctx.dmsBox = dmsBox;

	// 2. Поиск активных кассовых смен и проверка лимита 24ч (п. 1 ст. 4.3 54-ФЗ)
	const openShifts = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, orgId),
				eq(cashBoxShifts.status, "open"),
			),
		)
		.orderBy(asc(cashBoxShifts.id))
		.for("update");

	const nowForShiftCheck = new Date();
	for (const shift of openShifts) {
		if (shift.openedAt) {
			const durationMs = nowForShiftCheck.getTime() - new Date(shift.openedAt).getTime();
			if (durationMs > 24 * 60 * 60 * 1000) {
				return {
					failure: {
						kind: "shift_expired",
						shiftNumber: shift.shiftNumber,
						openedAt: shift.openedAt,
					},
				};
			}
		}
	}

	const cashDeskShift =
		openShifts.find((s) => s.cashBoxId === cashDeskBox?.id) ??
		(!cashDeskBox ? (openShifts[0] ?? null) : null);
	const cashlessShift =
		openShifts.find((s) => s.cashBoxId === cashlessBox?.id) ?? null;
	const dmsShift =
		openShifts.find((s) => s.cashBoxId === dmsBox?.id) ?? null;

	ctx.cashDeskShift = cashDeskShift;
	ctx.cashlessShift = cashlessShift;
	ctx.dmsShift = dmsShift;

	// 3. Кассовые проводки в cashOperations (целые копейки без float-дрейфа)
	const resolveSafeKop = (kopVal: number | bigint | null | undefined): bigint => {
		return kopVal != null ? BigInt(kopVal) : 0n;
	};

	const resolvedCashKopBig = BigInt(resolvedCashKop);
	const resolvedElecKopBig = BigInt(resolvedElecKop);
	let currentCashDeskBalKop = resolveSafeKop(cashDeskBox?.balanceKopecks);
	if (resolvedCashKopBig > 0n && cashDeskBox) {
		const curBalKop = currentCashDeskBalKop;
		const newBalKop = curBalKop + resolvedCashKopBig;

		const reasonTextCash = body.isAdvanceDeposit
			? body.familyGroupId
				? "Приход наличных: внесение семейного депозита"
				: "Приход наличных: внесение аванса пациента"
			: receiptNumber
				? `Приход наличных в кассу: оплата стоматологических услуг (${receiptNumber})`
				: "Приход наличных в кассу: оплата стоматологических услуг";

		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: cashDeskBox.id,
			shiftId: cashDeskShift?.id ?? null,
			operationType: "income",
			amountKopecks: resolvedCashKopBig,
			balanceBeforeKopecks: curBalKop,
			balanceAfterKopecks: newBalKop,
			patientId: resolvedPatientId,
			kkmDocNumber: receiptNumber,
			reasonText: reasonTextCash,
			operatorName: body.cashierFullName || "Кассир",
			metadata: {
				clientMutationId: effectiveMutationId,
				cashKopecks: resolvedCashKop,
			},
		});

		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: newBalKop,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(cashBoxes.id, cashDeskBox.id),
					eq(cashBoxes.organizationId, orgId),
				),
			);
		currentCashDeskBalKop = newBalKop;

		if (cashDeskShift && resolvedCashKopBig > 0n) {
			const prevIncomeKop = resolveSafeKop(cashDeskShift.incomeTotalKopecks);
			const newIncomeKop = prevIncomeKop + resolvedCashKopBig;
			cashDeskShift.incomeTotalKopecks = newIncomeKop;

			await tx
				.update(cashBoxShifts)
				.set({
					incomeTotalKopecks: newIncomeKop,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(cashBoxShifts.id, cashDeskShift.id),
						eq(cashBoxShifts.organizationId, orgId),
					),
				);
		}
	}

	if (resolvedElecKopBig > 0n && cashlessBox) {
		const curBalKop = resolveSafeKop(cashlessBox.balanceKopecks);
		const newBalKop = curBalKop + resolvedElecKopBig;

		const reasonTextElec = body.isAdvanceDeposit
			? body.familyGroupId
				? "Безналичное поступление: внесение семейного депозита"
				: "Безналичное поступление: внесение аванса пациента"
			: receiptNumber
				? `Безналичное поступление: оплата стоматологических услуг (${receiptNumber})`
				: "Безналичное поступление: оплата стоматологических услуг";

		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: cashlessBox.id,
			shiftId: cashlessShift?.id ?? null,
			operationType: "income",
			amountKopecks: resolvedElecKopBig,
			balanceBeforeKopecks: curBalKop,
			balanceAfterKopecks: newBalKop,
			patientId: resolvedPatientId,
			kkmDocNumber: receiptNumber,
			reasonText: reasonTextElec,
			operatorName: body.cashierFullName || "Кассир",
			metadata: {
				clientMutationId: effectiveMutationId,
				electronicCardKopecks: resolvedElecKop,
			},
		});

		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: newBalKop,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(cashBoxes.id, cashlessBox.id),
					eq(cashBoxes.organizationId, orgId),
				),
			);
		if (cashlessBox.id === cashDeskBox?.id) {
			currentCashDeskBalKop = newBalKop;
		}

		if (cashlessShift && resolvedElecKopBig > 0n) {
			const prevIncomeKop = resolveSafeKop(cashlessShift.incomeTotalKopecks);
			const newIncomeKop = prevIncomeKop + resolvedElecKopBig;
			cashlessShift.incomeTotalKopecks = newIncomeKop;

			await tx
				.update(cashBoxShifts)
				.set({
					incomeTotalKopecks: newIncomeKop,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(cashBoxShifts.id, cashlessShift.id),
						eq(cashBoxShifts.organizationId, orgId),
					),
				);
		}
	}

	if (requiredDepositKopecks > 0n && cashDeskBox) {
		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: cashDeskBox.id,
			shiftId: cashDeskShift?.id ?? null,
			operationType: "income",
			amountKopecks: requiredDepositKopecks,
			balanceBeforeKopecks: currentCashDeskBalKop,
			balanceAfterKopecks: currentCashDeskBalKop,
			patientId: resolvedPatientId,
			kkmDocNumber: receiptNumber,
			reasonText: `Зачёт аванса/депозита пациента: оплата стоматологических услуг (${receiptNumber || "б/н"})`,
			operatorName: body.cashierFullName || "Кассир",
			metadata: {
				clientMutationId: effectiveMutationId,
				tenderType: "deposit",
				isAdvanceOffset: true,
				depositKopecks: serializeBigIntValue(requiredDepositKopecks),
			},
		});
	}

	if (requiredBonusKopecks > 0n && cashDeskBox) {
		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: cashDeskBox.id,
			shiftId: cashDeskShift?.id ?? null,
			operationType: "income",
			amountKopecks: requiredBonusKopecks,
			balanceBeforeKopecks: currentCashDeskBalKop,
			balanceAfterKopecks: currentCashDeskBalKop,
			patientId: resolvedPatientId,
			kkmDocNumber: receiptNumber,
			reasonText: `Зачёт бонусов лояльности пациента: оплата стоматологических услуг (${receiptNumber || "б/н"})`,
			operatorName: body.cashierFullName || "Кассир",
			metadata: {
				clientMutationId: effectiveMutationId,
				tenderType: "bonus",
				isAdvanceOffset: true,
				bonusKopecks: serializeBigIntValue(requiredBonusKopecks),
			},
		});
	}

	if (requiredCertificateKopecks > 0n && cashDeskBox) {
		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: cashDeskBox.id,
			shiftId: cashDeskShift?.id ?? null,
			operationType: "income",
			amountKopecks: requiredCertificateKopecks,
			balanceBeforeKopecks: currentCashDeskBalKop,
			balanceAfterKopecks: currentCashDeskBalKop,
			patientId: resolvedPatientId,
			kkmDocNumber: receiptNumber,
			reasonText: `Зачёт аванса (сертификат №${certificateNumber}): оплата стоматологических услуг (${receiptNumber || "б/н"})`,
			operatorName: body.cashierFullName || "Кассир",
			metadata: {
				clientMutationId: effectiveMutationId,
				tenderType: "certificate",
				isAdvanceOffset: true,
				certificateNumber,
				certificateKopecks: serializeBigIntValue(requiredCertificateKopecks),
			},
		});
	}

	if (requiredDmsKopecks > 0n && dmsBox) {
		const dmsBeforeKop = resolveSafeKop(dmsBox.balanceKopecks);
		const dmsAfterKop = dmsBeforeKop + requiredDmsKopecks;

		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: dmsBox.id,
			shiftId: dmsShift?.id ?? null,
			operationType: "income",
			amountKopecks: requiredDmsKopecks,
			balanceBeforeKopecks: dmsBeforeKop,
			balanceAfterKopecks: dmsAfterKop,
			patientId: resolvedPatientId,
			kkmDocNumber: receiptNumber,
			reasonText: `Оплата по гарантийному письму ДМС (${lockedDmsLetter?.letterNumber || (isEmergencyLetterAlias ? "ЭКСТРЕННО (досылка)" : "б/н")}): стоматологические услуги (${receiptNumber || "б/н"})`,
			operatorName: body.cashierFullName || "Кассир",
			metadata: {
				clientMutationId: effectiveMutationId,
				tenderType: "dms",
				dmsKopecks: serializeBigIntValue(requiredDmsKopecks),
			},
		});

		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: dmsAfterKop,
				updatedAt: new Date(),
			})
			.where(and(eq(cashBoxes.id, dmsBox.id), eq(cashBoxes.organizationId, orgId)));

		if (dmsShift) {
			const prevDmsIncomeKop = resolveSafeKop(dmsShift.incomeTotalKopecks);
			const newDmsIncomeKop = prevDmsIncomeKop + requiredDmsKopecks;
			dmsShift.incomeTotalKopecks = newDmsIncomeKop;

			await tx
				.update(cashBoxShifts)
				.set({
					incomeTotalKopecks: newDmsIncomeKop,
					updatedAt: new Date(),
				})
				.where(and(eq(cashBoxShifts.id, dmsShift.id), eq(cashBoxShifts.organizationId, orgId)));
		}
	}

	return { success: true };
}
