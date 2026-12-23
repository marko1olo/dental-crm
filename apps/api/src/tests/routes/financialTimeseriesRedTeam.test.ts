import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations, patients, payments } from "../../db/schema.js";
import { buildFinancialTimeseries } from "../../services/reports/managerReports/financialTimeseriesBuilder.js";

test("HM-01 Red-Team: financialTimeseriesBuilder handles 100% refund, Vladivostok midnight boundary, and 1970-01-01 range without dropping data", async () => {
	const orgId = randomUUID();
	const patientId = randomUUID();
	const origPaymentId = randomUUID();
	const refundPaymentId = randomUUID();
	const vladPaymentId = randomUUID();

	try {
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "RedTeam Timeseries Clinic",
				loginId: `redteam-ts-${orgId.slice(0, 8)}@clinic.local`,
			});
			await tx.insert(patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: "Тестовый Пациент Таймзона",
				phone: "+79990000001",
			});

			// 1. 100% refund on 2026-12-05 (Vladivostok midday = 2026-12-05T02:00:00Z)
			const refundDay = new Date("2026-12-05T02:00:00.000Z");
			await tx.insert(payments).values([
				{
					id: origPaymentId,
					organizationId: orgId,
					patientId,
					method: "card",
					amountKopecks: 1500000n,
					status: "paid",
					paidAt: refundDay,
					createdAt: refundDay,
					updatedAt: refundDay,
				},
				{
					id: refundPaymentId,
					organizationId: orgId,
					patientId,
					parentPaymentId: origPaymentId,
					method: "card",
					amountKopecks: -1500000n,
					status: "refunded",
					paidAt: new Date("2026-12-05T03:00:00.000Z"),
					fiscalReceipt: { operationType: "income_return" },
					createdAt: new Date("2026-12-05T03:00:00.000Z"),
					updatedAt: new Date("2026-12-05T03:00:00.000Z"),
				},
				// 2. Vladivostok midnight boundary: 2026-12-10T14:30:00Z == 2026-12-11 00:30 in Asia/Vladivostok (UTC+10)
				{
					id: vladPaymentId,
					organizationId: orgId,
					patientId,
					method: "cash",
					amountKopecks: 2200000n,
					status: "paid",
					paidAt: new Date("2026-12-10T14:30:00.000Z"),
					createdAt: new Date("2026-12-10T14:30:00.000Z"),
					updatedAt: new Date("2026-12-10T14:30:00.000Z"),
				},
			]);

			// Case A: Daily timeseries in Asia/Vladivostok (2026-12-01..2026-12-15)
			const daily = await buildFinancialTimeseries(tx, {
				organizationId: orgId,
				from: new Date("2026-12-01T00:00:00.000+10:00"),
				to: new Date("2026-12-15T23:59:59.999+10:00"),
				timeZone: "Asia/Vladivostok",
				granularity: "day",
			});

			const day05 = daily.timeseries.find((p) => p.bucketKey === "2026-12-05");
			assert.ok(day05, "2026-12-05 bucket must exist");
			assert.equal(day05.revenueKopecks, 0, "100% refund must net out revenueKopecks to 0");

			const day10 = daily.timeseries.find((p) => p.bucketKey === "2026-12-10");
			const day11 = daily.timeseries.find((p) => p.bucketKey === "2026-12-11");
			assert.ok(day10 && day11, "Both 2026-12-10 and 2026-12-11 buckets must exist");
			assert.equal(day10.revenueKopecks, 0, "Payment at 00:30 Vladivostok must NOT leak into UTC day 2026-12-10");
			assert.equal(day11.revenueKopecks, 2200000, "Payment at 00:30 Vladivostok must land in local day 2026-12-11");

			// Case B: HM-01 open-ended all-time range (from=1970-01-01 to 2026-12-23) must NOT drop 2026-12
			const allTime = await buildFinancialTimeseries(tx, {
				organizationId: orgId,
				from: new Date("1970-01-01T00:00:00.000Z"),
				to: new Date("2026-12-23T23:59:59.999Z"),
				timeZone: "Asia/Vladivostok",
			});
			const dec2026 = allTime.timeseries.find((p) => p.bucketKey === "2026-12");
			assert.ok(dec2026, "2026-12 bucket must exist even for from=1970-01-01");
			assert.equal(dec2026.revenueKopecks, 2200000, "2026-12 net revenue must equal 22 000 ₽ (after 100% refund)");
		});
	} finally {
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx.delete(payments).where(eq(payments.organizationId, orgId));
			await tx.delete(patients).where(eq(patients.organizationId, orgId));
			await tx.delete(organizations).where(eq(organizations.id, orgId));
		});
	}
});
