/**
 * telephonyCallerLookup.test.ts
 *
 * Fastify route & service integration tests for /api/telephony/lookup:
 * - PostgreSQL 18 tenant-isolated CTI Screen Pop caller lookup (<15ms index resolution)
 * - Returns demographics, debt/balance, upcoming visits, somatic alerts, treatment plans
 * - Graceful fallback for unknown callers (found: false)
 * - Strict tenant isolation (org-A cannot see org-B patients)
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import { appointments, clinics, organizations, patients, users } from "../../db/schema.js";
import { normalizePhoneNumber, resolveWebhookOrgId, telephonyRoutes } from "../../routes/telephony/index.js";
import { CallerLookupService } from "../../services/telephony/callerLookupService.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "telephonyLookupCaller";
const ORG_A_ID = fixtureUuid(NAMESPACE, 1);
const ORG_B_ID = fixtureUuid(NAMESPACE, 2);
const STAFF_A_ID = fixtureUuid(NAMESPACE, 3);
const STAFF_B_ID = fixtureUuid(NAMESPACE, 99);
const DOCTOR_A_ID = fixtureUuid(NAMESPACE, 4);
const PATIENT_A_ID = fixtureUuid(NAMESPACE, 5);
const APPT_A_ID = fixtureUuid(NAMESPACE, 6);
const CHILD_A_ID = fixtureUuid(NAMESPACE, 77);

describe("CTI Telephony /api/telephony/lookup and CallerLookupService", () => {
	let app: FastifyInstance;
	let staffTokenA = "";
	let staffTokenB = "";
	let databaseReady = true;

	before(async () => {
		process.env.NODE_ENV = "test";
		delete process.env.TELEPHONY_WEBHOOK_SECRET;
		delete process.env.DENTE_WEBHOOK_SECRET;

		try {
			await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseReady = false;
		}

		if (databaseReady) {
			try {
				await withFixtureTenant(ORG_A_ID, async () => {
					await db.insert(organizations).values({
						id: ORG_A_ID,
						name: "Клиника А — CTI Lookup",
					});
					await db.insert(users).values([
						{
							id: STAFF_A_ID,
							organizationId: ORG_A_ID,
							fullName: "Администратор А",
							role: "admin",
							isActive: true,
						},
						{
							id: DOCTOR_A_ID,
							organizationId: ORG_A_ID,
							fullName: "Д-р Смирнов А.А.",
							role: "doctor",
							isActive: true,
						},
					]);
					await db.insert(patients).values({
						id: PATIENT_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Кузнецов Алексей Петрович",
						phone: "+79998881122",
						notes: "Аллергия на лидокаин. Острая боль в области зуба 46.",
					});
					const futureDate = new Date(Date.now() + 24 * 3600 * 1000);
					await db.insert(appointments).values({
						id: APPT_A_ID,
						organizationId: ORG_A_ID,
						patientId: PATIENT_A_ID,
						doctorUserId: DOCTOR_A_ID,
						startsAt: futureDate,
						endsAt: new Date(Date.now() + 25 * 3600 * 1000),
						status: "confirmed",
					});
				});

				await withFixtureTenant(ORG_B_ID, async () => {
					await db.insert(organizations).values({
						id: ORG_B_ID,
						name: "Клиника Б — Изолированная",
					});
					await db.insert(users).values({
						id: STAFF_B_ID,
						organizationId: ORG_B_ID,
						fullName: "Администратор Б",
						role: "admin",
						isActive: true,
					});
				});
			} catch (error) {
				if (!isDatabaseUnavailable(error)) throw error;
				databaseReady = false;
			}
		}

		if (databaseReady) {
			const sessionA = await issueStaffSession({
				organizationId: ORG_A_ID,
				user: {
					id: STAFF_A_ID,
					fullName: "Администратор А",
					role: "admin",
				},
			});
			staffTokenA = sessionA.staffToken;
			const sessionB = await issueStaffSession({
				organizationId: ORG_B_ID,
				user: {
					id: STAFF_B_ID,
					fullName: "Администратор Б",
					role: "admin",
				},
			});
			staffTokenB = sessionB.staffToken;
		}

		app = createTenantTestApp();
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		await app.register(telephonyRoutes, { prefix: "/api/v1/telephony" });
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(STAFF_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(STAFF_B_ID, ORG_B_ID);
		if (app) await app.close();
		if (databaseReady) {
			try {
				await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
			} catch (err) {
				console.warn("[telephonyCallerLookup] fixture cleanup failed:", err);
			}
		}
	});

	test("1. Returns default empty result with found: false for unknown caller", async () => {
		const result = await CallerLookupService.lookupCaller({
			organizationId: ORG_A_ID,
			phone: "+79000000000",
		});
		assert.equal(result.found, false);
		assert.equal(result.patient, null);
		assert.equal(result.financialSummary.balanceRub, null);
		assert.equal(result.financialSummary.debtRub, null);
		assert.equal(result.financialSummary.formattedBalance, "—");
		assert.equal(result.financialSummary.formattedDebt, "—");
		assert.equal(result.activeTreatmentPlan.formattedTotalCost, "—");
		assert.equal(result.somaticAlerts.length, 0);
	});

	test("2. Successfully resolves caller via /api/telephony/lookup HTTP route", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		const response = await app.inject({
			method: "GET",
			url: "/api/telephony/lookup?phone=%2B79998881122",
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});

		assert.equal(response.statusCode, 200);
		const json = JSON.parse(response.body);
		assert.equal(json.found, true);
		assert.equal(json.patient.id, PATIENT_A_ID);
		assert.equal(json.patient.fullName, "Кузнецов Алексей Петрович");
		assert.ok(json.somaticAlerts.length > 0, "Must extract somatic alerts from patient notes");
		assert.ok(json.somaticAlerts.some((a: { label: string }) => a.label.includes("лидокаин")));

		// Mandate 8s: Also verify GET /api/v1/telephony/lookup route alias
		const v1Response = await app.inject({
			method: "GET",
			url: "/api/v1/telephony/lookup?phone=%2B79998881122",
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});
		assert.equal(v1Response.statusCode, 200);
		const v1Json = JSON.parse(v1Response.body);
		assert.equal(v1Json.found, true);
		assert.equal(v1Json.patient.id, PATIENT_A_ID);
	});

	test("3. Resolves caller via canonical /api/telephony/lookup with 8-prefix phone", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		const response = await app.inject({
			method: "GET",
			url: "/api/telephony/lookup?phone=89998881122",
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});

		assert.equal(response.statusCode, 200);
		const json = JSON.parse(response.body);
		assert.equal(json.found, true);
		assert.equal(json.patient.id, PATIENT_A_ID);
		assert.ok(json.upcomingAppointment !== null, "Must resolve upcoming appointment");
	});

	test("4. Enforces strict tenant isolation: Org B cannot find Org A patient", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		const response = await app.inject({
			method: "GET",
			url: "/api/telephony/lookup?phone=%2B79998881122",
			headers: {
				"x-dente-staff-token": staffTokenB,
			},
		});

		assert.equal(response.statusCode, 200);
		const json = JSON.parse(response.body);
		assert.equal(json.found, false, "Tenant B must NOT see Tenant A's patient");
		assert.equal(json.patient, null);
	});

	test("5. Resolves caller by 7-digit local phone number suffix (E.164 and urban numbers)", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		// Patient phone is +79998881122. Incoming call is 7-digit urban suffix 8881122
		const response = await app.inject({
			method: "GET",
			url: "/api/telephony/lookup?phone=8881122",
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});

		assert.equal(response.statusCode, 200);
		const json = JSON.parse(response.body);
		assert.equal(json.found, true, "Must match patient by 7-digit suffix");
		assert.equal(json.patient.id, PATIENT_A_ID);
		assert.equal(json.patient.fullName, "Кузнецов Алексей Петрович");
	});

	test("6. Returns familyMembers when multiple relatives share the same phone", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		await withFixtureTenant(ORG_A_ID, async () => {
			await db.insert(patients).values({
				id: CHILD_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Кузнецов Иван Алексеевич",
				phone: "+79998881122",
				administrativeProfile: { familyRelation: "Сын" },
			});
		});

		const result = await CallerLookupService.lookupCaller({
			organizationId: ORG_A_ID,
			phone: "+79998881122",
		});

		assert.equal(result.found, true);
		assert.ok(result.familyMembers, "Must return familyMembers array");
		assert.equal(result.familyMembers.length, 2, "Must contain both parent and child cards");
		const ids = result.familyMembers.map((m) => m.id);
		assert.ok(ids.includes(PATIENT_A_ID));
		assert.ok(ids.includes(CHILD_A_ID));
	});

	test("7. Legacy /api/telephony/lookup-caller alias is removed (404) while canonical /api/telephony/lookup works", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		const legacyRes = await app.inject({
			method: "GET",
			url: "/api/telephony/lookup-caller?phone=%2B79998881122",
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});
		assert.equal(legacyRes.statusCode, 404);

		const response = await app.inject({
			method: "GET",
			url: "/api/telephony/lookup?phone=%2B79998881122",
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});

		assert.equal(response.statusCode, 200);
		const json = JSON.parse(response.body);
		assert.equal(json.found, true);
		assert.ok(json.patient.id === PATIENT_A_ID || json.patient.id === CHILD_A_ID);
		assert.equal(json.familyMembers?.length, 2);
	});

	test("8. Canonical outbound route /outbound-call is active while legacy /outbound alias is removed (404)", async () => {
		// Verify legacy /outbound alias is removed (404)
		const res1 = await app.inject({
			method: "POST",
			url: "/api/telephony/outbound",
			headers: { "x-dente-staff-token": staffTokenA },
			body: { phone: "+79991234567" },
		});
		assert.equal(res1.statusCode, 404, "Legacy /outbound alias must return 404 after 2FP removal");

		// Verify /outbound-call route exists (not 404)
		const res2 = await app.inject({
			method: "POST",
			url: "/api/telephony/outbound-call",
			headers: { "x-dente-staff-token": staffTokenA },
			body: { phone: "+79991234567" },
		});
		assert.notEqual(res2.statusCode, 404, "Canonical /outbound-call must be registered");
	});

	test("9. resolveWebhookOrgId verifies routeOrgId existence in organizations table", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		const targetPhone = normalizePhoneNumber("+79991234567");

		// Existing organization -> resolves successfully
		const resolvedExisting = await resolveWebhookOrgId(ORG_A_ID, targetPhone);
		assert.equal(resolvedExisting, ORG_A_ID);

		// Non-existent organization UUID -> returns null (closes multi-tenant hole)
		const nonExistentOrgId = fixtureUuid(NAMESPACE, 999);
		const resolvedNonExistent = await resolveWebhookOrgId(nonExistentOrgId, targetPhone);
		assert.equal(resolvedNonExistent, null);
	});

	test("10. resolveWebhookOrgId prevents collision when multiple organizations share a phone", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		const sharedPhone = "+74959998877";
		const normSharedPhone = normalizePhoneNumber(sharedPhone);

		// Insert clinics with the same phone in both ORG_A and ORG_B
		await withFixtureTenant(ORG_A_ID, async () => {
			await db.insert(clinics).values({
				organizationId: ORG_A_ID,
				name: "Филиал Клиники А",
				phone: sharedPhone,
			});
		});

		await withFixtureTenant(ORG_B_ID, async () => {
			await db.insert(clinics).values({
				organizationId: ORG_B_ID,
				name: "Филиал Клиники Б (коллизия)",
				phone: sharedPhone,
			});
		});

		// Without routeOrgId, shared phone matches 2 distinct orgs -> must return null (collision protection)
		const resolvedCollision = await resolveWebhookOrgId(undefined, normSharedPhone);
		assert.equal(resolvedCollision, null, "Must reject collision when multiple orgs share the phone");
	});

	test("11. CallerLookupService reads clinic.timezone from PG18 and forwards it into upcomingAppointment and lastVisitSummary (3 TZ midnight split)", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна для telephonyCallerLookup");

		const ORG_MSK = fixtureUuid(NAMESPACE, 111);
		const ORG_VVO = fixtureUuid(NAMESPACE, 112);
		const DOC_MSK = fixtureUuid(NAMESPACE, 113);
		const DOC_VVO = fixtureUuid(NAMESPACE, 114);
		const PAT_MSK = fixtureUuid(NAMESPACE, 115);
		const PAT_VVO = fixtureUuid(NAMESPACE, 116);
		const phone = "+79145550099";
		const nowIso = "2026-12-31T20:30:00.000Z"; // MSK 31 Dec 23:30, VVO 1 Jan 06:30
		const upcomingInstant = new Date("2026-12-31T21:30:00.000Z"); // MSK 1 Jan 00:30 (tomorrow), VVO 1 Jan 07:30 (today)
		const pastInstant = new Date("2026-12-31T20:15:00.000Z"); // MSK 31 Dec 23:15, VVO 1 Jan 06:15

		try {
			await purgeFixtureOrganizations([ORG_MSK, ORG_VVO]);
			await withFixtureTenant(ORG_MSK, async () => {
				await db.insert(organizations).values({ id: ORG_MSK, name: "Клиника МСК TZ" });
				await db.insert(clinics).values({ organizationId: ORG_MSK, name: "Филиал МСК", timezone: "Europe/Moscow" });
				await db.insert(users).values({ id: DOC_MSK, organizationId: ORG_MSK, fullName: "Орлова МСК", role: "doctor", isActive: true });
				await db.insert(patients).values({ id: PAT_MSK, organizationId: ORG_MSK, fullName: "Пациент МСК", phone });
				await db.insert(appointments).values([
					{ id: fixtureUuid(NAMESPACE, 121), organizationId: ORG_MSK, patientId: PAT_MSK, doctorUserId: DOC_MSK, startsAt: pastInstant, endsAt: new Date(pastInstant.getTime() + 1800_000), status: "completed" },
					{ id: fixtureUuid(NAMESPACE, 122), organizationId: ORG_MSK, patientId: PAT_MSK, doctorUserId: DOC_MSK, startsAt: upcomingInstant, endsAt: new Date(upcomingInstant.getTime() + 1800_000), status: "planned" },
				]);
			});
			await withFixtureTenant(ORG_VVO, async () => {
				await db.insert(organizations).values({ id: ORG_VVO, name: "Клиника ВЛК TZ" });
				await db.insert(clinics).values({ organizationId: ORG_VVO, name: "Филиал ВЛК", timezone: "Asia/Vladivostok" });
				await db.insert(users).values({ id: DOC_VVO, organizationId: ORG_VVO, fullName: "Орлова ВЛК", role: "doctor", isActive: true });
				await db.insert(patients).values({ id: PAT_VVO, organizationId: ORG_VVO, fullName: "Пациент ВЛК", phone });
				await db.insert(appointments).values([
					{ id: fixtureUuid(NAMESPACE, 123), organizationId: ORG_VVO, patientId: PAT_VVO, doctorUserId: DOC_VVO, startsAt: pastInstant, endsAt: new Date(pastInstant.getTime() + 1800_000), status: "completed" },
					{ id: fixtureUuid(NAMESPACE, 124), organizationId: ORG_VVO, patientId: PAT_VVO, doctorUserId: DOC_VVO, startsAt: upcomingInstant, endsAt: new Date(upcomingInstant.getTime() + 1800_000), status: "planned" },
				]);
			});

			const resMsk = await CallerLookupService.lookupCaller({ organizationId: ORG_MSK, phone, nowIso });
			const resVvo = await CallerLookupService.lookupCaller({ organizationId: ORG_VVO, phone, nowIso });

			assert.equal(resMsk.found, true);
			assert.equal(resMsk.upcomingAppointment?.isToday, false);
			assert.equal(resMsk.upcomingAppointment?.isTomorrow, true);
			assert.equal(resMsk.upcomingAppointment?.formattedTime, "00:30");
			assert.ok(resMsk.lastVisitSummary?.formattedLastVisit.includes("31 дек. 2026"), resMsk.lastVisitSummary?.formattedLastVisit);
			assert.ok(resMsk.lastVisitSummary?.formattedLastVisit.includes("23:15"), resMsk.lastVisitSummary?.formattedLastVisit);

			assert.equal(resVvo.found, true);
			assert.equal(resVvo.upcomingAppointment?.isToday, true);
			assert.equal(resVvo.upcomingAppointment?.isTomorrow, false);
			assert.equal(resVvo.upcomingAppointment?.formattedTime, "07:30");
			assert.ok(resVvo.lastVisitSummary?.formattedLastVisit.includes("1 янв. 2027"), resVvo.lastVisitSummary?.formattedLastVisit);
			assert.ok(resVvo.lastVisitSummary?.formattedLastVisit.includes("06:15"), resVvo.lastVisitSummary?.formattedLastVisit);

			// Samara (+4): now=1 Jan 00:30, appt=1 Jan 01:30 -> today, past=1 Jan 00:15
			const ORG_SAM = fixtureUuid(NAMESPACE, 117);
			try {
				await purgeFixtureOrganizations([ORG_SAM]);
				await withFixtureTenant(ORG_SAM, async () => {
					await db.insert(organizations).values({ id: ORG_SAM, name: "Клиника САМ TZ" });
					await db.insert(clinics).values({ organizationId: ORG_SAM, name: "Филиал САМ", timezone: "Europe/Samara" });
					await db.insert(users).values({ id: fixtureUuid(NAMESPACE, 118), organizationId: ORG_SAM, fullName: "Орлова САМ", role: "doctor", isActive: true });
					await db.insert(patients).values({ id: fixtureUuid(NAMESPACE, 119), organizationId: ORG_SAM, fullName: "Пациент САМ", phone });
					await db.insert(appointments).values([
						{ id: fixtureUuid(NAMESPACE, 125), organizationId: ORG_SAM, patientId: fixtureUuid(NAMESPACE, 119), doctorUserId: fixtureUuid(NAMESPACE, 118), startsAt: pastInstant, endsAt: new Date(pastInstant.getTime() + 1800_000), status: "completed" },
						{ id: fixtureUuid(NAMESPACE, 126), organizationId: ORG_SAM, patientId: fixtureUuid(NAMESPACE, 119), doctorUserId: fixtureUuid(NAMESPACE, 118), startsAt: upcomingInstant, endsAt: new Date(upcomingInstant.getTime() + 1800_000), status: "planned" },
					]);
				});
				const resSam = await CallerLookupService.lookupCaller({ organizationId: ORG_SAM, phone, nowIso });
				assert.equal(resSam.found, true);
				assert.equal(resSam.upcomingAppointment?.isToday, true);
				assert.equal(resSam.upcomingAppointment?.formattedTime, "01:30");
				assert.ok(resSam.lastVisitSummary?.formattedLastVisit.includes("1 янв. 2027"), resSam.lastVisitSummary?.formattedLastVisit);
				assert.ok(resSam.lastVisitSummary?.formattedLastVisit.includes("00:15"), resSam.lastVisitSummary?.formattedLastVisit);
			} finally {
				await purgeFixtureOrganizations([ORG_SAM]);
			}
		} finally {
			await purgeFixtureOrganizations([ORG_MSK, ORG_VVO]);
		}
	});
});
