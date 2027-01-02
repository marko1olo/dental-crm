import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	cashBoxes,
	cashBoxShifts,
	organizations,
	patients,
	payments,
	users,
} from "../db/schema.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { registerBillingRoutes } from "../routes/billingRoutes/index.js";
import {
	calculateShiftTenderTotals,
	generateShiftFiscalMetadata,
} from "../routes/cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import { registerCashboxRefundRoutes } from "../routes/cashbox/cashboxRefundRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const SEV14_ORG_ID = fixtureUuid("redteamCashboxSev14", 1);
import { createTenantTestApp } from "./support/tenantTestApp.js";

describe("Red Team Fixer Surgeon 1: Cashbox 54-FZ & Billing Defect Verification", () => {
	it("SEV-1.1: generates honest nulls without fabricating FN/FD/FPD when KKT is offline", () => {
		const meta = generateShiftFiscalMetadata({
			orgId: "org-real-clinic-2026",
			shiftNumber: 15,
			totalRevenueRub: 50000,
			closedAt: new Date("2026-11-20T19:00:00Z"),
			isKktConnected: false,
		});

		assert.equal(meta.fiscalDocNumber, null, "FD must be null when KKT is offline");
		assert.equal(meta.fiscalSign, null, "FPD must be null when KKT is offline");
		assert.equal(meta.qrString, null, "QR string must be null when KKT is offline");
		assert.equal(meta.isOfflineKkt, true);
		assert.ok(meta.statusDescription.includes("оффлайн") || meta.statusDescription.includes("Локальный"));
	});

	it("SEV-1.2: eliminates double accounting between main cash and cashless boxes", async () => {
		const orgId = fixtureUuid("redteamCashboxSev12", 1);
		const userId = fixtureUuid("redteamCashboxSev12", 2);
		const patientId = fixtureUuid("redteamCashboxSev12", 3);
		const box1Id = fixtureUuid("redteamCashboxSev12", 4);
		const box2Id = fixtureUuid("redteamCashboxSev12", 5);
		const openedAt = new Date(Date.now() - 120_000);
		const paidAt = new Date(Date.now() - 60_000);
		const now = new Date();

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника RedTeam SEV-1.2",
				});
				await tx.insert(users).values({
					id: userId,
					organizationId: orgId,
					fullName: "Кассир RedTeam",
					email: "cashier-sev12@dente.local",
					role: "admin",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент RedTeam",
				});
				const [box1] = await tx
					.insert(cashBoxes)
					.values({
						id: box1Id,
						organizationId: orgId,
						name: "Основная касса",
						type: "main",
						isMain: true,
						isCashless: false,
						balanceKopecks: 0n,
					})
					.returning();
				const [box2] = await tx
					.insert(cashBoxes)
					.values({
						id: box2Id,
						organizationId: orgId,
						name: "Безналичная касса",
						type: "cashless",
						isMain: false,
						isCashless: true,
						balanceKopecks: 0n,
					})
					.returning();
				assert.ok(box1 && box2);

				const [shift1] = await tx
					.insert(cashBoxShifts)
					.values({
						organizationId: orgId,
						cashBoxId: box1Id,
						shiftNumber: 1,
						status: "open",
						openedAt,
						openedByUserId: userId,
						startBalanceKopecks: 0n,
					})
					.returning();
				const [shift2] = await tx
					.insert(cashBoxShifts)
					.values({
						organizationId: orgId,
						cashBoxId: box2Id,
						shiftNumber: 1,
						status: "open",
						openedAt,
						openedByUserId: userId,
						startBalanceKopecks: 0n,
					})
					.returning();
				assert.ok(shift1 && shift2);

				await tx.insert(payments).values([
					{
						organizationId: orgId,
						patientId,
						method: "cash",
						amountKopecks: 100000n,
						status: "paid",
						paidAt,
					},
					{
						organizationId: orgId,
						patientId,
						method: "card",
						amountKopecks: 250000n,
						status: "paid",
						paidAt,
					},
					{
						organizationId: orgId,
						patientId,
						method: "online",
						amountKopecks: 150000n,
						status: "paid",
						paidAt,
					},
					{
						organizationId: orgId,
						patientId,
						method: "family_wallet",
						amountKopecks: 50000n,
						status: "paid",
						paidAt,
					},
				]);

				// 1. Касса наличных ('main') должна посчитать ТОЛЬКО наличные 1000 руб
				const mainTotals = await calculateShiftTenderTotals(
					tx,
					orgId,
					shift1,
					box1,
					now,
				);

				assert.equal(mainTotals.incomeCashRub, 1000, "Main box must account strictly for cash");
				assert.equal(mainTotals.incomeElectronicRub, 0, "Main box must not count cashless tenders");
				assert.equal(mainTotals.incomeSbpRub, 0, "Main box must not count SBP tenders");
				assert.equal(mainTotals.advanceOffsetRub, 0, "Main box must not count advance offsets");
				assert.equal(mainTotals.netRevenueRub, 1000, "Main box revenue must be strictly cash 1000");

				// 2. Безналичная касса ('cashless') должна посчитать ТОЛЬКО безналичные платежи
				const cashlessTotals = await calculateShiftTenderTotals(
					tx,
					orgId,
					shift2,
					box2,
					now,
				);

				assert.equal(cashlessTotals.incomeCashRub, 0, "Cashless box must not count cash");
				assert.equal(cashlessTotals.incomeElectronicRub, 2500, "Cashless box accounts for card");
				assert.equal(cashlessTotals.incomeSbpRub, 1500, "Cashless box accounts for SBP");
				assert.equal(cashlessTotals.advanceOffsetRub, 500, "Cashless box accounts for advance");
				assert.equal(cashlessTotals.netRevenueRub, 4500, "Cashless box revenue must be 4500");
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("SEV-2.1: POST /api/finance/payments rejects payment without Idempotency-Key with HTTP 400 and removed /api/invoices/:id/pay returns 404", async () => {
		const orgId = fixtureUuid("redteamCashboxSev21", 1);
		const staffUserId = fixtureUuid("redteamCashboxSev21", 2);
		const patientId = fixtureUuid("redteamCashboxSev21", 3);
		const validUuid = "11111111-2222-3333-4444-555555555555";
		await purgeFixtureOrganizations([orgId]);

		const app = createTenantTestApp();
		await registerBillingRoutes(app);
		await app.ready();

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника RedTeam SEV-2.1",
				});
				await tx.insert(users).values({
					id: staffUserId,
					organizationId: orgId,
					fullName: "Админ RedTeam 2.1",
					email: "admin-sev21@dente.local",
					role: "admin",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент RedTeam 2.1",
				});
			});

			const headers = {
				"x-dente-clinic-token": signToken({ organizationId: orgId }, authTokenSecret()),
				"x-dente-staff-token": signToken(
					{ organizationId: orgId, userId: staffUserId, role: "admin" },
					authTokenSecret(),
				),
			};

			const removedRes = await app.inject({
				method: "POST",
				url: `/api/invoices/${validUuid}/pay`,
				headers,
				payload: {},
			});
			assert.equal(removedRes.statusCode, 404, "Removed 2FP alias /api/invoices/:id/pay must return 404");

			const res = await app.inject({
				method: "POST",
				url: "/api/finance/payments",
				headers,
				payload: {
					patientId,
					amountRub: 1000,
					method: "cash",
				},
			});

			assert.equal(res.statusCode, 400, "Must return HTTP 400 Bad Request");
			const parsed: unknown = JSON.parse(res.body);
			assert.ok(isPlainRecord(parsed));
			assert.equal(parsed.code, "IdempotencyKeyRequired");
			assert.ok(
				typeof parsed.message === "string" &&
					parsed.message.includes("Idempotency-Key"),
				"Must inform caller about mandatory idempotency key",
			);
		} finally {
			await app.close();
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("SEV-2.2: cashbox refund endpoint rejects request without Idempotency-Key with HTTP 400", async () => {
		const orgId = fixtureUuid("redteamCashboxSev22", 1);
		const staffUserId = fixtureUuid("redteamCashboxSev22", 2);
		await purgeFixtureOrganizations([orgId]);

		const app = createTenantTestApp();
		await registerCashboxRefundRoutes(app);
		await app.ready();

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника RedTeam SEV-2.2",
				});
				await tx.insert(users).values({
					id: staffUserId,
					organizationId: orgId,
					fullName: "Админ RedTeam",
					email: "admin-sev22@dente.local",
					role: "admin",
				});
			});

			const headers = {
				"x-dente-clinic-token": signToken(
					{ organizationId: orgId },
					authTokenSecret(),
				),
				"x-dente-staff-token": signToken(
					{ organizationId: orgId, userId: staffUserId, role: "admin" },
					authTokenSecret(),
				),
			};

			const res = await app.inject({
				method: "POST",
				url: "/api/cashbox/refund",
				headers,
				payload: {
					amountRub: 500,
				},
			});

		assert.equal(res.statusCode, 400);
		const json: unknown = res.json();
		assert.ok(isPlainRecord(json));
		assert.equal(json.error, "IdempotencyKeyRequired");
		assert.ok(
			typeof json.message === "string" &&
				json.message.length > 0 &&
				(json.message.includes("Idempotency-Key") ||
					json.message.includes("уникальность операции")),
			`Must inform caller that idempotency key is required, got: ${String(json.message)}`,
		);
		} finally {
			await app.close();
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("SEV-1.4: processCashboxPayment requires Idempotency-Key or clientMutationId", async () => {
		const { processCashboxPayment } = await import(
			"../routes/cashbox/cashboxPaymentProcessor.js"
		);
		const outcome = await processCashboxPayment(SEV14_ORG_ID, {
			amountRub: 1000,
			method: "cash",
		});
		assert.equal(outcome.statusCode, 400);
		assert.equal(outcome.body.error, "IdempotencyKeyRequired");
	});
});
