import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { formatDateKeyInTimeZone, generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import {
	clinics,
	communicationTasks,
	organizations,
	patientCommunicationConsents,
	patientRecalls,
	patients,
	uisSmsChatQuotas,
	users,
} from "../../db/schema.js";
import {
	ensureAndLockDailySmsQuota,
	getDailySmsQuota,
	incrementDailySmsQuota,
} from "../../db/uisSmsChatQuotasQuery.js";
import { registerPatientRecallRoutes } from "../../routes/patientRecall.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { dispatchDueCareTasks } from "../../services/communications/dispatchWorker.js";
import { MessageTemplateEngine } from "../../services/communications/MessageTemplateEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "domain56Fixer";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const ADMIN_ID = fixtureUuid(FIXTURE, 2);
const CLINIC_ID = fixtureUuid(FIXTURE, 3);
const PATIENT_ID = fixtureUuid(FIXTURE, 0x11);
const VLAD_ORG_ID = fixtureUuid(FIXTURE, 0x21);
const VLAD_CLINIC_ID = fixtureUuid(FIXTURE, 0x22);
const OTHER_ORG_ID = fixtureUuid(FIXTURE, 0x31);
const OTHER_ADMIN_ID = fixtureUuid(FIXTURE, 0x32);
const OTHER_CLINIC_ID = fixtureUuid(FIXTURE, 0x33);
const OTHER_PATIENT_ID = fixtureUuid(FIXTURE, 0x34);

const TEST_AUTH_SECRET = "domain56-communications-auth-secret-".padEnd(48, "x");
const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"DENTE_DEV_ALLOW_HEADER_ORG",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
] as const;

const errorPayloadSchema = z.object({ error: z.string() });
const candidatesPayloadSchema = z.object({
	candidates: z.array(z.object({ patientId: z.string() })),
});

