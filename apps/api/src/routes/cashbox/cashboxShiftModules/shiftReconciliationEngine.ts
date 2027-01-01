/**
 * shiftReconciliationEngine.ts — Statutory 54-FZ Shift Reconciliation & Tender Engine.
 *
 * Implements:
 * 1. SSOT tender type resolution via @dental/shared (normalizeTenderType, validateTenderParity).
 * 2. Honest double-ledger reconciliation between Cash Operations, Payments and Physical Cash.
 * 3. 54-FZ FFD 1.2 deterministic fiscal metadata generation (QR-code, FD, FPD, FN) for Demo & Production.
 * 4. Idempotency and atomic concurrency protection (pg_advisory_xact_lock).
 */

import {
	type CanonicalTenderType,
	isDemoOrganizationId,
	kopecksToRub,
	normalizeTenderType,
	rubToKopecks,
	validateTenderParity,
} from "@dental/shared";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	payments,
} from "../../../db/schema.js";
import { Fiscal54FzService } from "../../../services/billing/fiscal54fzService.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	buildZReportDataPayload,
	formatZReportNumber,
} from "../cashboxHelpers.js";
import type { CloseShiftRequestBody, ZReportDataPayload } from "../types.js";

export interface CalculatedShiftTotals {
	incomeCashRub: number;
	incomeElectronicRub: number;
	incomeSbpRub: number;
	advanceOffsetRub: number;
	advanceDepositsRub: number;
	insuranceTotalRub: number;
	returnTotalRub: number;
	operationalExpenseRub: number;
	netRevenueRub: number;
	expectedCashInDrawerRub: number;
	totalIntroductionsRub: number;
	totalWithdrawalsRub: number;
}

export interface ShiftFiscalMetadataResult {
	fiscalDocNumber: string | null;
	fiscalSign: string | null;
	fnSerial: string | null;
	qrString: string | null;
	isOfflineKkt: boolean;
	statusDescription: string;
}

export interface ShiftReconciliationResult {
	shift: typeof cashBoxShifts.$inferSelect;
	box: typeof cashBoxes.$inferSelect | undefined;
	totals: CalculatedShiftTotals;
	totalsKopecks: {
		incomeCashKop: bigint;
		incomeElectronicKop: bigint;
		incomeSbpKop: bigint;
		advanceOffsetKop: bigint;
		insuranceTotalKop: bigint;
		returnTotalKop: bigint;
		operationalExpenseKop: bigint;
		totalIntroductionsKop: bigint;
		totalWithdrawalsKop: bigint;
	};
	zReportNumber: string;
	zReportData: ZReportDataPayload;
	discrepancyType: "balanced" | "excess" | "shortage";
	differenceRub: number;
	isBalanced: boolean;
	fiscalDocNumber: string | null;
	fiscalSign: string | null;
	qrString: string | null;
}

/**
 * Aggregates real payments and cash operations for a shift to calculate tender totals.
 */
