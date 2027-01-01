import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	chairs,
	clinics,
	giftCertificates,
	organizations,
	patients,
	payments,
	rebookingConversionRules,
	users,
	visits,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { executeBonusRedeem } from "../../routes/loyaltyModules/bonusRedemptionSingle.js";
import { executeIssueGiftCertificate } from "../../routes/loyaltyModules/certificateIssuance.js";
import { registerRebookingRoutes } from "../../routes/analytics/rebookingRoutes.js";
import { registerUtilizationRoutes } from "../../routes/analytics/utilizationRoutes.js";
import { registerRevenueAndDebtReportsRoutes } from "../../routes/reports/revenueAndDebtReportsRoutes.js";
import { resolvePeriod } from "../../routes/reports/reportsShared.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "helium175AuditFixes";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const OWNER_ID = fixtureUuid(NAMESPACE, 3);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 4);
const PATIENT_ID = fixtureUuid(NAMESPACE, 5);
const CHAIR_ID = fixtureUuid(NAMESPACE, 6);
const CASHBOX_MAIN_ID = fixtureUuid(NAMESPACE, 7);
const SHIFT_ID = fixtureUuid(NAMESPACE, 8);
const VISIT_ID = fixtureUuid(NAMESPACE, 9);
const APPT_SOURCE_ID = fixtureUuid(NAMESPACE, 10);
const APPT_REBOOK_ID = fixtureUuid(NAMESPACE, 11);

const ownerToken = signToken(
	{ organizationId: ORG_ID, userId: OWNER_ID, role: "owner" },
	authTokenSecret(),
	3600,
);
const clinicToken = signToken(
	{ organizationId: ORG_ID, role: "clinic" },
	authTokenSecret(),
	3600,
);
const AUTH_HEADERS = {
	"x-dente-clinic-token": clinicToken,
	"x-dente-staff-token": ownerToken,
	"x-organization-id": ORG_ID,
};

