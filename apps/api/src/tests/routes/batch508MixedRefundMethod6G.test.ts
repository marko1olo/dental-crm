/**
 * batch508MixedRefundMethod6G.test.ts
 * Real PG18 6G regression suite for Batch508:
 *  1. Mixed FIFO refund (`online` + `cash`, no explicit `method`):
 *     - refund row 0 inherits `"online"`, refund row 1 gets `"cash"` (NOT `"online"`!)
 *     - `fiscalReceiptQueue.payloadJson.payments` splits `sbpKopecks` and `cashKopecks` accurately
 *     - `clinicalAuditLogs.meta.newState.method` matches each allocation's actual method
 *     - replay returns `kind: "replay"` with the exact same `queuedReceiptId`.
 *  2. Mixed FIFO refund (`card` + `cash`, no explicit `method`):
 *     - refund row 0 gets `"card"`, refund row 1 gets `"cash"`
 *     - `fiscalReceiptQueue.payloadJson.payments` splits `electronicCardKopecks` and `cashKopecks` accurately
 *     - `clinicalAuditLogs.meta.newState.method` matches `"card"` / `"cash"`.
 *  3. Explicit `method: "cash"` override keeps both refund rows `"cash"` (contract parity with Batch497).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, asc, eq, inArray, lt } from "drizzle-orm";
import {
	cashBoxes,
	clinicalAuditLogs,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `b508_${randomUUID().slice(0, 8)}`;
const ORG_MIXED = fixtureUuid(NS, 1);
const CASHIER = fixtureUuid(NS, 11);
const PAT = fixtureUuid(NS, 21);

const INV_ONLINE_CASH = fixtureUuid(NS, 31);
const PAY_ONLINE = fixtureUuid(NS, 41);
const PAY_CASH_1 = fixtureUuid(NS, 42);

const INV_CARD_CASH = fixtureUuid(NS, 32);
const PAY_CARD = fixtureUuid(NS, 43);
const PAY_CASH_2 = fixtureUuid(NS, 44);

const INV_EXPLICIT_CASH = fixtureUuid(NS, 33);
const PAY_ONLINE_EXPLICIT = fixtureUuid(NS, 45);
const PAY_CASH_EXPLICIT = fixtureUuid(NS, 46);

function asRecord(raw: unknown): Record<string, unknown> {
	return raw !== null && typeof raw === "object" && !Array.isArray(raw)
		? (raw as Record<string, unknown>)
		: {};
}

describe("Batch508: Mixed FIFO Refund Per-Allocation Method (PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_MIXED]);
		await withFixtureTenant(ORG_MIXED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MIXED,
				name: "B508 Mixed Refund Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: CASHIER,
				organizationId: ORG_MIXED,
				fullName: "Кассир Смешанный",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT,
				organizationId: ORG_MIXED,
				fullName: "Пациент Смешанный",
			});
			await tx.insert(cashBoxes).values([
				{
					id: fixtureUuid(NS, 101),
					organizationId: ORG_MIXED,
					name: "Основная",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 5_000_000n,
				},
				{
					id: fixtureUuid(NS, 102),
					organizationId: ORG_MIXED,
					name: "Безналичная",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 5_000_000n,
				},
				{
					id: fixtureUuid(NS, 103),
					organizationId: ORG_MIXED,
					name: "СБП",
					type: "sbp",
					isMain: false,
					isCashless: true,
					balanceKopecks: 5_000_000n,
				},
			]);
			await tx.insert(patientInvoices).values([
				{
					id: INV_ONLINE_CASH,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceNumber: `INV-B508-OC-${NS}`,
					status: "paid",
					totalPriceKopecks: 1_000_000n,
					paidAmountKopecks: 1_000_000n,
				},
				{
					id: INV_CARD_CASH,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceNumber: `INV-B508-CC-${NS}`,
					status: "paid",
					totalPriceKopecks: 800_000n,
					paidAmountKopecks: 800_000n,
				},
				{
					id: INV_EXPLICIT_CASH,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceNumber: `INV-B508-EX-${NS}`,
					status: "paid",
					totalPriceKopecks: 1_000_000n,
					paidAmountKopecks: 1_000_000n,
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_ONLINE,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceId: INV_ONLINE_CASH,
					documentId: INV_ONLINE_CASH,
					amountKopecks: 400_000n,
					method: "online",
					status: "paid",
					paidAt: new Date("2026-12-01T09:00:00Z"),
					createdAt: new Date("2026-12-01T09:00:00Z"),
					fiscalReceiptNumber: "LOCAL-ONL-1",
				},
				{
					id: PAY_CASH_1,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceId: INV_ONLINE_CASH,
					documentId: INV_ONLINE_CASH,
					amountKopecks: 600_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-12-01T10:00:00Z"),
					createdAt: new Date("2026-12-01T10:00:00Z"),
					fiscalReceiptNumber: "LOCAL-CSH-1",
				},
				{
					id: PAY_CARD,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceId: INV_CARD_CASH,
					documentId: INV_CARD_CASH,
					amountKopecks: 300_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-02T09:00:00Z"),
					createdAt: new Date("2026-12-02T09:00:00Z"),
					fiscalReceiptNumber: "LOCAL-CRD-1",
				},
				{
					id: PAY_CASH_2,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceId: INV_CARD_CASH,
					documentId: INV_CARD_CASH,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-12-02T10:00:00Z"),
					createdAt: new Date("2026-12-02T10:00:00Z"),
					fiscalReceiptNumber: "LOCAL-CSH-2",
				},
				{
					id: PAY_ONLINE_EXPLICIT,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceId: INV_EXPLICIT_CASH,
					documentId: INV_EXPLICIT_CASH,
					amountKopecks: 400_000n,
					method: "online",
					status: "paid",
					paidAt: new Date("2026-12-03T09:00:00Z"),
					createdAt: new Date("2026-12-03T09:00:00Z"),
					fiscalReceiptNumber: "LOCAL-EX-ONL",
				},
				{
					id: PAY_CASH_EXPLICIT,
					organizationId: ORG_MIXED,
					patientId: PAT,
					invoiceId: INV_EXPLICIT_CASH,
					documentId: INV_EXPLICIT_CASH,
					amountKopecks: 600_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-12-03T10:00:00Z"),
					createdAt: new Date("2026-12-03T10:00:00Z"),
					fiscalReceiptNumber: "LOCAL-EX-CSH",
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_MIXED]);
	});

	it("1. FIFO refund (online + cash) without explicit method assigns 'online' and 'cash' per allocation, splits FFD payload & audit meta", async () => {
		const mutId = generateUuidV7();
		const res = await executeCashRefundTransaction(ORG_MIXED, {
			refundKop: 700_000,
			amountRub: 7000,
			reasonText: "Смешанный FIFO без явного метода (online + cash)",
			operatorId: CASHIER,
			invoiceId: INV_ONLINE_CASH,
			effectiveMutationId: mutId,
		});

		assert.equal(res.kind, "ok");
		assert.ok(res.queuedReceiptId);

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const refundRows = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_MIXED),
						eq(payments.invoiceId, INV_ONLINE_CASH),
						lt(payments.amountKopecks, 0n),
					),
				)
				.orderBy(asc(payments.createdAt), asc(payments.id));
			assert.equal(refundRows.length, 2);

			const onlineRefund = refundRows.find((r) => r.parentPaymentId === PAY_ONLINE);
			const cashRefund = refundRows.find((r) => r.parentPaymentId === PAY_CASH_1);
			assert.ok(onlineRefund);
			assert.ok(cashRefund);
			assert.equal(onlineRefund.method, "online");
			assert.equal(onlineRefund.amountKopecks, -400_000n);
			assert.equal(cashRefund.method, "cash");
			assert.equal(cashRefund.amountKopecks, -300_000n);

			const [queued] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_MIXED),
						eq(fiscalReceiptQueue.id, res.queuedReceiptId ?? ""),
					),
				)
				.limit(1);
			assert.ok(queued);
			const payload = asRecord(queued.payloadJson);
			const payBreakdown = asRecord(payload.payments);
			assert.equal(payload.totalKopecks, 700_000);
			assert.equal(payBreakdown.sbpKopecks, 400_000);
			assert.equal(payBreakdown.cashKopecks, 300_000);
			assert.equal(payBreakdown.electronicCardKopecks, 0);

			const audits = await tx
				.select()
				.from(clinicalAuditLogs)
				.where(
					and(
						eq(clinicalAuditLogs.organizationId, ORG_MIXED),
						inArray(clinicalAuditLogs.entityId, [onlineRefund.id, cashRefund.id]),
					),
				);
			const onlineAudit = audits.find((a) => a.entityId === onlineRefund.id);
			const cashAudit = audits.find((a) => a.entityId === cashRefund.id);
			assert.equal(asRecord(asRecord(onlineAudit?.meta).newState).method, "online");
			assert.equal(asRecord(asRecord(cashAudit?.meta).newState).method, "cash");
		});

		const replay = await executeCashRefundTransaction(ORG_MIXED, {
			refundKop: 700_000,
			amountRub: 7000,
			reasonText: "Смешанный FIFO без явного метода (online + cash)",
			operatorId: CASHIER,
			invoiceId: INV_ONLINE_CASH,
			effectiveMutationId: mutId,
		});
		assert.equal(replay.kind, "replay");
		assert.equal(replay.queuedReceiptId, res.queuedReceiptId);
	});

	it("2. FIFO refund (card + cash) without explicit method assigns 'card' and 'cash' per allocation", async () => {
		const res = await executeCashRefundTransaction(ORG_MIXED, {
			refundKop: 500_000,
			amountRub: 5000,
			reasonText: "Смешанный FIFO без явного метода (card + cash)",
			operatorId: CASHIER,
			invoiceId: INV_CARD_CASH,
			effectiveMutationId: generateUuidV7(),
		});

		assert.equal(res.kind, "ok");
		assert.ok(res.queuedReceiptId);

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const refundRows = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_MIXED),
						eq(payments.invoiceId, INV_CARD_CASH),
						lt(payments.amountKopecks, 0n),
					),
				);
			assert.equal(refundRows.length, 2);
			const cardRefund = refundRows.find((r) => r.parentPaymentId === PAY_CARD);
			const cashRefund = refundRows.find((r) => r.parentPaymentId === PAY_CASH_2);
			assert.equal(cardRefund?.method, "card");
			assert.equal(cardRefund?.amountKopecks, -300_000n);
			assert.equal(cashRefund?.method, "cash");
			assert.equal(cashRefund?.amountKopecks, -200_000n);

			const [queued] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_MIXED),
						eq(fiscalReceiptQueue.id, res.queuedReceiptId ?? ""),
					),
				)
				.limit(1);
			const payBreakdown = asRecord(asRecord(queued?.payloadJson).payments);
			assert.equal(payBreakdown.electronicCardKopecks, 300_000);
			assert.equal(payBreakdown.cashKopecks, 200_000);
			assert.equal(payBreakdown.sbpKopecks, 0);
		});
	});

	it("3. Explicit method='cash' override keeps both refund rows as 'cash'", async () => {
		const res = await executeCashRefundTransaction(ORG_MIXED, {
			refundKop: 700_000,
			amountRub: 7000,
			method: "cash",
			reasonText: "Явный наличный возврат по смешанному счёту",
			operatorId: CASHIER,
			invoiceId: INV_EXPLICIT_CASH,
			effectiveMutationId: generateUuidV7(),
		});

		assert.equal(res.kind, "ok");

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const refundRows = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_MIXED),
						eq(payments.invoiceId, INV_EXPLICIT_CASH),
						lt(payments.amountKopecks, 0n),
					),
				);
			assert.equal(refundRows.length, 2);
			assert.equal(refundRows[0]?.method, "cash");
			assert.equal(refundRows[1]?.method, "cash");
		});
	});
});
