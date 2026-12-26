/**
 * ledgerIntegrityReconciler.ts — Multi-Invariant Financial Ledger Verification Service (FIN-6).
 *
 * Executes strictly inside `withTenantReadCtx` (`BEGIN READ ONLY`) to verify:
 * 1. `cash_boxes.balance_kopecks` vs signed `cash_operations` ledger delta (+ negative/anomaly checks)
 * 2. `patient_invoices` vs `invoice_items` totals and `payments` settlement status
 * 3. `payments` <-> `cash_operations` & `family_groups` / `advance_deposit_taggings` balance integrity
 * 4. Fiscal queue (`fiscal_receipt_queue`) consistency against `payments`
 * 5. Closed `cash_box_shifts` immutability & balance delta consistency
 */

import {
	formatDateKeyInTimeZone,
	formatKopecksToRub,
	parseKopecks,
	resolveValidIanaTimeZone,
	sumPaymentFlowBigInt,
} from "@dental/shared";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	isNotSandboxInvoiceSql,
	isNotSandboxPaymentSql,
} from "./trainingSandboxIsolation.js";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	familyGroups,
	fiscalReceiptQueue,
	installmentContracts,
	invoiceItems,
	patientInvoices,
	payments,
} from "../../db/schema.js";

export type LedgerDiscrepancyCode =
	| "CASHBOX_BALANCE_MISMATCH"
	| "INVOICE_ITEMS_TOTAL_MISMATCH"
	| "INVOICE_PAYMENT_SETTLEMENT_MISMATCH"
	| "PAYMENT_TO_CASH_OPERATION_MISMATCH"
	| "DEPOSIT_LEDGER_MISMATCH"
	| "NEGATIVE_DUPLICATE_OPERATION"
	| "FISCAL_QUEUE_AMOUNT_MISMATCH"
	| "CLOSED_SHIFT_MUTATED_AFTER_CLOSE"
	| "FK_INTEGRITY_MISMATCH"
	| "APPEND_ONLY_INVARIANT_MISMATCH";

export interface LedgerDiscrepancy {
	readonly code: LedgerDiscrepancyCode;
	readonly severity: "critical" | "warning";
	readonly entityType: string;
	readonly entityId: string;
	readonly expectedKopecks: number;
	readonly actualKopecks: number;
	readonly deltaKopecks: number;
	readonly message: string;
	readonly details?: Record<string, unknown> | undefined;
}

export interface LedgerIntegrityReport {
	readonly ok: boolean;
	readonly organizationId: string;
	readonly checkedAt: string;
	readonly checksExecuted: readonly string[];
	readonly discrepancies: readonly LedgerDiscrepancy[];
}

function readMetadataField(metadata: unknown, key: string): unknown {
	if (!metadata || typeof metadata !== "object") return undefined;
	return Reflect.get(metadata, key);
}

function readBooleanMetadataFlag(metadata: unknown, key: string): boolean {
	const raw = readMetadataField(metadata, key);
	return raw === true || raw === "true";
}

function resolveCashOpAbsKopecks(op: {
	amountKopecks: number | bigint | null | undefined;
}): number {
	if (op.amountKopecks !== null && op.amountKopecks !== undefined) {
		const num = Number(op.amountKopecks);
		if (Number.isFinite(num)) return num;
	}
	return 0;
}