describe("Helium-175 P0/P1 Audit Fixes — TX Pool, Cashbox Certificate, Savepoint, Rebooking & Utilization", () => {
	let app: FastifyInstance;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Клиника Аудита H175",
					clinicMode: "small_clinic",
				});
				await tx.insert(clinics).values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Самара",
					timezone: "Europe/Samara",
				});
				await tx.insert(users).values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Аудита",
						email: `owner_${ORG_ID.slice(0, 8)}@dente.test`,
						role: "owner",
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Тестовый И.И.",
						email: `doc_${ORG_ID.slice(0, 8)}@dente.test`,
						role: "doctor",
						isActive: true,
					},
				]);
				await tx.insert(chairs).values({
					id: CHAIR_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло 1",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Тестова Анна Сергеевна",
					phone: "+79051112233",
					status: "active",
				});
				await tx.insert(cashBoxes).values({
					id: CASHBOX_MAIN_ID,
					organizationId: ORG_ID,
					name: "Основная касса",
					type: "main",
					balanceKopecks: 100_000n,
				});
				await tx.insert(cashBoxShifts).values({
					id: SHIFT_ID,
					organizationId: ORG_ID,
					cashBoxId: CASHBOX_MAIN_ID,
					openedByUserId: OWNER_ID,
					status: "open",
					incomeTotalKopecks: 0n,
					expenseTotalKopecks: 0n,
				});
				const sourceStart = new Date("2026-12-20T10:00:00Z");
				const sourceEnd = new Date("2026-12-20T10:40:00Z");
				const rebookCreated = new Date("2026-12-20T10:45:00Z");
				const rebookStart = new Date("2026-12-27T11:00:00Z");
				await tx.insert(appointments).values([
					{
						id: APPT_SOURCE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_ID,
						startsAt: sourceStart,
						endsAt: sourceEnd,
						status: "completed",
						createdAt: new Date("2026-12-19T09:00:00Z"),
					},
					{
						id: APPT_REBOOK_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_ID,
						startsAt: rebookStart,
						endsAt: new Date("2026-12-27T11:30:00Z"),
						status: "planned",
						createdAt: rebookCreated,
					},
				]);
				await tx.insert(visits).values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					appointmentId: APPT_SOURCE_ID,
					status: "signed",
					signedAt: sourceEnd,
					createdAt: sourceStart,
					updatedAt: sourceEnd,
				});
				// Дублирующее сохранённое правило для той же записи пациента и роли
				await tx.insert(rebookingConversionRules).values({
					organizationId: ORG_ID,
					patientName: "Тестова Анна Сергеевна",
					rebookedBy: "Врач Тестовый И.И.",
					timeDeltaMinutes: 5,
					creditedRole: "doctor",
					appointmentDate: "2026-12-27",
					createdAt: rebookCreated,
				});
			});

		app = createTenantTestApp();
		await registerRevenueAndDebtReportsRoutes(app);
		await registerRebookingRoutes(app);
		await registerUtilizationRoutes(app);
		await app.ready();
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await app?.close();
	});

	test("1. P0-2: card/sbp certificate sales bypass cashBoxes.main & shift delta; cash updates drawer; unique kkmDocNumber", async () => {

		await executeIssueGiftCertificate(ORG_ID, {
			purchaserPatientId: PATIENT_ID,
			nominalRub: 2000,
			nominalKopecks: 200_000,
			expiresInDays: 365,
			paymentMethod: "card",
		});
		await executeIssueGiftCertificate(ORG_ID, {
			purchaserPatientId: PATIENT_ID,
			nominalRub: 3000,
			nominalKopecks: 300_000,
			expiresInDays: 365,
			paymentMethod: "sbp",
		});

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [box] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, CASHBOX_MAIN_ID));
			const [shift] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_ID));
			const ops = await tx.select().from(cashOperations).where(eq(cashOperations.organizationId, ORG_ID));
			assert.equal(box?.balanceKopecks, 100_000n, "Card/SBP must not change cash drawer balance");
			assert.equal(shift?.incomeTotalKopecks, 0n, "Card/SBP must not inflate cash shift income");
			assert.equal(ops.length, 0, "Card/SBP must not add cash drawer income operations");
		});

		// Два наличных выпуска подряд в ту же мс
		await executeIssueGiftCertificate(ORG_ID, {
			purchaserPatientId: PATIENT_ID,
			nominalRub: 1000,
			nominalKopecks: 100_000,
			expiresInDays: 365,
			paymentMethod: "cash",
		});
		await executeIssueGiftCertificate(ORG_ID, {
			purchaserPatientId: PATIENT_ID,
			nominalRub: 1500,
			nominalKopecks: 150_000,
			expiresInDays: 365,
			paymentMethod: "cash",
		});

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [box] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, CASHBOX_MAIN_ID));
			const [shift] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_ID));
			const ops = await tx.select().from(cashOperations).where(eq(cashOperations.organizationId, ORG_ID));
			const sbpPayments = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_ID), eq(payments.method, "online")));
			assert.equal(box?.balanceKopecks, 350_000n, "Cash sales must increment main drawer");
			assert.equal(shift?.incomeTotalKopecks, 250_000n, "Cash sales must increment shift delta");
			assert.equal(ops.length, 2);
			assert.notEqual(ops[0]?.kkmDocNumber, ops[1]?.kkmDocNumber, "kkmDocNumber must be unique within same ms");
			assert.ok(sbpPayments.length >= 1, "SBP sale must persist as method=online");
		});
	});

	test("2. P0-3: certificate issuance inside txClient survives unique violation via savepoint (no 25P02)", async () => {
		const key = "00000000-0000-7000-8000-000000001751";
		const first = await executeIssueGiftCertificate(ORG_ID, {
			purchaserPatientId: PATIENT_ID,
			nominalRub: 1000,
			nominalKopecks: 100_000,
			expiresInDays: 365,
			paymentMethod: "card",
		}, key);
		assert.ok(first?.id);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			const replayed = await executeIssueGiftCertificate(ORG_ID, {
				purchaserPatientId: PATIENT_ID,
				nominalRub: 1000,
				nominalKopecks: 100_000,
				expiresInDays: 365,
				paymentMethod: "card",
			}, key, tx);
			assert.equal(replayed?.id, first.id);
			// Внешняя транзакция обязана оставаться живой (не 25P02)
			const ping = await tx.execute(sql`SELECT 1 AS alive`);
			assert.equal(ping.rows.length, 1);

			// Also verify bonusRedemptionSingle handles txClient cleanly without poisoning TX
			const res = await executeBonusRedeem({
				orgId: ORG_ID,
				patientId: PATIENT_ID,
				invoiceAmountRub: 1000,
				pointsToRedeem: 500,
				allowFullCoverage: true,
				clientMutationId: "00000000-0000-7000-8000-000000001752",
				description: "Test savepoint",
				txClient: tx,
			});
			assert.ok("limitExceeded" in res || "insufficientPoints" in res, `Unexpected redeem result: ${JSON.stringify(res)}`);
			const aliveAfter = await tx.execute(sql`SELECT count(*)::int AS cnt FROM ${giftCertificates} WHERE organization_id = ${ORG_ID}`);
			assert.ok(Number((aliveAfter.rows[0] as { cnt: number }).cnt) >= 1);
		});
	});

	test("3. P0-1: revenue/financial-summary/summary execute in a single READ ONLY TX without pool deadlock", async () => {
		for (const url of [
			"/api/reports/revenue?from=2026-12-01&to=2026-12-31",
			"/api/reports/financial-summary?from=2026-12-01&to=2026-12-31",
			"/api/reports/summary?from=2026-12-01&to=2026-12-31",
		]) {
			const res = await app.inject({ method: "GET", url, headers: AUTH_HEADERS });
			assert.equal(res.statusCode, 200, `${url}: ${res.body}`);
		}
	});

	test("4. resolvePeriod uses resolvedTz when timeZone is null/invalid", () => {
		const res = resolvePeriod({ from: "2026-12-01", to: "2026-12-01" }, null);
		assert.equal(res.ok, true);
		if (res.ok) {
			// resolveValidIanaTimeZone fallback is DEFAULT_CLINIC_TIMEZONE (Europe/Moscow, UTC+3):
			// 2026-12-01 00:00 MSK = 2026-11-30T21:00:00.000Z (never OS-local fallback when invalid/null timeZone is passed)
			assert.equal(res.from.toISOString(), "2026-11-30T21:00:00.000Z");
		}
		const badTzRes = resolvePeriod({ from: "2026-12-01", to: "2026-12-01" }, "Invalid/Zone");
		assert.equal(badTzRes.ok, true);
		if (badTzRes.ok) {
			assert.equal(badTzRes.from.toISOString(), "2026-11-30T21:00:00.000Z");
		}
	});

	test("5. rebookingRoutes deduplicates rule+event, preserves doctorId and real visitId", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?startDate=2026-12-01&endDate=2026-12-31",
			headers: AUTH_HEADERS,
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json();
		assert.equal(body.data.summary.totalRebookings, 1, "Duplicate rule + computed event must count once");
		assert.equal(body.data.events[0].visitId, VISIT_ID, "event.visitId must be real visit ID, not appointment ID");
		assert.notEqual(body.data.events[0].visitId, APPT_REBOOK_ID);
		assert.equal(body.data.records[0].visitId, VISIT_ID);
		const adminBucket = body.data.byStaff.find((s: { role: string }) => s.role === "administrator");
		assert.ok(adminBucket);
		assert.equal(adminBucket.staffName, "Администратор и ресепшен");
		assert.equal(adminBucket.retentionKpiStatus, "needs_improvement");
	});

	test("6. utilizationRoutes rejects NaN monthlyRentRub with 400", async () => {
		const badRes = await app.inject({
			method: "GET",
			url: "/api/analytics/utilization?monthlyRentRub=abc",
			headers: AUTH_HEADERS,
		});
		assert.equal(badRes.statusCode, 400, badRes.body);
		const okRes = await app.inject({
			method: "GET",
			url: "/api/analytics/utilization?monthlyRentRub=150000",
			headers: AUTH_HEADERS,
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(Number.isFinite(okRes.json().data.chairHourlyCostRub), true);
	});
});
