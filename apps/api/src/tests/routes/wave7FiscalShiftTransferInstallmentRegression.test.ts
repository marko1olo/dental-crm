import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import {
	calculateShiftTenderTotals,
	type CalculatedShiftTotals,
} from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import { registerCashTransferRoutes } from "../../routes/cashbox/cashboxShiftModules/cashTransferRoutes.js";
import { registerInstallmentContractsRoutes } from "../../routes/cashbox/installmentModules/installmentContractsRoutes.js";
import {
	FISCAL_QUEUE_STATUSES,
	MAX_FISCAL_RETRIES,
} from "../../routes/fiscal/receiptRoutes/constants.js";
import { fiscalQueueQuerySchema } from "../../routes/fiscal/receiptRoutes/types.js";
import {
	MAX_FISCAL_RETRIES as WORKER_MAX_RETRIES,
	FiscalQueueRetryWorker,
} from "../../services/hardware/queueModules/fiscalQueueWorker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

describe("Wave 7 Fiscal, Shifts, Advances & Cash Transfer Regression Suite", () => {
	it("1. Constants & schemas enforce MAX_FISCAL_RETRIES = 10 and dead_letter queue status", () => {
		assert.equal(MAX_FISCAL_RETRIES, 10);
		assert.equal(WORKER_MAX_RETRIES, 10);
		assert.ok(FISCAL_QUEUE_STATUSES.includes("dead_letter"));
		const parsed = fiscalQueueQuerySchema.safeParse({ status: "dead_letter" });
		assert.equal(parsed.success, true);

		const delay0 = FiscalQueueRetryWorker.calculateNextAttemptDelayMs(0, 1000, 60000, false);
		const delay3 = FiscalQueueRetryWorker.calculateNextAttemptDelayMs(3, 1000, 60000, false);
		assert.equal(delay0, 1000);
		assert.equal(delay3, 8000);
	});

	it("2. calculateShiftTenderTotals separates advance deposit vs advance offset, isolates SBP box, and keeps host expenses separate from returns", async () => {
		const orgId = fixtureUuid("wave7Shift", 1);
		const userId = fixtureUuid("wave7Shift", 2);
		const patientId = fixtureUuid("wave7Shift", 3);
		const mainBoxId = fixtureUuid("wave7Shift", 4);
		const cashlessBoxId = fixtureUuid("wave7Shift", 5);
		const sbpBoxId = fixtureUuid("wave7Shift", 6);
		const shiftId = fixtureUuid("wave7Shift", 7);
		const payDepId = fixtureUuid("wave7Shift", 8);
		const payOffsetId = fixtureUuid("wave7Shift", 9);
		const paySbpId = fixtureUuid("wave7Shift", 10);
		const inv1Id = fixtureUuid("wave7Shift", 11);
		const inv2Id = fixtureUuid("wave7Shift", 12);

		const openedAt = new Date(Date.now() - 120_000);
		const txTime = new Date(Date.now() - 60_000);
		const checkNow = new Date();

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Сверки Смен Wave7",
				});
				await tx.insert(users).values({
					id: userId,
					organizationId: orgId,
					fullName: "Кассир Тестовый",
					email: "cashier-wave7@dente.local",
					role: "admin",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент Wave7",
				});
				const [boxMain] = await tx
					.insert(cashBoxes)
					.values({
						id: mainBoxId,
						organizationId: orgId,
						name: "Основная касса",
						type: "main",
						isMain: true,
						isCashless: false,
						balanceKopecks: 2850000n,
					})
					.returning();
				const [boxCashless] = await tx
					.insert(cashBoxes)
					.values({
						id: cashlessBoxId,
						organizationId: orgId,
						name: "Эквайринг",
						type: "cashless",
						isMain: false,
						isCashless: true,
						balanceKopecks: 0n,
					})
					.returning();
				const [boxSbp] = await tx
					.insert(cashBoxes)
					.values({
						id: sbpBoxId,
						organizationId: orgId,
						name: "СБП",
						type: "sbp",
						isMain: false,
						isCashless: false,
						balanceKopecks: 700000n,
					})
					.returning();
				assert.ok(boxMain && boxCashless && boxSbp);

				const [shiftMain] = await tx
					.insert(cashBoxShifts)
					.values({
						id: shiftId,
						organizationId: orgId,
						cashBoxId: mainBoxId,
						shiftNumber: 1,
						status: "open",
						openedAt,
						openedByUserId: userId,
						startBalanceKopecks: 100000n,
					})
					.returning();
				assert.ok(shiftMain);

				await tx.insert(payments).values([
					{
						id: payDepId,
						organizationId: orgId,
						patientId,
						method: "cash",
						amountKopecks: 3000000n,
						status: "paid",
						paidAt: txTime,
						note: "Внесение аванса на лечение (наличные)",
						fiscalReceipt: { calculationMethod: "advance", depositKopecks: 3000000 },
					},
					{
						id: payOffsetId,
						organizationId: orgId,
						patientId,
						documentId: inv1Id,
						method: "other",
						amountKopecks: 3000000n,
						status: "paid",
						paidAt: txTime,
						note: "Зачет ранее внесенного личного аванса (депозит)",
						fiscalReceipt: { advanceOffsetKopecks: 3000000 },
					},
					{
						id: paySbpId,
						organizationId: orgId,
						patientId,
						documentId: inv2Id,
						method: "online",
						amountKopecks: 700000n,
						status: "paid",
						paidAt: txTime,
						note: "Оплата СБП",
						fiscalReceipt: null,
					},
				]);

				await tx.insert(cashOperations).values([
					{
						organizationId: orgId,
						cashBoxId: mainBoxId,
						shiftId,
						operationType: "income",
						amountKopecks: 3000000n,
						reasonText: "Внесение аванса на лечение (наличные)",
						metadata: { isAdvanceDeposit: true, paymentId: payDepId },
						createdAt: txTime,
					},
					{
						organizationId: orgId,
						cashBoxId: mainBoxId,
						shiftId,
						operationType: "expense",
						amountKopecks: 200000n,
						reasonText: "Выдать ДС сотруднику",
						metadata: { catalogAlias: "payment_employee" },
						createdAt: txTime,
					},
					{
						organizationId: orgId,
						cashBoxId: mainBoxId,
						shiftId,
						operationType: "expense",
						amountKopecks: 50000n,
						reasonText: "Возврат по кассовому чеку №12",
						metadata: { refundCashKopecks: 50000 },
						createdAt: txTime,
					},
					{
						organizationId: orgId,
						cashBoxId: sbpBoxId,
						operationType: "income",
						amountKopecks: 700000n,
						reasonText: "Оплата СБП",
						metadata: { paymentId: paySbpId },
						createdAt: txTime,
					},
				]);

				const mainTotals: CalculatedShiftTotals = await calculateShiftTenderTotals(
					tx,
					orgId,
					shiftMain,
					boxMain,
					checkNow,
				);

				assert.equal(mainTotals.advanceDepositsRub, 30000, "Main box records 30 000 RUB advance deposit");
				assert.equal(mainTotals.incomeCashRub, 0, "Advance deposit must NOT inflate realized cash sales");
				assert.equal(mainTotals.operationalExpenseRub, 2000, "Employee payout stays in operationalExpenseRub");
				assert.equal(mainTotals.returnTotalRub, 500, "Only real customer refund belongs in returnTotalRub");
				assert.equal(mainTotals.expectedCashInDrawerRub, 28500, "Drawer = 1000 start + 30000 adv deposit - 2000 payout - 500 refund");

				const cashlessTotals = await calculateShiftTenderTotals(
					tx,
					orgId,
					{ ...shiftMain, cashBoxId: cashlessBoxId },
					boxCashless,
					checkNow,
				);
				assert.equal(cashlessTotals.advanceOffsetRub, 30000, "Realized advance offset is counted once (not 60 000)");
				assert.equal(cashlessTotals.incomeSbpRub, 0, "SBP payment attributed to box-sbp must not leak into box-cashless");
				assert.equal(cashlessTotals.netRevenueRub, 30000, "Net revenue is 30 000 RUB, never doubled to 60 000");

				const sbpTotals = await calculateShiftTenderTotals(
					tx,
					orgId,
					{ ...shiftMain, cashBoxId: sbpBoxId },
					boxSbp,
					checkNow,
				);
				assert.equal(sbpTotals.incomeSbpRub, 7000, "Dedicated sbp cashbox must capture SBP revenue");
				assert.equal(sbpTotals.incomeElectronicRub, 0, "Dedicated sbp cashbox must not duplicate card revenue");
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("3. Registers POST /api/cash/cash-transfer and installment routes without Fastify conflicts", async () => {
		const app = Fastify();
		const registered = new Set<string>();
		app.addHook("onRoute", (r) => {
			registered.add(`${String(r.method)} ${r.url}`);
		});
		registerCashTransferRoutes(app);
		registerInstallmentContractsRoutes(app);
		await app.ready();

		assert.ok(registered.has("POST /api/cash/cash-transfer"));
		assert.ok(registered.has("POST /api/installments"));
		assert.ok(registered.has("GET /api/installments"));
		assert.ok(registered.has("GET /api/installments/:id"));
	});
});