function resolveSignedCashBoxOpDelta(op: {
	operationType: string;
	amountKopecks: number | bigint | null | undefined;
	balanceBeforeKopecks: bigint | number | null | undefined;
	balanceAfterKopecks: bigint | number | null | undefined;
	metadata: unknown;
}): number {
	const isAdvanceOffset = readBooleanMetadataFlag(op.metadata, "isAdvanceOffset");
	const isDepositRefund = readBooleanMetadataFlag(op.metadata, "isDepositRefund");
	const isOffRegisterCashless = readBooleanMetadataFlag(op.metadata, "isOffRegisterCashless");
	const beforeKop = op.balanceBeforeKopecks !== null && op.balanceBeforeKopecks !== undefined
		? Number(op.balanceBeforeKopecks)
		: null;
	const afterKop = op.balanceAfterKopecks !== null && op.balanceAfterKopecks !== undefined
		? Number(op.balanceAfterKopecks)
		: null;

	// Non-cashbox informational rows (advance offset / internal deposit credit / off-register cashless expense) keep before == after.
	if ((isAdvanceOffset || isDepositRefund || isOffRegisterCashless) && beforeKop !== null && afterKop !== null && beforeKop === afterKop) {
		return 0;
	}

	const absKop = Math.abs(resolveCashOpAbsKopecks(op));
	if (absKop === 0) return 0;

	switch (op.operationType) {
		case "income":
		case "introduction":
			return absKop;
		case "expense":
		case "withdrawal":
		case "income_return":
			return -absKop;
		case "transfer": {
			const dir = readMetadataField(op.metadata, "transferDirection");
			if (dir === "out") return -absKop;
			if (dir === "in") return absKop;
			if (beforeKop !== null && afterKop !== null) {
				return afterKop - beforeKop;
			}
			return 0;
		}
		default:
			if (beforeKop !== null && afterKop !== null) {
				return afterKop - beforeKop;
			}
			return 0;
	}
}

function formatReconcilerMoney(kopecks: number): string {
	return formatKopecksToRub(kopecks).replace(/,00(?=\u00a0?₽)/, "");
}

function formatReconcilerDateRu(
	value: Date | string | null | undefined,
	timeZone: string,
): string | null {
	if (!value) return null;
	const d = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(d.getTime())) return null;
	const ymd = formatDateKeyInTimeZone(d, timeZone);
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
	if (!match) return ymd;
	return `${match[3]}.${match[2]}.${match[1]}`;
}

function formatShiftLabelRu(
	shift: {
		shiftNumber?: number | null | undefined;
		openedAt?: Date | string | null | undefined;
		closedAt?: Date | string | null | undefined;
	},
	cashBoxName: string | undefined,
	timeZone: string,
): string {
	const numPart =
		typeof shift.shiftNumber === "number" && Number.isFinite(shift.shiftNumber) && shift.shiftNumber > 0
			? `№${shift.shiftNumber}`
			: "";
	const dateRu = formatReconcilerDateRu(shift.openedAt ?? shift.closedAt, timeZone);
	const parts: string[] = [];
	if (numPart) parts.push(numPart);
	if (dateRu) parts.push(`от ${dateRu}`);
	const boxSuffix = cashBoxName ? ` (${cashBoxName})` : "";
	return parts.length > 0 ? `${parts.join(" ")}${boxSuffix}` : `кассы${boxSuffix}`;
}