describe("Домен 56: Хирургическая верификация исправлений коммуникаций и Recall", () => {
	let app: FastifyInstance;
	let orgHeaders: Record<string, string> = {};
	let otherOrgHeaders: Record<string, string> = {};
	let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

	before(async () => {
		savedEnv = {
			NODE_ENV: process.env.NODE_ENV,
			AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		};
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		app = createTenantTestApp();
		await registerPatientRecallRoutes(app);

		await purgeFixtureOrganizations([ORG_ID, VLAD_ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Домена 56" })
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главная",
					timezone: "Europe/Moscow",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						name: "Главная",
						timezone: "Europe/Moscow",
					},
				});
			await db
				.insert(users)
				.values({
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Домена 56",
					role: "administrator",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Администратор Домена 56",
						role: "administrator",
						isActive: true,
						isMedicalWorker: false,
						canSignMedicalRecords: false,
					},
				});
			await db
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Для Задач Ухода",
					phone: "+7 916 000-09-01",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: "Пациент Для Задач Ухода",
						phone: "+7 916 000-09-01",
					},
				});
		});

		await withFixtureTenant(OTHER_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Соседняя клиника Домена 56" })
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Филиал соседний",
					timezone: "Europe/Moscow",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						name: "Филиал соседний",
						timezone: "Europe/Moscow",
					},
				});
			await db
				.insert(users)
				.values({
					id: OTHER_ADMIN_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Администратор Соседний",
					role: "administrator",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Администратор Соседний",
						role: "administrator",
						isActive: true,
						isMedicalWorker: false,
						canSignMedicalRecords: false,
					},
				});
			await db
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Пациент Соседней Клиники",
					phone: "+7 916 000-09-99",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: "Пациент Соседней Клиники",
						phone: "+7 916 000-09-99",
					},
				});
		});

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret);
		const staffSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: ADMIN_ID,
				fullName: "Администратор Домена 56",
				role: "administrator",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		orgHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffSession.staffToken,
		};

		const otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, secret);
		const otherStaffSession = await issueStaffSession({
			organizationId: OTHER_ORG_ID,
			user: {
				id: OTHER_ADMIN_ID,
				fullName: "Администратор Соседний",
				role: "administrator",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		otherOrgHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffSession.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_ID, OTHER_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, VLAD_ORG_ID, OTHER_ORG_ID]);
		await app.close();
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetAuthSecretCacheForTests();
	});

	test("SEV-2.5: Номера зубов разрешены в сервисных сообщениях, но блокируются соматические диагнозы", () => {
		const serviceResult = MessageTemplateEngine.detectMedicalSecrecyLeaks(
			"После удаления зуба 38 соблюдайте покой и приложите холод.",
			{ scope: "service", allowToothNumbers: true },
		);
		assert.equal(serviceResult.hasLeak, false, "Номер зуба в сервисном уходе не должен считаться утечкой");

		const somaticResult = MessageTemplateEngine.detectMedicalSecrecyLeaks(
			"У вас ВИЧ и гепатит C, требуется явка к врачу.",
			{ scope: "service", allowToothNumbers: true },
		);
		assert.equal(somaticResult.hasCriticalLeak, true, "Соматический диагноз обязан блокироваться даже в service");
		assert.ok(somaticResult.criticalTerms.length > 0);
	});

	test("SEV-3.7 & SEV-3.8: Атомарный SQL-upsert для счетчика квот SMS в uisSmsChatQuotas", async () => {
		const today = formatDateKeyInTimeZone(new Date(), "Europe/Moscow");
		await withFixtureTenant(ORG_ID, async () => {
			await db
				.delete(uisSmsChatQuotas)
				.where(
					and(
						eq(uisSmsChatQuotas.organizationId, ORG_ID),
						eq(uisSmsChatQuotas.monthYear, today),
					),
				);

			await incrementDailySmsQuota(ORG_ID);
			let quota = await getDailySmsQuota(ORG_ID);
			assert.equal(quota.smsSentCount, 1);

			await incrementDailySmsQuota(ORG_ID);
			quota = await getDailySmsQuota(ORG_ID);
			assert.equal(quota.smsSentCount, 2);
		});
	});

	test("uisSmsChatQuotasQuery использует clinicTimezone (Asia/Vladivostok) при переходе через полночь в 00:30", async () => {
		// 2026-07-10T14:30:00Z = 2026-07-11 00:30 в Asia/Vladivostok (+10), но 2026-07-10 17:30 в Europe/Moscow (+3)
		const midnightCrossingUtc = new Date("2026-07-10T14:30:00.000Z");
		const expectedVladKey = "2026-07-11";
		const expectedMoscowKey = "2026-07-10";

		await purgeFixtureOrganizations([VLAD_ORG_ID]);
		await withFixtureTenant(VLAD_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: VLAD_ORG_ID,
					name: "Vladivostok Quota Org",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: VLAD_CLINIC_ID,
					organizationId: VLAD_ORG_ID,
					name: "Vladivostok Clinic",
					timezone: "Asia/Vladivostok",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						name: "Vladivostok Clinic",
						timezone: "Asia/Vladivostok",
					},
				});

			await incrementDailySmsQuota(VLAD_ORG_ID, tx, 0, midnightCrossingUtc);
			const quotaVlad = await getDailySmsQuota(
				VLAD_ORG_ID,
				tx,
				midnightCrossingUtc,
			);
			assert.equal(quotaVlad.smsSentCount, 1);

			const rowsVlad = await tx
				.select()
				.from(uisSmsChatQuotas)
				.where(eq(uisSmsChatQuotas.organizationId, VLAD_ORG_ID));
			assert.equal(rowsVlad.length, 1);
			assert.equal(rowsVlad[0]?.monthYear, expectedVladKey);
			assert.notEqual(rowsVlad[0]?.monthYear, expectedMoscowKey);

			const lockedRow = await ensureAndLockDailySmsQuota(
				VLAD_ORG_ID,
				tx,
				midnightCrossingUtc,
			);
			assert.equal(lockedRow.smsSentCount, 1);
		});
		await purgeFixtureOrganizations([VLAD_ORG_ID]);
	});

	test("SEV-1.1: Ошибочная задача ухода переводится в статус 'failed' с lastErrorMessage (нет вечного DoS цикла)", async () => {
		const invalidTaskId = fixtureUuid(FIXTURE, 0x51);
		const past = new Date(Date.now() - 60_000);

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(communicationTasks)
				.values({
					id: invalidTaskId,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					assignedRole: "reception",
					channel: "in_person",
					intent: "post_visit_instruction",
					status: "scheduled",
					priority: "normal",
					dueAt: past,
					title: "Личный инструктаж",
					body: "Подойти лично в клинику",
				})
				.onConflictDoUpdate({
					target: [communicationTasks.id],
					set: {
						status: "scheduled",
						dueAt: past,
						lastErrorMessage: null,
					},
				});

			const result = await dispatchDueCareTasks(new Date());
			assert.ok(result.problems.length > 0, "Должна быть зафиксирована ошибка канала");

			const [updated] = await db
				.select({
					status: communicationTasks.status,
					lastErrorMessage: communicationTasks.lastErrorMessage,
				})
				.from(communicationTasks)
				.where(eq(communicationTasks.id, invalidTaskId));

			assert.ok(updated, "Задача должна существовать");
			assert.equal(updated.status, "failed", "Статус должен стать failed, ликвидируя бесконечный цикл выборки");
			assert.ok(updated.lastErrorMessage?.includes("не отправляется автоматически"));
		});
	});

	test("SEV-1.2: Приглашение Recall атомарно сохраняет статус 'invited' в patientRecalls", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(patientCommunicationConsents)
				.values({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					channel: "sms",
					scope: "marketing",
					state: "granted",
					source: "test_seed",
				})
				.onConflictDoUpdate({
					target: [
						patientCommunicationConsents.organizationId,
						patientCommunicationConsents.patientId,
						patientCommunicationConsents.channel,
						patientCommunicationConsents.scope,
					],
					set: { state: "granted" },
				});
		});

		const response = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_ID,
				channel: "sms",
				body: "Время планового осмотра подошло.",
			},
		});

		assert.equal(response.statusCode, 200, response.body);

		await withFixtureTenant(ORG_ID, async () => {
			const [recall] = await db
				.select({
					status: patientRecalls.status,
					channel: patientRecalls.channel,
				})
				.from(patientRecalls)
				.where(
					and(
						eq(patientRecalls.organizationId, ORG_ID),
						eq(patientRecalls.patientId, PATIENT_ID),
					),
				);

			assert.ok(recall, "Запись в patientRecalls должна быть создана в транзакции");
			assert.equal(recall.status, "invited", "Статус должен быть 'invited', устраняя фантомный 'due_now'");
			assert.equal(recall.channel, "sms");
		});
	});

	test("неавторизованный запрос со спуфингом x-organization-id отклоняется с 401", async () => {
		const unauthRead = await app.inject({
			method: "GET",
			url: "/api/recalls/candidates",
			headers: { [ORGANIZATION_HEADER]: ORG_ID },
		});
		assert.equal(unauthRead.statusCode, 401, unauthRead.body);
		assert.equal(errorPayloadSchema.parse(JSON.parse(unauthRead.body)).error, "AuthRequired");

		const unauthInvite = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: {
				[ORGANIZATION_HEADER]: ORG_ID,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_ID,
				channel: "sms",
				body: "Попытка отправки без токена.",
			},
		});
		assert.equal(unauthInvite.statusCode, 401, unauthInvite.body);
		assert.equal(errorPayloadSchema.parse(JSON.parse(unauthInvite.body)).error, "AuthRequired");
	});

	test("сессия OTHER_ORG со спуфингом x-organization-id=ORG_ID строго изолирована", async () => {
		const spoofedHeaders = {
			...otherOrgHeaders,
			[ORGANIZATION_HEADER]: ORG_ID,
		};

		const candidatesRes = await app.inject({
			method: "GET",
			url: "/api/recalls/candidates",
			headers: spoofedHeaders,
		});
		assert.equal(candidatesRes.statusCode, 200, candidatesRes.body);
		const candidatesBody = candidatesPayloadSchema.parse(JSON.parse(candidatesRes.body));
		assert.equal(
			candidatesBody.candidates.some((item) => item.patientId === PATIENT_ID),
			false,
		);

		const inviteRes = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: {
				...spoofedHeaders,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_ID,
				channel: "sms",
				body: "Попытка приглашения чужого пациента.",
			},
		});
		assert.equal(inviteRes.statusCode, 404, inviteRes.body);
		assert.equal(errorPayloadSchema.parse(JSON.parse(inviteRes.body)).error, "PatientNotFound");
	});

	test("PG18 FORCE RLS под NOSUPERUSER NOBYPASSRLS изолирует patients, patient_recalls, communication_tasks и uis_sms_chat_quotas", async () => {
		const selectTables = [
			"patients",
			"patient_recalls",
			"communication_tasks",
			"uis_sms_chat_quotas",
		] as const;

		const orgAView = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables },
			async (tx) => {
				const roleCheck = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleCheck.rows[0], { rolsuper: false, rolbypassrls: false });

				const ownPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_ID));
				const foreignPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID));
				const ownRecalls = await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.patientId, PATIENT_ID));
				const ownTasks = await tx.select({ id: communicationTasks.id }).from(communicationTasks).where(eq(communicationTasks.patientId, PATIENT_ID));
				const ownQuotas = await tx.select({ id: uisSmsChatQuotas.organizationId }).from(uisSmsChatQuotas).where(eq(uisSmsChatQuotas.organizationId, ORG_ID));
				return {
					ownPatients: ownPatients.length,
					foreignPatients: foreignPatients.length,
					ownRecalls: ownRecalls.length,
					ownTasks: ownTasks.length,
					ownQuotas: ownQuotas.length,
				};
			},
		);
		assert.equal(orgAView.ownPatients, 1);
		assert.equal(orgAView.foreignPatients, 0);
		assert.ok(orgAView.ownRecalls >= 1);
		assert.ok(orgAView.ownTasks >= 1);
		assert.ok(orgAView.ownQuotas >= 1);

		const orgBView = await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables },
			async (tx) => {
				const ownPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID));
				const foreignPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_ID));
				const foreignRecalls = await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.patientId, PATIENT_ID));
				const foreignTasks = await tx.select({ id: communicationTasks.id }).from(communicationTasks).where(eq(communicationTasks.patientId, PATIENT_ID));
				const foreignQuotas = await tx.select({ id: uisSmsChatQuotas.organizationId }).from(uisSmsChatQuotas).where(eq(uisSmsChatQuotas.organizationId, ORG_ID));
				return {
					ownPatients: ownPatients.length,
					foreignPatients: foreignPatients.length,
					foreignRecalls: foreignRecalls.length,
					foreignTasks: foreignTasks.length,
					foreignQuotas: foreignQuotas.length,
				};
			},
		);
		assert.deepEqual(orgBView, {
			ownPatients: 1,
			foreignPatients: 0,
			foreignRecalls: 0,
			foreignTasks: 0,
			foreignQuotas: 0,
		});
	});
});
