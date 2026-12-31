/**
 * batch419CashboxRefundMultiSplitDepositKkt6G.test.ts
 * Real PG18 + unit regression suite for Batch419:
 *  - FIFO refund attribution across multiple paid invoice payments (3000 + 5000 on 5000 + 5000)
 *  - Combined FFD 1.2 return receipt payload totals on multi-payment FIFO refund
 *  - Rejection of non-paid/non-refunded payment statuses (409 InvalidPaymentStatusForRefund)
 *  - Off-register cashless refunds (`isOffRegisterCashless: true`) on 0 ₽ local balance vs cash 400
 *  - 54-FZ Tag 1021 cashier resolution (never payerFullName / never phantom "Администратор кассы")
 *  - Replay check requires amountKopecks < 0 and never uses opByNote text fallback
 *  - Backdated refundDate syncs cashOperations.createdAt and avoids mutating newer active shift
 *  - Refund triggers reconcileInvoiceBalanceInDb for linked installment contract rollback
 *  - validatePaymentInputStage catches single explicit primary tender mismatch (method:card + cashAmountRub:500)
 *  - Personal + family deposit split deducts BOTH wallets cleanly without cross-leak
 *  - cashboxLedgerStage checks 24h shift limit strictly on target box, never falls back card/sbp/dms -> main, routes sbp -> sbpBox
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, asc, eq, lt } from "drizzle-orm";
import {
	advanceDepositTaggings,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	familyGroups,
	fiscalReceiptQueue,
	installmentContracts,
	installmentTranches,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { handleCashRefund } from "../../routes/cashbox/cashboxRefundRoutes.js";
import { processCashboxLedgerStage } from "../../routes/cashbox/paymentStages/cashboxLedgerStage.js";
import { processDepositAndFamilyStage } from "../../routes/cashbox/paymentStages/depositAndFamilyStage.js";
import { processSplitAllocationStage } from "../../routes/cashbox/paymentStages/splitAllocationStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { validatePaymentInput } from "../../routes/cashbox/paymentStages/validatePaymentInputStage.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { checkCashRefundReplay } from "../../routes/cashbox/refundModules/refundLookupAndValidation.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `b419CashRef_${randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_BLANK = fixtureUuid(NS, 2);
const ORG_MAIN_ONLY = fixtureUuid(NS, 3);
const ORG_SBP = fixtureUuid(NS, 4);
const ORG_MAIN_ONLY_LEDGER = fixtureUuid(NS, 5);

const CASHIER_A = fixtureUuid(NS, 10);
const BLANK_USER = fixtureUuid(NS, 11);
const USER_SBP = fixtureUuid(NS, 12);

const PAT_A = fixtureUuid(NS, 20);
const PAT_DEP = fixtureUuid(NS, 21);
const PAT_BLANK = fixtureUuid(NS, 22);
const PAT_SBP = fixtureUuid(NS, 23);

const FAM_A = fixtureUuid(NS, 30);

const REAL_CASHIER_NAME = "Кассирова Елена Сергеевна";
const PATIENT_PAYER_NAME = "Плательщиков Пётр Иванович";

function makeMockReply<T = Record<string, unknown>>() {
	let statusCode = 200;
	let body: unknown = null;
	const headers: Record<string, string> = {};
	const reply = {
		sent: false,
		code(c: number) {
			statusCode = c;
			return reply;
		},
		status(c: number) {
			statusCode = c;
			return reply;
		},
		header(name: string, value: string | number | boolean) {
			headers[name] = String(value);
			return reply;
		},
		send(data: unknown) {
			body = data;
			reply.sent = true;
			return reply;
		},
		get statusCode() {
			return statusCode;
		},
		get headers() {
			return headers;
		},
		get body() {
			return body as T;
		},
	};
	return reply;
}

function readJsonObj(raw: unknown): Record<string, unknown> {
	return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

describe("Batch419: Cashbox Refund FIFO, Multi-Split, Personal vs Family & KKT 1021", { concurrency: 1 }, () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_BLANK, ORG_MAIN_ONLY, ORG_SBP, ORG_MAIN_ONLY_LEDGER]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "B419 Clinic A" });
			await tx.insert(users).values({
				id: CASHIER_A,
				organizationId: ORG_A,
				fullName: REAL_CASHIER_NAME,
				role: "admin",
				isActive: true,
			});
			await tx.insert(familyGroups).values({
				id: FAM_A,
				organizationId: ORG_A,
				name: "Семья Сплитова",
				balance: "5000.00",
				balanceKopecks: 500_000n,
				headPatientId: PAT_DEP,
			});
			await tx.insert(patients).values([
				{ id: PAT_A, organizationId: ORG_A, fullName: "Тестовый Пациент A" },
				{ id: PAT_DEP, organizationId: ORG_A, fullName: "Депозитова Анна", familyGroupId: FAM_A },
			]);
			await tx.insert(cashBoxes).values([
				{ id: fixtureUuid(NS, 100), organizationId: ORG_A, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 2_000_000n },
				{ id: fixtureUuid(NS, 101), organizationId: ORG_A, name: "Безналичная", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 0n },
				{ id: fixtureUuid(NS, 102), organizationId: ORG_A, name: "СБП", type: "sbp", isMain: false, isCashless: true, balanceKopecks: 0n },
				{ id: fixtureUuid(NS, 103), organizationId: ORG_A, name: "Расчётный счёт", type: "account", isMain: false, isCashless: true, balanceKopecks: 0n },
				{ id: fixtureUuid(NS, 104), organizationId: ORG_A, name: "ДМС", type: "dms", isMain: false, isCashless: true, balanceKopecks: 0n },
			]);
		});

		await withFixtureTenant(ORG_BLANK, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BLANK, name: "B419 Blank Staff" });
			await tx.insert(users).values({
				id: BLANK_USER,
				organizationId: ORG_BLANK,
				fullName: "   ",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_BLANK,
				organizationId: ORG_BLANK,
				fullName: PATIENT_PAYER_NAME,
			});
			await tx.insert(cashBoxes).values([
				{ id: fixtureUuid(NS, 200), organizationId: ORG_BLANK, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 1_000_000n },
			]);
		});

		await withFixtureTenant(ORG_MAIN_ONLY, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_MAIN_ONLY, name: "B419 Main Only" });
			await tx.insert(users).values({
				id: fixtureUuid(NS, 300),
				organizationId: ORG_MAIN_ONLY,
				fullName: "Владелец Главной",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: fixtureUuid(NS, 301),
				organizationId: ORG_MAIN_ONLY,
				fullName: "Пациент Нал Только",
			});
			await tx.insert(cashBoxes).values([
				{ id: fixtureUuid(NS, 302), organizationId: ORG_MAIN_ONLY, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 0n },
			]);
		});

		await withFixtureTenant(ORG_MAIN_ONLY_LEDGER, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_MAIN_ONLY_LEDGER, name: "B419 Main Only Ledger" });
			await tx.insert(users).values({
				id: fixtureUuid(NS, 350),
				organizationId: ORG_MAIN_ONLY_LEDGER,
				fullName: "Владелец Без Безнала",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: fixtureUuid(NS, 351),
				organizationId: ORG_MAIN_ONLY_LEDGER,
				fullName: "Пациент Нал Леджер",
			});
			await tx.insert(cashBoxes).values([
				{ id: fixtureUuid(NS, 352), organizationId: ORG_MAIN_ONLY_LEDGER, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 0n },
			]);
		});

		await withFixtureTenant(ORG_SBP, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_SBP, name: "B419 SBP Routing" });
			await tx.insert(users).values({
				id: USER_SBP,
				organizationId: ORG_SBP,
				fullName: "Кассир СБП",
				role: "admin",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SBP,
				organizationId: ORG_SBP,
				fullName: "Пациент СБП",
			});
			await tx.insert(cashBoxes).values([
				{ id: fixtureUuid(NS, 400), organizationId: ORG_SBP, name: "Основная", type: "main", isMain: true, isCashless: false, balanceKopecks: 0n },
				{ id: fixtureUuid(NS, 401), organizationId: ORG_SBP, name: "Эквайринг", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 0n },
				{ id: fixtureUuid(NS, 402), organizationId: ORG_SBP, name: "СБП QR", type: "sbp", isMain: false, isCashless: true, balanceKopecks: 0n },
				{ id: fixtureUuid(NS, 403), organizationId: ORG_SBP, name: "ДМС", type: "dms", isMain: false, isCashless: true, balanceKopecks: 0n },
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_BLANK, ORG_MAIN_ONLY, ORG_SBP, ORG_MAIN_ONLY_LEDGER]);
	});

	it("1. FIFO refund allocation on invoiceId (3000 + 5000 across P1=5000 + P2=5000) keeps per-payment totals exact and builds combined FFD payload", async () => {
		const invId = fixtureUuid(NS, 500);
		const p1Id = fixtureUuid(NS, 501);
		const p2Id = fixtureUuid(NS, 502);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 1_000_000n,
				status: "paid",
			});
			await tx.insert(payments).values([
				{
					id: p1Id,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: invId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-12-20T10:00:00Z"),
					payerFullName: PATIENT_PAYER_NAME,
				},
				{
					id: p2Id,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: invId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-12-20T10:05:00Z"),
					payerFullName: PATIENT_PAYER_NAME,
				},
			]);
		});

		const r1Mut = generateUuidV7();
		const r1 = await executeCashRefundTransaction(ORG_A, {
			refundKop: 300_000,
			amountRub: 3000,
			method: "cash",
			invoiceId: invId,
			patientId: PAT_A,
			effectiveMutationId: r1Mut,
		});
		assert.equal(r1.kind, "ok");

		await withFixtureTenant(ORG_A, async (tx) => {
			const r1Rows = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, r1Mut)));
			assert.equal(r1Rows.length, 1);
			assert.equal(r1Rows[0]?.parentPaymentId, p1Id, "First 3000 RUB refund must attribute FIFO to P1");
			assert.equal(r1Rows[0]?.amountKopecks, -300_000n);
			const [p1After] = await tx.select().from(payments).where(eq(payments.id, p1Id));
			const [p2After] = await tx.select().from(payments).where(eq(payments.id, p2Id));
			assert.equal(p1After?.status, "paid");
			assert.equal(p2After?.status, "paid");
		});

		const r2Mut = generateUuidV7();
		const r2 = await executeCashRefundTransaction(ORG_A, {
			refundKop: 500_000,
			amountRub: 5000,
			method: "cash",
			invoiceId: invId,
			patientId: PAT_A,
			effectiveMutationId: r2Mut,
		});
		assert.equal(r2.kind, "ok");

		await withFixtureTenant(ORG_A, async (tx) => {
			const allRefunds = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.invoiceId, invId), lt(payments.amountKopecks, 0n)))
				.orderBy(asc(payments.createdAt), asc(payments.id));
			const sumFor = (pid: string) =>
				allRefunds
					.filter((row) => row.parentPaymentId === pid)
					.reduce((acc, row) => acc + (row.amountKopecks ?? 0n), 0n);

			assert.equal(sumFor(p1Id), -500_000n, "P1 must absorb 3000 + 2000 = 5000 RUB max (never 8000!)");
			assert.equal(sumFor(p2Id), -300_000n, "P2 must absorb remaining 3000 RUB");

			const [p1Final] = await tx.select().from(payments).where(eq(payments.id, p1Id));
			const [p2Final] = await tx.select().from(payments).where(eq(payments.id, p2Id));
			assert.equal(p1Final?.status, "refunded");
			assert.equal(p1Final?.fiscalReceipt?.refundedInPlace, true);
			assert.equal(p2Final?.status, "paid");

			const [queued] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.clientMutationId, r2Mut)));
			assert.ok(queued);
			const payload = readJsonObj(queued.payloadJson);
			assert.equal(payload.totalKopecks, 500_000);
			assert.equal(payload.tag1020_totalRub, "5000.00");
			const payObj = readJsonObj(payload.payments);
			assert.equal(payObj.cashKopecks, 500_000);
			assert.equal(payObj.tag1031_cashRub, "5000.00");
			assert.deepEqual(payload.originalPaymentIds, [p1Id, p2Id]);
			assert.equal(payload.tag1021_cashierName, REAL_CASHIER_NAME);
			assert.notEqual(payload.tag1021_cashierName, PATIENT_PAYER_NAME);
			assert.notEqual(payload.tag1021_cashierName, "Администратор кассы");
		});

		const over = await executeCashRefundTransaction(ORG_A, {
			refundKop: 250_000,
			amountRub: 2500,
			method: "cash",
			invoiceId: invId,
			patientId: PAT_A,
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(over.kind, "over_refund_forbidden");
		if (over.kind === "over_refund_forbidden") {
			assert.equal(over.availableRub, "2000.00");
		}
	});

	it("2. rejects refund on planned/voided payments with 409 InvalidPaymentStatusForRefund", async () => {
		const badStatuses = ["planned", "voided"] as const;
		for (let i = 0; i < badStatuses.length; i += 1) {
			const status = badStatuses[i];
			assert.ok(status);
			const pid = fixtureUuid(NS, 550 + i);
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(payments).values({
					id: pid,
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: 100_000n,
					method: "cash",
					status,
				});
			});

			const reply = makeMockReply<Record<string, unknown>>();
			await withFixtureTenant(ORG_A, async (tx) => {
				await handleCashRefund(
					{
						headers: { "idempotency-key": generateUuidV7() },
						body: {
							amountRub: 1000,
							method: "cash",
							paymentId: pid,
						},
					} as Parameters<typeof handleCashRefund>[0],
					reply as Parameters<typeof handleCashRefund>[1],
					{ organizationId: ORG_A, tx },
				);
			});
			assert.equal(reply.statusCode, 409, `Expected 409 for payment status=${status}`);
			assert.equal(reply.body.error, "InvalidPaymentStatusForRefund");
			assert.equal(reply.body.status, status);
		}
	});

	it("3. non-cash refunds (card/sbp/bank_transfer) succeed at 0 ₽ local register balance via isOffRegisterCashless, while cash fails with insufficient_funds", async () => {
		const nonCashMethods = [
			{ method: "card" as const, expectedBoxType: "cashless", idx: 600 },
			{ method: "sbp" as const, expectedBoxType: "sbp", idx: 601 },
			{ method: "bank_transfer" as const, expectedBoxType: "account", idx: 602 },
		];
		for (const item of nonCashMethods) {
			const payId = fixtureUuid(NS, item.idx);
			const mutId = generateUuidV7();
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(payments).values({
					id: payId,
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: 200_000n,
					method: item.method === "sbp" ? "online" : item.method,
					status: "paid",
				});
			});
			const res = await executeCashRefundTransaction(ORG_A, {
				refundKop: 200_000,
				amountRub: 2000,
				method: item.method,
				paymentId: payId,
				patientId: PAT_A,
				effectiveMutationId: mutId,
			});
			assert.equal(res.kind, "ok", `Expected ${item.method} refund on 0 ₽ box to succeed`);
			if (res.kind === "ok") {
				assert.equal(res.cashBox.type, item.expectedBoxType);
				assert.equal(res.cashBox.balanceKopecks, 0n);
				assert.equal(res.operation.balanceBeforeKopecks, 0n);
				assert.equal(res.operation.balanceAfterKopecks, 0n);
				const meta = readJsonObj(res.operation.metadata);
				assert.equal(meta.isOffRegisterCashless, true);
				assert.equal(meta.pendingBankDebitKopecks, "200000");
			}
		}

		// Cash refund on 0 ₽ main box MUST fail with insufficient_funds
		const zeroCashPay = fixtureUuid(NS, 610);
		await withFixtureTenant(ORG_MAIN_ONLY, async (tx) => {
			await tx.insert(payments).values({
				id: zeroCashPay,
				organizationId: ORG_MAIN_ONLY,
				patientId: fixtureUuid(NS, 301),
				amountKopecks: 150_000n,
				method: "cash",
				status: "paid",
			});
		});
		const cashFail = await executeCashRefundTransaction(ORG_MAIN_ONLY, {
			refundKop: 150_000,
			amountRub: 1500,
			method: "cash",
			paymentId: zeroCashPay,
			patientId: fixtureUuid(NS, 301),
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(cashFail.kind, "insufficient_funds");
	});

	it("4. Tag 1021 never uses patient payerFullName or phantom 'Администратор кассы' when staff names are blank", async () => {
		const payId = fixtureUuid(NS, 620);
		const mutId = generateUuidV7();
		await withFixtureTenant(ORG_BLANK, async (tx) => {
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_BLANK,
				patientId: PAT_BLANK,
				amountKopecks: 100_000n,
				method: "cash",
				status: "paid",
				payerFullName: PATIENT_PAYER_NAME,
			});
		});
		const res = await executeCashRefundTransaction(ORG_BLANK, {
			refundKop: 100_000,
			amountRub: 1000,
			method: "cash",
			paymentId: payId,
			patientId: PAT_BLANK,
			effectiveMutationId: mutId,
		});
		assert.equal(res.kind, "ok");
		await withFixtureTenant(ORG_BLANK, async (tx) => {
			const [queued] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_BLANK), eq(fiscalReceiptQueue.clientMutationId, mutId)));
			assert.ok(queued);
			const payload = readJsonObj(queued.payloadJson);
			assert.equal(payload.tag1021_cashierName, "");
			assert.notEqual(payload.tag1021_cashierName, PATIENT_PAYER_NAME);
			assert.notEqual(payload.tag1021_cashierName, "Администратор кассы");
			const [op] = await tx
				.select()
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_BLANK));
			assert.equal(op?.operatorName, null);
		});
	});

	it("5. checkCashRefundReplay requires amountKopecks < 0 and refuses opByNote text matching", async () => {
		const posMut = generateUuidV7();
		const negMut = generateUuidV7();
		const sharedReason = "Возврат денежных средств покупателю";

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 630),
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
					clientMutationId: posMut,
				},
				{
					id: fixtureUuid(NS, 631),
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: -50_000n,
					method: "cash",
					status: "refunded",
					clientMutationId: negMut,
					note: sharedReason,
				},
			]);
			await tx.insert(cashOperations).values({
				id: fixtureUuid(NS, 632),
				organizationId: ORG_A,
				cashBoxId: fixtureUuid(NS, 100),
				operationType: "expense",
				amountKopecks: 999_999n,
				balanceBeforeKopecks: 2_000_000n,
				balanceAfterKopecks: 1_000_001n,
				reasonText: sharedReason,
				metadata: { idempotencyKey: generateUuidV7() },
			});

			const posReplay = await checkCashRefundReplay(tx, ORG_A, posMut);
			assert.equal(posReplay, null, "Positive payment must NEVER match refund replay");

			const negReplay = await checkCashRefundReplay(tx, ORG_A, negMut);
			assert.ok(negReplay);
			assert.equal(negReplay.refundPaymentId, fixtureUuid(NS, 631));
			assert.equal(negReplay.operation, undefined, "Must NOT grab unrelated cashOperations row by reasonText");
		});
	});

	it("6. backdated refundDate aligns cashOperations.createdAt and leaves newer active shift untouched, and reconciles linked installment contract", async () => {
		const invId = fixtureUuid(NS, 640);
		const contractId = fixtureUuid(NS, 641);
		const payId = fixtureUuid(NS, 642);
		const shiftId = fixtureUuid(NS, 643);
		const backdatedIso = "2026-12-10T12:00:00.000Z";
		const newerShiftOpen = new Date("2026-12-25T08:00:00.000Z");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(cashBoxShifts).values({
				id: shiftId,
				organizationId: ORG_A,
				cashBoxId: fixtureUuid(NS, 100),
				openedByUserId: CASHIER_A,
				shiftNumber: 419,
				status: "open",
				openedAt: newerShiftOpen,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: PAT_A,
				totalPriceKopecks: 400_000n,
				status: "paid",
			});
			await tx.insert(installmentContracts).values({
				id: contractId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invId,
				contractNumber: "B419-001",
				totalAmountKopecks: 400_000n,
				downPaymentKopecks: 0n,
				paidAmountKopecks: 400_000n,
				remainingAmountKopecks: 0n,
				monthsCount: 2,
				status: "completed",
			});
			await tx.insert(installmentTranches).values([
				{
					id: fixtureUuid(NS, 644),
					organizationId: ORG_A,
					contractId,
					trancheNumber: 1,
					dueDate: new Date("2026-12-15T00:00:00.000Z"),
					amountKopecks: 200_000n,
					paidAmountKopecks: 200_000n,
					status: "paid",
				},
				{
					id: fixtureUuid(NS, 645),
					organizationId: ORG_A,
					contractId,
					trancheNumber: 2,
					dueDate: new Date("2027-01-15T00:00:00.000Z"),
					amountKopecks: 200_000n,
					paidAmountKopecks: 200_000n,
					status: "paid",
				},
			]);
			await tx.insert(payments).values({
				id: payId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: invId,
				installmentContractId: contractId,
				amountKopecks: 400_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-12-09T10:00:00.000Z"),
			});
		});

		const res = await executeCashRefundTransaction(ORG_A, {
			refundKop: 200_000,
			amountRub: 2000,
			method: "cash",
			invoiceId: invId,
			paymentId: payId,
			patientId: PAT_A,
			operatorId: CASHIER_A,
			refundDate: backdatedIso,
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(res.kind, "ok");
		if (res.kind === "ok") {
			assert.equal(res.operation.createdAt.toISOString(), backdatedIso);
			assert.equal(res.operation.shiftId, null);
		}
		await withFixtureTenant(ORG_A, async (tx) => {
			const [shiftAfter] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, shiftId));
			assert.equal(shiftAfter?.expenseTotalKopecks, 0n, "Newer active shift must not absorb backdated refund");

			const [contractAfter] = await tx
				.select()
				.from(installmentContracts)
				.where(eq(installmentContracts.id, contractId));
			assert.equal(contractAfter?.paidAmountKopecks, 200_000n);
			assert.equal(contractAfter?.remainingAmountKopecks, 200_000n);
			assert.equal(contractAfter?.status, "active");

			await tx.delete(cashBoxShifts).where(eq(cashBoxShifts.id, shiftId));
		});
	});

	it("7. validatePaymentInputStage rejects single explicit primary tender mismatch and prevents double counting", async () => {
		const mismatchCases = [
			{ method: "card", amountRub: 1000, cashAmountRub: 500 },
			{ method: "cash", amountRub: 1000, electronicAmountRub: 500 },
			{ method: "card", amountRub: 1000, sbpAmountRub: 400 },
		];
		for (const payload of mismatchCases) {
			const v = validatePaymentInput(ORG_A, {
				...payload,
				clientMutationId: generateUuidV7(),
			});
			assert.ok("outcome" in v, `Expected validation rejection for ${JSON.stringify(payload)}`);
			assert.equal(v.outcome.statusCode, 400);
			assert.equal(v.outcome.body.error, "SplitTenderSumMismatch");
		}

		// DMS single-offset co-pay remains allowed (600 DMS + 400 card = 1000)
		const coPay = validatePaymentInput(ORG_A, {
			method: "card",
			amountRub: 1000,
			dmsAmountRub: 600,
			patientId: PAT_A,
			clientMutationId: generateUuidV7(),
		});
		assert.ok("success" in coPay && coPay.success);

		// Matching explicit primary tender does NOT add default method remainder (cash:1000, card:0, NOT 2000!)
		const exactCash = validatePaymentInput(ORG_A, {
			method: "card",
			amountRub: 1000,
			cashAmountRub: 1000,
			patientId: PAT_A,
			clientMutationId: generateUuidV7(),
		});
		assert.ok("success" in exactCash && exactCash.success);
		if ("success" in exactCash) {
			exactCash.context.resolvedPatientId = PAT_A;
			await withFixtureTenant(ORG_A, async (tx) => {
				const splitRes = await processSplitAllocationStage(tx, exactCash.context);
				assert.ok("success" in splitRes && splitRes.success);
			});
			assert.equal(exactCash.context.resolvedCashKop, 100_000);
			assert.equal(exactCash.context.resolvedCardKop, 0);
		}
	});

	it("8. personal + family deposit split deducts BOTH wallets and creates distinct payment rows", async () => {
		const advId = fixtureUuid(NS, 660);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(advanceDepositTaggings).values({
				id: advId,
				organizationId: ORG_A,
				patientId: PAT_DEP,
				patientName: "Депозитова Анна",
				depositAmountKopecks: 400_000n,
				taggedTargetType: "patient_deposit",
				taggedTargetName: "Личный аванс",
				allocationStatus: "unallocated",
			});
		});

		// Negative case: personal short (5000 > 4000) fails cleanly without touching familyGroups!
		const shortPersonal = validatePaymentInput(ORG_A, {
			patientId: PAT_DEP,
			method: "split",
			amountRub: 7000,
			depositAmountRub: 5000,
			familyDepositAmountRub: 2000,
			clientMutationId: generateUuidV7(),
		});
		assert.ok("success" in shortPersonal && shortPersonal.success);
		if ("success" in shortPersonal) {
			shortPersonal.context.resolvedPatientId = PAT_DEP;
			shortPersonal.context.patientRow = { id: PAT_DEP, fullName: "Депозитова Анна", familyGroupId: FAM_A };
			await withFixtureTenant(ORG_A, async (tx) => {
				const failRes = await processDepositAndFamilyStage(tx, shortPersonal.context);
				assert.ok("failure" in failRes && failRes.failure.kind === "insufficient_deposit");
				if ("failure" in failRes && failRes.failure.kind === "insufficient_deposit") {
					assert.equal(failRes.failure.isFamilyWallet, false);
				}
				const [fgAfterFail] = await tx.select().from(familyGroups).where(eq(familyGroups.id, FAM_A));
				assert.equal(fgAfterFail?.balanceKopecks, 500_000n);
			});
		}

		// Positive split: cash 2000 + personal 4000 + family 3000 = 9000
		const splitMut = generateUuidV7();
		const bothValid = validatePaymentInput(ORG_A, {
			patientId: PAT_DEP,
			method: "split",
			amountRub: 9000,
			cashAmountRub: 2000,
			depositAmountRub: 4000,
			familyDepositAmountRub: 3000,
			clientMutationId: splitMut,
		});
		assert.ok("success" in bothValid && bothValid.success);
		if ("success" in bothValid) {
			assert.equal(bothValid.context.requiredPersonalDepositKopecks, 400_000n);
			assert.equal(bothValid.context.requiredFamilyDepositKopecks, 300_000n);
			bothValid.context.resolvedPatientId = PAT_DEP;
			bothValid.context.patientRow = { id: PAT_DEP, fullName: "Депозитова Анна", familyGroupId: FAM_A };
			await withFixtureTenant(ORG_A, async (tx) => {
				const depRes = await processDepositAndFamilyStage(tx, bothValid.context);
				assert.ok("success" in depRes && depRes.success);
				const splitRes = await processSplitAllocationStage(tx, bothValid.context);
				assert.ok("success" in splitRes && splitRes.success);

				const [advAfter] = await tx
					.select()
					.from(advanceDepositTaggings)
					.where(eq(advanceDepositTaggings.id, advId));
				assert.equal(advAfter?.allocationStatus, "spent");
				assert.equal(advAfter?.depositAmountKopecks, 0n);

				const [fgAfter] = await tx.select().from(familyGroups).where(eq(familyGroups.id, FAM_A));
				assert.equal(fgAfter?.balanceKopecks, 200_000n);

				const createdPays = await tx
					.select()
					.from(payments)
					.where(and(eq(payments.organizationId, ORG_A), eq(payments.patientId, PAT_DEP)));
				const personalRow = createdPays.find((p) => p.clientMutationId === `${splitMut}:deposit`);
				const familyRow = createdPays.find((p) => p.clientMutationId === `${splitMut}:family_wallet`);
				const cashRow = createdPays.find((p) => p.clientMutationId === `${splitMut}:cash`);
				assert.equal(personalRow?.amountKopecks, 400_000n);
				assert.equal(personalRow?.method, "other");
				assert.equal(personalRow?.fiscalReceipt?.isPersonalAdvanceOffset, true);
				assert.equal(familyRow?.amountKopecks, 300_000n);
				assert.equal(familyRow?.method, "family_wallet");
				assert.equal(familyRow?.fiscalReceipt?.isFamilyWallet, true);
				assert.equal(cashRow?.amountKopecks, 200_000n);
			});
		}
	});

	it("9. cashboxLedgerStage scopes 24h shift check to target box, blocks card/sbp/dms fallback to main, and routes sbp to sbpBox", async () => {
		const expiredOpenedAt = new Date(Date.now() - 26 * 60 * 60 * 1000);
		const freshOpenedAt = new Date(Date.now() - 60 * 60 * 1000);

		await withFixtureTenant(ORG_SBP, async (tx) => {
			await tx.insert(cashBoxShifts).values([
				{
					id: fixtureUuid(NS, 700),
					organizationId: ORG_SBP,
					cashBoxId: fixtureUuid(NS, 400),
					openedByUserId: USER_SBP,
					shiftNumber: 1,
					status: "open",
					openedAt: freshOpenedAt,
				},
				{
					id: fixtureUuid(NS, 701),
					organizationId: ORG_SBP,
					cashBoxId: fixtureUuid(NS, 401),
					openedByUserId: USER_SBP,
					shiftNumber: 2,
					status: "open",
					openedAt: freshOpenedAt,
				},
				{
					id: fixtureUuid(NS, 702),
					organizationId: ORG_SBP,
					cashBoxId: fixtureUuid(NS, 402),
					openedByUserId: USER_SBP,
					shiftNumber: 3,
					status: "open",
					openedAt: freshOpenedAt,
				},
				{
					id: fixtureUuid(NS, 703),
					organizationId: ORG_SBP,
					cashBoxId: fixtureUuid(NS, 403),
					openedByUserId: USER_SBP,
					shiftNumber: 4,
					status: "open",
					openedAt: expiredOpenedAt,
				},
			]);
		});

		const makeCtx = (
			orgId: string,
			patId: string,
			method: "cash" | "card" | "sbp" | "insurance",
			resolvedCashKop: number,
			resolvedCardKop: number,
			resolvedSbpKop: number,
			requiredDmsKopecks = 0n,
		): PaymentProcessingContext => ({
			orgId,
			body: { method, isAdvanceDeposit: false },
			effectiveMutationId: generateUuidV7(),
			isWarrantyPayment: false,
			totalKopecks: BigInt(resolvedCashKop + resolvedCardKop + resolvedSbpKop) + requiredDmsKopecks,
			amountRubNumber: (resolvedCashKop + resolvedCardKop + resolvedSbpKop + Number(requiredDmsKopecks)) / 100,
			requiredDepositKopecks: 0n,
			requiredBonusKopecks: 0n,
			requiredCertificateKopecks: 0n,
			requiredDmsKopecks,
			effectiveTaxCode: null,
			resolvedPatientId: patId,
			patientName: "Пациент СБП",
			patientRow: { id: patId, fullName: "Пациент СБП", familyGroupId: null },
			lockedTopupFamilyGroup: null,
			topupPrevBalKop: 0n,
			topupNewBalKop: 0n,
			lockedFamilyGroup: null,
			advanceRows: [],
			familyBalanceKop: 0n,
			isPersonalDepositSpend: false,
			lockedBonusBalance: null,
			pointsToDeductKop: 0n,
			newActiveBonusKop: 0n,
			lockedCertificate: null,
			certAmountToDeductKop: 0n,
			newCertBalanceRub: "0.00",
			lockedDmsLetter: null,
			dmsAmountToDeductKop: 0n,
			newDmsUsedKopecks: 0n,
			newDmsUsedRub: 0,
			isDmsExhausted: false,
			isEmergencyLetterAlias: false,
			effectiveVisitId: null,
			lockedInvoice: null,
			resolvedCashKop,
			resolvedCardKop,
			resolvedSbpKop,
			resolvedElecKop: resolvedCardKop + resolvedSbpKop,
			splitTenderCount: 1,
			receiptNumber: "CHK-B419",
			issuedAt: new Date().toISOString(),
			createdPaymentIds: [],
			enqueuedReceiptId: null,
		});

		// Expired DMS shift must NOT block SBP/card/cash; SBP routes to sbpBox with NO electronicCardKopecks
		await withFixtureTenant(ORG_SBP, async (tx) => {
			const sbpCtx = makeCtx(ORG_SBP, PAT_SBP, "sbp", 0, 0, 250_000);
			const sbpRes = await processCashboxLedgerStage(tx, sbpCtx);
			assert.ok("success" in sbpRes && sbpRes.success);
			assert.equal(sbpCtx.sbpBox?.type, "sbp");

			const [sbpBoxAfter] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, fixtureUuid(NS, 402)));
			const [cardBoxAfter] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, fixtureUuid(NS, 401)));
			const [mainBoxAfter] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, fixtureUuid(NS, 400)));
			assert.equal(sbpBoxAfter?.balanceKopecks, 250_000n);
			assert.equal(cardBoxAfter?.balanceKopecks, 0n);
			assert.equal(mainBoxAfter?.balanceKopecks, 0n);

			const [sbpOp] = await tx
				.select()
				.from(cashOperations)
				.where(eq(cashOperations.cashBoxId, fixtureUuid(NS, 402)));
			const sbpMeta = readJsonObj(sbpOp?.metadata);
			assert.equal(sbpMeta.tenderType, "sbp");
			assert.equal(sbpMeta.sbpKopecks, 250_000);
			assert.equal("electronicCardKopecks" in sbpMeta, false);

			// DMS payment on expired DMS shift MUST fail with shift_expired
			const dmsCtx = makeCtx(ORG_SBP, PAT_SBP, "insurance", 0, 0, 0, 100_000n);
			const dmsRes = await processCashboxLedgerStage(tx, dmsCtx);
			assert.ok("failure" in dmsRes && dmsRes.failure.kind === "shift_expired");
			if ("failure" in dmsRes && dmsRes.failure.kind === "shift_expired") {
				assert.equal(dmsRes.failure.shiftNumber, 4);
			}
		});

		// Main-only org (untouched by ensureOrganizationCashBoxes): card, sbp, and dms MUST NEVER fall back into main cash drawer
		await withFixtureTenant(ORG_MAIN_ONLY_LEDGER, async (tx) => {
			const patMain = fixtureUuid(NS, 351);
			const cardRes = await processCashboxLedgerStage(tx, makeCtx(ORG_MAIN_ONLY_LEDGER, patMain, "card", 0, 150_000, 0));
			const sbpRes = await processCashboxLedgerStage(tx, makeCtx(ORG_MAIN_ONLY_LEDGER, patMain, "sbp", 0, 0, 120_000));
			const dmsRes = await processCashboxLedgerStage(tx, makeCtx(ORG_MAIN_ONLY_LEDGER, patMain, "insurance", 0, 0, 0, 80_000n));
			assert.ok("success" in cardRes && cardRes.success);
			assert.ok("success" in sbpRes && sbpRes.success);
			assert.ok("success" in dmsRes && dmsRes.success);

			const [mainAfter] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, fixtureUuid(NS, 352)));
			assert.equal(mainAfter?.balanceKopecks, 0n, "Non-cash tenders must NEVER post to main cash box");
			const ops = await tx.select().from(cashOperations).where(eq(cashOperations.organizationId, ORG_MAIN_ONLY_LEDGER));
			assert.equal(ops.length, 0);
		});
	});
});
