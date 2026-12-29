import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { generateUuidV7, resolveDoctorPreset } from "@dental/shared";
import { endPool } from "../../db/client.js";
import {
	appointments,
	cashBoxes,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	labOrders,
	organizations,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { calculateDoctorProfitability } from "../../routes/analytics/doctorProfitabilityCalculator.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const TEST_NS = `payrollMissingSpecialtyParity-${crypto.randomUUID()}`;
const TEST_SECRET = "payroll-missing-specialty-parity-secret-key-64chars-long-pad".padEnd(64, "x");
const ORG_ID = fixtureUuid(TEST_NS, 1);
const CLINIC_ID = fixtureUuid(TEST_NS, 2);
const OWNER_ID = fixtureUuid(TEST_NS, 3);
const DOCTOR_ID = fixtureUuid(TEST_NS, 4);
const PATIENT_ID = fixtureUuid(TEST_NS, 5);
const SERVICE_ID = fixtureUuid(TEST_NS, 6);
const APPT_ID = fixtureUuid(TEST_NS, 7);
const VISIT_ID = fixtureUuid(TEST_NS, 8);
const LAB_ORDER_ID = fixtureUuid(TEST_NS, 9);

function makeHeaders(userId: string, role: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: signToken({ organizationId: ORG_ID, userId, role }, TEST_SECRET, 3600),
	};
}

describe("Payroll missing specialty parity (single doctor vs all)", () => {
	let app: FastifyInstance;
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Parity Test Clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Parity Test Clinic",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					email: "owner-parity@test.local",
					fullName: "Владелец Тест",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: "doc-nospec@test.local",
					fullName: "Врач Без Специальности",
					role: "doctor",
					specialties: [],
					isActive: true,
				},
			]);
			await tx.insert(doctorCommissions).values({
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				doctorId: DOCTOR_ID,
				commissionPct: "30",
				commissionPercent: "30",
				effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Паритет",
				phone: "+79990009988",
			});
			await ensureOrganizationCashBoxes(tx, ORG_ID);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 5_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_ID), eq(cashBoxes.type, "main")));

			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_ID,
				title: "Коронка металлокерамическая",
				code: "A16.07.004",
				category: "therapy",
				basePriceKopecks: 1_000_000n,
				priceKopecks: 1_000_000n,
			});
			await tx.insert(appointments).values({
				id: APPT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: DOCTOR_ID,
				startsAt: new Date("2026-10-15T09:00:00.000Z"),
				endsAt: new Date("2026-10-15T10:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				appointmentId: APPT_ID,
				status: "signed",
				signedAt: new Date("2026-10-15T10:00:00.000Z"),
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				serviceId: SERVICE_ID,
				title: "Коронка металлокерамическая",
				quantity: "1",
				priceKopecks: 1_000_000n,
				unitPriceKopecks: 1_000_000n,
				labCostKopecks: 300_000n,
				status: "completed",
			});
			await tx.insert(labOrders).values({
				id: LAB_ORDER_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				appointmentId: APPT_ID,
				doctorId: DOCTOR_ID,
				orderNumber: "LAB-PARITY-01",
				secureToken: `parity-${crypto.randomUUID()}`,
				status: "completed",
				isWarranty: false,
				priceKopecks: 1_000_000n,
				labCostKopecks: 300_000n,
				completedAt: new Date("2026-10-15T10:00:00.000Z"),
			});
			await tx.insert(payments).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				amountKopecks: 1_000_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-10-15T10:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});
		});

		app = await createIdempotentTenantTestApp();
		await registerPayrollRoutes(app);
		await app.ready();
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		process.env = originalEnv;
		resetAuthSecretCacheForTests();
		await app.close();
		await endPool();
	});

	test("врач без specialties получает general_dentist (deductsLabCosts=true), а не therapy, и расчёт совпадает между single и all", async () => {
		assert.equal(resolveDoctorPreset("").specialtyId, "general_dentist");
		assert.equal(resolveDoctorPreset("").deductsLabCosts, true);
		assert.equal(resolveDoctorPreset("therapy").deductsLabCosts, false);

		const singleRes = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOCTOR_ID}&from=2026-10-01&to=2026-10-31`,
			headers: makeHeaders(OWNER_ID, "owner"),
		});
		assert.equal(singleRes.statusCode, 200, singleRes.body);
		const singleBody = JSON.parse(singleRes.body);

		const allRes = await app.inject({
			method: "GET",
			url: "/api/v1/payroll/calculations?doctorId=all&from=2026-10-01&to=2026-10-31",
			headers: makeHeaders(OWNER_ID, "owner"),
		});
		assert.equal(allRes.statusCode, 200, allRes.body);
		const allBody = JSON.parse(allRes.body);
		const allDocSummary = allBody.doctorSummaries[DOCTOR_ID];
		assert.ok(allDocSummary);

		// 1 000 000 - 300 000 lab = 700 000 netBase; 30% = 210 000 accrued (NOT 300 000!)
		assert.equal(singleBody.summary.totalLabCostKopecks, 300_000);
		assert.equal(singleBody.summary.totalNetBaseKopecks, 700_000);
		assert.equal(singleBody.summary.doctorAccruedKopecks, 210_000);
		assert.equal(singleBody.summary.doctorAccruedKopecks, allDocSummary.doctorAccruedKopecks);
		assert.equal(singleBody.summary.payoutKopecks, allDocSummary.payoutKopecks);

		const earningsRes = await app.inject({
			method: "GET",
			url: `/api/doctor/my-earnings?doctorId=${DOCTOR_ID}&from=2026-10-01&to=2026-10-31`,
			headers: makeHeaders(OWNER_ID, "owner"),
		});
		assert.equal(earningsRes.statusCode, 200, earningsRes.body);
		const earningsBody = JSON.parse(earningsRes.body);
		assert.equal(earningsBody.doctorSpecialty, "");
		assert.equal(earningsBody.summary.totalLabDeductionsKop, 300_000);
		assert.equal(earningsBody.summary.netBaseRevenueKop, 700_000);
		assert.equal(earningsBody.summary.totalDoctorEarnedKop, 210_000);

		const profitabilityRows = await calculateDoctorProfitability(
			ORG_ID,
			new Date("2026-10-01T00:00:00.000Z"),
		);
		const docRow = profitabilityRows.find((r) => r.doctorId === DOCTOR_ID);
		assert.ok(docRow);
		assert.equal(docRow.labOrdersCostKopecks, 300_000);
		assert.equal(docRow.doctorPayrollKopecks, 210_000);

		const closeRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(OWNER_ID, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId: DOCTOR_ID,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				markPaid: false,
			},
		});
		assert.equal(closeRes.statusCode, 200, closeRes.body);
		const closeBody = JSON.parse(closeRes.body);

		const [saved] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.id, closeBody.statementId)),
		);
		assert.ok(saved);
		assert.equal(saved.labCostKopecks, 300_000n);
		assert.equal(saved.netBaseRevenueKopecks, 700_000n);
		assert.equal(saved.totalAccruedKopecks, 210_000n);
	});
});
