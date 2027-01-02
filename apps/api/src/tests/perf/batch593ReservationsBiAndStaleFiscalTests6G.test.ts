/**
 * batch593ReservationsBiAndStaleFiscalTests6G.test.ts
 * Real PG18 behavioral verification for Batch593:
 * 1. biAnalyticsSnapshots: non-sandbox + fresh activity + delta filter, explicit targetOrgId bypass,
 *    maxOrgsPerTick truncation, tickBudgetMs stop, shouldStop signal & stopBiAnalyticsWorker flag.
 * 2. scheduleTimeReservations date-window + LIMIT + wildcard preservation + timezone instant parsing across:
 *    - scheduleReservationLockHelpers.findConflictingTimeReservation
 *    - publicSlotsCalculator.calculatePublicSlotsForAggregatorInTx
 *    - prodoctorovSlotsSync.calculateAvailableSlots (incl. local offset-less wall-clock timestamp!)
 *    - publicBookingSlotEngine.calculateAvailableSlots
 *    Tested with >2000 stale 2024 rows in PG18 so LIMIT cannot hide active or wildcard locks!
 * 3. doctorProfitabilityCalculator: DOCTOR_COMMISSIONS_QUERY_LIMIT ordering keeps newest active rate
 *    and marginIndeterminate keeps clinicMarginKopecks/Rub/margin = null when rate is absent.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { buildReservationDateWindowCondition, findConflictingTimeReservation, SCHEDULE_RESERVATIONS_QUERY_LIMIT } from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	biAnalyticsSnapshots,
	chairs,
	clinics,
	doctorCommissions,
	organizations,
	patients,
	payments,
	scheduleTimeReservations,
	serviceCatalogItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	calculateDoctorProfitability,
	DOCTOR_COMMISSIONS_QUERY_LIMIT,
} from "../../routes/analytics/doctorProfitabilityCalculator.js";
import { calculatePublicSlotsForAggregatorInTx } from "../../routes/integrations/aggregators/slotCoordinatorModules/publicSlotsCalculator.js";
import { calculateAvailableSlots as calculateProdoctorovSlots } from "../../routes/integrations/prodoctorov/prodoctorovSlotsSync.js";
import { calculateAvailableSlots as calculatePublicBookingSlots } from "../../routes/publicBooking/bookingModules/publicBookingSlotEngine.js";
import {
	computeBiAnalyticsSnapshots,
	listOrganizationsNeedingBiSnapshot,
} from "../../services/biAnalytics/biAnalyticsSnapshots.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const RUN_NONCE = crypto.randomUUID().slice(0, 8);
const NS = `batch593_${RUN_NONCE}`;

const ORG_BI_EMPTY = fixtureUuid(NS, 1);
const ORG_BI_SANDBOX = fixtureUuid(NS, 2);
const ORG_BI_STALE = fixtureUuid(NS, 3);
const ORG_BI_ACTIVE = fixtureUuid(NS, 4);
const ORG_BI_ACTIVE_2 = fixtureUuid(NS, 5);
const ORG_SCHED = fixtureUuid(NS, 6);
const ORG_PROFIT = fixtureUuid(NS, 7);

const ALL_ORGS = [
	ORG_BI_EMPTY,
	ORG_BI_SANDBOX,
	ORG_BI_STALE,
	ORG_BI_ACTIVE,
	ORG_BI_ACTIVE_2,
	ORG_SCHED,
	ORG_PROFIT,
] as const;

const NOW = new Date("2027-06-14T20:00:00.000Z"); // 2027-06-15 06:00 Asia/Vladivostok — keeps 09:00 Vlad (2027-06-14T23:00Z) in the future!
const FRESH_AT = new Date(NOW.getTime() - 2 * 86_400_000);
const STALE_AT = new Date(NOW.getTime() - 120 * 86_400_000);

const SCHED_CLINIC_ID = fixtureUuid(NS, 100);
const SCHED_CHAIR_ID = fixtureUuid(NS, 101);
const SCHED_DOC_ID = fixtureUuid(NS, 102);

const PROFIT_DOC_CAPPED_ID = fixtureUuid(NS, 201);
const PROFIT_DOC_MISSING_ID = fixtureUuid(NS, 202);
const PROFIT_PAT_ID = fixtureUuid(NS, 203);
const PROFIT_APPT_CAPPED_ID = fixtureUuid(NS, 204);
const PROFIT_APPT_MISSING_ID = fixtureUuid(NS, 205);
const PROFIT_VISIT_CAPPED_ID = fixtureUuid(NS, 206);
const PROFIT_VISIT_MISSING_ID = fixtureUuid(NS, 207);

const WORKING_HOURS_ALL_WEEK = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
	weekday,
	enabled: true,
	start: "09:00",
	end: "13:00",
}));

const CLINIC_SCHEDULE_ALL_WEEK = {
	workdayStart: "09:00",
	workdayEnd: "13:00",
	workingDays: [0, 1, 2, 3, 4, 5, 6],
	days: Object.fromEntries(
		[0, 1, 2, 3, 4, 5, 6].map((d) => [
			String(d),
			{ enabled: true, start: "09:00", end: "13:00" },
		]),
	),
};

describe("Batch593 — BI Delta/Sandbox Filter, Bounded Reservations & Doctor Commissions Limit (PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);

		// 1. BI fixture organizations
		await withFixtureTenant(ORG_BI_EMPTY, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_EMPTY, name: "B593 Empty" });
		});

		await withFixtureTenant(ORG_BI_SANDBOX, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_SANDBOX, name: "B593 Sandbox Only" });
			const sbPatId = fixtureUuid(NS, 21);
			await tx.insert(patients).values({
				id: sbPatId,
				organizationId: ORG_BI_SANDBOX,
				fullName: "Учебный Пациент",
				isTrainingSandbox: true,
				createdAt: FRESH_AT,
				updatedAt: FRESH_AT,
			});
			await tx.insert(appointments).values({
				organizationId: ORG_BI_SANDBOX,
				patientId: sbPatId,
				startsAt: FRESH_AT,
				endsAt: new Date(FRESH_AT.getTime() + 30 * 60_000),
				status: "completed",
				isTrainingSandbox: true,
				createdAt: FRESH_AT,
				updatedAt: FRESH_AT,
			});
			await tx.insert(payments).values({
				organizationId: ORG_BI_SANDBOX,
				patientId: sbPatId,
				amountKopecks: 100_000n,
				method: "cash",
				status: "paid",
				paidAt: FRESH_AT,
				createdAt: FRESH_AT,
				updatedAt: FRESH_AT,
			});
			await tx.insert(treatmentPlans).values({
				organizationId: ORG_BI_SANDBOX,
				patientId: sbPatId,
				name: "Учебный план",
				status: "Active",
				createdAt: FRESH_AT,
				updatedAt: FRESH_AT,
			});
		});

		await withFixtureTenant(ORG_BI_STALE, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_STALE, name: "B593 Stale" });
			await tx.insert(patients).values({
				id: fixtureUuid(NS, 31),
				organizationId: ORG_BI_STALE,
				fullName: "Старый Пациент",
				isTrainingSandbox: false,
				createdAt: STALE_AT,
				updatedAt: STALE_AT,
			});
		});

		await withFixtureTenant(ORG_BI_ACTIVE, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_ACTIVE, name: "B593 Active 1" });
			await tx.insert(patients).values({
				id: fixtureUuid(NS, 41),
				organizationId: ORG_BI_ACTIVE,
				fullName: "Живой Пациент 1",
				isTrainingSandbox: false,
				createdAt: FRESH_AT,
				updatedAt: FRESH_AT,
			});
		});

		await withFixtureTenant(ORG_BI_ACTIVE_2, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BI_ACTIVE_2, name: "B593 Active 2" });
			await tx.insert(patients).values({
				id: fixtureUuid(NS, 51),
				organizationId: ORG_BI_ACTIVE_2,
				fullName: "Живой Пациент 2",
				isTrainingSandbox: false,
				createdAt: FRESH_AT,
				updatedAt: FRESH_AT,
			});
		});

		// 2. Schedule reservation organization (Asia/Vladivostok +10)
		//    Seed >2000 stale 2024 reservations + active wildcard & offset-less reservations on 2027-06-15!
		await withFixtureTenant(ORG_SCHED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SCHED,
				name: "B593 Schedule Vladivostok",
				clinicMode: "small_clinic",
				clinicSchedule: CLINIC_SCHEDULE_ALL_WEEK,
			});
			await tx.insert(clinics).values({
				id: SCHED_CLINIC_ID,
				organizationId: ORG_SCHED,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(chairs).values({
				id: SCHED_CHAIR_ID,
				organizationId: ORG_SCHED,
				clinicId: SCHED_CLINIC_ID,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: SCHED_DOC_ID,
				organizationId: ORG_SCHED,
				fullName: "Врач Владивосток",
				role: "doctor",
				specialties: ["therapy"],
				isMedicalWorker: true,
				isActive: true,
				workingHours: WORKING_HOURS_ALL_WEEK,
			});
			await tx.insert(serviceCatalogItems).values({
				organizationId: ORG_SCHED,
				code: "B593.01",
				title: "Консультация",
				category: "consultation",
				specialty: "therapist",
				priceKopecks: 150_000n,
				basePriceKopecks: 150_000n,
				isActive: true,
			});

			// 2050 stale locked reservations in 2024 — strictly more than SCHEDULE_RESERVATIONS_QUERY_LIMIT (2000).
			const staleCount = SCHEDULE_RESERVATIONS_QUERY_LIMIT + 50;
			const chunkSize = 250;
			for (let offset = 0; offset < staleCount; offset += chunkSize) {
				const batch = Array.from(
					{ length: Math.min(chunkSize, staleCount - offset) },
					(_, idx) => {
						const n = offset + idx;
						return {
							organizationId: ORG_SCHED,
							chairName: "Кресло 1",
							reservationType: "maintenance",
							startTime: "2024-01-01T01:00:00.000Z",
							endTime: "2024-01-01T02:00:00.000Z",
							bookingLocked: true,
							note: `stale-${n}`,
						};
					},
				);
				await tx.insert(scheduleTimeReservations).values(batch);
			}

			// Target date 2027-06-15 in Asia/Vladivostok (+10):
			// - 08:00-09:30 Vlad = 2027-06-14T22:00:00Z .. 2027-06-14T23:30:00Z (BOTH start & end on previous UTC day!) -> wildcard "*"
			//   Strictly requires marginDays >= 1 in buildReservationDateWindowCondition!
			// - 10:00-11:00 Vlad -> local offset-less "2027-06-15 10:00".."2027-06-15 11:00" -> wildcard "Все кресла"
			// - 11:00-12:00 Vlad -> "2027-06-15T11:00:00+10:00".."2027-06-15T12:00:00+10:00" -> wildcard "ALL"
			// - 12:00-13:00 Vlad -> free! (Proves window doesn't over-block!)
			// - legacy format with non-YMD startTime ONLY & valid YMD endTime -> proves startTime !~ YMD branch!
			// - legacy format without YYYY-MM-DD prefix on both fields
			await tx.insert(scheduleTimeReservations).values([
				{
					organizationId: ORG_SCHED,
					chairName: "*",
					reservationType: "maintenance",
					startTime: "2027-06-14T22:00:00.000Z",
					endTime: "2027-06-14T23:30:00.000Z",
					bookingLocked: true,
					note: "tz-midnight-wildcard",
				},
				{
					organizationId: ORG_SCHED,
					chairName: "Все кресла",
					reservationType: "meeting",
					startTime: "2027-06-15 10:00",
					endTime: "2027-06-15 11:00",
					bookingLocked: true,
					note: "local-wall-clock-wildcard",
				},
				{
					organizationId: ORG_SCHED,
					chairName: "ALL",
					reservationType: "sanitation",
					startTime: "2027-06-15T11:00:00+10:00",
					endTime: "2027-06-15T12:00:00+10:00",
					bookingLocked: true,
					note: "offset-all-wildcard",
				},
				{
					organizationId: ORG_SCHED,
					chairName: "Кресло 1",
					reservationType: "other",
					startTime: "legacy-start",
					endTime: "2027-06-15 09:00",
					bookingLocked: true,
					note: "legacy-start-only",
				},
				{
					organizationId: ORG_SCHED,
					chairName: "Кресло 1",
					reservationType: "other",
					startTime: "10:00",
					endTime: "11:00",
					bookingLocked: true,
					note: "legacy-no-date",
				},
			]);
		});

		// 3. Doctor profitability organization with >2000 older active commissions + 1 newest active 20% rate
		await withFixtureTenant(ORG_PROFIT, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_PROFIT,
				name: "B593 Profitability",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_PROFIT,
				name: "Филиал Профит",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: PROFIT_DOC_CAPPED_ID,
					organizationId: ORG_PROFIT,
					fullName: "Врач Со Ставкой",
					role: "doctor",
					isActive: true,
				},
				{
					id: PROFIT_DOC_MISSING_ID,
					organizationId: ORG_PROFIT,
					fullName: "Врач Без Ставки",
					role: "doctor",
					isActive: true,
				},
			]);

			const staleCommCount = DOCTOR_COMMISSIONS_QUERY_LIMIT + 5;
			const commChunk = 250;
			for (let offset = 0; offset < staleCommCount; offset += commChunk) {
				const batch = Array.from(
					{ length: Math.min(commChunk, staleCommCount - offset) },
					() => ({
						organizationId: ORG_PROFIT,
						userId: PROFIT_DOC_CAPPED_ID,
						doctorId: PROFIT_DOC_CAPPED_ID,
						commissionPercent: "10.00",
						commissionPct: "10.00",
						isActive: true,
						effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
					}),
				);
				await tx.insert(doctorCommissions).values(batch);
			}
			// Newest rate must survive ORDER BY effectiveFrom DESC LIMIT 2000.
			await tx.insert(doctorCommissions).values({
				organizationId: ORG_PROFIT,
				userId: PROFIT_DOC_CAPPED_ID,
				doctorId: PROFIT_DOC_CAPPED_ID,
				commissionPercent: "20.00",
				commissionPct: "20.00",
				isActive: true,
				effectiveFrom: new Date("2027-01-01T00:00:00.000Z"),
			});

			await tx.insert(patients).values({
				id: PROFIT_PAT_ID,
				organizationId: ORG_PROFIT,
				fullName: "Пациент Профит",
				createdAt: FRESH_AT,
			});
			await tx.insert(appointments).values([
				{
					id: PROFIT_APPT_CAPPED_ID,
					organizationId: ORG_PROFIT,
					patientId: PROFIT_PAT_ID,
					doctorUserId: PROFIT_DOC_CAPPED_ID,
					startsAt: FRESH_AT,
					endsAt: new Date(FRESH_AT.getTime() + 30 * 60_000),
					status: "completed",
				},
				{
					id: PROFIT_APPT_MISSING_ID,
					organizationId: ORG_PROFIT,
					patientId: PROFIT_PAT_ID,
					doctorUserId: PROFIT_DOC_MISSING_ID,
					startsAt: new Date(FRESH_AT.getTime() + 60 * 60_000),
					endsAt: new Date(FRESH_AT.getTime() + 90 * 60_000),
					status: "completed",
				},
			]);
			await tx.insert(visits).values([
				{
					id: PROFIT_VISIT_CAPPED_ID,
					organizationId: ORG_PROFIT,
					appointmentId: PROFIT_APPT_CAPPED_ID,
					patientId: PROFIT_PAT_ID,
					status: "signed",
					createdAt: FRESH_AT,
				},
				{
					id: PROFIT_VISIT_MISSING_ID,
					organizationId: ORG_PROFIT,
					appointmentId: PROFIT_APPT_MISSING_ID,
					patientId: PROFIT_PAT_ID,
					status: "signed",
					createdAt: FRESH_AT,
				},
			]);
			await tx.insert(payments).values([
				{
					organizationId: ORG_PROFIT,
					patientId: PROFIT_PAT_ID,
					visitId: PROFIT_VISIT_CAPPED_ID,
					amountKopecks: 1_000_000n,
					method: "card",
					status: "paid",
					paidAt: FRESH_AT,
				},
				{
					organizationId: ORG_PROFIT,
					patientId: PROFIT_PAT_ID,
					visitId: PROFIT_VISIT_MISSING_ID,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: FRESH_AT,
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await endPool();
	});

	it("1. listOrganizationsNeedingBiSnapshot skips empty, sandbox-only, and stale orgs while selecting fresh active orgs with delta gating", async () => {
		const initial = await listOrganizationsNeedingBiSnapshot({
			now: NOW,
			activeWindowDays: 30,
			minSnapshotAgeMs: 3_600_000,
			maxOrgsPerTick: 5000,
		});
		assert.equal(initial.orgIds.includes(ORG_BI_EMPTY), false, "empty org must be skipped");
		assert.equal(initial.orgIds.includes(ORG_BI_SANDBOX), false, "sandbox-only org must be skipped");
		assert.equal(initial.orgIds.includes(ORG_BI_STALE), false, "stale org must be skipped");
		assert.equal(initial.orgIds.includes(ORG_BI_ACTIVE), true, "fresh active org 1 must be included");
		assert.equal(initial.orgIds.includes(ORG_BI_ACTIVE_2), true, "fresh active org 2 must be included");

		// Explicit targetOrgId bypasses filters even for empty/sandbox/stale orgs
		const explicitEmpty = await computeBiAnalyticsSnapshots(ORG_BI_EMPTY, { now: NOW });
		assert.equal(explicitEmpty.organizations, 1);
		assert.equal(explicitEmpty.succeeded, 1);
		assert.deepEqual(explicitEmpty.failed, []);

		// Snapshot ORG_BI_ACTIVE once -> must disappear from next tick without newer data
		const snap1At = new Date(NOW.getTime() - 2 * 3_600_000);
		const snap1 = await computeBiAnalyticsSnapshots(ORG_BI_ACTIVE, { now: snap1At });
		assert.equal(snap1.succeeded, 1);

		const afterSnapNoDelta = await listOrganizationsNeedingBiSnapshot({
			now: NOW,
			activeWindowDays: 30,
			minSnapshotAgeMs: 3_600_000,
			maxOrgsPerTick: 5000,
		});
		assert.equal(
			afterSnapNoDelta.orgIds.includes(ORG_BI_ACTIVE),
			false,
			"org with no changes after latest snapshot must be skipped",
		);

		// Add a newer payment AFTER snap1At -> must re-appear once minSnapshotAgeMs elapsed,
		// and stay excluded when minSnapshotAgeMs is larger than snapshot age!
		const deltaPayAt = new Date(NOW.getTime() - 30 * 60_000);
		await withFixtureTenant(ORG_BI_ACTIVE, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_BI_ACTIVE,
				patientId: fixtureUuid(NS, 41),
				amountKopecks: 250_000n,
				method: "card",
				status: "paid",
				paidAt: deltaPayAt,
				createdAt: deltaPayAt,
				updatedAt: deltaPayAt,
			});
		});

		const tooFreshCooldown = await listOrganizationsNeedingBiSnapshot({
			now: NOW,
			activeWindowDays: 30,
			minSnapshotAgeMs: 5 * 3_600_000,
			maxOrgsPerTick: 5000,
		});
		assert.equal(
			tooFreshCooldown.orgIds.includes(ORG_BI_ACTIVE),
			false,
			"org must respect minSnapshotAgeMs cooldown",
		);

		const withDelta = await listOrganizationsNeedingBiSnapshot({
			now: NOW,
			activeWindowDays: 30,
			minSnapshotAgeMs: 3_600_000,
			maxOrgsPerTick: 5000,
		});
		assert.equal(
			withDelta.orgIds.includes(ORG_BI_ACTIVE),
			true,
			"org with newer payment past cooldown must be re-selected",
		);

		// maxOrgsPerTick truncation + shouldStop + tickBudgetMs
		const limited = await listOrganizationsNeedingBiSnapshot({
			now: NOW,
			activeWindowDays: 30,
			minSnapshotAgeMs: 3_600_000,
			maxOrgsPerTick: 1,
		});
		assert.equal(limited.orgIds.length, 1);
		assert.equal(limited.truncated, true);

		const stopped = await computeBiAnalyticsSnapshots(undefined, {
			now: NOW,
			activeWindowDays: 30,
			minSnapshotAgeMs: 3_600_000,
			maxOrgsPerTick: 2,
			shouldStop: () => true,
		});
		assert.equal(stopped.stoppedBySignal, true);
		assert.equal(stopped.succeeded, 0);

		const budgeted = await computeBiAnalyticsSnapshots(undefined, {
			now: NOW,
			activeWindowDays: 30,
			minSnapshotAgeMs: 3_600_000,
			maxOrgsPerTick: 2,
			tickBudgetMs: 0,
		});
		assert.equal(budgeted.organizations, 2);
		assert.equal(budgeted.succeeded, 1);
		assert.equal(budgeted.stoppedByBudget, true);

		const storedEmptySnaps = await withTenantReadCtx(ORG_BI_EMPTY, (tx) =>
			tx
				.select({ id: biAnalyticsSnapshots.id })
				.from(biAnalyticsSnapshots)
				.where(eq(biAnalyticsSnapshots.organizationId, ORG_BI_EMPTY)),
		);
		assert.equal(storedEmptySnaps.length, 1);
	});

	it("2. scheduleTimeReservations date-window + LIMIT preserves wildcards, TZ rollover & local timestamps despite >2000 stale rows", async () => {
		// Direct SQL window check: stale 2024 rows excluded, 2027-06-14T23:00Z + local + offset + legacy kept
		const filteredNotes = await withTenantReadCtx(ORG_SCHED, async (tx) => {
			const rows = await tx
				.select({ note: scheduleTimeReservations.note })
				.from(scheduleTimeReservations)
				.where(
					sql`${scheduleTimeReservations.organizationId} = ${ORG_SCHED}::uuid
						AND ${scheduleTimeReservations.bookingLocked} = true
						AND ${buildReservationDateWindowCondition("2027-06-15", "2027-06-15", 1)}`,
				);
			return rows.map((r) => r.note);
		});
		assert.equal(filteredNotes.some((n) => n.startsWith("stale-")), false);
		assert.equal(filteredNotes.includes("tz-midnight-wildcard"), true);
		assert.equal(filteredNotes.includes("local-wall-clock-wildcard"), true);
		assert.equal(filteredNotes.includes("offset-all-wildcard"), true);
		assert.equal(filteredNotes.includes("legacy-start-only"), true);
		assert.equal(filteredNotes.includes("legacy-no-date"), true);

		// Verify 3-TZ midnight rollover window coverage (Europe/Moscow +3, Europe/Samara +4, Asia/Vladivostok +10)
		await withTenantReadCtx(ORG_SCHED, async (tx) => {
			for (const tz of ["Europe/Moscow", "Europe/Samara", "Asia/Vladivostok"] as const) {
				const cTz = await findConflictingTimeReservation(tx, ORG_SCHED, {
					startsAt: new Date("2027-06-14T22:30:00.000Z"),
					endsAt: new Date("2027-06-14T23:00:00.000Z"),
					chairId: SCHED_CHAIR_ID,
					timeZone: tz,
				});
				assert.equal(cTz?.note, "tz-midnight-wildcard", `Expected conflict in ${tz}`);
			}
		});

		// 2a. findConflictingTimeReservation finds previous-UTC-day wildcard & offset-less wall clock & ALL
		await withTenantReadCtx(ORG_SCHED, async (tx) => {
			const c1 = await findConflictingTimeReservation(tx, ORG_SCHED, {
				startsAt: new Date("2027-06-14T23:15:00.000Z"), // 09:15 Vlad
				endsAt: new Date("2027-06-14T23:45:00.000Z"),
				chairId: SCHED_CHAIR_ID,
				timeZone: "Asia/Vladivostok",
			});
			assert.equal(c1?.note, "tz-midnight-wildcard");

			const c2 = await findConflictingTimeReservation(tx, ORG_SCHED, {
				startsAt: new Date("2027-06-15T00:15:00.000Z"), // 10:15 Vlad
				endsAt: new Date("2027-06-15T00:45:00.000Z"),
				chairId: SCHED_CHAIR_ID,
				timeZone: "Asia/Vladivostok",
			});
			assert.equal(c2?.note, "local-wall-clock-wildcard");

			const c3 = await findConflictingTimeReservation(tx, ORG_SCHED, {
				startsAt: new Date("2027-06-15T01:15:00.000Z"), // 11:15 Vlad
				endsAt: new Date("2027-06-15T01:45:00.000Z"),
				chairId: SCHED_CHAIR_ID,
				timeZone: "Asia/Vladivostok",
			});
			assert.equal(c3?.note, "offset-all-wildcard");

			const cFree = await findConflictingTimeReservation(tx, ORG_SCHED, {
				startsAt: new Date("2027-06-15T02:15:00.000Z"), // 12:15 Vlad
				endsAt: new Date("2027-06-15T02:45:00.000Z"),
				chairId: SCHED_CHAIR_ID,
				timeZone: "Asia/Vladivostok",
			});
			assert.equal(cFree, null);
		});

		// 2b. publicSlotsCalculator (aggregator) blocks 08:00-12:00 Vlad and leaves 12:00-13:00 open
		const aggSlots = await withTenantReadCtx(ORG_SCHED, (tx) =>
			calculatePublicSlotsForAggregatorInTx(tx, {
				organizationId: ORG_SCHED,
				channel: "prodoctorov",
				query: {
					startDate: "2027-06-15",
					endDate: "2027-06-15",
					durationMinutes: 60,
				},
				now: NOW,
			}),
		);
		const aggStarts = aggSlots.doctors.flatMap((d) => d.slots.map((s) => s.startsAt));
		assert.deepEqual(aggStarts, ["2027-06-15T02:00:00.000Z"]);

		// 2c. prodoctorovSlotsSync blocks 08:00-12:00 Vlad (including local offset-less "2027-06-15 10:00")
		const prodSlots = await withTenantReadCtx(ORG_SCHED, (tx) =>
			calculateProdoctorovSlots(tx, ORG_SCHED, {
				startDate: "2027-06-15",
				endDate: "2027-06-15",
				durationMinutes: 60,
			}),
		);
		const prodStarts = prodSlots.doctors.flatMap((d) => d.slots.map((s) => s.startsAt));
		assert.deepEqual(prodStarts, ["2027-06-15T02:00:00.000Z"]);

		// 2d. publicBookingSlotEngine blocks 08:00-12:00 Vlad (incl. 09:00 whose UTC reservation starts AND ends on 2027-06-14!) and keeps 12:00 open
		const pubRes = await withTenantReadCtx(ORG_SCHED, (tx) =>
			calculatePublicBookingSlots(tx, {
				organizationId: ORG_SCHED,
				date: "2027-06-15",
				enforcePolicyLimits: false,
				now: NOW,
			}),
		);
		assert.equal(pubRes.success, true);
		if (pubRes.success) {
			const pubTimes = pubRes.slots.map((s) => s.time);
			assert.equal(pubTimes.includes("09:00"), false);
			assert.equal(pubTimes.includes("10:00"), false);
			assert.equal(pubTimes.includes("11:00"), false);
			assert.equal(pubTimes.includes("12:00"), true);
		}
	});

	it("3. doctorProfitabilityCalculator caps doctorCommissions with DESC order and keeps missing rate margin null", async () => {
		const rows = await calculateDoctorProfitability(
			ORG_PROFIT,
			new Date(NOW.getTime() - 10 * 86_400_000),
		);
		const cappedRow = rows.find((r) => r.doctorId === PROFIT_DOC_CAPPED_ID);
		const missingRow = rows.find((r) => r.doctorId === PROFIT_DOC_MISSING_ID);

		assert.ok(cappedRow);
		assert.ok(missingRow);
		assert.equal(cappedRow.commissionRateConfigured, true);
		assert.equal(cappedRow.revenueKopecks, 1_000_000);
		assert.equal(cappedRow.doctorPayrollKopecks, 0);
		assert.equal(cappedRow.clinicMarginKopecks, 1_000_000);

		assert.equal(missingRow.commissionRateConfigured, false);
		assert.equal(missingRow.revenueKopecks, 500_000);
		assert.equal(missingRow.clinicMarginKopecks, null);
		assert.equal(missingRow.clinicMarginRub, null);
		assert.equal(missingRow.margin, null);

		// Also prove that when all active rows for a doctor fall outside the DESC LIMIT 2000 window,
		// the doctor is NOT misclassified — the newest active row MUST survive the LIMIT.
		const totalCommRows = await withTenantReadCtx(ORG_PROFIT, async (tx) => {
			const [res] = await tx
				.select({ cnt: sql<number>`count(*)::int` })
				.from(doctorCommissions)
				.where(eq(doctorCommissions.organizationId, ORG_PROFIT));
			return res?.cnt ?? 0;
		});
		assert.ok(totalCommRows > DOCTOR_COMMISSIONS_QUERY_LIMIT);

		// Now attach a single active commission row for PROFIT_DOC_MISSING_ID with the newest effectiveFrom
		// while inserting >2000 older rows already exist -> it MUST win over the 2020-01-01 rows!
		const latestCommId = fixtureUuid(NS, 299);
		await withTenantWriteCtx(ORG_PROFIT, async (tx) => {
			await tx.insert(doctorCommissions).values({
				id: latestCommId,
				organizationId: ORG_PROFIT,
				userId: PROFIT_DOC_MISSING_ID,
				doctorId: PROFIT_DOC_MISSING_ID,
				commissionPercent: "15.00",
				commissionPct: "15.00",
				isActive: true,
				effectiveFrom: new Date("2027-02-01T00:00:00.000Z"),
			});
		});
		try {
			const rowsAfter = await calculateDoctorProfitability(
				ORG_PROFIT,
				new Date(NOW.getTime() - 10 * 86_400_000),
			);
			const nowConfiguredRow = rowsAfter.find((r) => r.doctorId === PROFIT_DOC_MISSING_ID);
			assert.ok(nowConfiguredRow);
			assert.equal(
				nowConfiguredRow.commissionRateConfigured,
				true,
				"Newest active commission MUST survive DESC ORDER BY + LIMIT 2000",
			);
			assert.equal(nowConfiguredRow.clinicMarginKopecks, 500_000);
		} finally {
			await withTenantWriteCtx(ORG_PROFIT, async (tx) => {
				await tx.delete(doctorCommissions).where(eq(doctorCommissions.id, latestCommId));
			});
		}
	});
});
