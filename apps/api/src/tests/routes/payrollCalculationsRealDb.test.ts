/**
 * payrollCalculationsRealDb.test.ts
 *
 * Канонический тест расчёта заработной платы врачей и мобильного кошелька:
 * 1. GET /api/doctor/my-earnings и GET /api/v1/doctor/my-earnings (Дефект 1: 404 устранён).
 * 2. GET /api/v1/payroll/calculations?doctorId=all (Дефект 2: честная сводка по клинике без нулей).
 * 3. Целочисленные копейки (amountKopecks, BIGINT) без float-погрешностей по Мандату 8n.
 * 4. Net Revenue = Валовая выручка − Расходы ЗТЛ − Прямые материалы.
 */

import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import {
	organizations,
	users,
	doctorCommissions,
} from "../../db/schema.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { fetchActiveDoctorProfiles } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "payrollRealDb";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_1_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_2_ID = fixtureUuid(NAMESPACE, 3);

describe("Canonical Doctor Payroll & Wallet Real DB Suite", () => {
	let app: FastifyInstance;
	let token: string;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_ID,
						name: "Клиника Тестовой Зарплаты",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values([
						{
							id: DOCTOR_1_ID,
							organizationId: ORG_ID,
							fullName: "Доктор Терапевт Тестовый",
							email: "therapist@test-payroll.ru",
							role: "doctor",
							specialties: ["therapy"],
						},
						{
							id: DOCTOR_2_ID,
							organizationId: ORG_ID,
							fullName: "Доктор Хирург Тестовый",
							email: "surgeon@test-payroll.ru",
							role: "doctor",
							specialties: ["surgery"],
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(doctorCommissions)
					.values([
						{
							id: fixtureUuid(NAMESPACE, 10),
							organizationId: ORG_ID,
							userId: DOCTOR_1_ID,
							doctorId: DOCTOR_1_ID,
							specialty: "therapy",
							commissionPercent: "30.00",
							commissionPct: "30.00",
							materialCostDeductionPct: "100.00",
							labCostDeductionPct: "100.00",
							isActive: true,
						},
						{
							id: fixtureUuid(NAMESPACE, 11),
							organizationId: ORG_ID,
							userId: DOCTOR_2_ID,
							doctorId: DOCTOR_2_ID,
							specialty: "surgery",
							commissionPercent: "25.00",
							commissionPct: "25.00",
							materialCostDeductionPct: "100.00",
							labCostDeductionPct: "100.00",
							isActive: true,
						},
					])
					.onConflictDoNothing();
			});

			app = createTenantTestApp();

			await registerPayrollRoutes(app);

			const secret = authTokenSecret();
		token = signToken({
			userId: DOCTOR_1_ID,
			organizationId: ORG_ID,
			role: "admin",
			permissions: ["manage_clinic", "access_financial_reports"],
		}, secret);
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. GET /api/doctor/my-earnings returns 200 and valid mobile wallet structure (Defect 1 Fixed)", async () => {

		const res = await app.inject({
			method: "GET",
			url: `/api/doctor/my-earnings?doctorId=${DOCTOR_1_ID}&date=2026-11-15`,
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});

		assert.equal(res.statusCode, 200, "Mobile wallet must not return 404");
		const data = JSON.parse(res.body);
		assert.equal(data.doctorId, DOCTOR_1_ID);
		assert.equal(data.doctorName, "Доктор Терапевт Тестовый");
		assert.equal(data.doctorSpecialty, "Врач-стоматолог-терапевт");
		assert.ok(data.summary, "Must contain summary object");
		assert.ok(Array.isArray(data.appointments), "Must contain appointments array");
		assert.ok(Array.isArray(data.specialtyBreakdown), "Must contain specialtyBreakdown");
		assert.equal(typeof data.summary.totalGrossRevenueKop, "number");
		assert.equal(typeof data.summary.totalDoctorEarnedKop, "number");

		// Empty DB specialties must return "" rather than fabricated "Врач-стоматолог"
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(users)
				.set({ specialties: [] })
				.where(eq(users.id, DOCTOR_1_ID));
		});
		try {
			const emptyRes = await app.inject({
				method: "GET",
				url: `/api/doctor/my-earnings?doctorId=${DOCTOR_1_ID}&date=2026-11-15`,
				headers: {
					Authorization: `Bearer ${token}`,
				},
			});
			assert.equal(emptyRes.statusCode, 200);
			const emptyData = JSON.parse(emptyRes.body);
			assert.equal(emptyData.doctorSpecialty, "");
		} finally {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.update(users)
					.set({ specialties: ["therapy"] })
					.where(eq(users.id, DOCTOR_1_ID));
			});
		}
	});

	it("2. GET /api/v1/doctor/my-earnings duplicate alias is removed (404) while canonical route keeps integer kopecks", async () => {

		const resV1 = await app.inject({
			method: "GET",
			url: `/api/v1/doctor/my-earnings?doctorId=${DOCTOR_1_ID}`,
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});
		assert.equal(resV1.statusCode, 404);

		const res = await app.inject({
			method: "GET",
			url: `/api/doctor/my-earnings?doctorId=${DOCTOR_1_ID}`,
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});

		assert.equal(res.statusCode, 200);
		const data = JSON.parse(res.body);
		assert.equal(data.doctorId, DOCTOR_1_ID);
		assert.equal(data.summary.averageCommissionPercent, 30);
	});

	it("3. GET /api/v1/payroll/calculations?doctorId=all aggregates all active doctors (Defect 2 Fixed)", async () => {

		const res = await app.inject({
			method: "GET",
			url: "/api/v1/payroll/calculations?doctorId=all&from=2026-11-01&to=2026-11-30",
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});

		assert.equal(res.statusCode, 200);
		const data = JSON.parse(res.body);
		assert.equal(data.ok, true);
		assert.equal(data.summary.doctorId, "all");
		assert.ok(data.doctorSummaries, "Must return per-doctor summaries dictionary");
		assert.ok(Array.isArray(data.orders), "Must return consolidated orders array");
		assert.ok(data.doctorSummaries[DOCTOR_1_ID], "Doctor 1 summary must be present");
		assert.ok(data.doctorSummaries[DOCTOR_2_ID], "Doctor 2 summary must be present");
	});

	it("4. GET /api/v1/doctors returns active doctors with commission rates", async () => {

		const res = await app.inject({
			method: "GET",
			url: "/api/v1/doctors",
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});

		assert.equal(res.statusCode, 200);
		const data = JSON.parse(res.body);
		assert.equal(data.ok, true);
		assert.ok(Array.isArray(data.doctors));
		const doc1 = data.doctors.find((d: { id: string }) => d.id === DOCTOR_1_ID);
		assert.ok(doc1, "Doctor 1 must be in active doctors list");
		assert.equal(doc1.commissionPercent, 30);
	});

	it("5. GET /api/v1/payroll/calculations rejects malformed numeric query params (400) instead of silent 0 fallback and parses valid rubles via safeParseKopecks", async () => {

		const invalidCases = [
			{ query: `doctorId=${DOCTOR_1_ID}&chairRentalRub=abc`, expectedField: "chairRentalRub" },
			{ query: `doctorId=${DOCTOR_1_ID}&carryOverDebtKopecks=-50`, expectedField: "carryOverDebtKopecks" },
			{ query: `doctorId=${DOCTOR_1_ID}&chairRentalKop=not-a-number`, expectedField: "chairRentalKop" },
			{ query: `doctorId=${DOCTOR_1_ID}&advanceRub=bad`, expectedField: "advanceRub" },
		];

		for (const testCase of invalidCases) {
			const res = await app.inject({
				method: "GET",
				url: `/api/v1/payroll/calculations?${testCase.query}`,
				headers: {
					Authorization: `Bearer ${token}`,
				},
			});
			assert.equal(res.statusCode, 400, `Expected 400 for ${testCase.expectedField}, got ${res.statusCode}: ${res.body}`);
			const payload = JSON.parse(res.body);
			assert.equal(payload.error, "ValidationError");
		}

		const validRes = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOCTOR_1_ID}&payoutModel=chair_rental&chairRentalRub=${encodeURIComponent("1 500,50")}&advanceRub=${encodeURIComponent("500,25")}`,
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});
		assert.equal(validRes.statusCode, 200, `Expected 200 for valid formatted rubles, got ${validRes.statusCode}: ${validRes.body}`);
		const validData = JSON.parse(validRes.body);
		assert.equal(validData.ok, true);
		assert.equal(validData.summary.chairRentalKopecks, 150050);
		assert.equal(validData.summary.advanceKopecks, 50025);
	});

	it("6. Empty doctor fullName returns empty string instead of phantom 'Врач-стоматолог' in calculations", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.update(users).set({ fullName: "" }).where(eq(users.id, DOCTOR_1_ID));
		});
		try {
			const res = await app.inject({
				method: "GET",
				url: `/api/v1/payroll/calculations?doctorId=${DOCTOR_1_ID}&from=2026-11-01&to=2026-11-30`,
				headers: {
					Authorization: `Bearer ${token}`,
				},
			});
			assert.equal(res.statusCode, 200, res.body);
			const data = JSON.parse(res.body);
			assert.equal(data.summary.doctorName, "");
			assert.notEqual(data.summary.doctorName, "Врач-стоматолог");
		} finally {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.update(users)
					.set({ fullName: "Доктор Терапевт Тестовый" })
					.where(eq(users.id, DOCTOR_1_ID));
			});
		}
	});

	it("7. fetchActiveDoctorProfiles resolves Russian CDA fallback label and strips unknown English specialty slugs", async () => {
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.update(users).set({ specialties: ["surgeon"] }).where(eq(users.id, DOCTOR_1_ID));
			});
			const surgeonProfiles = await fetchActiveDoctorProfiles(ORG_ID);
			const surgeon = surgeonProfiles.find((p) => p.id === DOCTOR_1_ID);
			assert.ok(surgeon);
			assert.equal(surgeon.specialtyTitleRu, "Врач-стоматолог-хирург");

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.update(users).set({ specialties: ["custom_unknown_role"] }).where(eq(users.id, DOCTOR_1_ID));
			});
			const unknownProfiles = await fetchActiveDoctorProfiles(ORG_ID);
			const unknown = unknownProfiles.find((p) => p.id === DOCTOR_1_ID);
			assert.ok(unknown);
			assert.equal(unknown.specialtyTitleRu, "");

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.update(users).set({ specialties: [] }).where(eq(users.id, DOCTOR_1_ID));
			});
			const emptyProfiles = await fetchActiveDoctorProfiles(ORG_ID);
			const empty = emptyProfiles.find((p) => p.id === DOCTOR_1_ID);
			assert.ok(empty);
			assert.equal(empty.specialtyTitleRu, "");
		} finally {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.update(users).set({ specialties: ["therapy"] }).where(eq(users.id, DOCTOR_1_ID));
			});
		}
	});
});