export async function reconcileOrganizationLedgerIntegrityInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<LedgerIntegrityReport> {
	const discrepancies: LedgerDiscrepancy[] = [];
	const [clinicRow] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const orgTimeZone = resolveValidIanaTimeZone(clinicRow?.timezone, "Europe/Moscow");
	const checksExecuted = [
		"cashboxes_vs_operations",
		"invoices_vs_items_and_payments",
		"payments_vs_cash_ops_and_deposits",
		"fiscal_queue_vs_payments",
		"closed_shifts_immutability",
		"relational_fk_integrity",
		"cash_operations_append_only",
	] as const;

	// 1. Invariant 1: cash_boxes.balance_kopecks vs signed cash_operations (+ negative/anomaly checks)
	const orgBoxes = await tx
		.select()
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, organizationId))
		.orderBy(asc(cashBoxes.id));
	const boxNameById = new Map<string, string>(orgBoxes.map((b) => [b.id, b.name]));
	const orgCashOps = await tx
		.select()
		.from(cashOperations)
		.where(eq(cashOperations.organizationId, organizationId))
		.orderBy(asc(cashOperations.createdAt), asc(cashOperations.id));

	const opsByBoxId = new Map<string, (typeof orgCashOps)[number][]>();
	const opsByPaymentId = new Map<string, (typeof orgCashOps)[number][]>();
	const opsByShiftId = new Map<string, (typeof orgCashOps)[number][]>();

	for (const op of orgCashOps) {
		const rawKop = resolveCashOpAbsKopecks(op);
		if (rawKop < 0) {
			const opDateRu = formatReconcilerDateRu(op.createdAt, orgTimeZone);
			discrepancies.push({
				code: "NEGATIVE_DUPLICATE_OPERATION",
				severity: "critical",
				entityType: "cash_operation",
				entityId: op.id,
				expectedKopecks: Math.abs(rawKop),
				actualKopecks: rawKop,
				deltaKopecks: rawKop - Math.abs(rawKop),
				message: `Кассовая операция${opDateRu ? ` от ${opDateRu}` : ""} содержит отрицательную сумму (${formatReconcilerMoney(rawKop)}).`,
				details: {
					createdAt: op.createdAt?.toISOString() ?? null,
					cashBoxName: boxNameById.get(op.cashBoxId) ?? null,
					actualKopecks: rawKop,
					expectedKopecks: Math.abs(rawKop),
				},
			});
		}

		const boxList = opsByBoxId.get(op.cashBoxId) ?? [];
		boxList.push(op);
		opsByBoxId.set(op.cashBoxId, boxList);

		const metaPaymentId = readMetadataField(op.metadata, "paymentId");
		if (typeof metaPaymentId === "string" && metaPaymentId.length > 0) {
			const payOps = opsByPaymentId.get(metaPaymentId) ?? [];
			payOps.push(op);
			opsByPaymentId.set(metaPaymentId, payOps);
		}

		if (op.shiftId) {
			const shiftOps = opsByShiftId.get(op.shiftId) ?? [];
			shiftOps.push(op);
			opsByShiftId.set(op.shiftId, shiftOps);
		}
	}

	for (const box of orgBoxes) {
		const actualBoxKop = Number(box.balanceKopecks ?? 0);

		if (actualBoxKop < 0) {
			discrepancies.push({
				code: "CASHBOX_BALANCE_MISMATCH",
				severity: "warning",
				entityType: "cash_box",
				entityId: box.id,
				expectedKopecks: 0,
				actualKopecks: actualBoxKop,
				deltaKopecks: actualBoxKop,
				message: `Касса «${box.name}» имеет отрицательный остаток (${formatReconcilerMoney(actualBoxKop)}).`,
				details: { cashBoxName: box.name, actualKopecks: actualBoxKop, expectedKopecks: 0 },
			});
		}

		const boxOps = opsByBoxId.get(box.id) ?? [];
		if (boxOps.length > 0) {
			const firstOp = boxOps[0];
			const openingKop =
				firstOp && firstOp.balanceBeforeKopecks !== null && firstOp.balanceBeforeKopecks !== undefined
					? Number(firstOp.balanceBeforeKopecks)
					: 0;
			let signedDeltaKop = 0;
			for (const op of boxOps) {
				signedDeltaKop += resolveSignedCashBoxOpDelta(op);
			}
			const expectedBoxKop = openingKop + signedDeltaKop;
			if (expectedBoxKop !== actualBoxKop) {
				discrepancies.push({
					code: "CASHBOX_BALANCE_MISMATCH",
					severity: "critical",
					entityType: "cash_box",
					entityId: box.id,
					expectedKopecks: expectedBoxKop,
					actualKopecks: actualBoxKop,
					deltaKopecks: actualBoxKop - expectedBoxKop,
					message: `Баланс кассы «${box.name}» (${formatReconcilerMoney(actualBoxKop)}) не сходится с журналом операций (${formatReconcilerMoney(expectedBoxKop)}).`,
					details: { cashBoxName: box.name, actualKopecks: actualBoxKop, expectedKopecks: expectedBoxKop },
				});
			}
		}
	}

	// 2. Invariant 2: patient_invoices <-> invoice_items and payments settlement
	const orgInvoices = await tx
		.select()
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, organizationId),
				ne(patientInvoices.status, "voided"),
				ne(patientInvoices.status, "cancelled"),
				isNotSandboxInvoiceSql(),
			),
		);
	const orgInvoiceItems = await tx
		.select()
		.from(invoiceItems)
		.where(eq(invoiceItems.organizationId, organizationId));
	const orgPayments = await tx
		.select()
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				or(eq(payments.status, "paid"), eq(payments.status, "refunded")),
				isNotSandboxPaymentSql(),
			),
		);

	const itemsByInvoiceId = new Map<string, (typeof orgInvoiceItems)[number][]>();
	for (const item of orgInvoiceItems) {
		const list = itemsByInvoiceId.get(item.invoiceId) ?? [];
		list.push(item);
		itemsByInvoiceId.set(item.invoiceId, list);
	}

	const paymentsByDocId = new Map<string, (typeof orgPayments)[number][]>();
	const paymentById = new Map<string, (typeof orgPayments)[number]>();
	for (const pay of orgPayments) {
		paymentById.set(pay.id, pay);
		if (pay.documentId) {
			const list = paymentsByDocId.get(pay.documentId) ?? [];
			list.push(pay);
			paymentsByDocId.set(pay.documentId, list);
		}
	}

	for (const inv of orgInvoices) {
		const invTotalKop = Number(inv.totalPriceKopecks ?? 0);

		const invDateRu = formatReconcilerDateRu(inv.issuedAt ?? inv.createdAt, orgTimeZone);
		const invLabel = invDateRu ? `от ${invDateRu}` : "пациента";
		const items = itemsByInvoiceId.get(inv.id) ?? [];
		if (items.length > 0) {
			let itemsSumKop = 0;
			for (const item of items) {
				itemsSumKop += Number(item.totalPriceKopecks);
			}
			if (itemsSumKop !== invTotalKop) {
				discrepancies.push({
					code: "INVOICE_ITEMS_TOTAL_MISMATCH",
					severity: "critical",
					entityType: "patient_invoice",
					entityId: inv.id,
					expectedKopecks: itemsSumKop,
					actualKopecks: invTotalKop,
					deltaKopecks: invTotalKop - itemsSumKop,
					message: `Итог счёта ${invLabel} (${formatReconcilerMoney(invTotalKop)}) не совпадает с суммой позиций (${formatReconcilerMoney(itemsSumKop)}).`,
					details: { issuedAt: (inv.issuedAt ?? inv.createdAt)?.toISOString() ?? null, actualKopecks: invTotalKop, expectedKopecks: itemsSumKop },
				});
			}
		}

		const invPayments = paymentsByDocId.get(inv.id) ?? [];
		if (invPayments.length > 0) {
			const flow = sumPaymentFlowBigInt(invPayments, "ledger");
			const netPaidKop = Number(flow.netKopecks);
			if (inv.status === "paid" && invTotalKop > 0 && netPaidKop < invTotalKop) {
				discrepancies.push({
					code: "INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
					severity: "critical",
					entityType: "patient_invoice",
					entityId: inv.id,
					expectedKopecks: invTotalKop,
					actualKopecks: netPaidKop,
					deltaKopecks: netPaidKop - invTotalKop,
					message: `Счёт ${invLabel} отмечен как оплаченный, но сумма оплат (${formatReconcilerMoney(netPaidKop)}) меньше суммы счёта (${formatReconcilerMoney(invTotalKop)}).`,
					details: { issuedAt: (inv.issuedAt ?? inv.createdAt)?.toISOString() ?? null, actualKopecks: netPaidKop, expectedKopecks: invTotalKop },
				});
			} else if (inv.status === "refunded" && netPaidKop > 0) {
				discrepancies.push({
					code: "INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
					severity: "critical",
					entityType: "patient_invoice",
					entityId: inv.id,
					expectedKopecks: 0,
					actualKopecks: netPaidKop,
					deltaKopecks: netPaidKop,
					message: `Счёт ${invLabel} отмечен как возвращённый, но остался чистый платёж (${formatReconcilerMoney(netPaidKop)}).`,
					details: { issuedAt: (inv.issuedAt ?? inv.createdAt)?.toISOString() ?? null, actualKopecks: netPaidKop, expectedKopecks: 0 },
				});
			}
		}
	}

	// 3. Invariant 3: payments <-> cash_operations and deposit/family balances
	for (const [linkedPaymentId, linkedOps] of opsByPaymentId.entries()) {
		const payment = paymentById.get(linkedPaymentId);
		if (!payment) {
			const sumLinkedKop = linkedOps.reduce((acc, op) => acc + resolveCashOpAbsKopecks(op), 0);
			const opDateRu = formatReconcilerDateRu(linkedOps[0]?.createdAt, orgTimeZone);
			discrepancies.push({
				code: "PAYMENT_TO_CASH_OPERATION_MISMATCH",
				severity: "critical",
				entityType: "payment",
				entityId: linkedPaymentId,
				expectedKopecks: 0,
				actualKopecks: sumLinkedKop,
				deltaKopecks: sumLinkedKop,
				message: `Кассовая операция${opDateRu ? ` от ${opDateRu}` : ""} ссылается на отсутствующий или отменённый платёж (${formatReconcilerMoney(sumLinkedKop)}).`,
				details: { createdAt: linkedOps[0]?.createdAt?.toISOString() ?? null, actualKopecks: sumLinkedKop, expectedKopecks: 0 },
			});
			continue;
		}
		const paymentAbsKop = Math.abs(Number(payment.amountKopecks ?? 0));
		const cashOpsAbsSum = linkedOps.reduce((acc, op) => acc + Math.abs(resolveCashOpAbsKopecks(op)), 0);
		if (paymentAbsKop > 0 && cashOpsAbsSum !== paymentAbsKop) {
			const payDateRu = formatReconcilerDateRu(payment.paidAt ?? payment.createdAt, orgTimeZone);
			discrepancies.push({
				code: "PAYMENT_TO_CASH_OPERATION_MISMATCH",
				severity: "warning",
				entityType: "payment",
				entityId: linkedPaymentId,
				expectedKopecks: paymentAbsKop,
				actualKopecks: cashOpsAbsSum,
				deltaKopecks: cashOpsAbsSum - paymentAbsKop,
				message: `Сумма кассовых операций (${formatReconcilerMoney(cashOpsAbsSum)}) по платежу${payDateRu ? ` от ${payDateRu}` : ""} не совпадает с суммой платежа (${formatReconcilerMoney(paymentAbsKop)}).`,
				details: { paidAt: (payment.paidAt ?? payment.createdAt)?.toISOString() ?? null, actualKopecks: cashOpsAbsSum, expectedKopecks: paymentAbsKop },
			});
		}
	}

	const orgFamilies = await tx
		.select()
		.from(familyGroups)
		.where(eq(familyGroups.organizationId, organizationId));
	const orgDeposits = await tx
		.select()
		.from(advanceDepositTaggings)
		.where(eq(advanceDepositTaggings.organizationId, organizationId));

	for (const fam of orgFamilies) {
		const colKop = Number(fam.balanceKopecks);
		const numKop = parseKopecks(fam.balance);
		if (colKop < 0 || colKop !== numKop) {
			const famLabel = fam.name || fam.groupName || "Семейный кошелёк";
			discrepancies.push({
				code: "DEPOSIT_LEDGER_MISMATCH",
				severity: "critical",
				entityType: "family_group",
				entityId: fam.id,
				expectedKopecks: numKop,
				actualKopecks: colKop,
				deltaKopecks: colKop - numKop,
				message: `Баланс семейного кошелька «${famLabel}» (${formatReconcilerMoney(colKop)}) расходится с учётным остатком (${formatReconcilerMoney(numKop)}).`,
				details: { familyName: famLabel, actualKopecks: colKop, expectedKopecks: numKop },
			});
		}
	}

	for (const dep of orgDeposits) {
		const depKop = Number(dep.depositAmountKopecks);
		if (depKop < 0) {
			const depDateRu = formatReconcilerDateRu(dep.createdAt, orgTimeZone);
			discrepancies.push({
				code: "DEPOSIT_LEDGER_MISMATCH",
				severity: "critical",
				entityType: "advance_deposit_tagging",
				entityId: dep.id,
				expectedKopecks: 0,
				actualKopecks: depKop,
				deltaKopecks: depKop,
				message: `Авансовый депозит${depDateRu ? ` от ${depDateRu}` : ""} ушёл в минус (${formatReconcilerMoney(depKop)}).`,
				details: { createdAt: dep.createdAt?.toISOString() ?? null, actualKopecks: depKop, expectedKopecks: 0 },
			});
		}
	}

	// 4. Invariant 4: fiscal_receipt_queue consistency vs payments
	const paymentIds = orgPayments.map((p) => p.id);
	if (paymentIds.length > 0) {
		const fiscalRows = await tx
			.select()
			.from(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, organizationId),
					inArray(fiscalReceiptQueue.paymentId, paymentIds),
				),
			);

		for (const fRow of fiscalRows) {
			if (!fRow.paymentId) continue;
			const payment = paymentById.get(fRow.paymentId);
			if (!payment) continue;
			const payloadTotalRaw = readMetadataField(fRow.payloadJson, "totalKopecks");
			if (typeof payloadTotalRaw === "number" && Number.isFinite(payloadTotalRaw)) {
				const paymentAbsKop = Math.abs(Number(payment.amountKopecks ?? 0));
				if (payloadTotalRaw !== paymentAbsKop) {
					const payDateRu = formatReconcilerDateRu(payment.paidAt ?? payment.createdAt, orgTimeZone);
					discrepancies.push({
						code: "FISCAL_QUEUE_AMOUNT_MISMATCH",
						severity: "critical",
						entityType: "fiscal_receipt_queue",
						entityId: fRow.id,
						expectedKopecks: paymentAbsKop,
						actualKopecks: payloadTotalRaw,
						deltaKopecks: payloadTotalRaw - paymentAbsKop,
						message: `Сумма в очереди чеков (${formatReconcilerMoney(payloadTotalRaw)}) не совпадает с платежом${payDateRu ? ` от ${payDateRu}` : ""} (${formatReconcilerMoney(paymentAbsKop)}).`,
						details: { paidAt: (payment.paidAt ?? payment.createdAt)?.toISOString() ?? null, actualKopecks: payloadTotalRaw, expectedKopecks: paymentAbsKop },
					});
				}
			}
		}
	}

	// 5. Invariant 5: closed cash_box_shifts immutability and balance delta consistency
	const closedShifts = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, organizationId),
				eq(cashBoxShifts.status, "closed"),
			),
		);

	for (const shift of closedShifts) {
		const shiftOps = opsByShiftId.get(shift.id) ?? [];
		const cashBoxName = boxNameById.get(shift.cashBoxId);
		const shiftLabel = formatShiftLabelRu(shift, cashBoxName, orgTimeZone);
		if (shift.closedAt) {
			for (const op of shiftOps) {
				if (op.createdAt.getTime() > shift.closedAt.getTime()) {
					const opAmountKop = resolveCashOpAbsKopecks(op);
					discrepancies.push({
						code: "CLOSED_SHIFT_MUTATED_AFTER_CLOSE",
						severity: "critical",
						entityType: "cash_box_shift",
						entityId: shift.id,
						expectedKopecks: shift.closedAt.getTime(),
						actualKopecks: op.createdAt.getTime(),
						deltaKopecks: opAmountKop,
						message: `В закрытую смену ${shiftLabel} добавлена операция на ${formatReconcilerMoney(opAmountKop)} после времени закрытия.`,
						details: {
							shiftNumber: shift.shiftNumber,
							openedAt: shift.openedAt?.toISOString() ?? null,
							closedAt: shift.closedAt.toISOString(),
							cashBoxName: cashBoxName ?? null,
							actualKopecks: opAmountKop,
							expectedKopecks: 0,
						},
					});
				}
			}
		}

		if (shiftOps.length > 0 && shift.closingBalanceKopecks !== null && shift.closingBalanceKopecks !== undefined) {
			const startKop = Number(shift.startBalanceKopecks);
			const closeKop = Number(shift.closingBalanceKopecks);
			let shiftDeltaKop = 0;
			for (const op of shiftOps) {
				shiftDeltaKop += resolveSignedCashBoxOpDelta(op);
			}
			const expectedCloseKop = startKop + shiftDeltaKop;
			if (expectedCloseKop !== closeKop) {
				discrepancies.push({
					code: "CLOSED_SHIFT_MUTATED_AFTER_CLOSE",
					severity: "critical",
					entityType: "cash_box_shift",
					entityId: shift.id,
					expectedKopecks: expectedCloseKop,
					actualKopecks: closeKop,
					deltaKopecks: closeKop - expectedCloseKop,
					message: `Баланс закрытой смены ${shiftLabel} (${formatReconcilerMoney(closeKop)}) не сходится с открытием и операциями (${formatReconcilerMoney(expectedCloseKop)}).`,
					details: {
						shiftNumber: shift.shiftNumber,
						openedAt: shift.openedAt?.toISOString() ?? null,
						closedAt: shift.closedAt?.toISOString() ?? null,
						cashBoxName: cashBoxName ?? null,
						actualKopecks: closeKop,
						expectedKopecks: expectedCloseKop,
					},
				});
			}
		}
	}

	// 6. Invariant 6: Relational FK integrity & fiscal_receipt_queue.client_mutation_id uniqueness
	const allOrgPaymentIds = new Set(orgPayments.map((p) => p.id));
	const allOrgInvoiceIds = new Set(orgInvoices.map((inv) => inv.id));
	const orgInstallments = await tx
		.select({
			id: installmentContracts.id,
			invoiceId: installmentContracts.invoiceId,
		})
		.from(installmentContracts)
		.where(eq(installmentContracts.organizationId, organizationId));
	const orgInstallmentIds = new Set(orgInstallments.map((c) => c.id));

	for (const pay of orgPayments) {
		if (pay.parentPaymentId && !allOrgPaymentIds.has(pay.parentPaymentId)) {
			const [parentExists] = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(and(eq(payments.id, pay.parentPaymentId), eq(payments.organizationId, organizationId)))
				.limit(1);
			if (!parentExists) {
				const payDateRu = formatReconcilerDateRu(pay.paidAt ?? pay.createdAt, orgTimeZone);
				discrepancies.push({
					code: "FK_INTEGRITY_MISMATCH",
					severity: "critical",
					entityType: "payment",
					entityId: pay.id,
					expectedKopecks: 0,
					actualKopecks: 0,
					deltaKopecks: 0,
					message: `Платёж${payDateRu ? ` от ${payDateRu}` : ""} ссылается на отсутствующий родительский платёж.`,
				});
			}
		}
		if (pay.invoiceId && !allOrgInvoiceIds.has(pay.invoiceId)) {
			const [invExists] = await tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(and(eq(patientInvoices.id, pay.invoiceId), eq(patientInvoices.organizationId, organizationId)))
				.limit(1);
			if (!invExists) {
				const payDateRu = formatReconcilerDateRu(pay.paidAt ?? pay.createdAt, orgTimeZone);
				discrepancies.push({
					code: "FK_INTEGRITY_MISMATCH",
					severity: "critical",
					entityType: "payment",
					entityId: pay.id,
					expectedKopecks: 0,
					actualKopecks: 0,
					deltaKopecks: 0,
					message: `Платёж${payDateRu ? ` от ${payDateRu}` : ""} ссылается на отсутствующий счёт пациента.`,
				});
			}
		}
		if (pay.installmentContractId && !orgInstallmentIds.has(pay.installmentContractId)) {
			const payDateRu = formatReconcilerDateRu(pay.paidAt ?? pay.createdAt, orgTimeZone);
			discrepancies.push({
				code: "FK_INTEGRITY_MISMATCH",
				severity: "critical",
				entityType: "payment",
				entityId: pay.id,
				expectedKopecks: 0,
				actualKopecks: 0,
				deltaKopecks: 0,
				message: `Платёж${payDateRu ? ` от ${payDateRu}` : ""} ссылается на отсутствующий договор рассрочки.`,
			});
		}
	}

	for (const contract of orgInstallments) {
		if (contract.invoiceId && !allOrgInvoiceIds.has(contract.invoiceId)) {
			const [invExists] = await tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(and(eq(patientInvoices.id, contract.invoiceId), eq(patientInvoices.organizationId, organizationId)))
				.limit(1);
			if (!invExists) {
				discrepancies.push({
					code: "FK_INTEGRITY_MISMATCH",
					severity: "critical",
					entityType: "installment_contract",
					entityId: contract.id,
					expectedKopecks: 0,
					actualKopecks: 0,
					deltaKopecks: 0,
					message: "Договор рассрочки ссылается на отсутствующий счёт пациента.",
				});
			}
		}
	}

	const duplicateFiscalCm = await tx.execute(sql`
		SELECT client_mutation_id, COUNT(*)::int AS cnt
		FROM fiscal_receipt_queue
		WHERE organization_id = ${organizationId}::uuid
			AND client_mutation_id IS NOT NULL
		GROUP BY client_mutation_id
		HAVING COUNT(*) > 1
	`);
	for (const dupRow of duplicateFiscalCm.rows) {
		discrepancies.push({
			code: "FK_INTEGRITY_MISMATCH",
			severity: "critical",
			entityType: "fiscal_receipt_queue",
			entityId: String(Reflect.get(dupRow, "client_mutation_id") ?? "unknown"),
			expectedKopecks: 1,
			actualKopecks: Number(Reflect.get(dupRow, "cnt") ?? 2),
			deltaKopecks: 0,
			message: "Обнаружен дубликат кассового чека в очереди печати.",
		});
	}

	// 7. Invariant 7: Append-only trigger protection on cash_operations & storno integrity
	const appendOnlyTriggers = await tx.execute(sql`
		SELECT tgname, tgenabled
		FROM pg_trigger
		WHERE tgrelid = 'public.cash_operations'::regclass
			AND NOT tgisinternal
			AND tgname IN ('trg_cash_operations_append_only_row', 'trg_cash_operations_append_only_truncate')
			AND tgenabled IN ('O', 'A')
	`);
	if (appendOnlyTriggers.rows.length < 2) {
		discrepancies.push({
			code: "APPEND_ONLY_INVARIANT_MISMATCH",
			severity: "critical",
			entityType: "cash_operations",
			entityId: organizationId,
			expectedKopecks: 2,
			actualKopecks: appendOnlyTriggers.rows.length,
			deltaKopecks: appendOnlyTriggers.rows.length - 2,
			message: "В журнале кассовых операций отключена защита истории от перезаписи.",
		});
	}

	const orgCashOpIds = new Set(orgCashOps.map((op) => op.id));
	for (const op of orgCashOps) {
		if (!readBooleanMetadataFlag(op.metadata, "isStorno")) continue;
		const origId = readMetadataField(op.metadata, "originalCashOperationId");
		if (
			typeof origId === "string" &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(origId) &&
			!orgCashOpIds.has(origId)
		) {
			const opDateRu = formatReconcilerDateRu(op.createdAt, orgTimeZone);
			discrepancies.push({
				code: "APPEND_ONLY_INVARIANT_MISMATCH",
				severity: "warning",
				entityType: "cash_operation",
				entityId: op.id,
				expectedKopecks: 1,
				actualKopecks: 0,
				deltaKopecks: -1,
				message: `Сторно-операция${opDateRu ? ` от ${opDateRu}` : ""} ссылается на отсутствующую исходную проводку.`,
			});
		}
	}

	return {
		ok: discrepancies.length === 0,
		organizationId,
		checkedAt: new Date().toISOString(),
		checksExecuted,
		discrepancies,
	};
}

export async function reconcileOrganizationLedgerIntegrity(
	organizationId: string,
	existingTx?: TenantDb,
): Promise<LedgerIntegrityReport> {
	if (existingTx) {
		return reconcileOrganizationLedgerIntegrityInTx(existingTx, organizationId);
	}
	return withTenantReadCtx(organizationId, async (tx) =>
		reconcileOrganizationLedgerIntegrityInTx(tx, organizationId),
	);
}