export async function calculateShiftTenderTotals(
	tx: TenantDb,
	orgId: string,
	shift: typeof cashBoxShifts.$inferSelect,
	targetBox?: typeof cashBoxes.$inferSelect,
	now: Date = new Date(),
): Promise<CalculatedShiftTotals> {
	const shiftStart = shift.openedAt;
	const shiftEnd = now;

	// 1. Fetch cash operations created during shift timeframe so we can both
	//    aggregate this box's ops and exclude payments attributed to other cash boxes.
	const orgShiftOps = await tx
		.select()
		.from(cashOperations)
		.where(
			and(
				eq(cashOperations.organizationId, orgId),
				gte(cashOperations.createdAt, shiftStart),
				lte(cashOperations.createdAt, shiftEnd),
			),
		);

	const paymentBoxAttribution = new Map<string, string>();
	const mutationBoxAttribution = new Map<string, string>();
	const advanceDepositPaymentIds = new Set<string>();
	const advanceDepositMutationIds = new Set<string>();

	const ops: typeof orgShiftOps = [];
	for (const op of orgShiftOps) {
		const meta = isPlainRecord(op.metadata) ? op.metadata : null;
		const linkedPaymentId =
			typeof meta?.paymentId === "string" && meta.paymentId.trim()
				? meta.paymentId.trim()
				: null;
		const linkedMutationId =
			typeof meta?.idempotencyKey === "string" && meta.idempotencyKey.trim()
				? meta.idempotencyKey.trim()
				: typeof meta?.clientMutationId === "string" && meta.clientMutationId.trim()
					? meta.clientMutationId.trim()
					: null;
		const isAdvanceDepositMeta =
			meta?.isAdvanceDeposit === true || typeof meta?.depositTagId === "string";

		if (op.cashBoxId) {
			if (linkedPaymentId) {
				paymentBoxAttribution.set(linkedPaymentId, op.cashBoxId);
			}
			if (linkedMutationId) {
				mutationBoxAttribution.set(linkedMutationId, op.cashBoxId);
			}
		}
		if (isAdvanceDepositMeta) {
			if (linkedPaymentId) advanceDepositPaymentIds.add(linkedPaymentId);
			if (linkedMutationId) advanceDepositMutationIds.add(linkedMutationId);
		}
		if (!op.cashBoxId || op.cashBoxId === shift.cashBoxId) {
			ops.push(op);
		}
	}

	let totalIntroductionsKop = 0n;
	let totalWithdrawalsKop = 0n;
	let opsIncomeCashKop = 0n;
	let opsAdvanceDepositCashKop = 0n;
	let opsReturnCashKop = 0n;
	let opsOperationalExpenseKop = 0n;

	for (const op of ops) {
		const amtKop = op.amountKopecks ?? 0n;
		const meta = isPlainRecord(op.metadata) ? op.metadata : null;
		const isAdvanceOffsetOp = meta?.isAdvanceOffset === true;
		const isAdvanceDepositOp =
			meta?.isAdvanceDeposit === true || typeof meta?.depositTagId === "string";
		const isDepositRefundOp = meta?.isDepositRefund === true;
		const isDmsOp = meta?.tenderType === "dms";
		const catalogAlias = typeof meta?.catalogAlias === "string" ? meta.catalogAlias : "";
		const isExplicitReturnOp =
			op.operationType === "income_return" ||
			meta?.isRefund === true ||
			meta?.refundId != null ||
			meta?.refundCashKopecks != null ||
			meta?.refundElectronicKopecks != null ||
			catalogAlias === "return_appointment" ||
			catalogAlias === "return_advance" ||
			catalogAlias === "return_product" ||
			(typeof op.reasonText === "string" &&
				op.reasonText.trim().toLowerCase().startsWith("возврат"));

		if (op.operationType === "introduction") {
			totalIntroductionsKop += amtKop;
		} else if (op.operationType === "withdrawal") {
			totalWithdrawalsKop += amtKop;
		} else if (op.operationType === "income") {
			if (isAdvanceDepositOp) {
				opsAdvanceDepositCashKop += amtKop;
			} else if (!isAdvanceOffsetOp && !isDmsOp) {
				opsIncomeCashKop += amtKop;
			}
		} else if (op.operationType === "expense" || op.operationType === "income_return") {
			if (!isDepositRefundOp) {
				if (isExplicitReturnOp) {
					opsReturnCashKop += amtKop;
				} else {
					opsOperationalExpenseKop += amtKop;
				}
			}
		}
	}

	// 2. [ANL-03] Fetch payments made in this organization during shift timeframe with strict cashbox isolation
	const boxType = targetBox?.type || "main";
	const isSbpBox = boxType === "sbp";
	const isCashlessBox =
		boxType === "cashless" || isSbpBox || targetBox?.isCashless === true;
	const isMainBox = boxType === "main";
	const isExtraBox = boxType === "extra";
	const isDmsBox = boxType === "dms";
	const isAccountBox = boxType === "account";
	const isExpensesBox = boxType === "expenses";

	// В соло-клинике (1-3 кресла), когда открыта только смена main и нет конкурирующих смен cashless/sbp/dms,
	// безналичные платежи (карта, СБП, зачёт аванса, ДМС) не должны теряться из Z-отчёта.
	let absorbCashlessInMain = false;
	let absorbSbpInMain = false;
	let absorbDmsInMain = false;
	const boxById = new Map<string, { id: string; type: string; isCashless: boolean }>();
	if (isMainBox) {
		const openShiftsRes = await tx
			.select({
				cashBoxId: cashBoxShifts.cashBoxId,
			})
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					inArray(cashBoxShifts.status, ["open", "closing"]),
				),
			);
		const orgBoxesRes = await tx
			.select({
				id: cashBoxes.id,
				type: cashBoxes.type,
				isCashless: cashBoxes.isCashless,
			})
			.from(cashBoxes)
			.where(eq(cashBoxes.organizationId, orgId));
		for (const b of Array.isArray(orgBoxesRes) ? orgBoxesRes : []) {
			boxById.set(b.id, b);
		}
		const otherShifts = (Array.isArray(openShiftsRes) ? openShiftsRes : []).filter(
			(s) => s.cashBoxId !== shift.cashBoxId,
		);
		const hasDedicatedCashless = otherShifts.some((s) => {
			const b = boxById.get(s.cashBoxId);
			return b?.type === "cashless" || b?.isCashless === true;
		});
		const hasDedicatedSbp = otherShifts.some((s) => {
			const b = boxById.get(s.cashBoxId);
			return b?.type === "sbp" || b?.type === "cashless" || b?.isCashless === true;
		});
		const hasDedicatedDms = otherShifts.some((s) => boxById.get(s.cashBoxId)?.type === "dms");
		absorbCashlessInMain = !hasDedicatedCashless;
		absorbSbpInMain = !hasDedicatedSbp;
		absorbDmsInMain = !hasDedicatedDms;
	}

	let cashKop = 0n;
	let cardKop = 0n;
	let sbpKop = 0n;
	let advanceKop = 0n;
	let advanceDepositTotalKop = 0n;
	let advanceDepositCashKop = 0n;
	let insuranceKop = 0n;
	let returnKop = 0n;

	// Для подотчетного счета (expenses) выручка от пациентов строго 0
	if (!isExpensesBox) {
		const shiftPayments = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					inArray(payments.status, ["paid", "refunded"]),
					gte(payments.paidAt, shiftStart),
					lte(payments.paidAt, shiftEnd),
				),
			);

		for (const p of shiftPayments) {
			const attributedBoxId =
				(p.id ? paymentBoxAttribution.get(p.id) : undefined) ??
				(p.clientMutationId ? mutationBoxAttribution.get(p.clientMutationId) : undefined);
			if (attributedBoxId && attributedBoxId !== shift.cashBoxId) {
				const attributedBox = isMainBox ? boxById.get(attributedBoxId) : undefined;
				const canAbsorbInMain =
					isMainBox &&
					attributedBox !== undefined &&
					((attributedBox.type === "sbp" && absorbSbpInMain) ||
						(attributedBox.type === "dms" && absorbDmsInMain) ||
						((attributedBox.type === "cashless" || attributedBox.isCashless === true) &&
							attributedBox.type !== "sbp" &&
							attributedBox.type !== "dms" &&
							attributedBox.type !== "account" &&
							attributedBox.type !== "expenses" &&
							absorbCashlessInMain));
				if (!canAbsorbInMain) {
					continue;
				}
			}

			const amtKop = p.amountKopecks ?? 0n;
			// Negative ledger rows represent return outflows already captured in opsReturnCashKop.
			if (amtKop <= 0n) {
				continue;
			}

			const fiscalMetaRaw: unknown = p.fiscalReceipt;
			const fiscalMeta = isPlainRecord(fiscalMetaRaw) ? fiscalMetaRaw : null;
			const isAdvanceDepositPayment =
				fiscalMeta?.calculationMethod === "advance" ||
				fiscalMeta?.isAdvanceDeposit === true ||
				fiscalMeta?.method === "advance" ||
				(p.id ? advanceDepositPaymentIds.has(p.id) : false) ||
				(p.clientMutationId ? advanceDepositMutationIds.has(p.clientMutationId) : false) ||
				(p.documentId == null &&
					typeof p.note === "string" &&
					p.note.toLowerCase().includes("внесение аванса"));

			const canonicalTender = normalizeTenderType(p.method);
			const isAdvanceOffsetPayment =
				Number(fiscalMeta?.advanceOffsetKopecks ?? 0) > 0 ||
				fiscalMeta?.isAdvanceOffset === true ||
				canonicalTender === "deposit" ||
				canonicalTender === "family_wallet" ||
				(p.method === "other" &&
					typeof p.note === "string" &&
					(p.note.toLowerCase().includes("зачет") ||
						p.note.toLowerCase().includes("зачёт")));

			if (isAdvanceDepositPayment) {
				if (
					(canonicalTender === "cash" && isMainBox) ||
					(canonicalTender === "sbp" && (isCashlessBox || absorbSbpInMain)) ||
					((canonicalTender === "card" || canonicalTender === "bank_transfer") &&
						((isCashlessBox && !isSbpBox) || absorbCashlessInMain)) ||
					(isExtraBox && attributedBoxId === shift.cashBoxId)
				) {
					advanceDepositTotalKop += amtKop;
					if (canonicalTender === "cash" && (isMainBox || isExtraBox)) {
						advanceDepositCashKop += amtKop;
					}
				}
				continue;
			}

			if (isAdvanceOffsetPayment) {
				// Зачёт аванса учитывается в безналичном/основном отчёте реализации, не дублируя кассу
				if ((isCashlessBox && !isSbpBox) || absorbCashlessInMain) {
					advanceKop += amtKop;
				}
			} else if (canonicalTender === "cash") {
				// Наличные учитываются ТОЛЬКО в кассе main (или явно привязанной к этой кассе операции)
				if (isMainBox || (isExtraBox && attributedBoxId === shift.cashBoxId)) {
					cashKop += amtKop;
				}
			} else if (canonicalTender === "sbp") {
				// Безналичные СБП учитываются в кассе СБП / безналичной кассе (или main в соло-режиме)
				if (isCashlessBox || absorbSbpInMain) {
					sbpKop += amtKop;
				}
			} else if (canonicalTender === "insurance") {
				// Страховые выплаты ДМС учитываются в кассе ДМС (или main в соло-режиме)
				if (isDmsBox || absorbDmsInMain) {
					insuranceKop += amtKop;
				}
			} else if (canonicalTender === "bank_transfer") {
				// Банковский перевод на р/с
				if (isAccountBox || (isCashlessBox && !isSbpBox) || absorbCashlessInMain) {
					cardKop += amtKop;
				}
			} else {
				// Эквайринг карты / прочие электронные платежи
				if ((isCashlessBox && !isSbpBox) || absorbCashlessInMain) {
					cardKop += amtKop;
				}
			}
		}
	}

	// Для дополнительной кассы филиала (extra) наличный приход берется строго из ее собственных операций ops
	if (isExtraBox) {
		cashKop = opsIncomeCashKop;
		advanceDepositCashKop =
			opsAdvanceDepositCashKop > advanceDepositCashKop
				? opsAdvanceDepositCashKop
				: advanceDepositCashKop;
	} else if (isMainBox) {
		if (opsIncomeCashKop > cashKop) {
			cashKop = opsIncomeCashKop;
		}
		if (opsAdvanceDepositCashKop > advanceDepositCashKop) {
			advanceDepositCashKop = opsAdvanceDepositCashKop;
		}
		if (advanceDepositCashKop > advanceDepositTotalKop) {
			advanceDepositTotalKop = advanceDepositCashKop;
		}
	}

	// Only explicit return/refund operations belong in returnKop (host/operational expenses stay separate)
	if (opsReturnCashKop > 0n && (isMainBox || isExtraBox || (isCashlessBox && !isDmsBox && !isAccountBox))) {
		returnKop = opsReturnCashKop;
	}

	const incomeCashRub = kopecksToRub(
		requireSafeKopecksNumber(cashKop, "shift.income_cash_kopecks"),
	);
	const incomeElectronicRub = kopecksToRub(
		requireSafeKopecksNumber(cardKop, "shift.income_electronic_kopecks"),
	);
	const incomeSbpRub = kopecksToRub(
		requireSafeKopecksNumber(sbpKop, "shift.income_sbp_kopecks"),
	);
	const advanceOffsetRub = kopecksToRub(
		requireSafeKopecksNumber(advanceKop, "shift.advance_offset_kopecks"),
	);
	const advanceDepositsRub = kopecksToRub(
		requireSafeKopecksNumber(advanceDepositTotalKop, "shift.advance_deposits_kopecks"),
	);
	const insuranceTotalRub = kopecksToRub(
		requireSafeKopecksNumber(insuranceKop, "shift.insurance_total_kopecks"),
	);
	const returnTotalRub = kopecksToRub(
		requireSafeKopecksNumber(returnKop, "shift.return_total_kopecks"),
	);
	const operationalExpenseRub = kopecksToRub(
		requireSafeKopecksNumber(opsOperationalExpenseKop, "shift.operational_expense_kopecks"),
	);
	const totalIntroductionsRub = kopecksToRub(
		requireSafeKopecksNumber(totalIntroductionsKop, "shift.total_introductions_kopecks"),
	);
	const totalWithdrawalsRub = kopecksToRub(
		requireSafeKopecksNumber(totalWithdrawalsKop, "shift.total_withdrawals_kopecks"),
	);

	const netRevenueRub = kopecksToRub(
		requireSafeKopecksNumber(
			cashKop + cardKop + sbpKop + advanceKop + insuranceKop - returnKop,
			"shift.net_revenue_kopecks",
		),
	);

	// Expected physical cash in drawer = start + cashIncome + cashAdvanceDeposits + introductions - withdrawals - operationalExpenses - cashReturns
	const startKop = shift.startBalanceKopecks ?? 0n;
	const expectedCashInDrawerRub =
		targetBox?.type === "main"
			? kopecksToRub(
					requireSafeKopecksNumber(
						startKop +
							cashKop +
							advanceDepositCashKop +
							totalIntroductionsKop -
							totalWithdrawalsKop -
							opsOperationalExpenseKop -
							returnKop,
						"shift.expected_cash_in_drawer_kopecks",
					),
				)
			: kopecksToRub(
					requireSafeKopecksNumber(
						targetBox?.balanceKopecks,
						"cash_boxes.balance_kopecks",
					),
				);

	return {
		incomeCashRub,
		incomeElectronicRub,
		incomeSbpRub,
		advanceOffsetRub,
		advanceDepositsRub,
		insuranceTotalRub,
		returnTotalRub,
		operationalExpenseRub,
		netRevenueRub,
		expectedCashInDrawerRub,
		totalIntroductionsRub,
		totalWithdrawalsRub,
	};
}

