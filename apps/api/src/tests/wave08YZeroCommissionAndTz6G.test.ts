import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { doctorTodayEarningsSummarySchema } from "@dental/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { handleConfigureClinicSetup } from "../ai/dentalTools/databaseModules/configureClinicSetupTool.js";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	clinics,
	doctorCommissions,
	organizations,
	patients,
	payments,
	treatmentItems,
	users,
	visits,
} from "../db/schema.js";
import { calculateDoctorProfitability } from "../routes/analytics/doctorProfitabilityCalculator.js";
import { registerPayrollRoutes } from "../routes/payroll.js";
import {
	fetchActiveDoctorProfiles,
	resolveDoctorCommissionContext,
} from "../routes/payrollModules/payrollTypesAndQueries.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID().slice(0, 8);
const NS = `wave08YZeroCommTz6G-${RUN_NONCE}`;
const ORG_ID = fixtureUuid(NS, 1);
const EMPTY_TZ_ORG_ID = fixtureUuid(NS, 2);
const SAMARA_TZ_ORG_ID = fixtureUuid(NS, 3);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_ZERO_ID = fixtureUuid(NS, 11);
const DOC_MISSING_ID = fixtureUuid(NS, 12);
const DOC_ZERO_PLUS_CAT_ID = fixtureUuid(NS, 13);
const PATIENT_ID = fixtureUuid(NS, 20);
const APPT_ZERO_ID = fixtureUuid(NS, 21);
const APPT_MISSING_ID = fixtureUuid(NS, 22);
const VISIT_ZERO_ID = fixtureUuid(NS, 23);
const VISIT_MISSING_ID = fixtureUuid(NS, 24);
const UNKNOWN_DOCTOR_ID = fixtureUuid(NS, 99);

const todaySummaryEnvelopeSchema = z.object({
	success: z.literal(true),
	data: doctorTodayEarningsSummarySchema,
	commissionRateConfigured: z.boolean().optional(),
});

const VISIT_TIME = new Date("2026-06-15T10:00:00.000Z");
const PERIOD_FROM = new Date("2026-06-01T00:00:00.000Z");

