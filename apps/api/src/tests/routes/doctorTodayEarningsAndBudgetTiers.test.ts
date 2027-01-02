import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { doctorTodayEarningsSummarySchema, rublesToKopecks } from "@dental/shared";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { signBodySchema } from "../../services/budget/budgetSchemas.js";
import { buildDerived3TierSummary } from "../../services/budget/budgetTiersSummary.js";
import {
	computeDoctorTodayEarningsInTx,
} from "../../routes/doctorPortal/todaySummaryQuery.js";
import {
	appointments,
	doctorCommissions,
	organizations,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

test("DoctorTodayEarningsSummary schema validates integer kopecks contract", () => {
	const parsed = doctorTodayEarningsSummarySchema.safeParse({
		earnedTodayKopecks: 1480000,
		grossTodayKopecks: 5920000,
		commissionPercent: 25,
		completedVisitsCount: 4,
		plannedEarningsKopecks: 640000,
	});
	assert.equal(parsed.success, true);

	const floatRejected = doctorTodayEarningsSummarySchema.safeParse({
		earnedTodayKopecks: 14800.5,
		grossTodayKopecks: 5920000,
		commissionPercent: 25,
		completedVisitsCount: 4,
		plannedEarningsKopecks: 0,
	});
	assert.equal(floatRejected.success, false);
});

test("registerPayrollRoutes exposes GET /api/doctor-portal/today-summary and removes /api/v1/doctor-portal/today-summary duplicate", async () => {
	const app = Fastify();
	await registerPayrollRoutes(app);

	const res = await app.inject({
		method: "GET",
		url: "/api/doctor-portal/today-summary",
	});
	assert.notEqual(res.statusCode, 404, "doctor-portal today-summary route must be registered");

	const resV1 = await app.inject({
		method: "GET",
		url: "/api/v1/doctor-portal/today-summary",
	});
	assert.equal(resV1.statusCode, 404, "deprecated v1 doctor-portal today-summary duplicate must be removed");
	await app.close();
});

test("buildDerived3TierSummary computes 3 tiers in integer kopecks with 12m installment and capped 13% NDFL", () => {
	const baseKop = rublesToKopecks(100000);
	const { tiersSummary, defaultSelectedTierId } = buildDerived3TierSummary(baseKop, 0, "optimum");

	assert.equal(defaultSelectedTierId, "optimum");
	assert.equal(tiersSummary.length, 3);

	const economy = tiersSummary.find((t) => t.tierId === "economy");
	const optimum = tiersSummary.find((t) => t.tierId === "optimum");
	const premium = tiersSummary.find((t) => t.tierId === "premium");

	assert.ok(economy && optimum && premium);
	assert.equal(economy.netTotalKopecks, 7500000);
	assert.equal(optimum.netTotalKopecks, 10000000);
	assert.equal(premium.netTotalKopecks, 13500000);
	assert.equal(optimum.monthly12mKopecks, Math.floor(10000000 / 12) + (10000000 % 12 > 0 ? 1 : 0));
	assert.equal(optimum.taxDeduction13Kopecks, rublesToKopecks(13000));
});

test("buildDerived3TierSummary preserves real PG18 sibling plan prices when present", () => {
	const baseKop = rublesToKopecks(90000);
	const { tiersSummary } = buildDerived3TierSummary(
		baseKop,
		0,
		"optimum",
		{ economy: "plan-eco", optimum: "plan-opt", premium: "plan-prem" },
		{
			economy: { netKopecks: 5500000, discountKopecks: 0 },
			optimum: { netKopecks: 9000000, discountKopecks: 500000 },
			premium: { netKopecks: 18500000, discountKopecks: 0 },
		},
	);

	const eco = tiersSummary.find((t) => t.tierId === "economy");
	const prem = tiersSummary.find((t) => t.tierId === "premium");
	assert.equal(eco?.planId, "plan-eco");
	assert.equal(eco?.netTotalKopecks, 5500000);
	assert.equal(prem?.planId, "plan-prem");
	assert.equal(prem?.netTotalKopecks, 18500000);
	assert.equal(prem?.taxDeduction13Kopecks, rublesToKopecks(19500));
});

test("signBodySchema accepts selectedTierId cleanly under strict Zod parsing", () => {
	const valid = signBodySchema.safeParse({
		signaturePng: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ",
		signerName: "Иван Петров",
		selectedTierId: "premium",
	});
	assert.equal(valid.success, true);

	const invalidTier = signBodySchema.safeParse({
		signaturePng: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ",
		selectedTierId: "ultra_vip",
	});
	assert.equal(invalidTier.success, false);
});

test("computeDoctorTodayEarningsInTx computes completed earnings, delta, and planned plan earnings in PG18", async () => {
	const orgId = fixtureUuid("docTodayEarn", 1);
	const doctorId = fixtureUuid("docTodayEarn", 2);
	const emptyDoctorId = fixtureUuid("docTodayEarn", 3);
	const patientId = fixtureUuid("docTodayEarn", 4);
	const serviceId = fixtureUuid("docTodayEarn", 5);
	const planId = fixtureUuid("docTodayEarn", 6);
	const apptDoneId = fixtureUuid("docTodayEarn", 7);
	const apptPlannedId = fixtureUuid("docTodayEarn", 8);
	const visitId = fixtureUuid("docTodayEarn", 9);
	const dateIso = "2026-12-02";

	await purgeFixtureOrganizations([orgId]);
	try {
		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "Клиника Заработок Сегодня",
			});
			await tx.insert(users).values([
				{
					id: doctorId,
					organizationId: orgId,
					fullName: "Врач Доход Тест",
					email: `doc_${Date.now()}@dente.ru`,
					role: "doctor",
					passwordHash: "hash",
				},
				{
					id: emptyDoctorId,
					organizationId: orgId,
					fullName: "Врач Без Приемов",
					email: `doc_empty_${Date.now()}@dente.ru`,
					role: "doctor",
					passwordHash: "hash",
				},
			]);
			await tx.insert(patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: "Пациент Доход Тест",
				phone: "+79001112200",
			});
			await tx.insert(doctorCommissions).values({
				organizationId: orgId,
				userId: doctorId,
				doctorId,
				commissionPercent: "30",
				commissionPct: "30",
				isActive: true,
				effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
			});
			await tx.insert(serviceCatalogItems).values({
				id: serviceId,
				organizationId: orgId,
				code: "A16.07.002",
				title: "Лечение кариеса",
				basePriceKopecks: 1_000_000n,
				priceKopecks: 1_000_000n,
				category: "therapy",
			});
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: orgId,
				patientId,
				doctorId,
				name: "План на сегодня",
				status: "Approved",
				totalPrice: "50000.00",
				totalPriceKopecks: 5_000_000n,
			});
			await tx.insert(appointments).values([
				{
					id: apptDoneId,
					organizationId: orgId,
					patientId,
					doctorUserId: doctorId,
					status: "completed",
					startsAt: new Date(`${dateIso}T09:00:00.000Z`),
					endsAt: new Date(`${dateIso}T10:00:00.000Z`),
				},
				{
					id: apptPlannedId,
					organizationId: orgId,
					patientId,
					doctorUserId: doctorId,
					status: "planned",
					treatmentPlanId: planId,
					startsAt: new Date(`${dateIso}T14:00:00.000Z`),
					endsAt: new Date(`${dateIso}T15:00:00.000Z`),
				},
			]);
			await tx.insert(visits).values({
				id: visitId,
				organizationId: orgId,
				patientId,
				appointmentId: apptDoneId,
				status: "signed",
			});
			await tx.insert(treatmentItems).values({
				organizationId: orgId,
				patientId,
				visitId,
				serviceId,
				title: "Лечение кариеса",
				quantity: "1",
				unitPriceKopecks: 1_000_000n,
				priceKopecks: 1_000_000n,
				discountKopecks: 0n,
				status: "completed",
			});
			await tx.insert(payments).values({
				organizationId: orgId,
				patientId,
				visitId,
				status: "paid",
				method: "card",
				amountKopecks: 1_000_000n,
				paidAt: new Date(`${dateIso}T10:00:00.000Z`),
			});
		});

		const result = await withFixtureTenant(orgId, async (tx) =>
			computeDoctorTodayEarningsInTx({
				tx,
				organizationId: orgId,
				doctorId,
				dateIso,
				visitIdForDelta: visitId,
			}),
		);

		assert.equal(result.summary.grossTodayKopecks, 1_000_000);
		assert.equal(result.summary.earnedTodayKopecks, 300_000);
		assert.equal(result.summary.commissionPercent, 30);
		assert.equal(result.summary.completedVisitsCount, 1);
		assert.equal(result.summary.plannedEarningsKopecks, 1_500_000);
		assert.equal(result.visitEarningsDeltaKopecks, 300_000);
		assert.equal(doctorTodayEarningsSummarySchema.safeParse(result.summary).success, true);

		const emptyResult = await withFixtureTenant(orgId, async (tx) =>
			computeDoctorTodayEarningsInTx({
				tx,
				organizationId: orgId,
				doctorId: emptyDoctorId,
				dateIso,
			}),
		);
		assert.equal(emptyResult.summary.grossTodayKopecks, 0);
		assert.equal(emptyResult.summary.earnedTodayKopecks, 0);
		assert.equal(emptyResult.summary.completedVisitsCount, 0);
		assert.equal(emptyResult.summary.plannedEarningsKopecks, 0);
		assert.equal(emptyResult.visitEarningsDeltaKopecks, 0);
	} finally {
		await purgeFixtureOrganizations([orgId]);
	}
});