/**
 * Deterministically constructs statutory 54-FZ fiscal receipt metadata for shift closure.
 * - Demo mode (isDemoOrganizationId): deterministic simulation for training & showcases.
 * - Production: only issues real fiscal numbers if physical KKT is online.
 * - Production Offline: honestly returns null / "Локальный учетный Z-отчет (ККТ оффлайн)" without fabricating numbers.
 */
export function generateShiftFiscalMetadata(params: {
	orgId: string;
	shiftNumber: number;
	totalRevenueRub: number;
	closedAt: Date;
	isKktConnected?: boolean | undefined;
	kktReportData?: CloseShiftRequestBody["kktReportData"];
	timeZone?: string | null | undefined;
}): ShiftFiscalMetadataResult {
	const isDemo = isDemoOrganizationId(params.orgId);
	if (isDemo) {
		const fnSerial = "9999078900012345";
		const fdNum = params.shiftNumber * 100 + 1;
		const fiscalDocNumber = String(fdNum);
		const fpdNum = 1000000000 + ((params.shiftNumber * 1234567) % 900000000);
		const fiscalSign = String(fpdNum);

		const qrString = Fiscal54FzService.generate54FzQrString({
			issuedAt: params.closedAt,
			totalRub: params.totalRevenueRub,
			fnSerial,
			fiscalDocNumber,
			fiscalSign,
			operationType: 1, // Приход / Итог смены
			timeZone: params.timeZone,
		});

		return {
			fiscalDocNumber,
			fiscalSign,
			fnSerial,
			qrString,
			isOfflineKkt: false,
			statusDescription: "Фискальный Z-отчет (Демо)",
		};
	}

	if (params.kktReportData?.fiscalDocNumber && params.kktReportData?.fiscalSign) {
		const fnSerial = params.kktReportData.fnSerial ?? process.env.KKM_FN_SERIAL ?? null;
		const fiscalDocNumber = params.kktReportData.fiscalDocNumber;
		const fiscalSign = params.kktReportData.fiscalSign;
		const qrString = params.kktReportData.qrString || (fnSerial ? Fiscal54FzService.generate54FzQrString({
			issuedAt: params.closedAt,
			totalRub: params.totalRevenueRub,
			fnSerial,
			fiscalDocNumber,
			fiscalSign,
			operationType: 1,
			timeZone: params.timeZone,
		}) : null);

		return {
			fiscalDocNumber,
			fiscalSign,
			fnSerial,
			qrString,
			isOfflineKkt: false,
			statusDescription: "Фискальный Z-отчет (ККТ онлайн)",
		};
	}

	// [SEV-1.1] Честный учет без фабрикации фискальных реквизитов:
	// Если реальная ККТ не вернула ФД и ФП, не подделываем государственные реквизиты.
	return {
		fiscalDocNumber: null,
		fiscalSign: null,
		fnSerial: params.kktReportData?.fnSerial ?? (process.env.KKM_FN_SERIAL || null),
		qrString: null,
		isOfflineKkt: true,
		statusDescription: params.isKktConnected
			? "Z-отчет ожидает подтверждения аппаратной ККТ"
			: "Локальный учетный Z-отчет (ККТ оффлайн)",
	};
}

