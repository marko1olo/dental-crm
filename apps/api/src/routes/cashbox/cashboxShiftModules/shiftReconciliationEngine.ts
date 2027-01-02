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
import { and, asc, eq, gt, gte, inArray, lte, or, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	payments,
} from "../../../db/schema.js";
import { createApiLogger } from "../../../observability/index.js";
import { Fiscal54FzService } from "../../../services/billing/fiscal54fzService.js";
import {
	isNotSandboxCashOperationSql,
	isNotSandboxPaymentSql,
} from "../../../services/finance/trainingSandboxIsolation.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	buildZReportDataPayload,
	formatZReportNumber,
} from "../cashboxHelpers.js";
import type { CloseShiftRequestBody, ZReportDataPayload } from "../types.js";

const shiftReconciliationLogger = createApiLogger("shiftReconciliationEngine");
const SHIFT_RECONCILIATION_BATCH_SIZE = 500;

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

	// 1. Stream non-sandbox cash operations during shift timeframe in keyset batches (<= 500)
	//    with minimal column/JSONB projections so long forgotten shifts never OOM V8 Heap.
	const paymentBoxAttribution = new Map<string, string>();
	const mutationBoxAttribution = new Map<string, string>();
	const advanceDepositPaymentIds = new Set<string>();
	const advanceDepositMutationIds = new Set<string>();

	let totalIntroductionsKop = 0n;
	let totalWithdrawalsKop = 0n;
	let opsIncomeCashKop = 0n;
	let opsAdvanceDepositCashKop = 0n;
	let opsReturnCashKop = 0n;
	let opsOperationalExpenseKop = 0n;

	let lastOpCreatedAtCursor: string | null = null;
	let lastOpId: string | null = null;

	while (true) {
		const opWhereConditions = [
			eq(cashOperations.organizationId, orgId),
			gte(cashOperations.createdAt, shiftStart),
			lte(cashOperations.createdAt, shiftEnd),
			isNotSandboxCashOperationSql(),
		];
		if (lastOpCreatedAtCursor !== null && lastOpId !== null) {
			const cursorClause = or(
				sql`${cashOperations.createdAt} > ${lastOpCreatedAtCursor}::timestamptz`,
				and(
					sql`${cashOperations.createdAt} = ${lastOpCreatedAtCursor}::timestamptz`,
					gt(cashOperations.id, lastOpId),
				),
			);
			if (cursorClause) {
				opWhereConditions.push(cursorClause);
			}
		}

		const orgShiftOpsBatch = await tx
			.select({
				id: cashOperations.id,
				createdAtCursor: sql<string>`to_char(${cashOperations.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
				cashBoxId: cashOperations.cashBoxId,
				operationType: cashOperations.operationType,
				amountKopecks: cashOperations.amountKopecks,
				reasonText: cashOperations.reasonText,
				paymentId: sql<string | null>`CASE WHEN jsonb_typeof(${cashOperations.metadata}->'paymentId') = 'string' THEN NULLIF(btrim(${cashOperations.metadata}->>'paymentId'), '') ELSE NULL END`,
				idempotencyKey: sql<string | null>`CASE WHEN jsonb_typeof(${cashOperations.metadata}->'idempotencyKey') = 'string' THEN NULLIF(btrim(${cashOperations.metadata}->>'idempotencyKey'), '') ELSE NULL END`,
				clientMutationId: sql<string | null>`CASE WHEN jsonb_typeof(${cashOperations.metadata}->'clientMutationId') = 'string' THEN NULLIF(btrim(${cashOperations.metadata}->>'clientMutationId'), '') ELSE NULL END`,
				isAdvanceDeposit: sql<boolean>`coalesce(${cashOperations.metadata}->'isAdvanceDeposit' = 'true'::jsonb OR jsonb_typeof(${cashOperations.metadata}->'depositTagId') = 'string', false)`,
				isAdvanceOffset: sql<boolean>`coalesce(${cashOperations.metadata}->'isAdvanceOffset' = 'true'::jsonb, false)`,
				isDepositRefund: sql<boolean>`coalesce(${cashOperations.metadata}->'isDepositRefund' = 'true'::jsonb, false)`,
				tenderType: sql<string | null>`CASE WHEN jsonb_typeof(${cashOperations.metadata}->'tenderType') = 'string' THEN ${cashOperations.metadata}->>'tenderType' ELSE NULL END`,
				catalogAlias: sql<string | null>`CASE WHEN jsonb_typeof(${cashOperations.metadata}->'catalogAlias') = 'string' THEN ${cashOperations.metadata}->>'catalogAlias' ELSE NULL END`,
				hasExplicitReturnMeta: sql<boolean>`coalesce(${cashOperations.metadata}->'isRefund' = 'true'::jsonb OR (jsonb_typeof(${cashOperations.metadata}->'refundId') IS NOT NULL AND jsonb_typeof(${cashOperations.metadata}->'refundId') <> 'null') OR (jsonb_typeof(${cashOperations.metadata}->'refundCashKopecks') IS NOT NULL AND jsonb_typeof(${cashOperations.metadata}->'refundCashKopecks') <> 'null') OR (jsonb_typeof(${cashOperations.metadata}->'refundElectronicKopecks') IS NOT NULL AND jsonb_typeof(${cashOperations.metadata}->'refundElectronicKopecks') <> 'null'), false)`,
			})
			.from(cashOperations)
			.where(and(...opWhereConditions))
			.orderBy(asc(cashOperations.createdAt), asc(cashOperations.id))
			.limit(SHIFT_RECONCILIATION_BATCH_SIZE);

		if (orgShiftOpsBatch.length === 0) break;

		for (const op of orgShiftOpsBatch) {
			const linkedPaymentId = op.paymentId;
			const linkedMutationId = op.idempotencyKey ?? op.clientMutationId;

			if (op.cashBoxId) {
				if (linkedPaymentId) {
					paymentBoxAttribution.set(linkedPaymentId, op.cashBoxId);
				}
				if (linkedMutationId) {
					mutationBoxAttribution.set(linkedMutationId, op.cashBoxId);
				}
			}
			if (op.isAdvanceDeposit) {
				if (linkedPaymentId) advanceDepositPaymentIds.add(linkedPaymentId);
				if (linkedMutationId) advanceDepositMutationIds.add(linkedMutationId);
			}
			if (op.cashBoxId && op.cashBoxId !== shift.cashBoxId) {
				continue;
			}

			const amtKop = op.amountKopecks ?? 0n;
			const isDmsOp = op.tenderType === "dms";
			const catalogAlias = op.catalogAlias ?? "";
			const isExplicitReturnOp =
				op.operationType === "income_return" ||
				op.hasExplicitReturnMeta ||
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
				if (op.isAdvanceDeposit) {
					opsAdvanceDepositCashKop += amtKop;
				} else if (!op.isAdvanceOffset && !isDmsOp) {
					opsIncomeCashKop += amtKop;
				}
			} else if (op.operationType === "expense" || op.operationType === "income_return") {
				if (!op.isDepositRefund) {
					if (isExplicitReturnOp) {
						opsReturnCashKop += amtKop;
					} else {
						opsOperationalExpenseKop += amtKop;
					}
				}
			}
		}

		if (orgShiftOpsBatch.length < SHIFT_RECONCILIATION_BATCH_SIZE) break;
		const lastOpRow = orgShiftOpsBatch[orgShiftOpsBatch.length - 1];
		if (!lastOpRow) break;
		lastOpCreatedAtCursor = lastOpRow.createdAtCursor;
		lastOpId = lastOpRow.id;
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
		let lastPaidAtCursor: string | null = null;
		let lastPaymentId: string | null = null;

		while (true) {
			const payWhereConditions = [
				eq(payments.organizationId, orgId),
				inArray(payments.status, ["paid", "refunded"]),
				gte(payments.paidAt, shiftStart),
				lte(payments.paidAt, shiftEnd),
				isNotSandboxPaymentSql(),
			];
			if (lastPaidAtCursor !== null && lastPaymentId !== null) {
				const cursorClause = or(
					sql`${payments.paidAt} > ${lastPaidAtCursor}::timestamptz`,
					and(
						sql`${payments.paidAt} = ${lastPaidAtCursor}::timestamptz`,
						gt(payments.id, lastPaymentId),
					),
				);
				if (cursorClause) {
					payWhereConditions.push(cursorClause);
				}
			}

			const shiftPaymentsBatch = await tx
				.select({
					id: payments.id,
					paidAtCursor: sql<string>`to_char(${payments.paidAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
					clientMutationId: payments.clientMutationId,
					amountKopecks: payments.amountKopecks,
					method: payments.method,
					documentId: payments.documentId,
					note: payments.note,
					isAdvanceDepositFiscalMeta: sql<boolean>`coalesce(${payments.fiscalReceipt}->>'calculationMethod' = 'advance' OR ${payments.fiscalReceipt}->'isAdvanceDeposit' = 'true'::jsonb OR ${payments.fiscalReceipt}->>'method' = 'advance', false)`,
					isAdvanceOffsetFiscalMeta: sql<boolean>`coalesce(${payments.fiscalReceipt}->'isAdvanceOffset' = 'true'::jsonb, false)`,
					hasAdvanceOffsetAmount: sql<boolean>`CASE WHEN jsonb_typeof(${payments.fiscalReceipt}->'advanceOffsetKopecks') = 'number' THEN (${payments.fiscalReceipt}->>'advanceOffsetKopecks')::numeric > 0 WHEN jsonb_typeof(${payments.fiscalReceipt}->'advanceOffsetKopecks') = 'string' AND btrim(${payments.fiscalReceipt}->>'advanceOffsetKopecks') ~ '^[+-]?[0-9]+(\\.[0-9]+)?$' THEN btrim(${payments.fiscalReceipt}->>'advanceOffsetKopecks')::numeric > 0 ELSE false END`,
				})
				.from(payments)
				.where(and(...payWhereConditions))
				.orderBy(asc(payments.paidAt), asc(payments.id))
				.limit(SHIFT_RECONCILIATION_BATCH_SIZE);

			if (shiftPaymentsBatch.length === 0) break;

			for (const p of shiftPaymentsBatch) {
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

				const isAdvanceDepositPayment =
					p.isAdvanceDepositFiscalMeta ||
					(p.id ? advanceDepositPaymentIds.has(p.id) : false) ||
					(p.clientMutationId ? advanceDepositMutationIds.has(p.clientMutationId) : false) ||
					(p.documentId == null &&
						typeof p.note === "string" &&
						p.note.toLowerCase().includes("внесение аванса"));

				const canonicalTender = normalizeTenderType(p.method);
				const isAdvanceOffsetPayment =
					p.hasAdvanceOffsetAmount ||
					p.isAdvanceOffsetFiscalMeta ||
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

			if (shiftPaymentsBatch.length < SHIFT_RECONCILIATION_BATCH_SIZE) break;
			const lastPayRow = shiftPaymentsBatch[shiftPaymentsBatch.length - 1];
			if (!lastPayRow) break;
			lastPaidAtCursor = lastPayRow.paidAtCursor;
			lastPaymentId = lastPayRow.id;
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

	// Compare accumulated shift counters against computed ledger totals (including introductions/withdrawals)
	// so any divergence is surfaced in logs and zReportData.reconciliation instead of silently masked.
	const existingShiftIncomeKop = BigInt(shift.incomeTotalKopecks ?? 0n);
	const computedShiftIncomeKop = grossInflowKopBig + totalIntroductionsKopBig;
	const hasIncomeDiscrepancy = existingShiftIncomeKop !== computedShiftIncomeKop;
	const existingShiftExpenseKop = BigInt(shift.expenseTotalKopecks ?? 0n);
	const computedShiftExpenseKop = combinedExpenseKopBig + totalWithdrawalsKopBig;
	const hasExpenseDiscrepancy = existingShiftExpenseKop !== computedShiftExpenseKop;

	if (hasIncomeDiscrepancy || hasExpenseDiscrepancy) {
		shiftReconciliationLogger.warn(
			{
				orgId,
				shiftId: shift.id,
				cashBoxId: shift.cashBoxId,
				existingShiftIncomeKopecks: existingShiftIncomeKop.toString(10),
				computedShiftIncomeKopecks: computedShiftIncomeKop.toString(10),
				existingShiftExpenseKopecks: existingShiftExpenseKop.toString(10),
				computedShiftExpenseKopecks: computedShiftExpenseKop.toString(10),
			},
			"Shift ledger totals diverge from accumulated cash_box_shifts counters",
		);
	}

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
			...(hasIncomeDiscrepancy || hasExpenseDiscrepancy
				? {
						shiftTotalsDiscrepancy: {
							hasIncomeMismatch: hasIncomeDiscrepancy,
							existingShiftIncomeKopecks: existingShiftIncomeKop.toString(10),
							computedShiftIncomeKopecks: computedShiftIncomeKop.toString(10),
							hasExpenseMismatch: hasExpenseDiscrepancy,
							existingShiftExpenseKopecks: existingShiftExpenseKop.toString(10),
							computedShiftExpenseKopecks: computedShiftExpenseKop.toString(10),
						},
					}
				: {}),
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
