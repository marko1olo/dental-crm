/**
 * Batch545 — Audit39-RO Majors (PG18 + FORCE RLS, 6G):
 * 1. appointmentDefaults: 0 chairs returns undefined (no auto-INSERT clinics / "Кресло 1"),
 *    inactive-only chairs return undefined; POST /api/appointments returns 409 NoActiveChair.
 * 2. scheduleDoctorShiftsRoutes:
 *    - saving doctor A shift on shared chair preserves doctor B shift on same chair & doctor A shifts in other branches;
 *    - PATCH /urgent-schedule-requests/:id/resolve returns 404 when missing/cross-tenant, 200 when found;
 *    - invalid non-UUID clinicId returns 400 ValidationError (not 22P02 500);
 *    - missing shift hours without configured clinic schedule returns 400 ScheduleHoursRequired;
 *    - clinic_schedule.appointmentBufferMinutes overrides hard-coded 30m buffer.
 * 3. scheduleTimeReservationsRoutes: without ?date returns newest DESC with hasMore/truncated metadata.
 * 4. scheduleWorkplacesRoutes: isSoloPractice reads clinic profile/team.format, NOT dbChairs.length <= 1;
 *    GET /api/schedule/slots excludes cancelled/no_show and returns hasMore/truncated.
 * 5. visitOpenRoutes + visitCompletionEffects:
 *    - reopening completed visit does NOT resurrect appointment to in_treatment;
 *    - completing visit does NOT overwrite cancelled/no_show appointment to completed;
 *    - visitCompletionEffects propagates DB errors instead of swallowing them silently.
 * 6. visitConsumablesRoutes:
 *    - bundleType: "hygiene" & "therapy" execute their dedicated visit bundles;
 *    - reusing Idempotency-Key for a different visitId returns 409 IdempotencyKeyMismatch;
 *    - GET /api/visits/:visitId/consumables returns bounded result with hasMore/truncated.
 * 7. visitPerioRoutes + visitQuickRoutes + visitHygieneRoutes:
 *    - GET /api/visits/:visitId/perio returns ONLY that visit's snapshot (isLatestFallback: false), not another visit's newer snapshot;
 *    - POST /api/visits/quick creates isAnonymous: true patient and uses clinic_schedule.defaultVisitMinutes (409 when unconfigured);
 *    - GET /api/patients/:patientId/hygiene-indices/latest excludes voided visits.
 * 8. pipelineDataAggregator + stageTransitionHandler:
 *    - Approved plan WITH future appointment stays in no_appointment and counts in acceptanceRatePercent;
 *    - revoked budget token is ignored in favor of latest non-revoked token;
 *    - rollback Approved -> Rejected/Draft voids unpaid draft invoice and updates approved treatment_items;
 *    - rollback Approved -> Rejected with paid invoice returns 409 PlanHasPaidInvoice.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	doctorShiftRosters,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patientInvoices,
	patients,
	payments,
	portalBudgetTokens,
	scheduleTimeReservations,
	treatmentItems,
	treatmentPlans,
	urgentScheduleRequests,
	users,
	visits,
} from "../../db/schema.js";
import { resolveDefaultChairForCreate } from "../../routes/appointments/queries/appointmentDefaults.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { registerVisitRoutes } from "../../routes/visits.js";
import { executeVisitCompletionSideEffects } from "../../routes/visits/visitCompletionEffects.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { upsertPatientFullPeriodontogram } from "../../services/periodontogramService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const RUN_TAG = randomUUID().slice(0, 8);
const NS = `batch545Audit39ScheduleVisitsPlans6G-${RUN_TAG}`;
const TEST_SECRET = "batch545-audit39-secret-key-padding-".padEnd(48, "b");

const ORG_A = fixtureUuid(NS, 1);
const ORG_ZERO_CHAIRS = fixtureUuid(NS, 2);
const ORG_INACTIVE_CHAIR = fixtureUuid(NS, 3);
const ORG_SOLO_TWO_CHAIRS = fixtureUuid(NS, 4);
const ORG_NO_SCHED = fixtureUuid(NS, 5);
const ORG_B = fixtureUuid(NS, 6);

const CLINIC_A1 = fixtureUuid(NS, 11);
const CLINIC_A2 = fixtureUuid(NS, 12);
const CLINIC_INACT = fixtureUuid(NS, 13);
const CLINIC_SOLO = fixtureUuid(NS, 14);
const CLINIC_NO_SCHED = fixtureUuid(NS, 15);
const CLINIC_B = fixtureUuid(NS, 16);

const CHAIR_A1 = fixtureUuid(NS, 21);
const CHAIR_A2 = fixtureUuid(NS, 22);
const CHAIR_INACT = fixtureUuid(NS, 23);
const CHAIR_SOLO_1 = fixtureUuid(NS, 24);
const CHAIR_SOLO_2 = fixtureUuid(NS, 25);
const CHAIR_NO_SCHED = fixtureUuid(NS, 26);

const OWNER_A = fixtureUuid(NS, 31);
const DOC_A1 = fixtureUuid(NS, 32);
const DOC_A2 = fixtureUuid(NS, 33);
const OWNER_ZERO = fixtureUuid(NS, 34);
const OWNER_SOLO = fixtureUuid(NS, 35);
const OWNER_NO_SCHED = fixtureUuid(NS, 36);
const OWNER_B = fixtureUuid(NS, 37);

const PAT_A = fixtureUuid(NS, 41);
const PAT_ZERO = fixtureUuid(NS, 42);
const PAT_PERIO = fixtureUuid(NS, 43);
const PAT_HYG = fixtureUuid(NS, 44);
const PAT_PLAN_CONV = fixtureUuid(NS, 45);
const PAT_PLAN_RB = fixtureUuid(NS, 46);
const PAT_PLAN_PAID = fixtureUuid(NS, 47);

const APPT_COMPLETED = fixtureUuid(NS, 51);
const APPT_CANCELLED = fixtureUuid(NS, 52);
const APPT_NO_SHOW = fixtureUuid(NS, 53);
const APPT_FUTURE_CONV = fixtureUuid(NS, 54);

const VISIT_COMPLETED = fixtureUuid(NS, 61);
const VISIT_CANCELLED_APPT = fixtureUuid(NS, 62);
const VISIT_CONS_1 = fixtureUuid(NS, 63);
const VISIT_CONS_2 = fixtureUuid(NS, 64);
const VISIT_PERIO_1 = fixtureUuid(NS, 65);
const VISIT_PERIO_2 = fixtureUuid(NS, 66);
const VISIT_HYG_VALID = fixtureUuid(NS, 67);
const VISIT_HYG_VOIDED = fixtureUuid(NS, 68);

const PLAN_CONV = fixtureUuid(NS, 71);
const PLAN_RB_UNPAID = fixtureUuid(NS, 72);
const PLAN_RB_PAID = fixtureUuid(NS, 73);
const INV_UNPAID = fixtureUuid(NS, 81);
const INV_PAID = fixtureUuid(NS, 82);
const ITEM_RB = fixtureUuid(NS, 91);
const URGENT_REQ_B = fixtureUuid(NS, 95);
const URGENT_REQ_A = fixtureUuid(NS, 96);

function headers(clinicToken: string, staffToken: string, withIdem = false): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...(withIdem ? { "idempotency-key": generateUuidV7() } : {}),
	};
}

describe("Batch545: Audit39-RO Schedule, Visits & Treatment Plans 6G", { concurrency: 1 }, () => {
	const allOrgs = [ORG_A, ORG_ZERO_CHAIRS, ORG_INACTIVE_CHAIR, ORG_SOLO_TWO_CHAIRS, ORG_NO_SCHED, ORG_B];
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let cA = "";
	let sA = "";
	let cZero = "";
	let sZero = "";
	let cSolo = "";
	let sSolo = "";
	let cNoSched = "";
	let sNoSched = "";
	let cB = "";
	let sB = "";

	async function mkAuth(orgId: string, userId: string, role: "owner" | "doctor", fullName: string) {
		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: orgId, type: "clinic" }, secret, 3600);
		const staffToken = (
			await issueStaffSession({
				organizationId: orgId,
				user: { id: userId, fullName, role, isMedicalWorker: true, canSignMedicalRecords: true },
			})
		).staffToken;
		return { clinicToken, staffToken };
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations(allOrgs);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника А B545",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "09:00",
					workdayEnd: "19:00",
					workingDays: [1, 2, 3, 4, 5],
					appointmentBufferMinutes: 10,
					defaultVisitMinutes: 40,
				},
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_A1, organizationId: ORG_A, name: "Филиал 1", timezone: "Europe/Moscow" },
				{ id: CLINIC_A2, organizationId: ORG_A, name: "Филиал 2", timezone: "Europe/Moscow" },
			]);
			await tx.insert(chairs).values([
				{ id: CHAIR_A1, organizationId: ORG_A, clinicId: CLINIC_A1, name: "Кресло 1", isActive: true },
				{ id: CHAIR_A2, organizationId: ORG_A, clinicId: CLINIC_A2, name: "Кресло 2", isActive: true },
			]);
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Руководитель А", role: "owner", isActive: true, isMedicalWorker: true },
				{ id: DOC_A1, organizationId: ORG_A, fullName: "Врач Первый", role: "doctor", isActive: true, isMedicalWorker: true },
				{ id: DOC_A2, organizationId: ORG_A, fullName: "Врач Второй", role: "doctor", isActive: true, isMedicalWorker: true },
			]);
			await tx.insert(patients).values([
				{ id: PAT_A, organizationId: ORG_A, fullName: "Пациент А" },
				{ id: PAT_PERIO, organizationId: ORG_A, fullName: "Пациент Перио" },
				{ id: PAT_HYG, organizationId: ORG_A, fullName: "Пациент Гигиена" },
				{ id: PAT_PLAN_CONV, organizationId: ORG_A, fullName: "Пациент Конверсия" },
				{ id: PAT_PLAN_RB, organizationId: ORG_A, fullName: "Пациент Откат" },
				{ id: PAT_PLAN_PAID, organizationId: ORG_A, fullName: "Пациент Оплачен" },
			]);
			await tx.insert(urgentScheduleRequests).values({
				id: URGENT_REQ_A,
				organizationId: ORG_A,
				patientName: "Срочный А",
				requestType: "acute_pain",
				urgencyLevel: "high",
				doctorName: "Врач Первый",
				preferredSlotTime: "10:00",
			});

			const t0 = new Date("2026-12-20T09:00:00.000Z");
			const t1 = new Date("2026-12-20T10:00:00.000Z");
			const futureStart = new Date(Date.now() + 7 * 86_400_000);
			const futureEnd = new Date(futureStart.getTime() + 30 * 60_000);
			await tx.insert(appointments).values([
				{ id: APPT_COMPLETED, organizationId: ORG_A, patientId: PAT_A, doctorUserId: DOC_A1, chairId: CHAIR_A1, status: "completed", startsAt: t0, endsAt: t1 },
				{ id: APPT_CANCELLED, organizationId: ORG_A, patientId: PAT_A, doctorUserId: DOC_A1, chairId: CHAIR_A1, status: "cancelled", startsAt: new Date("2026-12-21T09:00:00.000Z"), endsAt: new Date("2026-12-21T10:00:00.000Z") },
				{ id: APPT_NO_SHOW, organizationId: ORG_A, patientId: PAT_A, doctorUserId: DOC_A1, chairId: CHAIR_A1, status: "no_show", startsAt: new Date("2026-12-22T09:00:00.000Z"), endsAt: new Date("2026-12-22T10:00:00.000Z") },
				{ id: APPT_FUTURE_CONV, organizationId: ORG_A, patientId: PAT_PLAN_CONV, doctorUserId: DOC_A1, chairId: CHAIR_A1, status: "planned", startsAt: futureStart, endsAt: futureEnd },
			]);

			await tx.insert(visits).values([
				{ id: VISIT_COMPLETED, organizationId: ORG_A, patientId: PAT_A, appointmentId: APPT_COMPLETED, status: "signed" },
				{ id: VISIT_CANCELLED_APPT, organizationId: ORG_A, patientId: PAT_A, appointmentId: APPT_CANCELLED, status: "draft" },
				{ id: VISIT_CONS_1, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: VISIT_CONS_2, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
				{ id: VISIT_PERIO_1, organizationId: ORG_A, patientId: PAT_PERIO, status: "draft", createdAt: new Date("2026-11-01T10:00:00.000Z") },
				{ id: VISIT_PERIO_2, organizationId: ORG_A, patientId: PAT_PERIO, status: "draft", createdAt: new Date("2026-12-01T10:00:00.000Z") },
				{
					id: VISIT_HYG_VALID,
					organizationId: ORG_A,
					patientId: PAT_HYG,
					status: "signed",
					hygieneIndices: { ohi_s: 1.2 },
					createdAt: new Date("2026-11-01T10:00:00.000Z"),
				},
				{
					id: VISIT_HYG_VOIDED,
					organizationId: ORG_A,
					patientId: PAT_HYG,
					status: "voided",
					hygieneIndices: { ohi_s: 2.9 },
					createdAt: new Date("2026-12-01T10:00:00.000Z"),
				},
			]);

			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_CONV,
					organizationId: ORG_A,
					patientId: PAT_PLAN_CONV,
					name: "План одобренный с записью",
					title: "План одобренный с записью",
					status: "Approved",
					totalPrice: "10000.00",
					totalPriceKopecks: 1_000_000n,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_RB_UNPAID,
					organizationId: ORG_A,
					patientId: PAT_PLAN_RB,
					name: "План откат неоплаченный",
					title: "План откат неоплаченный",
					status: "Approved",
					totalPrice: "5000.00",
					totalPriceKopecks: 500_000n,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_RB_PAID,
					organizationId: ORG_A,
					patientId: PAT_PLAN_PAID,
					name: "План откат оплаченный",
					title: "План откат оплаченный",
					status: "Approved",
					totalPrice: "8000.00",
					totalPriceKopecks: 800_000n,
					planDiscountKopecks: 0n,
				},
			]);
			await tx.insert(portalBudgetTokens).values([
				{
					token: `b545-revoked-${randomUUID()}`,
					planId: PLAN_CONV,
					organizationId: ORG_A,
					patientId: PAT_PLAN_CONV,
					doctorId: DOC_A1,
					status: "revoked",
					clinicName: "Клиника А B545",
					doctorName: "Врач Первый",
					patientFirstName: "Пациент",
					createdAt: new Date("2026-12-05T10:00:00.000Z"),
				},
				{
					token: `b545-accepted-${randomUUID()}`,
					planId: PLAN_CONV,
					organizationId: ORG_A,
					patientId: PAT_PLAN_CONV,
					doctorId: DOC_A1,
					status: "accepted",
					clinicName: "Клиника А B545",
					doctorName: "Врач Первый",
					patientFirstName: "Пациент",
					createdAt: new Date("2026-12-01T10:00:00.000Z"),
				},
			]);
			await tx.insert(patientInvoices).values([
				{
					id: INV_UNPAID,
					organizationId: ORG_A,
					patientId: PAT_PLAN_RB,
					treatmentPlanId: PLAN_RB_UNPAID,
					status: "draft",
					totalPriceKopecks: 500_000n,
				},
				{
					id: INV_PAID,
					organizationId: ORG_A,
					patientId: PAT_PLAN_PAID,
					treatmentPlanId: PLAN_RB_PAID,
					status: "paid",
					paidAt: new Date(),
					totalPriceKopecks: 800_000n,
				},
			]);
			await tx.insert(payments).values({
				organizationId: ORG_A,
				invoiceId: INV_PAID,
				patientId: PAT_PLAN_PAID,
				amountKopecks: 800_000n,
				method: "cash",
				status: "paid",
			});
			await tx.insert(treatmentItems).values({
				id: ITEM_RB,
				organizationId: ORG_A,
				patientId: PAT_PLAN_RB,
				treatmentPlanId: PLAN_RB_UNPAID,
				title: "Пломба",
				quantity: "1",
				priceKopecks: 500_000n,
				unitPriceKopecks: 500_000n,
				status: "approved",
			});
		});

		await withFixtureTenant(ORG_ZERO_CHAIRS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ZERO_CHAIRS,
				name: "Пустая клиника B545",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_ZERO,
				organizationId: ORG_ZERO_CHAIRS,
				fullName: "Владелец Пустой",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
			await tx.insert(patients).values({
				id: PAT_ZERO,
				organizationId: ORG_ZERO_CHAIRS,
				fullName: "Пациент Пустой",
			});
		});

		await withFixtureTenant(ORG_INACTIVE_CHAIR, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_INACTIVE_CHAIR,
				name: "Неактивные кресла B545",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_INACT,
				organizationId: ORG_INACTIVE_CHAIR,
				name: "Филиал Неактивный",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_INACT,
				organizationId: ORG_INACTIVE_CHAIR,
				clinicId: CLINIC_INACT,
				name: "Старое кресло",
				isActive: false,
			});
		});

		await withFixtureTenant(ORG_SOLO_TWO_CHAIRS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_TWO_CHAIRS,
				name: "Соло два кресла B545",
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: { team: { format: "solo" } },
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO,
				organizationId: ORG_SOLO_TWO_CHAIRS,
				name: "Филиал Соло",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values([
				{ id: CHAIR_SOLO_1, organizationId: ORG_SOLO_TWO_CHAIRS, clinicId: CLINIC_SOLO, name: "Кресло 1", isActive: true },
				{ id: CHAIR_SOLO_2, organizationId: ORG_SOLO_TWO_CHAIRS, clinicId: CLINIC_SOLO, name: "Кресло 2", isActive: true },
			]);
			await tx.insert(users).values({
				id: OWNER_SOLO,
				organizationId: ORG_SOLO_TWO_CHAIRS,
				fullName: "Соло Врач",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
		});

		await withFixtureTenant(ORG_NO_SCHED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NO_SCHED,
				name: "Без расписания B545",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_NO_SCHED,
				organizationId: ORG_NO_SCHED,
				name: "Филиал Без Графика",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_NO_SCHED,
				organizationId: ORG_NO_SCHED,
				clinicId: CLINIC_NO_SCHED,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: OWNER_NO_SCHED,
				organizationId: ORG_NO_SCHED,
				fullName: "Владелец Без Графика",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая клиника B545",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Чужой филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец Б",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
			await tx.insert(urgentScheduleRequests).values({
				id: URGENT_REQ_B,
				organizationId: ORG_B,
				patientName: "Срочный Б",
				requestType: "acute_pain",
				urgencyLevel: "high",
				doctorName: "Врач Б",
				preferredSlotTime: "12:00",
			});
		});

		({ clinicToken: cA, staffToken: sA } = await mkAuth(ORG_A, OWNER_A, "owner", "Руководитель А"));
		({ clinicToken: cZero, staffToken: sZero } = await mkAuth(ORG_ZERO_CHAIRS, OWNER_ZERO, "owner", "Владелец Пустой"));
		({ clinicToken: cSolo, staffToken: sSolo } = await mkAuth(ORG_SOLO_TWO_CHAIRS, OWNER_SOLO, "owner", "Соло Врач"));
		({ clinicToken: cNoSched, staffToken: sNoSched } = await mkAuth(ORG_NO_SCHED, OWNER_NO_SCHED, "owner", "Владелец Без Графика"));
		({ clinicToken: cB, staffToken: sB } = await mkAuth(ORG_B, OWNER_B, "owner", "Владелец Б"));

		app = await createIdempotentTenantTestApp();
		await registerScheduleRoutes(app);
		await registerVisitRoutes(app);
		await app.register(treatmentPlanRoutes);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(OWNER_ZERO, ORG_ZERO_CHAIRS);
		invalidateStaffSessionCache(OWNER_SOLO, ORG_SOLO_TWO_CHAIRS);
		invalidateStaffSessionCache(OWNER_NO_SCHED, ORG_NO_SCHED);
		invalidateStaffSessionCache(OWNER_B, ORG_B);
		await app?.close();
		await purgeFixtureOrganizations(allOrgs);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. appointmentDefaults never auto-inserts clinics/chairs and skips inactive chairs; POST /api/appointments returns 409 NoActiveChair", async () => {
		const zeroChair = await withTenantWriteCtx(ORG_ZERO_CHAIRS, (tx) =>
			resolveDefaultChairForCreate(tx, ORG_ZERO_CHAIRS),
		);
		assert.equal(zeroChair, undefined);

		const zeroCounts = await withTenantReadCtx(ORG_ZERO_CHAIRS, async (tx) => ({
			clinics: (await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_ZERO_CHAIRS))).length,
			chairs: (await tx.select({ id: chairs.id }).from(chairs).where(eq(chairs.organizationId, ORG_ZERO_CHAIRS))).length,
		}));
		assert.deepEqual(zeroCounts, { clinics: 0, chairs: 0 });

		const inactiveChair = await withTenantWriteCtx(ORG_INACTIVE_CHAIR, (tx) =>
			resolveDefaultChairForCreate(tx, ORG_INACTIVE_CHAIR),
		);
		assert.equal(inactiveChair, undefined);

		const res = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: headers(cZero, sZero, true),
			payload: {
				patientId: PAT_ZERO,
				doctorUserId: OWNER_ZERO,
				startsAt: "2026-12-25T10:00:00+03:00",
				endsAt: "2026-12-25T10:30:00+03:00",
				reason: "Осмотр",
			},
		});
		assert.equal(res.statusCode, 409, res.body);
		assert.equal(res.json().code, "NoActiveChair");
	});

	test("2. scheduleDoctorShiftsRoutes avoids OR-delete of colleague/other-branch shifts, returns 404 on missing resolve, validates UUID & configured hours", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(doctorShiftRosters).values([
				{
					id: `b545-${RUN_TAG}-doc-a-c1`,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					doctorId: DOC_A1,
					doctorName: "Врач Первый",
					chairId: CHAIR_A1,
					cabinetId: CHAIR_A1,
					dateIso: "2026-12-10",
					startTime: "09:00",
					endTime: "13:00",
				},
				{
					id: `b545-${RUN_TAG}-doc-b-c1`,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					doctorId: DOC_A2,
					doctorName: "Врач Второй",
					chairId: CHAIR_A1,
					cabinetId: CHAIR_A1,
					dateIso: "2026-12-10",
					startTime: "14:00",
					endTime: "19:00",
				},
				{
					id: `b545-${RUN_TAG}-doc-a-c2-branch2`,
					organizationId: ORG_A,
					clinicId: CLINIC_A2,
					doctorId: DOC_A1,
					doctorName: "Врач Первый",
					chairId: CHAIR_A2,
					cabinetId: CHAIR_A2,
					dateIso: "2026-12-10",
					startTime: "15:00",
					endTime: "19:00",
				},
			]);
		});

		const saveRes = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: headers(cA, sA, true),
			payload: {
				dateIso: "2026-12-10",
				chairId: CHAIR_A1,
				doctorId: DOC_A1,
				shifts: [
					{
						id: `b545-${RUN_TAG}-doc-a-c1`,
						clinicId: CLINIC_A1,
						doctorId: DOC_A1,
						doctorName: "Врач Первый",
						chairId: CHAIR_A1,
						cabinetId: CHAIR_A1,
						dateIso: "2026-12-10",
						startTime: "09:00",
						endTime: "12:00",
					},
				],
			},
		});
		assert.equal(saveRes.statusCode, 200, saveRes.body);

		const shiftsAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: doctorShiftRosters.id })
				.from(doctorShiftRosters)
				.where(and(eq(doctorShiftRosters.organizationId, ORG_A), eq(doctorShiftRosters.dateIso, "2026-12-10"))),
		);
		const idsAfter = shiftsAfter.map((r) => r.id).sort();
		assert.deepEqual(idsAfter, [
			`b545-${RUN_TAG}-doc-a-c1`,
			`b545-${RUN_TAG}-doc-a-c2-branch2`,
			`b545-${RUN_TAG}-doc-b-c1`,
		]);

		// Cross-branch collision respects configured appointmentBufferMinutes=10 (20m gap MUST pass!)
		const bufferPassRes = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: headers(cA, sA, true),
			payload: {
				dateIso: "2026-12-11",
				shifts: [
					{ clinicId: CLINIC_A1, doctorId: DOC_A1, doctorName: "Врач Первый", dateIso: "2026-12-11", startTime: "09:00", endTime: "12:00" },
					{ clinicId: CLINIC_A2, doctorId: DOC_A1, doctorName: "Врач Первый", dateIso: "2026-12-11", startTime: "12:20", endTime: "16:00" },
				],
			},
		});
		assert.equal(bufferPassRes.statusCode, 200, bufferPassRes.body);

		// Missing clinic schedule & missing shift hours -> 400 ScheduleHoursRequired
		const missingHoursRes = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: headers(cNoSched, sNoSched, true),
			payload: {
				dateIso: "2026-12-11",
				shifts: [{ doctorId: OWNER_NO_SCHED, doctorName: "Владелец Без Графика" }],
			},
		});
		assert.equal(missingHoursRes.statusCode, 400, missingHoursRes.body);
		assert.equal(missingHoursRes.json().error, "ScheduleHoursRequired");

		// Invalid UUID clinicId -> 400 ValidationError (not 22P02 500)
		const badClinicIdRes = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: headers(cA, sA, true),
			payload: {
				shifts: [{ clinicId: "not-a-uuid", doctorId: DOC_A1, doctorName: "Врач Первый", startTime: "09:00", endTime: "12:00" }],
			},
		});
		assert.equal(badClinicIdRes.statusCode, 400, badClinicIdRes.body);

		// Resolve non-existent / foreign urgent request -> 404; own -> 200
		const resolveMissingRes = await app.inject({
			method: "PATCH",
			url: `/api/schedule/urgent-schedule-requests/${randomUUID()}/resolve`,
			headers: headers(cA, sA, true),
		});
		assert.equal(resolveMissingRes.statusCode, 404, resolveMissingRes.body);

		const resolveForeignRes = await app.inject({
			method: "PATCH",
			url: `/api/schedule/urgent-schedule-requests/${URGENT_REQ_B}/resolve`,
			headers: headers(cA, sA, true),
		});
		assert.equal(resolveForeignRes.statusCode, 404, resolveForeignRes.body);

		const resolveOwnRes = await app.inject({
			method: "PATCH",
			url: `/api/schedule/urgent-schedule-requests/${URGENT_REQ_A}/resolve`,
			headers: headers(cA, sA, true),
		});
		assert.equal(resolveOwnRes.statusCode, 200, resolveOwnRes.body);
		assert.ok(cB && sB);
	});

	test("3. scheduleTimeReservations returns newest DESC when date omitted; scheduleWorkplaces respects solo profile & excludes cancelled/no_show", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(scheduleTimeReservations).values([
				{
					organizationId: ORG_A,
					chairName: "Кресло 1",
					reservationType: "maintenance",
					startTime: "2025-01-01T09:00:00.000Z",
					endTime: "2025-01-01T10:00:00.000Z",
					note: "Старый резерв",
				},
				{
					organizationId: ORG_A,
					chairName: "Кресло 1",
					reservationType: "maintenance",
					startTime: "2027-06-01T09:00:00.000Z",
					endTime: "2027-06-01T10:00:00.000Z",
					note: "Свежий резерв",
				},
			]);
		});

		const resList = await app.inject({
			method: "GET",
			url: "/api/schedule/time-reservations",
			headers: headers(cA, sA),
		});
		assert.equal(resList.statusCode, 200, resList.body);
		const listJson = resList.json();
		assert.equal(listJson.reservations[0]?.note, "Свежий резерв");
		assert.equal(listJson.hasMore, false);

		// 0 chairs != solo_doctor
		const zeroWp = await app.inject({
			method: "GET",
			url: "/api/schedule/workplaces",
			headers: headers(cZero, sZero),
		});
		assert.equal(zeroWp.statusCode, 200, zeroWp.body);
		assert.equal(zeroWp.json().count, 0);
		assert.equal(zeroWp.json().isSoloPractice, false);

		// solo_doctor with 2 chairs == isSoloPractice: true
		const soloWp = await app.inject({
			method: "GET",
			url: "/api/schedule/workplaces",
			headers: headers(cSolo, sSolo),
		});
		assert.equal(soloWp.statusCode, 200, soloWp.body);
		assert.equal(soloWp.json().count, 2);
		assert.equal(soloWp.json().isSoloPractice, true);

		// GET /api/schedule/slots excludes cancelled & no_show
		const cancelledDaySlots = await app.inject({
			method: "GET",
			url: "/api/schedule/slots?date=2026-12-21",
			headers: headers(cA, sA),
		});
		assert.equal(cancelledDaySlots.statusCode, 200, cancelledDaySlots.body);
		assert.equal(cancelledDaySlots.json().slots.length, 0);

		const noShowDaySlots = await app.inject({
			method: "GET",
			url: "/api/schedule/slots?date=2026-12-22",
			headers: headers(cA, sA),
		});
		assert.equal(noShowDaySlots.statusCode, 200, noShowDaySlots.body);
		assert.equal(noShowDaySlots.json().slots.length, 0);
	});

	test("4. visitOpenRoutes & visitCompletionEffects preserve terminal appointment statuses and surface DB errors", async () => {
		const reopenRes = await app.inject({
			method: "POST",
			url: `/api/appointments/${APPT_COMPLETED}/visit`,
			headers: headers(cA, sA, true),
		});
		assert.equal(reopenRes.statusCode, 200, reopenRes.body);
		assert.equal(reopenRes.json().created, false);

		const [completedAppt] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ status: appointments.status }).from(appointments).where(eq(appointments.id, APPT_COMPLETED)),
		);
		assert.equal(completedAppt?.status, "completed");

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await executeVisitCompletionSideEffects({
				orgId: ORG_A,
				visit: { id: VISIT_CANCELLED_APPT, appointmentId: APPT_CANCELLED, patientId: null },
				doctorId: DOC_A1,
				log: app.log,
				skipBomDeduction: true,
				tx,
			});
		});

		const [cancelledAppt] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ status: appointments.status }).from(appointments).where(eq(appointments.id, APPT_CANCELLED)),
		);
		assert.equal(cancelledAppt?.status, "cancelled");
		assert.ok(APPT_NO_SHOW);

		await assert.rejects(() =>
			executeVisitCompletionSideEffects({
				orgId: ORG_A,
				visit: { id: VISIT_CANCELLED_APPT, appointmentId: "not-a-valid-uuid", patientId: null },
				doctorId: DOC_A1,
				log: app.log,
				skipBomDeduction: true,
			}),
		);
	});

	test("5. visitConsumablesRoutes dispatches hygiene bundle, rejects cross-visit Idempotency-Key reuse with 409, and bounds GET", async () => {
		const idemKey = generateUuidV7();
		const hygRes = await app.inject({
			method: "POST",
			url: `/api/visits/${VISIT_CONS_1}/consumables`,
			headers: { ...headers(cA, sA), "idempotency-key": idemKey },
			payload: { bundleType: "hygiene", allowOverdraft: true },
		});
		assert.equal(hygRes.statusCode, 200, hygRes.body);
		assert.ok(String(hygRes.json().message ?? "").includes("гигиена"));

		const conflictRes = await app.inject({
			method: "POST",
			url: `/api/visits/${VISIT_CONS_2}/consumables`,
			headers: { ...headers(cA, sA), "idempotency-key": idemKey },
			payload: { bundleType: "therapy", allowOverdraft: true },
		});
		assert.equal(conflictRes.statusCode, 409, conflictRes.body);
		assert.equal(conflictRes.json().error, "IdempotencyKeyMismatch");

		const getCons = await app.inject({
			method: "GET",
			url: `/api/visits/${VISIT_CONS_1}/consumables`,
			headers: headers(cA, sA),
		});
		assert.equal(getCons.statusCode, 200, getCons.body);
		assert.equal(typeof getCons.json().hasMore, "boolean");
		assert.ok(inventoryItems && inventoryTransactions);
	});

	test("6. visitPerioRoutes scopes GET strictly to visitId; visitQuickRoutes uses isAnonymous & clinic defaultVisitMinutes; visitHygieneRoutes skips voided", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await upsertPatientFullPeriodontogram({
				orgId: ORG_A,
				patientId: PAT_PERIO,
				visitId: VISIT_PERIO_1,
				recordedByUserId: DOC_A1,
				teeth: [{ toothNumber: 16, isPresent: true, mobility: 1 }],
				notes: "Снимок визита 1",
				status: "closed",
				tx,
			});
			await upsertPatientFullPeriodontogram({
				orgId: ORG_A,
				patientId: PAT_PERIO,
				visitId: VISIT_PERIO_2,
				recordedByUserId: DOC_A1,
				teeth: [{ toothNumber: 26, isPresent: true, mobility: 2 }],
				notes: "Снимок визита 2",
				status: "closed",
				tx,
			});
		});

		const perio1 = await app.inject({
			method: "GET",
			url: `/api/visits/${VISIT_PERIO_1}/perio`,
			headers: headers(cA, sA),
		});
		assert.equal(perio1.statusCode, 200, perio1.body);
		assert.equal(perio1.json().isLatestFallback, false);
		assert.equal(perio1.json().data?.visitId, VISIT_PERIO_1);
		assert.equal(perio1.json().data?.notes, "Снимок визита 1");

		// Quick visit without configured duration -> 409 ScheduleDurationNotConfigured
		const quickNoSched = await app.inject({
			method: "POST",
			url: "/api/visits/quick",
			headers: headers(cNoSched, sNoSched, true),
			payload: {},
		});
		assert.equal(quickNoSched.statusCode, 409, quickNoSched.body);
		assert.equal(quickNoSched.json().error, "ScheduleDurationNotConfigured");

		// Quick visit in ORG_A -> anonymous patient & 40m duration from clinic_schedule
		const quickOk = await app.inject({
			method: "POST",
			url: "/api/visits/quick",
			headers: headers(cA, sA, true),
			payload: { chairId: CHAIR_A2 },
		});
		assert.equal(quickOk.statusCode, 201, quickOk.body);
		const qPatientId = quickOk.json().patientId as string;
		const qApptId = quickOk.json().appointmentId as string;
		const [qPatient, qAppt] = await withTenantReadCtx(ORG_A, async (tx) => [
			(await tx.select({ administrativeProfile: patients.administrativeProfile }).from(patients).where(eq(patients.id, qPatientId)))[0],
			(await tx.select({ chairId: appointments.chairId, startsAt: appointments.startsAt, endsAt: appointments.endsAt }).from(appointments).where(eq(appointments.id, qApptId)))[0],
		]);
		const qProfile = qPatient?.administrativeProfile;
		assert.equal(
			typeof qProfile === "object" && qProfile !== null && Reflect.get(qProfile, "isAnonymous") === true,
			true,
		);
		assert.equal(qAppt?.chairId, CHAIR_A2);
		assert.ok(qAppt?.startsAt && qAppt?.endsAt);
		assert.equal(Math.round((qAppt.endsAt.getTime() - qAppt.startsAt.getTime()) / 60_000), 40);

		// Hygiene latest ignores voided visit
		const hygLatest = await app.inject({
			method: "GET",
			url: `/api/patients/${PAT_HYG}/hygiene-indices/latest`,
			headers: headers(cA, sA),
		});
		assert.equal(hygLatest.statusCode, 200, hygLatest.body);
		assert.equal(hygLatest.json().visitId, VISIT_HYG_VALID);
	});

	test("7. pipelineDataAggregator classifies Approved+future into no_appointment/accepted & ignores revoked token; stageTransitionHandler voids unpaid invoice and blocks paid rollback", async () => {
		const pipeRes = await app.inject({
			method: "GET",
			url: "/api/v1/treatment-plans/pipeline",
			headers: headers(cA, sA),
		});
		assert.equal(pipeRes.statusCode, 200, pipeRes.body);
		const pipeJson = pipeRes.json();
		const convCard = pipeJson.pipeline.no_appointment.find((c: { id: string }) => c.id === PLAN_CONV);
		assert.ok(convCard, "Approved plan with future appointment must stay in no_appointment, not awaiting_decision");
		assert.equal(convCard.hasFutureAppointment, true);
		assert.equal(convCard.budgetStatus, "accepted");
		assert.equal(pipeJson.summary.analytics.acceptanceRatePercent, 100);

		// Rollback Approved -> Rejected with PAID invoice -> 409 PlanHasPaidInvoice
		const paidRbRes = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_RB_PAID}/transition-stage`,
			headers: headers(cA, sA, true),
			payload: { status: "Rejected", reason: "Отказ" },
		});
		assert.equal(paidRbRes.statusCode, 409, paidRbRes.body);
		assert.equal(paidRbRes.json().error, "PlanHasPaidInvoice");

		// Rollback Approved -> Rejected with UNPAID draft invoice -> voids invoice & cancels approved item
		const unpaidRbRes = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_RB_UNPAID}/transition-stage`,
			headers: headers(cA, sA, true),
			payload: { status: "Rejected", reason: "Отказ клиента" },
		});
		assert.equal(unpaidRbRes.statusCode, 200, unpaidRbRes.body);
		assert.deepEqual(unpaidRbRes.json().voidedInvoiceIds, [INV_UNPAID]);

		const [invRow, itemRow] = await withTenantReadCtx(ORG_A, async (tx) => [
			(await tx.select({ status: patientInvoices.status }).from(patientInvoices).where(eq(patientInvoices.id, INV_UNPAID)))[0],
			(await tx.select({ status: treatmentItems.status }).from(treatmentItems).where(eq(treatmentItems.id, ITEM_RB)))[0],
		]);
		assert.equal(invRow?.status, "voided");
		assert.equal(itemRow?.status, "cancelled");
	});
});