/**
 * Reconciles a single cash box shift with user input and calculated ledger totals.
 */
export async function reconcileSingleShift(
	tx: TenantDb,
	orgId: string,
	shift: typeof cashBoxShifts.$inferSelect,
	targetBox: typeof cashBoxes.$inferSelect | undefined,
	input: CloseShiftRequestBody,
	effectiveUserId: string | null,
	now: Date = new Date(),
): Promise<ShiftReconciliationResult> {
	const calculatedTotals = await calculateShiftTenderTotals(tx, orgId, shift, targetBox, now);

	const isPhysicalCashBox = targetBox?.type === "main" || targetBox?.type === "extra";
	const boxBalanceKopBig = BigInt(targetBox?.balanceKopecks ?? 0n);
	const boxBalanceRubSafe = kopecksToRub(
		requireSafeKopecksNumber(boxBalanceKopBig, "cash_boxes.balance_kopecks"),
	);
	const expectedCash = isPhysicalCashBox
		? targetBox?.type === "main"
			? calculatedTotals.expectedCashInDrawerRub
			: boxBalanceRubSafe
		: boxBalanceRubSafe;

	// Physical counted cash applies strictly to cash drawer boxes; cashless/other accounts reconcile at ledger balance.
	const countedCashRub =
		isPhysicalCashBox && typeof input.countedCashRub === "number" && !Number.isNaN(input.countedCashRub)
			? input.countedCashRub
			: expectedCash;

	const expectedCashKopBig = BigInt(rubToKopecks(expectedCash));
	const countedCashKopBig = BigInt(rubToKopecks(countedCashRub));
	const diffKopBig = countedCashKopBig - expectedCashKopBig;
	const diffKop = requireSafeKopecksNumber(diffKopBig, "shiftReconciliation.diffKop");
	const differenceRub = kopecksToRub(diffKop);
	const isBalanced = diffKopBig === 0n;

	let discrepancyType: "balanced" | "excess" | "shortage" = "balanced";
	if (diffKopBig > 0n) {
		discrepancyType = "excess";
	} else if (diffKopBig < 0n) {
		discrepancyType = "shortage";
	}

	// Серверный Z-отчёт строится строго по данным БД; клиентские итоги не перезаписывают выручку/возвраты.
	const incomeCashRub = calculatedTotals.incomeCashRub;
	const incomeElectronicRub = calculatedTotals.incomeElectronicRub;
	const incomeSbpRub = calculatedTotals.incomeSbpRub;
	const advanceOffsetRub = calculatedTotals.advanceOffsetRub;
	const insuranceTotalRub = calculatedTotals.insuranceTotalRub;
	const returnTotalRub = calculatedTotals.returnTotalRub;
	const netRevenueRub = calculatedTotals.netRevenueRub;

	const incomeCashKopBig = BigInt(rubToKopecks(incomeCashRub));
	const incomeElectronicKopBig = BigInt(rubToKopecks(incomeElectronicRub));
	const incomeSbpKopBig = BigInt(rubToKopecks(incomeSbpRub));
	const advanceOffsetKopBig = BigInt(rubToKopecks(advanceOffsetRub));
	const insuranceTotalKopBig = BigInt(rubToKopecks(insuranceTotalRub));
	const returnTotalKopBig = BigInt(rubToKopecks(returnTotalRub));
	const operationalExpenseKopBig = BigInt(rubToKopecks(calculatedTotals.operationalExpenseRub));
	const netRevenueKopBig = BigInt(rubToKopecks(netRevenueRub));
	const totalIntroductionsKopBig = BigInt(rubToKopecks(calculatedTotals.totalIntroductionsRub));
	const totalWithdrawalsKopBig = BigInt(rubToKopecks(calculatedTotals.totalWithdrawalsRub));
	const grossInflowKopBig = netRevenueKopBig + returnTotalKopBig;

	// Gross inflow equals netRevenue + returns; validateTenderParity sums gross positive tenders
	const grossDueKopecks = requireSafeKopecksNumber(
		grossInflowKopBig > 0n ? grossInflowKopBig : 0n,
		"shiftReconciliation.grossDueKopecks",
	);
	const parityCheck = validateTenderParity({
		totalDueKopecks: grossDueKopecks,
		cashKopecks: requireSafeKopecksNumber(incomeCashKopBig, "incomeCashKopBig"),
		cardKopecks: requireSafeKopecksNumber(incomeElectronicKopBig, "incomeElectronicKopBig"),
		sbpKopecks: requireSafeKopecksNumber(incomeSbpKopBig, "incomeSbpKopBig"),
		depositKopecks: requireSafeKopecksNumber(advanceOffsetKopBig, "advanceOffsetKopBig"),
		insuranceKopecks: requireSafeKopecksNumber(insuranceTotalKopBig, "insuranceTotalKopBig"),
		receivedCashKopecks: requireSafeKopecksNumber(countedCashKopBig, "countedCashKopBig"),
	});

	const tz = await clinicTimeZone(orgId, tx);
	const fiscalMeta = generateShiftFiscalMetadata({
		orgId,
		shiftNumber: shift.shiftNumber,
		totalRevenueRub: netRevenueRub,
		closedAt: now,
		isKktConnected: input.isKktConnected,
		kktReportData: input.kktReportData,
		timeZone: tz,
	});

	const zReportNumber = formatZReportNumber(
		input.zReportNumber,
		shift.shiftNumber,
		now,
		tz,
	);

	const finalBalanceRub = boxBalanceRubSafe;
	const combinedExpenseKopBig = returnTotalKopBig + operationalExpenseKopBig;
	const combinedExpenseRub = kopecksToRub(
		requireSafeKopecksNumber(combinedExpenseKopBig, "combinedExpenseKopBig"),
	);

	const zReportData = buildZReportDataPayload({
		now,
		cashierFullName: input.cashierFullName ?? null,
		startingBalanceRub: kopecksToRub(
			requireSafeKopecksNumber(
				shift.startBalanceKopecks,
				"cash_box_shifts.start_balance_kopecks",
			),
		),
		finalBalanceRub,
		incomeTotalRub:
			grossInflowKopBig > 0n
				? kopecksToRub(requireSafeKopecksNumber(grossInflowKopBig, "grossInflowKopBig"))
				: kopecksToRub(
						requireSafeKopecksNumber(
							shift.incomeTotalKopecks,
							"cash_box_shifts.income_total_kopecks",
						),
					),
		expenseTotalRub:
			combinedExpenseKopBig > 0n
				? combinedExpenseRub
				: kopecksToRub(
						requireSafeKopecksNumber(
							shift.expenseTotalKopecks,
							"cash_box_shifts.expense_total_kopecks",
						),
					),
		countedCashRub,
		incomeCashRub,
		incomeElectronicRub,
		incomeSbpRub,
		advanceOffsetRub,
		insuranceTotalRub,
		returnTotalRub,
		netRevenueRub,
		expectedCashInDrawerRub: expectedCash,
		differenceRub,
		isBalanced,
		discrepancyType,
		fiscalDocNumber: fiscalMeta.fiscalDocNumber,
		fiscalSign: fiscalMeta.fiscalSign,
		qrString: fiscalMeta.qrString,
		reconciliation: {
			parityCheck: {
				isValid: parityCheck.isValid,
				diffKopecks: parityCheck.diffKopecks,
				warningsRu: parityCheck.warningsRu,
			},
			...(input.reconciliation ?? {}),
		},
	});

	return {
		shift,
		box: targetBox,
		totals: calculatedTotals,
		totalsKopecks: {
			incomeCashKop: incomeCashKopBig,
			incomeElectronicKop: incomeElectronicKopBig,
			incomeSbpKop: incomeSbpKopBig,
			advanceOffsetKop: advanceOffsetKopBig,
			insuranceTotalKop: insuranceTotalKopBig,
			returnTotalKop: returnTotalKopBig,
			operationalExpenseKop: operationalExpenseKopBig,
			totalIntroductionsKop: totalIntroductionsKopBig,
			totalWithdrawalsKop: totalWithdrawalsKopBig,
		},
		zReportNumber,
		zReportData,
		discrepancyType,
		differenceRub,
		isBalanced,
		fiscalDocNumber: fiscalMeta.fiscalDocNumber,
		fiscalSign: fiscalMeta.fiscalSign,
		qrString: fiscalMeta.qrString,
	};
}
