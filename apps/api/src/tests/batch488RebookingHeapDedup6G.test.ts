/**
 * batch488RebookingHeapDedup6G.test.ts
 *
 * Batch488 (Audit30-RO §2, real PG18 + FORCE RLS):
 * 1. Two distinct homonym patients ("Иванов Иван Иванович") completing visits and
 *    rebooking on the exact same day with the same doctor & delta MUST both be counted
 *    and retain distinct patientId/visitId in events & records.
 * 2. One computed homonym event + one manual rebooking_conversion_rules row for a
 *    different homonym on the same day/role with different timeDeltaMinutes or rebookedBy
 *    MUST NOT collapse (old `${name}|${date}|${role}` Set dropped the second patient!).
 * 3. One computed event + two identical manual rebooking_conversion_rules rows MUST
 *    deduplicate at most 1 matching rule (multiset counter, leaving 2 total).
 * 4. One computed event + one exact duplicate rule MUST deduplicate to 1 total.
 * 5. Keyset pagination boundary preserves accurate stats and returns isTruncated=false.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	rebookingConversionRules,
	users,
	visits,
} from "../db/schema.js";
import { registerRebookingRoutes } from "../routes/analytics/rebookingRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "batch488RebookingHeapDedup6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const CHAIR_ID = fixtureUuid(NS, 3);
const OWNER_ID = fixtureUuid(NS, 10);
const DOCTOR_ID = fixtureUuid(NS, 11);

const PAT_HOMONYM_1 = fixtureUuid(NS, 20);
const PAT_HOMONYM_2 = fixtureUuid(NS, 21);
const PAT_DEDUP_EXACT = fixtureUuid(NS, 22);
const PAT_MULTISET = fixtureUuid(NS, 23);

const APPT_H1_SRC = fixtureUuid(NS, 30);
const APPT_H1_NEXT = fixtureUuid(NS, 31);
const APPT_H2_SRC = fixtureUuid(NS, 32);
const APPT_H2_NEXT = fixtureUuid(NS, 33);
const APPT_EXACT_SRC = fixtureUuid(NS, 34);
const APPT_EXACT_NEXT = fixtureUuid(NS, 35);
const APPT_MS_SRC = fixtureUuid(NS, 36);
const APPT_MS_NEXT = fixtureUuid(NS, 37);

const VISIT_H1 = fixtureUuid(NS, 40);
const VISIT_H2 = fixtureUuid(NS, 41);
const VISIT_EXACT = fixtureUuid(NS, 42);
const VISIT_MS = fixtureUuid(NS, 43);

describe("Batch488: rebookingRoutes keyset batching & UUID/multiset homonym dedup (6G PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Однофамильцы B488",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Основной филиал B488",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец B488",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Петров А.А.",
					role: "doctor",
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PAT_HOMONYM_1,
					organizationId: ORG_ID,
					fullName: "Иванов Иван Иванович",
				},
				{
					id: PAT_HOMONYM_2,
					organizationId: ORG_ID,
					fullName: "Иванов Иван Иванович",
				},
				{
					id: PAT_DEDUP_EXACT,
					organizationId: ORG_ID,
					fullName: "Соколова Елена Сергеевна",
				},
				{
					id: PAT_MULTISET,
					organizationId: ORG_ID,
					fullName: "Смирнов Алексей Олегович",
				},
			]);

			const day = "2026-12-20";
			const srcSlots = [
				{ id: APPT_H1_SRC, pat: PAT_HOMONYM_1, visit: VISIT_H1, start: `${day}T09:00:00.000Z`, end: `${day}T09:40:00.000Z`, nextId: APPT_H1_NEXT, nextStart: "2026-12-27T09:00:00.000Z", nextEnd: "2026-12-27T09:30:00.000Z" },
				{ id: APPT_H2_SRC, pat: PAT_HOMONYM_2, visit: VISIT_H2, start: `${day}T10:00:00.000Z`, end: `${day}T10:40:00.000Z`, nextId: APPT_H2_NEXT, nextStart: "2026-12-27T10:00:00.000Z", nextEnd: "2026-12-27T10:30:00.000Z" },
				{ id: APPT_EXACT_SRC, pat: PAT_DEDUP_EXACT, visit: VISIT_EXACT, start: `${day}T11:00:00.000Z`, end: `${day}T11:40:00.000Z`, nextId: APPT_EXACT_NEXT, nextStart: "2026-12-27T11:00:00.000Z", nextEnd: "2026-12-27T11:30:00.000Z" },
				{ id: APPT_MS_SRC, pat: PAT_MULTISET, visit: VISIT_MS, start: `${day}T12:00:00.000Z`, end: `${day}T12:40:00.000Z`, nextId: APPT_MS_NEXT, nextStart: "2026-12-27T12:00:00.000Z", nextEnd: "2026-12-27T12:30:00.000Z" },
			] as const;

			const srcCreated = new Date("2026-12-19T09:00:00.000Z");
			const nextCreated = new Date("2026-12-20T12:45:00.000Z"); // >= last slot end, +5 min per slot below

			await tx.insert(appointments).values(
				srcSlots.flatMap((s) => {
					const sStart = new Date(s.start);
					const sEnd = new Date(s.end);
					const nCreated = new Date(sEnd.getTime() + 5 * 60_000);
					return [
						{ id: s.id, organizationId: ORG_ID, patientId: s.pat, doctorUserId: DOCTOR_ID, chairId: CHAIR_ID, startsAt: sStart, endsAt: sEnd, status: "completed", createdAt: srcCreated },
						{ id: s.nextId, organizationId: ORG_ID, patientId: s.pat, doctorUserId: DOCTOR_ID, chairId: CHAIR_ID, startsAt: new Date(s.nextStart), endsAt: new Date(s.nextEnd), status: "planned", createdAt: nCreated },
					];
				}),
			);

			await tx.insert(visits).values(
				srcSlots.map((s) => {
					const sStart = new Date(s.start);
					const sEnd = new Date(s.end);
					return { id: s.visit, organizationId: ORG_ID, patientId: s.pat, appointmentId: s.id, status: "signed", signedAt: sEnd, createdAt: sStart, updatedAt: sEnd };
				}),
			);

			await tx.insert(rebookingConversionRules).values([
				// Exact duplicate for PAT_DEDUP_EXACT -> MUST be deduplicated (1 -> 0)
				{
					organizationId: ORG_ID,
					patientName: "Соколова Елена Сергеевна",
					rebookedBy: "Врач Петров А.А.",
					timeDeltaMinutes: 5,
					creditedRole: "doctor",
					appointmentDate: "2026-12-27",
					createdAt: nextCreated,
				},
				// Homonym manual rule with different timeDeltaMinutes -> MUST NOT collapse with computed homonyms!
				{
					organizationId: ORG_ID,
					patientName: "Иванов Иван Иванович",
					rebookedBy: "Врач Петров А.А.",
					timeDeltaMinutes: 12,
					creditedRole: "doctor",
					appointmentDate: "2026-12-27",
					createdAt: nextCreated,
				},
				// Two identical manual rules for PAT_MULTISET -> 1 consumed by computed event, 1 retained!
				{
					organizationId: ORG_ID,
					patientName: "Смирнов Алексей Олегович",
					rebookedBy: "Врач Петров А.А.",
					timeDeltaMinutes: 5,
					creditedRole: "doctor",
					appointmentDate: "2026-12-27",
					createdAt: nextCreated,
				},
				{
					organizationId: ORG_ID,
					patientName: "Смирнов Алексей Олегович",
					rebookedBy: "Врач Петров А.А.",
					timeDeltaMinutes: 5,
					creditedRole: "doctor",
					appointmentDate: "2026-12-27",
					createdAt: nextCreated,
				},
			]);
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);
		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец B488", role: "owner" },
			})
		).staffToken;

		app = createTenantTestApp();
		await app.register(registerRebookingRoutes);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("keeps homonym patients distinct by UUID and uses multiset matching for legacy rules", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?startDate=2026-12-01&endDate=2026-12-31",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
			},
		});
		assert.equal(res.statusCode, 200, res.body);

		const data = res.json<{
			data: {
				summary: {
					totalCompletedVisits: number;
					totalRebookings: number;
					doctorRebookingsCount: number;
					adminRebookingsCount: number;
					isTruncated: boolean;
				};
				events: Array<{ patientId: string | null; visitId: string | null; patientName: string }>;
				records: Array<{ patientId: string | null; visitId: string | null; patientName: string; timeDeltaMinutes: number }>;
			};
		}>().data;

		assert.equal(data.summary.isTruncated, false);
		assert.equal(data.summary.totalCompletedVisits, 4);
		assert.equal(data.events.length, 4);

		// Homonyms have distinct patientIds and visitIds in computed events
		const homonymEvents = data.events.filter((e) => e.patientName === "Иванов Иван Иванович");
		assert.equal(homonymEvents.length, 2);
		assert.equal(new Set(homonymEvents.map((e) => e.patientId)).size, 2);
		assert.equal(new Set(homonymEvents.map((e) => e.visitId)).size, 2);

		// Total records = 4 computed events + 1 homonym manual rule (delta 12) + 1 retained multiset rule (2 - 1) = 6
		// Exact duplicate rule for "Соколова Елена Сергеевна" MUST be deduplicated (stays 1).
		assert.equal(data.summary.totalRebookings, 6);
		assert.equal(data.summary.doctorRebookingsCount, 6);
		assert.equal(data.summary.adminRebookingsCount, 0);
		assert.equal(data.records.length, 6);

		const sokolovaRecords = data.records.filter((r) => r.patientName === "Соколова Елена Сергеевна");
		assert.equal(sokolovaRecords.length, 1);

		const homonymRecords = data.records.filter((r) => r.patientName === "Иванов Иван Иванович");
		assert.equal(homonymRecords.length, 3);
		assert.equal(homonymRecords.some((r) => r.timeDeltaMinutes === 12), true);

		const smirnovRecords = data.records.filter((r) => r.patientName === "Смирнов Алексей Олегович");
		assert.equal(smirnovRecords.length, 2);
	});
});