describe("08Y: zero commission integrity (no silent 25%) and Europe/Moscow clinic setup default (PG18)", () => {
	let app: FastifyInstance;
	let ownerToken = "";

	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID, EMPTY_TZ_ORG_ID, SAMARA_TZ_ORG_ID]);

		app = createTenantTestApp();
		await registerPayrollRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Нулевые Ставки",
				loginId: `org-zero-${RUN_NONCE}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_ID,
				name: "Филиал Тест",
				timezone: "Europe/Moscow",
			});

			const [ownerRow] = await tx
				.insert(users)
				.values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Клиники",
					role: "owner",
					email: `owner-zero-${RUN_NONCE}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				})
				.returning();
			assert.ok(ownerRow);

			await tx.insert(users).values([
				{
					id: DOC_ZERO_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Явный Ноль",
					role: "doctor",
					specialties: ["therapy"],
					email: `doc-zero-${RUN_NONCE}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				},
				{
					id: DOC_MISSING_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Без Записи",
					role: "doctor",
					specialties: ["therapy"],
					email: `doc-missing-${RUN_NONCE}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				},
				{
					id: DOC_ZERO_PLUS_CAT_ID,
					organizationId: ORG_ID,
					fullName: "Доктор База Ноль Категория",
					role: "doctor",
					specialties: ["therapy"],
					email: `doc-cat-${RUN_NONCE}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				},
			]);

			await tx.insert(doctorCommissions).values([
				{
					organizationId: ORG_ID,
					userId: DOC_ZERO_ID,
					doctorId: DOC_ZERO_ID,
					serviceCategory: null,
					commissionPercent: "0.00",
					commissionPct: "0.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					userId: DOC_ZERO_PLUS_CAT_ID,
					doctorId: DOC_ZERO_PLUS_CAT_ID,
					serviceCategory: null,
					commissionPercent: "0.00",
					commissionPct: "0.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					userId: DOC_ZERO_PLUS_CAT_ID,
					doctorId: DOC_ZERO_PLUS_CAT_ID,
					serviceCategory: "surgery",
					commissionPercent: "30.00",
					commissionPct: "30.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				},
			]);

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Проверки Ставок",
				phone: "+79005550011",
				createdAt: PERIOD_FROM,
			});

			await tx.insert(appointments).values([
				{
					id: APPT_ZERO_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOC_ZERO_ID,
					startsAt: VISIT_TIME,
					endsAt: new Date("2026-06-15T11:00:00.000Z"),
					status: "completed",
				},
				{
					id: APPT_MISSING_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOC_MISSING_ID,
					startsAt: new Date("2026-06-15T12:00:00.000Z"),
					endsAt: new Date("2026-06-15T13:00:00.000Z"),
					status: "completed",
				},
			]);

			await tx.insert(visits).values([
				{
					id: VISIT_ZERO_ID,
					organizationId: ORG_ID,
					appointmentId: APPT_ZERO_ID,
					patientId: PATIENT_ID,
					status: "signed",
					createdAt: VISIT_TIME,
				},
				{
					id: VISIT_MISSING_ID,
					organizationId: ORG_ID,
					appointmentId: APPT_MISSING_ID,
					patientId: PATIENT_ID,
					status: "signed",
					createdAt: VISIT_TIME,
				},
			]);

			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ZERO_ID,
					plannedDoctorUserId: DOC_ZERO_ID,
					title: "Осмотр терапевта",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					priceKopecks: 1_000_000n,
					discountKopecks: 0n,
					status: "completed",
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_MISSING_ID,
					plannedDoctorUserId: DOC_MISSING_ID,
					title: "Осмотр без ставки",
					quantity: "1",
					unitPriceKopecks: 500_000n,
					priceKopecks: 500_000n,
					discountKopecks: 0n,
					status: "completed",
				},
			]);

			await tx.insert(payments).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ZERO_ID,
					amountKopecks: 1_000_000n,
					method: "card",
					status: "paid",
					paidAt: VISIT_TIME,
					createdAt: VISIT_TIME,
					updatedAt: VISIT_TIME,
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_MISSING_ID,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: VISIT_TIME,
					createdAt: VISIT_TIME,
					updatedAt: VISIT_TIME,
				},
			]);

			const issued = await issueStaffSession({
				organizationId: ORG_ID,
				user: ownerRow,
				ttlSeconds: 3600,
				tx,
			});
			ownerToken = issued.staffToken;
		});

		await withTenantWriteCtx(EMPTY_TZ_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: EMPTY_TZ_ORG_ID,
				name: "Клиника Без Пояса",
				loginId: `org-notz-${RUN_NONCE}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
		});

		await withTenantWriteCtx(SAMARA_TZ_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: SAMARA_TZ_ORG_ID,
				name: "Клиника Самара",
				loginId: `org-smr-${RUN_NONCE}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
			await tx.insert(clinics).values({
				organizationId: SAMARA_TZ_ORG_ID,
				name: "Филиал Самара",
				timezone: "Europe/Samara",
			});
		});
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID, EMPTY_TZ_ORG_ID, SAMARA_TZ_ORG_ID]);
	});

	it("fetchActiveDoctorProfiles and resolveDoctorCommissionContext preserve explicit 0% and default missing rates to 0%", async () => {
		const profiles = await fetchActiveDoctorProfiles(ORG_ID);
		const docZero = profiles.find((p) => p.id === DOC_ZERO_ID);
		const docMissing = profiles.find((p) => p.id === DOC_MISSING_ID);
		const docZeroPlusCat = profiles.find((p) => p.id === DOC_ZERO_PLUS_CAT_ID);

		assert.ok(docZero);
		assert.ok(docMissing);
		assert.ok(docZeroPlusCat);
		assert.equal(docZero.commissionPercent, 0);
		assert.equal(docZero.commissionRateConfigured, true);
		assert.equal(docMissing.commissionPercent, 0);
		assert.equal(docMissing.commissionRateConfigured, false);
		assert.equal(docZeroPlusCat.commissionPercent, 0);
		assert.equal(docZeroPlusCat.commissionRateConfigured, true);
		assert.equal(docZeroPlusCat.categoryRates?.surgery, 30);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			const ctxZero = await resolveDoctorCommissionContext(tx, ORG_ID, DOC_ZERO_ID);
			assert.equal(ctxZero.basePercent, 0);
			assert.equal(ctxZero.rateConfigured, true);
			assert.equal(ctxZero.resolveServiceCommissionPercent("therapy"), 0);

			const ctxMissing = await resolveDoctorCommissionContext(tx, ORG_ID, DOC_MISSING_ID);
			assert.equal(ctxMissing.basePercent, 0);
			assert.equal(ctxMissing.rateConfigured, false);
			assert.equal(ctxMissing.resolveServiceCommissionPercent("therapy"), 0);

			const ctxCat = await resolveDoctorCommissionContext(tx, ORG_ID, DOC_ZERO_PLUS_CAT_ID);
			assert.equal(ctxCat.basePercent, 0);
			assert.equal(ctxCat.rateConfigured, true);
			assert.equal(ctxCat.resolveServiceCommissionPercent("therapy"), 0);
			assert.equal(ctxCat.resolveServiceCommissionPercent("surgery"), 30);
		});
	});

	it("calculateDoctorProfitability keeps operative payroll at 0 when rate is explicit 0.00 or absent", async () => {
		const rows = await calculateDoctorProfitability(ORG_ID, PERIOD_FROM);
		const rowZero = rows.find((r) => r.doctorId === DOC_ZERO_ID);
		const rowMissing = rows.find((r) => r.doctorId === DOC_MISSING_ID);

		assert.ok(rowZero);
		assert.ok(rowMissing);
		assert.equal(rowZero.revenueKopecks, 1_000_000);
		assert.equal(rowZero.doctorPayrollKopecks, 0);
		assert.equal(rowZero.commissionRateConfigured, true);
		assert.equal(rowZero.clinicMarginKopecks, 1_000_000);

		assert.equal(rowMissing.revenueKopecks, 500_000);
		assert.equal(rowMissing.doctorPayrollKopecks, 0);
		assert.equal(rowMissing.commissionRateConfigured, false);
		assert.equal(rowMissing.clinicMarginKopecks, null);
		assert.equal(rowMissing.clinicMarginRub, null);
		assert.equal(rowMissing.margin, null);
	});

	it("GET /api/doctor-portal/today-summary returns commissionPercent 0 and distinguishes configured 0% vs unconfigured doctor", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/doctor-portal/today-summary?doctorId=${UNKNOWN_DOCTOR_ID}`,
			headers: {
				Authorization: `Bearer ${ownerToken}`,
				"x-dente-staff-token": ownerToken,
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = todaySummaryEnvelopeSchema.parse(res.json());
		assert.equal(body.data.commissionPercent, 0);
		assert.equal(body.commissionRateConfigured, false);
		assert.equal(body.data.earnedTodayKopecks, 0);
		assert.equal(body.data.grossTodayKopecks, 0);

		const resZero = await app.inject({
			method: "GET",
			url: `/api/doctor-portal/today-summary?doctorId=${DOC_ZERO_ID}&date=2026-06-15`,
			headers: {
				Authorization: `Bearer ${ownerToken}`,
				"x-dente-staff-token": ownerToken,
			},
		});
		assert.equal(resZero.statusCode, 200, resZero.body);
		const bodyZero = todaySummaryEnvelopeSchema.parse(resZero.json());
		assert.equal(bodyZero.data.commissionPercent, 0);
		assert.equal(bodyZero.commissionRateConfigured, true);
		assert.equal(bodyZero.data.earnedTodayKopecks, 0);

		const resMissing = await app.inject({
			method: "GET",
			url: `/api/doctor-portal/today-summary?doctorId=${DOC_MISSING_ID}&date=2026-06-15`,
			headers: {
				Authorization: `Bearer ${ownerToken}`,
				"x-dente-staff-token": ownerToken,
			},
		});
		assert.equal(resMissing.statusCode, 200, resMissing.body);
		const bodyMissing = todaySummaryEnvelopeSchema.parse(resMissing.json());
		assert.equal(bodyMissing.data.commissionPercent, 0);
		assert.equal(bodyMissing.commissionRateConfigured, false);
		assert.equal(bodyMissing.data.earnedTodayKopecks, 0);
	});

	it("handleConfigureClinicSetup defaults missing or invalid timezone to Europe/Moscow and preserves existing Europe/Samara", async () => {
		const emptyRes = await withTenantWriteCtx(EMPTY_TZ_ORG_ID, (tx) =>
			handleConfigureClinicSetup(
				{
					clinicName: "Клиника Дефолт МСК",
					chairsCount: 1,
					doctors: [{ fullName: "Врач Тест", specialty: "therapist" }],
					dryRun: true,
				},
				{ organizationId: EMPTY_TZ_ORG_ID, userRole: "owner", db: tx },
			),
		);
		assert.ok("timezone" in emptyRes);
		assert.equal(emptyRes.timezone, "Europe/Moscow");

		const invalidTzRes = await withTenantWriteCtx(EMPTY_TZ_ORG_ID, (tx) =>
			handleConfigureClinicSetup(
				{
					clinicName: "Клиника Битый Пояс",
					chairsCount: 1,
					doctors: [{ fullName: "Врач Тест", specialty: "therapist" }],
					schedule: { timezone: "Mars/Olympus" },
					dryRun: true,
				},
				{ organizationId: EMPTY_TZ_ORG_ID, userRole: "owner", db: tx },
			),
		);
		assert.ok("timezone" in invalidTzRes);
		assert.equal(invalidTzRes.timezone, "Europe/Moscow");

		const existingSamaraRes = await withTenantWriteCtx(SAMARA_TZ_ORG_ID, (tx) =>
			handleConfigureClinicSetup(
				{
					clinicName: "Клиника Самара",
					chairsCount: 1,
					doctors: [{ fullName: "Врач Самара", specialty: "therapist" }],
					dryRun: true,
				},
				{ organizationId: SAMARA_TZ_ORG_ID, userRole: "owner", db: tx },
			),
		);
		assert.ok("timezone" in existingSamaraRes);
		assert.equal(existingSamaraRes.timezone, "Europe/Samara");

		const emptyClinicsAfter = await withTenantWriteCtx(EMPTY_TZ_ORG_ID, (tx) =>
			tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, EMPTY_TZ_ORG_ID)),
		);
		assert.equal(emptyClinicsAfter.length, 0);
	});
});
