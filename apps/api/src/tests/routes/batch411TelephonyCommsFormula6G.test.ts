import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7, isValidUuid } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { db } from "../../db/client.js";
import {
	buildContactablePatientWhereClause,
	loadNonContactablePatients,
} from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import {
	clinics,
	communicationOutbox,
	communicationSettings,
	communicationTasks,
	communicationTemplates,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patientImplantInstallations,
	patientRecalls,
	patients,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import {
	registerDocumentTemplateRoutes,
} from "../../routes/documentTemplates.js";
import {
	renderEscapedDocumentTemplateHtml,
} from "../../routes/documentTemplatesModules/templateRenderAndPreviewRoutes.js";
import { handleAsteriskAmiEvent } from "../../routes/telephony/sip/handleAsteriskAmiEvent.js";
import { getAudioCachePath } from "../../routes/telephony/telephonyRecordingStreamHandler.js";
import { telephonyOutboxService } from "../../services/telephonyOutboxService.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { scheduleAppointmentReminders } from "../../services/communications/appointmentReminders.js";
import { resolveAudience } from "../../services/communications/audience.js";
import { dispatchDueCareTasks } from "../../services/communications/dispatchWorker.js";
import {
	dispatchDueMessages,
	enqueueMessage,
	processRow,
} from "../../services/communications/dispatch/dispatcherCore.js";
import { DEFAULT_COMMUNICATION_SETTINGS } from "../../services/communications/dispatch/types.js";
import { findRecallCandidates } from "../../services/patients/recallCandidates.js";
import {
	syncRecallOnAppointmentCompleted,
	syncRecallOnVisitCompleted,
} from "../../services/patients/recallSyncService.js";
import { rankWaitlistCandidatesForOffer } from "../../services/revenue/gapFiller/waitlistCandidateRanker.js";
import { appointmentWaitlists } from "../../db/schema.js";
import { appointments } from "../../db/schema.js";
import { findActivePatientByPhoneInTx } from "../../services/telephony/telephonyPatientLookup.js";
import { resolveOrgTelephonySecrets } from "../../services/telephony/telephonySecurity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch411TelephonyCommsFormula";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const DOCTOR_A = fixtureUuid(NS, 11);
const DOCTOR_B = fixtureUuid(NS, 12);

const P_ACTIVE = fixtureUuid(NS, 21);
const P_DECEASED = fixtureUuid(NS, 22);
const P_BLACKLISTED = fixtureUuid(NS, 23);
const P_MERGED = fixtureUuid(NS, 24);
const P_ARCHIVED = fixtureUuid(NS, 25);
const P_DECEASED_LOWER = fixtureUuid(NS, 26);
const P_FOREIGN_B = fixtureUuid(NS, 27);
const P_RECALL_IMPLANT = fixtureUuid(NS, 28);
const P_RECALL_ENDO = fixtureUuid(NS, 29);
const P_RECALL_ACTIVE = fixtureUuid(NS, 30);
const P_RECALL_DECEASED = fixtureUuid(NS, 31);
const P_RECALL_BLACKLISTED = fixtureUuid(NS, 32);
const P_RECALL_MERGED = fixtureUuid(NS, 33);
const P_RECALL_ARCHIVED = fixtureUuid(NS, 34);

const APPT_ACTIVE = fixtureUuid(NS, 40);
const APPT_DECEASED = fixtureUuid(NS, 41);
const APPT_BLACKLISTED = fixtureUuid(NS, 42);
const APPT_MERGED = fixtureUuid(NS, 43);
const APPT_ARCHIVED = fixtureUuid(NS, 44);
const APPT_STATUS_ARRIVED = fixtureUuid(NS, 45);
const APPT_STATUS_IN_TREATMENT = fixtureUuid(NS, 46);
const APPT_STATUS_COMPLETED = fixtureUuid(NS, 47);
const APPT_STATUS_CANCELLED = fixtureUuid(NS, 48);
const APPT_STATUS_NO_SHOW = fixtureUuid(NS, 49);
const APPT_STATUS_CONFIRMED = fixtureUuid(NS, 50);
const APPT_STATUS_MISSING = fixtureUuid(NS, 51);
const APPT_PAST_ACTIVE = fixtureUuid(NS, 60);
const APPT_PAST_DECEASED = fixtureUuid(NS, 61);
const APPT_PAST_BLACKLISTED = fixtureUuid(NS, 62);
const APPT_PAST_MERGED = fixtureUuid(NS, 63);
const APPT_PAST_ARCHIVED = fixtureUuid(NS, 64);
const APPT_PAST_RECALL_ACTIVE = fixtureUuid(NS, 67);
const APPT_SYNC_IMPLANT = fixtureUuid(NS, 65);
const VISIT_SYNC_ENDO = fixtureUuid(NS, 66);

const TEMPLATE_SMS_A = fixtureUuid(NS, 80);
const TEST_SECRET = "batch411-auth-secret-material-".padEnd(48, "b");

describe("Batch 411: Telephony UUID/Lookup, Comms Contactability, Recall Isolation, Formula XSS", () => {
	let app: FastifyInstance;
	let doctorHeaders: Record<string, string> = {};
	let databaseAvailable = true;
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	const now = new Date();
	const apptIn24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
	const tenMonthsAgo = new Date(now.getTime() - 300 * 24 * 60 * 60 * 1000);

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		app = createTenantTestApp();
		await registerDocumentTemplateRoutes(app);

		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_A,
					name: "Клиника Batch411 A",
					workspaceFeatureFlags: {
						telephony: { webhookSecret: "org-a-webhook-secret" },
					},
				});
				await tx.insert(clinics).values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал A",
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values({
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач Тестовый A",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				});
				await tx.insert(patients).values([
					{
						id: P_ACTIVE,
						organizationId: ORG_A,
						fullName: "Активный Пациент",
						phone: "+7 (916) 411-00-01",
						status: "active",
					},
					{
						id: P_DECEASED,
						organizationId: ORG_A,
						fullName: "Умерший АктивнаяКарта",
						phone: "+7 (916) 411-00-02",
						status: "active",
					},
					{
						id: P_BLACKLISTED,
						organizationId: ORG_A,
						fullName: "ЧёрныйСписок АктивнаяКарта",
						phone: "+7 (916) 411-00-03",
						status: "active",
					},
					{
						id: P_MERGED,
						organizationId: ORG_A,
						fullName: "Объединённый Дубль",
						phone: "+7 (916) 411-00-01",
						status: "active",
						mergedIntoPatientId: P_ACTIVE,
					},
					{
						id: P_ARCHIVED,
						organizationId: ORG_A,
						fullName: "Архивный Пациент",
						phone: "+7 (916) 411-00-05",
						status: "archived",
					},
					{
						id: P_DECEASED_LOWER,
						organizationId: ORG_A,
						fullName: "Умерший НижнийРегистр",
						phone: "+7 (916) 411-00-06",
						status: "active",
					},
					{
						id: P_RECALL_IMPLANT,
						organizationId: ORG_A,
						fullName: "Пациент Имплантация",
						phone: "+7 (916) 411-00-08",
						status: "active",
					},
					{
						id: P_RECALL_ENDO,
						organizationId: ORG_A,
						fullName: "Пациент Эндодонтия",
						phone: "+7 (916) 411-00-09",
						status: "active",
					},
					{
						id: P_RECALL_ACTIVE,
						organizationId: ORG_A,
						fullName: "Активный Рекол",
						phone: "+7 (916) 411-00-10",
						status: "active",
					},
					{
						id: P_RECALL_DECEASED,
						organizationId: ORG_A,
						fullName: "Умерший РеколБезБудущего",
						phone: "+7 (916) 411-00-11",
						status: "active",
					},
					{
						id: P_RECALL_BLACKLISTED,
						organizationId: ORG_A,
						fullName: "ЧёрныйСписок РеколБезБудущего",
						phone: "+7 (916) 411-00-12",
						status: "active",
					},
					{
						id: P_RECALL_MERGED,
						organizationId: ORG_A,
						fullName: "Дубль РеколБезБудущего",
						phone: "+7 (916) 411-00-13",
						status: "active",
						mergedIntoPatientId: P_RECALL_ACTIVE,
					},
					{
						id: P_RECALL_ARCHIVED,
						organizationId: ORG_A,
						fullName: "Архив РеколБезБудущего",
						phone: "+7 (916) 411-00-14",
						status: "archived",
					},
				]);

				await tx.insert(patientArchiveReasonsAndBlacklists).values([
					{
						organizationId: ORG_A,
						patientId: P_DECEASED,
						patientName: "Умерший АктивнаяКарта",
						reasonCode: "DECEASED",
						isBlacklisted: false,
						isBookingBlocked: true,
					},
					{
						organizationId: ORG_A,
						patientId: P_DECEASED_LOWER,
						patientName: "Умерший НижнийРегистр",
						reasonCode: "deceased",
						isBlacklisted: false,
						isBookingBlocked: true,
					},
					{
						organizationId: ORG_A,
						patientId: P_BLACKLISTED,
						patientName: "ЧёрныйСписок АктивнаяКарта",
						reasonCode: "STAFF_THREAT_CONFLICT",
						isBlacklisted: true,
						isBookingBlocked: true,
					},
					{
						organizationId: ORG_A,
						patientId: P_RECALL_DECEASED,
						patientName: "Умерший РеколБезБудущего",
						reasonCode: "DECEASED",
						isBlacklisted: false,
						isBookingBlocked: true,
					},
					{
						organizationId: ORG_A,
						patientId: P_RECALL_BLACKLISTED,
						patientName: "ЧёрныйСписок РеколБезБудущего",
						reasonCode: "STAFF_THREAT_CONFLICT",
						isBlacklisted: true,
						isBookingBlocked: true,
					},
					// Row with NULL patient_id must never poison active patients in NOT EXISTS / IN checks
					{
						organizationId: ORG_A,
						patientId: null,
						patientName: "Анонимная Блокировка",
						reasonCode: "STAFF_THREAT_CONFLICT",
						isBlacklisted: true,
						isBookingBlocked: true,
					},
				]);

				const slot = (
					id: string,
					patientId: string,
					status: typeof appointments.$inferInsert["status"],
					startsAt: Date,
					offsetMinutes = 0,
				) => {
					const s = new Date(startsAt.getTime() + offsetMinutes * 60_000);
					return {
						id,
						organizationId: ORG_A,
						patientId,
						doctorUserId: DOCTOR_A,
						status,
						startsAt: s,
						endsAt: new Date(s.getTime() + 10 * 60_000),
					};
				};

				await tx.insert(appointments).values([
					// Strictly inside [now + 24h - 90m, now + 24h] so every restricted patient hits the reminder filter
					slot(APPT_ACTIVE, P_ACTIVE, "planned", apptIn24h, -15),
					slot(APPT_DECEASED, P_DECEASED, "planned", apptIn24h, -30),
					slot(APPT_BLACKLISTED, P_BLACKLISTED, "planned", apptIn24h, -45),
					slot(APPT_MERGED, P_MERGED, "planned", apptIn24h, -60),
					slot(APPT_ARCHIVED, P_ARCHIVED, "planned", apptIn24h, -75),
					slot(APPT_STATUS_ARRIVED, P_ACTIVE, "arrived", apptIn24h, 90),
					slot(APPT_STATUS_IN_TREATMENT, P_ACTIVE, "in_treatment", apptIn24h, 120),
					slot(APPT_STATUS_COMPLETED, P_ACTIVE, "completed", apptIn24h, 150),
					slot(APPT_STATUS_CANCELLED, P_ACTIVE, "cancelled", apptIn24h, 180),
					slot(APPT_STATUS_NO_SHOW, P_ACTIVE, "no_show", apptIn24h, 210),
					slot(APPT_STATUS_CONFIRMED, P_ACTIVE, "confirmed", apptIn24h, 240),
					// Past completed appointments for recallCandidates (dedicated patients with 0 future bookings)
					slot(APPT_PAST_ACTIVE, P_RECALL_ACTIVE, "completed", tenMonthsAgo, 0),
					slot(APPT_PAST_DECEASED, P_RECALL_DECEASED, "completed", tenMonthsAgo, 15),
					slot(APPT_PAST_BLACKLISTED, P_RECALL_BLACKLISTED, "completed", tenMonthsAgo, 30),
					slot(APPT_PAST_MERGED, P_RECALL_MERGED, "completed", tenMonthsAgo, 45),
					slot(APPT_PAST_ARCHIVED, P_RECALL_ARCHIVED, "completed", tenMonthsAgo, 60),
					slot(APPT_PAST_RECALL_ACTIVE, P_ACTIVE, "completed", tenMonthsAgo, 75),
					// Sync recall appointments
					slot(APPT_SYNC_IMPLANT, P_RECALL_IMPLANT, "completed", now, 0),
				]);

				await tx.insert(patientImplantInstallations).values({
					organizationId: ORG_A,
					patientId: P_RECALL_IMPLANT,
					toothNumberFdi: 36,
					implantBrand: "Тестовая система",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					finalInsertionTorqueNcm: "35.00",
				});

				await tx.insert(visits).values({
					id: VISIT_SYNC_ENDO,
					organizationId: ORG_A,
					patientId: P_RECALL_ENDO,
					status: "signed",
				});
				await tx.insert(visitDiaries).values({
					organizationId: ORG_A,
					visitId: VISIT_SYNC_ENDO,
					patientId: P_RECALL_ENDO,
					diagnosisIcd10: "K04.0",
					content: "Эндодонтический дневник",
				});

				await tx.insert(communicationTemplates).values({
					id: TEMPLATE_SMS_A,
					organizationId: ORG_A,
					title: "Подтверждение приёма",
					channel: "sms",
					intent: "appointment_confirmation",
					audienceRole: "patient",
					body: "{patient}, ждём вас {date} в {time}, {clinic}.",
					isActive: true,
				});
				await tx.insert(communicationSettings).values({
					organizationId: ORG_A,
					timezone: "Europe/Moscow",
					channelFallbackJson: JSON.stringify(["sms"]),
					appointmentReminderEnabled: true,
					appointmentReminderLeadHoursJson: JSON.stringify([24]),
					appointmentReminderWindowMinutes: 90,
					quietHoursStartMinute: 0,
					quietHoursEndMinute: 0,
					deferServiceInQuietHours: false,
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_B,
					name: "Клиника Batch411 B",
				});
				await tx.insert(users).values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Врач Тестовый B",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				});
				await tx.insert(patients).values({
					id: P_FOREIGN_B,
					organizationId: ORG_B,
					fullName: "Пациент B",
					phone: "+7 (916) 411-00-01",
					status: "active",
				});
			});

			const docSession = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Врач Тестовый A",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			});
			doctorHeaders = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: docSession.staffToken,
			};
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		await app.close();
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. findActivePatientByPhoneInTx returns active patient row without recursion and ignores merged/foreign", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");
		const found = await withFixtureTenant(ORG_A, (tx) =>
			findActivePatientByPhoneInTx(tx, {
				organizationId: ORG_A,
				phone: "89164110001",
			}),
		);
		assert.ok(found, "Активный пациент должен быть найден");
		assert.equal(found.id, P_ACTIVE);

		const mergedLookup = await withFixtureTenant(ORG_A, (tx) =>
			findActivePatientByPhoneInTx(tx, {
				organizationId: ORG_A,
				patientId: P_MERGED,
			}),
		);
		assert.equal(mergedLookup, null);

		const foreignLookup = await withFixtureTenant(ORG_A, (tx) =>
			findActivePatientByPhoneInTx(tx, {
				organizationId: ORG_A,
				patientId: P_FOREIGN_B,
			}),
		);
		assert.equal(foreignLookup, null);
	});

	test("2. telephonySecurity uses SSOT isValidUuid (accepts c/d/e/f variants and PG nil/custom UUIDs, rejects invalid & whitespace path traversal)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		// SSOT isValidUuid accepts 8-4-4-4-12 hex including variants c/d/e/f (previously rejected by broken [89ab0-9])
		// and PG-compatible custom/nil UUID 01a00000-0000-0000-0000-000000000000 (verified in telephonyWsAndOutboxAuditing.test.ts:195).
		assert.equal(isValidUuid("01a00000-0000-0000-0000-000000000000"), true);
		assert.equal(isValidUuid("11111111-1111-9111-c111-111111111111"), true);
		assert.equal(isValidUuid("11111111-1111-4111-8111-11111111111z"), false);
		assert.equal(isValidUuid("not-a-uuid"), false);

		const resolvedValid = await resolveOrgTelephonySecrets(ORG_A);
		assert.equal(resolvedValid.webhookSecret, "org-a-webhook-secret");

		const resolvedInvalid = await resolveOrgTelephonySecrets("not-a-valid-uuid");
		assert.deepEqual(resolvedInvalid, {});

		const resolvedBadChar = await resolveOrgTelephonySecrets("11111111-1111-4111-8111-11111111111z");
		assert.deepEqual(resolvedBadChar, {});

		// getAudioCachePath must reject whitespace-padded UUIDs even though isValidUuid trims
		assert.throws(() => getAudioCachePath(` ${ORG_A}`, P_ACTIVE), /Invalid audio cache parameters/);
		assert.throws(() => getAudioCachePath(ORG_A, `${P_ACTIVE} `), /Invalid audio cache parameters/);
		assert.throws(() => getAudioCachePath("11111111-1111-4111-8111-11111111111Z", P_ACTIVE), /Invalid audio cache parameters/);
		assert.ok(getAudioCachePath(ORG_A, "11111111-1111-9111-c111-111111111111").includes("11111111-1111-9111-c111-111111111111.audio"));

		// handleAsteriskAmiEvent & telephonyOutboxService.purgeDlqCall use SSOT isValidUuid
		const amiApp = Fastify({ logger: false });
		amiApp.post("/ami/:organizationId", (req, reply) => handleAsteriskAmiEvent(req, reply, ORG_A));
		try {
			const badAmiRes = await amiApp.inject({
				method: "POST",
				url: "/ami/not-a-valid-uuid",
				payload: {},
			});
			assert.equal(badAmiRes.statusCode, 400, badAmiRes.body);
			assert.equal(badAmiRes.json().error, "InvalidOrganizationId");
		} finally {
			await amiApp.close();
		}
		assert.equal(await telephonyOutboxService.purgeDlqCall("not-a-valid-uuid"), false);
		assert.equal(await telephonyOutboxService.purgeDlqCall(ORG_A, "not-a-valid-uuid"), false);
	});

	test("3. loadNonContactablePatients & buildContactablePatientWhereClause enforce active, non-merged, non-DECEASED, non-blacklisted with FORCE RLS", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		const map = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["patients", "patient_archive_reasons_and_blacklists"],
			},
			async (tx) => {
				const roleRow = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRow.rows[0], { rolsuper: false, rolbypassrls: false });

				const contactable = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(buildContactablePatientWhereClause(ORG_A));
				const contactableIds = new Set(contactable.map((r) => r.id));
				assert.equal(contactableIds.has(P_ACTIVE), true);
				assert.equal(contactableIds.has(P_DECEASED), false);
				assert.equal(contactableIds.has(P_DECEASED_LOWER), false);
				assert.equal(contactableIds.has(P_BLACKLISTED), false);
				assert.equal(contactableIds.has(P_MERGED), false);
				assert.equal(contactableIds.has(P_ARCHIVED), false);
				assert.equal(contactableIds.has(P_FOREIGN_B), false);

				return loadNonContactablePatients(tx, ORG_A, [
					P_ACTIVE,
					P_DECEASED,
					P_DECEASED_LOWER,
					P_BLACKLISTED,
					P_MERGED,
					P_ARCHIVED,
					P_FOREIGN_B,
				]);
			},
		);

		assert.equal(map.has(P_ACTIVE), false);
		assert.equal(map.get(P_DECEASED), "deceased");
		assert.equal(map.get(P_DECEASED_LOWER), "deceased");
		assert.equal(map.get(P_BLACKLISTED), "blacklisted");
		assert.equal(map.get(P_MERGED), "merged");
		assert.equal(map.get(P_ARCHIVED), "archived");
		assert.equal(map.has(P_FOREIGN_B), false);
	});

	test("4. scheduleAppointmentReminders skips DECEASED/blacklisted/merged/archived patients and tags active reminders with appointment attribution", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.delete(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A));
		});

		const report = await scheduleAppointmentReminders({ organizationId: ORG_A, now });
		assert.equal(report.queued, 1, JSON.stringify(report));

		const rows = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A)),
		);
		assert.equal(rows.length, 1);
		assert.equal(rows[0]?.patientId, P_ACTIVE);
		assert.equal(rows[0]?.attributionKind, "appointment");
		assert.equal(rows[0]?.attributionEntityId, APPT_ACTIVE);
	});

	test("5. dispatchDueMessages suppresses DECEASED, blacklisted (status='active'), merged, and archived patients", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.delete(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A));
			for (const [key, patientId] of [
				["b411:active", P_ACTIVE],
				["b411:deceased", P_DECEASED],
				["b411:deceased-lower", P_DECEASED_LOWER],
				["b411:blacklisted", P_BLACKLISTED],
				["b411:merged", P_MERGED],
				["b411:archived", P_ARCHIVED],
			] as const) {
				const res = await enqueueMessage(
					{
						organizationId: ORG_A,
						patientId,
						channel: "sms",
						intent: "recall",
						scope: "service",
						body: "Напоминание о профилактическом осмотре.",
						dedupeKey: key,
						scheduledAt: now,
					},
					tx,
				);
				assert.ok(res.ok, `${key}: ${JSON.stringify(res)}`);
			}
		});

		await dispatchDueMessages({ organizationId: ORG_A, batchSize: 20, now });

		const rows = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({
					dedupeKey: communicationOutbox.dedupeKey,
					status: communicationOutbox.status,
					reason: communicationOutbox.lastErrorMessage,
				})
				.from(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, ORG_A)),
		);
		const byKey = new Map(rows.map((r) => [r.dedupeKey, r]));

		assert.equal(byKey.get("b411:deceased")?.status, "suppressed");
		assert.match(byKey.get("b411:deceased")?.reason ?? "", /умер/i);
		assert.equal(byKey.get("b411:deceased-lower")?.status, "suppressed");
		assert.match(byKey.get("b411:deceased-lower")?.reason ?? "", /умер/i);
		assert.equal(byKey.get("b411:blacklisted")?.status, "suppressed");
		assert.match(byKey.get("b411:blacklisted")?.reason ?? "", /чёрном списке/i);
		assert.equal(byKey.get("b411:merged")?.status, "suppressed");
		assert.match(byKey.get("b411:merged")?.reason ?? "", /объединена/i);
		assert.equal(byKey.get("b411:archived")?.status, "suppressed");
		assert.match(byKey.get("b411:archived")?.reason ?? "", /архиве/i);
		// Active patient must NOT be suppressed for patient restriction
		assert.equal(byKey.get("b411:active")?.status, "suppressed");
		assert.equal(/умер|чёрном списке|объединена|архиве/i.test(byKey.get("b411:active")?.reason ?? ""), false);
	});

	test("6. dispatcherCore suppresses appointment_confirmation reminders when appointment is arrived/in_treatment/completed/cancelled/no_show/missing, allows confirmed", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.delete(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A));
			const cases = [
				{ key: `reminder:${APPT_STATUS_ARRIVED}:24:1`, attrId: null },
				{ key: `reminder:${APPT_STATUS_IN_TREATMENT}:24:1`, attrId: null },
				{ key: `reminder:appointment:${APPT_STATUS_COMPLETED}:batch:1`, attrId: null },
				{ key: `reminder:${APPT_STATUS_CANCELLED}:24:1`, attrId: null },
				{ key: `custom:no-show:${generateUuidV7()}`, attrId: APPT_STATUS_NO_SHOW },
				{ key: `reminder:${APPT_STATUS_MISSING}:24:1`, attrId: null },
				{ key: `reminder:${APPT_STATUS_CONFIRMED}:24:1`, attrId: APPT_STATUS_CONFIRMED },
			];
			for (const c of cases) {
				const res = await enqueueMessage(
					{
						organizationId: ORG_A,
						patientId: P_ACTIVE,
						channel: "sms",
						intent: "appointment_confirmation",
						scope: "service",
						body: "Напоминание о записи в клинику.",
						dedupeKey: c.key,
						scheduledAt: now,
						...(c.attrId ? { attributionKind: "appointment", attributionEntityId: c.attrId } : {}),
					},
					tx,
				);
				assert.ok(res.ok, `${c.key}: ${JSON.stringify(res)}`);
			}
		});

		await dispatchDueMessages({ organizationId: ORG_A, batchSize: 20, now });

		const rows = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({
					dedupeKey: communicationOutbox.dedupeKey,
					attributionEntityId: communicationOutbox.attributionEntityId,
					status: communicationOutbox.status,
					reason: communicationOutbox.lastErrorMessage,
				})
				.from(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, ORG_A)),
		);
		const byAttrOrKey = (predicate: (r: typeof rows[number]) => boolean) => {
			const row = rows.find(predicate);
			assert.ok(row, "row missing");
			return row;
		};

		assert.match(byAttrOrKey((r) => r.dedupeKey.includes(APPT_STATUS_ARRIVED)).reason ?? "", /пациент уже пришёл/i);
		assert.match(byAttrOrKey((r) => r.dedupeKey.includes(APPT_STATUS_IN_TREATMENT)).reason ?? "", /приём уже идёт/i);
		assert.match(byAttrOrKey((r) => r.dedupeKey.includes(APPT_STATUS_COMPLETED)).reason ?? "", /приём завершён/i);
		assert.match(byAttrOrKey((r) => r.dedupeKey.includes(APPT_STATUS_CANCELLED)).reason ?? "", /приём отменён/i);
		assert.match(byAttrOrKey((r) => r.attributionEntityId === APPT_STATUS_NO_SHOW).reason ?? "", /неявка/i);
		assert.match(byAttrOrKey((r) => r.dedupeKey.includes(APPT_STATUS_MISSING)).reason ?? "", /не найдена/i);

		const confirmedRow = byAttrOrKey((r) => r.dedupeKey.includes(APPT_STATUS_CONFIRMED));
		assert.equal(/Напоминание отменено/i.test(confirmedRow.reason ?? ""), false);

		// Also exercise processRow directly with archivedPatientIds legacy field
		const legacyInserted = await withFixtureTenant(ORG_A, async (tx) => {
			const [row] = await tx
				.insert(communicationOutbox)
				.values({
					organizationId: ORG_A,
					patientId: P_ACTIVE,
					channel: "sms",
					intent: "recall",
					scope: "service",
					recipientAddress: "79164110001",
					body: "Тест legacy archivedPatientIds",
					status: "sending",
					dedupeKey: "b411:legacy-archived-set",
					lockedBy: "b411-test",
					scheduledAt: now,
					nextAttemptAt: now,
				})
				.returning();
			return row;
		});
		assert.ok(legacyInserted);
		const legacyOutcome = await processRow(legacyInserted, {
			credentials: { sms: null, telegramBotToken: null, whatsapp: null, whatsappBridge: null, smtp: null, maxBotToken: null, vkGroupToken: null },
			settings: DEFAULT_COMMUNICATION_SETTINGS,
			consents: new Map(),
			sentToday: new Map(),
			now,
			archivedPatientIds: new Set([P_ACTIVE]),
		});
		assert.equal(legacyOutcome, "suppressed");
	});

	test("7. findRecallCandidates excludes DECEASED, blacklisted, merged, and archived patients while keeping active patient", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		const report = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: [
					"patients",
					"patient_archive_reasons_and_blacklists",
					"appointments",
					"patient_implant_installations",
					"patient_recalls",
					"users",
					"doctor_preferences",
				],
			},
			(tx) => findRecallCandidates(ORG_A, { minMonths: 6, includeNeverArrived: false }, tx),
		);
		const ids = new Set(report.candidates.map((c) => c.patientId));
		assert.equal(ids.has(P_RECALL_ACTIVE), true);
		assert.equal(ids.has(P_RECALL_DECEASED), false);
		assert.equal(ids.has(P_RECALL_BLACKLISTED), false);
		assert.equal(ids.has(P_RECALL_MERGED), false);
		assert.equal(ids.has(P_RECALL_ARCHIVED), false);
		assert.equal(ids.has(P_DECEASED), false);
		assert.equal(ids.has(P_DECEASED_LOWER), false);
		assert.equal(ids.has(P_BLACKLISTED), false);
		assert.equal(ids.has(P_MERGED), false);
		assert.equal(ids.has(P_ARCHIVED), false);
		assert.equal(ids.has(P_FOREIGN_B), false);
	});

	test("8. recallSyncService filters organization_id on implants and visit_diaries and creates accurate cohort recalls", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		await syncRecallOnAppointmentCompleted(ORG_A, APPT_SYNC_IMPLANT);
		await syncRecallOnVisitCompleted(ORG_A, VISIT_SYNC_ENDO);

		const recalls = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({
					patientId: patientRecalls.patientId,
					cohortType: patientRecalls.cohortType,
				})
				.from(patientRecalls)
				.where(eq(patientRecalls.organizationId, ORG_A)),
		);
		assert.equal(recalls.find((r) => r.patientId === P_RECALL_IMPLANT)?.cohortType, "implant");
		assert.equal(recalls.find((r) => r.patientId === P_RECALL_ENDO)?.cohortType, "endodontic");

		// Cross-tenant isolation check under NOSUPERUSER NOBYPASSRLS
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["patient_implant_installations", "visit_diaries", "patient_recalls"],
			},
			async (tx) => {
				const leakedImplants = await tx
					.select({ id: patientImplantInstallations.id })
					.from(patientImplantInstallations)
					.where(and(eq(patientImplantInstallations.patientId, P_RECALL_IMPLANT)));
				assert.equal(leakedImplants.length, 0);

				const leakedDiaries = await tx
					.select({ id: visitDiaries.id })
					.from(visitDiaries)
					.where(eq(visitDiaries.visitId, VISIT_SYNC_ENDO));
				assert.equal(leakedDiaries.length, 0);
			},
		);
	});

	test("9. templateRenderAndPreviewRoutes sanitizes PRE_RENDERED_HTML_TEMPLATE_TOKENS and preserves valid SVG dental formula", async () => {
		const html = renderEscapedDocumentTemplateHtml(
			`<div>{{ЗубнаяФормула}}|{!Акт.ТаблицаУслуг}|[ПланЛечения.Таблица]|{ЗаказНаряд.Таблица}|{{Пациент.ФИО}}</div>`,
			{
				ЗубнаяФормула: `<div class="dental-formula-container"><svg width="26" height="32"><rect x="1" y="1" width="10" height="10"/></svg><script>alert(1)</script><img src=x onerror=alert(2)></div>`,
				"Акт.ТаблицаУслуг": `<table><tr><td><a href="javascript:alert(3)">Услуга</a></td></tr></table>`,
				"ПланЛечения.Таблица": `<svg/onload=alert(4)><circle cx="5" cy="5" r="3"/></svg>`,
				"ЗаказНаряд.Таблица": `<iframe src="https://evil.example"></iframe><b>Ок</b>`,
				"Пациент.ФИО": `<script>alert(5)</script>`,
			},
			"",
			null,
		);
		assert.equal(html.includes("<script>alert(1)"), false);
		assert.equal(html.includes("onerror="), false);
		assert.equal(html.includes("javascript:"), false);
		assert.equal(html.includes("onload="), false);
		assert.equal(html.includes("<iframe"), false);
		assert.ok(html.includes('<div class="dental-formula-container">'));
		assert.ok(html.includes('<svg width="26" height="32">'));
		assert.ok(html.includes("<b>Ок</b>"));
		assert.ok(html.includes("&lt;script&gt;alert(5)&lt;/script&gt;"));

		// End-to-end HTTP route check (without patientId so DB patient does not mask overrides.patient.fullName)
		const res = await app.inject({
			method: "POST",
			url: "/api/document-templates/informed_consent/render",
			headers: { ...doctorHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				dentalFormula: { "16": { status: "caries", statusCode: "C" } },
				overrides: {
					patient: { fullName: `<img src=x onerror=alert(9)>` },
				},
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json();
		assert.equal(body.renderedHtml.includes("<img src=x"), false);
		assert.equal(/<[^>]*\bon(?:error|load)\s*=/i.test(body.renderedHtml), false);
		assert.equal(body.renderedHtml.includes("<script>"), false);
		assert.ok(body.renderedHtml.includes("&lt;img src=x onerror=alert(9)&gt;"));
		assert.equal(body.renderedHtml.includes("&lt;script&gt;"), false);
		assert.ok(body.appliedVariables["ЗубнаяФормула"].includes('class="dental-formula-container"'));
	});

	test("10. audience, dispatchDueCareTasks, and gapFiller exclude DECEASED, blacklisted, merged, and archived patients", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен");

		const audience = await resolveAudience({
			organizationId: ORG_A,
			channel: "sms",
			scope: "service",
			criteria: { status: "active" },
		});
		const audienceIds = new Set(audience.candidates.map((c) => c.patientId));
		assert.equal(audienceIds.has(P_ACTIVE), true);
		assert.equal(audienceIds.has(P_DECEASED), false);
		assert.equal(audienceIds.has(P_DECEASED_LOWER), false);
		assert.equal(audienceIds.has(P_BLACKLISTED), false);
		assert.equal(audienceIds.has(P_MERGED), false);
		assert.equal(audienceIds.has(P_ARCHIVED), false);
		assert.equal(audience.matched, 4, `Expected only 4 contactable active patients, got ${audience.matched}`);

		const deceasedTaskId = fixtureUuid(NS, 90);
		const activeTaskId = fixtureUuid(NS, 91);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.delete(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A));
			await tx.insert(communicationTasks).values([
				{
					id: deceasedTaskId,
					organizationId: ORG_A,
					patientId: P_DECEASED,
					assignedRole: "administrator",
					channel: "sms",
					intent: "post_visit_instruction",
					status: "scheduled",
					priority: "normal",
					dueAt: new Date(now.getTime() - 60_000),
					title: "Уход после приёма",
					body: "Напоминание о режиме",
				},
				{
					id: activeTaskId,
					organizationId: ORG_A,
					patientId: P_ACTIVE,
					assignedRole: "administrator",
					channel: "sms",
					intent: "post_visit_instruction",
					status: "scheduled",
					priority: "normal",
					dueAt: new Date(now.getTime() - 60_000),
					title: "Уход после приёма",
					body: "Напоминание о режиме",
				},
			]);
		});

		await dispatchDueCareTasks(now, { maxOrgs: 50, maxTasks: 50 });

		const taskRows = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({
					id: communicationTasks.id,
					status: communicationTasks.status,
					lastErrorMessage: communicationTasks.lastErrorMessage,
				})
				.from(communicationTasks)
				.where(eq(communicationTasks.organizationId, ORG_A)),
		);
		const deceasedTask = taskRows.find((r) => r.id === deceasedTaskId);
		const activeTask = taskRows.find((r) => r.id === activeTaskId);
		assert.equal(deceasedTask?.status, "failed");
		assert.match(deceasedTask?.lastErrorMessage ?? "", /умер/i);
		assert.equal(activeTask?.status, "queued");

		// Gap-filler waitlist ranker must exclude DECEASED patient even when status='active'
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(appointmentWaitlists).values([
				{
					organizationId: ORG_A,
					patientId: P_DECEASED,
					patientName: "Умерший АктивнаяКарта",
					status: "waiting",
				},
				{
					organizationId: ORG_A,
					patientId: P_RECALL_ACTIVE,
					patientName: "Активный Рекол",
					status: "waiting",
				},
			]);
		});
		const slotStart = new Date(now.getTime() + 48 * 60 * 60 * 1000);
		const slotEnd = new Date(slotStart.getTime() + 60 * 60 * 1000);
		const ranked = await withFixtureTenant(ORG_A, (tx) =>
			rankWaitlistCandidatesForOffer(tx, {
				organizationId: ORG_A,
				slotStartsAt: slotStart,
				slotEndsAt: slotEnd,
				doctorUserId: DOCTOR_A,
				cancelledPatientId: null,
				allowRecallPool: false,
				now,
			}),
		);
		const rankedIds = new Set(ranked.map((r) => r.patientId));
		assert.equal(rankedIds.has(P_RECALL_ACTIVE), true);
		assert.equal(rankedIds.has(P_DECEASED), false);
	});
});
