/**
 * apps/api/src/routes/cashbox/paymentStages/cashboxLedgerStage.ts
 *
 * Stage 9: Cash Desk / Cashless Ledger Postings, Shift 24h Verification & Balance Updates.
 * Governed by Mandate 8e, 8n, 8bm, 8bo (54-FZ & Cashbox Shifts).
 */

import { and, asc, eq, sql } from "drizzle-orm";
import {
	kopecksToRub,
	kopecksToRubles,
	rubToKopecks,
} from "@dental/shared";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
} from "../../../db/schema.js";
import { withSavepoint } from "../../../db/rls.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import { requireSafeKopecksNumber, serializeBigIntValue } from "../../../core/safeJson.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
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
		.orderBy(asc(cashBoxes.id))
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
	// Безнал (card/sbp/dms) НИКОГДА не падает в наличный ящик "main" (мандат 8bm).
	const cashlessBox =
		boxes.find((b) => b.type === "cashless" || b.type === "bank_account") ||
		boxes.find(
			(b) =>
				b.isCashless &&
				b.type !== "main" &&
				b.type !== "dms" &&
				b.type !== "insurance" &&
				b.type !== "sbp",
		) ||
		boxes.find((b) => b.isCashless && b.type !== "main");
	const sbpBox =
		boxes.find((b) => b.type === "sbp" && b.type !== "main") ||
		cashlessBox;
	const dmsBox =
		boxes.find((b) => b.type === "dms" || b.type === "insurance") ||
		cashlessBox;

	ctx.cashDeskBox = cashDeskBox;
	ctx.cashlessBox = cashlessBox;
	ctx.sbpBox = sbpBox;
	ctx.dmsBox = dmsBox;

	// 2. Поиск активных кассовых смен и проверка лимита 24ч строго на целевом ящике платежа (п. 1 ст. 4.3 54-ФЗ)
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

	const cashDeskShift =
		openShifts.find((s) => s.cashBoxId === cashDeskBox?.id) ??
		(!cashDeskBox ? (openShifts[0] ?? null) : null);
	const cashlessShift =
		openShifts.find((s) => s.cashBoxId === cashlessBox?.id) ?? null;
	const sbpShift =
		openShifts.find((s) => s.cashBoxId === sbpBox?.id) ?? null;
	const dmsShift =
		openShifts.find((s) => s.cashBoxId === dmsBox?.id) ?? null;

	ctx.cashDeskShift = cashDeskShift;
	ctx.cashlessShift = cashlessShift;
	ctx.sbpShift = sbpShift;
	ctx.dmsShift = dmsShift;

	// 3. Кассовые проводки в cashOperations (целые копейки без float-дрейфа, пакетный INSERT/UPDATE)
	const resolveSafeKop = (kopVal: number | bigint | null | undefined): bigint => {
		return kopVal != null ? BigInt(kopVal) : 0n;
	};

	const resolvedCashKopBig = BigInt(resolvedCashKop);
	const resolvedElecKopBig = BigInt(resolvedElecKop);
	const isSbpMethodOnly =
		(body.method === "sbp" || body.method === "online") &&
		ctx.resolvedCardKop === 0 &&
		ctx.resolvedSbpKop === 0;
	const resolvedCardKopBig =
		ctx.resolvedCardKop > 0
			? BigInt(ctx.resolvedCardKop)
			: ctx.resolvedSbpKop > 0 || isSbpMethodOnly
				? 0n
				: resolvedElecKopBig;
	const resolvedSbpKopBig =
		ctx.resolvedSbpKop > 0
			? BigInt(ctx.resolvedSbpKop)
			: isSbpMethodOnly
				? resolvedElecKopBig
				: 0n;

	const targetShiftsToCheck = new Set<typeof cashBoxShifts.$inferSelect>();
	// Physical cash desk shift expiration check applies strictly when cash touches the physical drawer.
	const needsCashDeskShift = resolvedCashKopBig > 0n;
	if (needsCashDeskShift && cashDeskShift) targetShiftsToCheck.add(cashDeskShift);
	if (resolvedCardKopBig > 0n && cashlessShift) targetShiftsToCheck.add(cashlessShift);
	if (resolvedSbpKopBig > 0n && sbpShift) targetShiftsToCheck.add(sbpShift);
	if (requiredDmsKopecks > 0n && dmsShift) targetShiftsToCheck.add(dmsShift);

	const nowForShiftCheck = new Date();
	for (const shift of targetShiftsToCheck) {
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

	const hasAnyCashOperation =
		(resolvedCashKopBig > 0n && Boolean(cashDeskBox)) ||
		(resolvedCardKopBig > 0n && Boolean(cashlessBox)) ||
		(resolvedSbpKopBig > 0n && Boolean(sbpBox)) ||
		(requiredDepositKopecks > 0n && Boolean(cashDeskBox)) ||
		(requiredBonusKopecks > 0n && Boolean(cashDeskBox)) ||
		(requiredCertificateKopecks > 0n && Boolean(cashDeskBox)) ||
		(requiredDmsKopecks > 0n && Boolean(dmsBox));
	if (ctx.resolvedCashierFullName === undefined && hasAnyCashOperation) {
		ctx.resolvedCashierFullName = await resolveEffectiveCashierFullName(
			tx,
			orgId,
			body.cashierFullName,
		);
	}
	const operatorName = ctx.resolvedCashierFullName ?? "";
	const liveBoxBalances = new Map<string, bigint>(
		boxes.map((b) => [b.id, resolveSafeKop(b.balanceKopecks)]),
	);
	const dirtyBoxBalances = new Map<string, bigint>();
	const dirtyShiftIncomes = new Map<string, bigint>();
	const operationsToInsert: Array<typeof cashOperations.$inferInsert> = [];

	const readBoxBalance = (boxId: string): bigint => liveBoxBalances.get(boxId) ?? 0n;
	const writeBoxBalance = (boxId: string, nextBal: bigint): void => {
		liveBoxBalances.set(boxId, nextBal);
		dirtyBoxBalances.set(boxId, nextBal);
	};
	const addShiftIncome = (
		shift: typeof cashBoxShifts.$inferSelect | null,
		deltaKop: bigint,
	): void => {
		if (!shift || deltaKop <= 0n) return;
		const prevIncomeKop = resolveSafeKop(shift.incomeTotalKopecks);
		const newIncomeKop = prevIncomeKop + deltaKop;
		shift.incomeTotalKopecks = newIncomeKop;
		dirtyShiftIncomes.set(shift.id, newIncomeKop);
	};

	let currentCashDeskBalKop = cashDeskBox ? readBoxBalance(cashDeskBox.id) : 0n;
	if (resolvedCashKopBig > 0n && cashDeskBox) {
		const curBalKop = readBoxBalance(cashDeskBox.id);
		const newBalKop = curBalKop + resolvedCashKopBig;

		const reasonTextCash = body.isAdvanceDeposit
			? body.familyGroupId
				? "Приход наличных: внесение семейного депозита"
				: "Приход наличных: внесение аванса пациента"
			: receiptNumber
				? `Приход наличных в кассу: оплата стоматологических услуг (${receiptNumber})`
				: "Приход наличных в кассу: оплата стоматологических услуг";

		operationsToInsert.push({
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
			operatorName,
			metadata: {
				clientMutationId: effectiveMutationId,
				cashKopecks: resolvedCashKop,
			},
		});

		writeBoxBalance(cashDeskBox.id, newBalKop);
		currentCashDeskBalKop = newBalKop;
		addShiftIncome(cashDeskShift, resolvedCashKopBig);
	}

	if (resolvedCardKopBig > 0n) {
		if (!cashlessBox) {
			ctx.logger?.warn(
				{ orgId, effectiveMutationId, cardKopecks: resolvedCardKopBig.toString() },
				"[cashboxLedgerStage] No cashless box available; skipping card ledger posting without touching main cash drawer",
			);
		} else {
			const curBalKop = readBoxBalance(cashlessBox.id);
			const newBalKop = curBalKop + resolvedCardKopBig;

			const reasonTextElec = body.isAdvanceDeposit
				? body.familyGroupId
					? "Безналичное поступление: внесение семейного депозита"
					: "Безналичное поступление: внесение аванса пациента"
				: receiptNumber
					? `Безналичное поступление: оплата стоматологических услуг (${receiptNumber})`
					: "Безналичное поступление: оплата стоматологических услуг";

			operationsToInsert.push({
				organizationId: orgId,
				cashBoxId: cashlessBox.id,
				shiftId: cashlessShift?.id ?? null,
				operationType: "income",
				amountKopecks: resolvedCardKopBig,
				balanceBeforeKopecks: curBalKop,
				balanceAfterKopecks: newBalKop,
				patientId: resolvedPatientId,
				kkmDocNumber: receiptNumber,
				reasonText: reasonTextElec,
				operatorName,
				metadata: {
					clientMutationId: effectiveMutationId,
					electronicCardKopecks: requireSafeKopecksNumber(resolvedCardKopBig, "resolvedCardKopBig"),
				},
			});

			writeBoxBalance(cashlessBox.id, newBalKop);
			if (cashlessBox.id === cashDeskBox?.id) {
				currentCashDeskBalKop = newBalKop;
			}
			addShiftIncome(cashlessShift, resolvedCardKopBig);
		}
	}

	if (resolvedSbpKopBig > 0n) {
		if (!sbpBox) {
			ctx.logger?.warn(
				{ orgId, effectiveMutationId, sbpKopecks: resolvedSbpKopBig.toString() },
				"[cashboxLedgerStage] No SBP/cashless box available; skipping SBP ledger posting without touching main cash drawer",
			);
		} else {
			const curBalKop = readBoxBalance(sbpBox.id);
			const newBalKop = curBalKop + resolvedSbpKopBig;

			const reasonTextSbp = body.isAdvanceDeposit
				? body.familyGroupId
					? "Поступление по СБП: внесение семейного депозита"
					: "Поступление по СБП: внесение аванса пациента"
				: receiptNumber
					? `Поступление по СБП: оплата стоматологических услуг (${receiptNumber})`
					: "Поступление по СБП: оплата стоматологических услуг";

			operationsToInsert.push({
				organizationId: orgId,
				cashBoxId: sbpBox.id,
				shiftId: sbpShift?.id ?? null,
				operationType: "income",
				amountKopecks: resolvedSbpKopBig,
				balanceBeforeKopecks: curBalKop,
				balanceAfterKopecks: newBalKop,
				patientId: resolvedPatientId,
				kkmDocNumber: receiptNumber,
				reasonText: reasonTextSbp,
				operatorName,
				metadata: {
					clientMutationId: effectiveMutationId,
					tenderType: "sbp",
					sbpKopecks: requireSafeKopecksNumber(resolvedSbpKopBig, "resolvedSbpKopBig"),
				},
			});

			writeBoxBalance(sbpBox.id, newBalKop);
			if (sbpBox.id === cashDeskBox?.id) {
				currentCashDeskBalKop = newBalKop;
			}
			addShiftIncome(sbpShift, resolvedSbpKopBig);
		}
	}

	if (requiredDepositKopecks > 0n && cashDeskBox) {
		operationsToInsert.push({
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
			operatorName,
			metadata: {
				clientMutationId: effectiveMutationId,
				tenderType: "deposit",
				isAdvanceOffset: true,
				depositKopecks: serializeBigIntValue(requiredDepositKopecks),
			},
		});
	}

	if (requiredBonusKopecks > 0n && cashDeskBox) {
		operationsToInsert.push({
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
			operatorName,
			metadata: {
				clientMutationId: effectiveMutationId,
				tenderType: "bonus",
				isAdvanceOffset: true,
				bonusKopecks: serializeBigIntValue(requiredBonusKopecks),
			},
		});
	}

	if (requiredCertificateKopecks > 0n && cashDeskBox) {
		operationsToInsert.push({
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
			operatorName,
			metadata: {
				clientMutationId: effectiveMutationId,
				tenderType: "certificate",
				isAdvanceOffset: true,
				certificateNumber,
				certificateKopecks: serializeBigIntValue(requiredCertificateKopecks),
			},
		});
	}

	if (requiredDmsKopecks > 0n) {
		if (!dmsBox) {
			ctx.logger?.warn(
				{ orgId, effectiveMutationId, dmsKopecks: requiredDmsKopecks.toString() },
				"[cashboxLedgerStage] No DMS/cashless box available; skipping DMS ledger posting without touching main cash drawer",
			);
		} else {
			const dmsBeforeKop = readBoxBalance(dmsBox.id);
			const dmsAfterKop = dmsBeforeKop + requiredDmsKopecks;

			operationsToInsert.push({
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
				operatorName,
				metadata: {
					clientMutationId: effectiveMutationId,
					tenderType: "dms",
					dmsKopecks: serializeBigIntValue(requiredDmsKopecks),
				},
			});

			writeBoxBalance(dmsBox.id, dmsAfterKop);
			addShiftIncome(dmsShift, requiredDmsKopecks);
		}
	}

	if (operationsToInsert.length > 0) {
		await tx.insert(cashOperations).values(operationsToInsert);
	}

	const now = new Date();
	const boxEntries = Array.from(dirtyBoxBalances.entries()).sort(([a], [b]) =>
		a.localeCompare(b),
	);
	if (boxEntries.length === 1 && boxEntries[0]) {
		const [boxId, newBalKop] = boxEntries[0];
		await tx
			.update(cashBoxes)
			.set({ balanceKopecks: newBalKop, updatedAt: now })
			.where(and(eq(cashBoxes.id, boxId), eq(cashBoxes.organizationId, orgId)));
	} else if (boxEntries.length > 1) {
		const valuesSql = sql.join(
			boxEntries.map(
				([boxId, newBalKop]) => sql`(${boxId}::uuid, ${newBalKop.toString()}::bigint)`,
			),
			sql`, `,
		);
		await tx.execute(sql`
			UPDATE cash_boxes AS cb
			SET balance_kopecks = v.balance_kopecks, updated_at = ${now}
			FROM (VALUES ${valuesSql}) AS v(id, balance_kopecks)
			WHERE cb.id = v.id
				AND cb.organization_id = ${orgId}::uuid
		`);
	}

	const shiftEntries = Array.from(dirtyShiftIncomes.entries()).sort(([a], [b]) =>
		a.localeCompare(b),
	);
	if (shiftEntries.length === 1 && shiftEntries[0]) {
		const [shiftId, newIncomeKop] = shiftEntries[0];
		await tx
			.update(cashBoxShifts)
			.set({ incomeTotalKopecks: newIncomeKop, updatedAt: now })
			.where(and(eq(cashBoxShifts.id, shiftId), eq(cashBoxShifts.organizationId, orgId)));
	} else if (shiftEntries.length > 1) {
		const valuesSql = sql.join(
			shiftEntries.map(
				([shiftId, newIncomeKop]) =>
					sql`(${shiftId}::uuid, ${newIncomeKop.toString()}::bigint)`,
			),
			sql`, `,
		);
		await tx.execute(sql`
			UPDATE cash_box_shifts AS s
			SET income_total_kopecks = v.income_total_kopecks, updated_at = ${now}
			FROM (VALUES ${valuesSql}) AS v(id, income_total_kopecks)
			WHERE s.id = v.id
				AND s.organization_id = ${orgId}::uuid
		`);
	}

	return { success: true };
}
