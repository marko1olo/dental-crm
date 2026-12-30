import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	appointments,
	clinics,
	communicationOutbox,
	communicationSettings,
	communicationTemplates,
	organizations,
	patientCommunicationConsents,
	patients,
	users,
} from "../../db/schema.js";
import { registerCommunicationOutboxRoutes } from "../../routes/communicationsOutbox.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	addressableName,
	buildAppointmentReminderDedupeKey,
	scheduleAppointmentReminders,
	shortDoctorName,
} from "../../services/communications/appointmentReminders.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * Напоминание за сутки — то, ради чего клиника заводит рассылку. В проекте его
 * не существовало: services/recallScheduler.ts и services/postOpCareTrigger.ts
 * ниоткуда не вызывались, а appointment_reminder_lead_times_hours_json в
 * настройках Telegram-бота не читал никто, кроме сборки списка outbox.
 *
 * Проверяется по живой базе: приём попадает в окно → напоминание встаёт в
 * очередь ровно один раз, с подставленными датой и временем в часовом поясе
 * клиники.
 */

const FIXTURE_NS = "appointmentReminders";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const ORG_OTHER_ID = fixtureUuid(FIXTURE_NS, 2);
const CLINIC_ID = fixtureUuid(FIXTURE_NS, 10);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 11);
const DOCTOR_ID = fixtureUuid(FIXTURE_NS, 12);
const APPOINTMENT_ID = fixtureUuid(FIXTURE_NS, 13);
const ADMIN_ID = fixtureUuid(FIXTURE_NS, 14);
const OTHER_OWNER_ID = fixtureUuid(FIXTURE_NS, 20);
const TEST_SECRET = "appointment-reminders-rls-test-secret-".padEnd(48, "r");

let ORG_HEADERS: Record<string, string> = {};
let OTHER_ORG_HEADERS: Record<string, string> = {};

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

describe("автоматические напоминания о приёме", () => {
	let app: FastifyInstance;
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
	// Приём ровно через 24 часа от «сейчас» в тесте.
	const now = new Date();
	const appointmentStart = new Date(now.getTime() + 24 * 60 * 60 * 1000);

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerCommunicationOutboxRoutes(app);

		try {
			// Сначала расчистить место за оборванным прогоном, потом сеять.
			await purgeFixtureOrganizations([ORG_ID, ORG_OTHER_ID]);

			/*
			 * Сев под тенант-контекстом. В WITH CHECK тенант-таблиц стоит только
			 * `organization_id = current_tenant`, поэтому INSERT без контекста
			 * отвергается кодом 42501 — и обход RLS здесь не помогает вовсе.
			 */
			await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(organizations)
					.values({ id: ORG_ID, name: "Клиника напоминаний" });
				await db.insert(clinics).values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Клиника на Ленина",
					phone: "+7 495 000-00-00",
					timezone: "Europe/Moscow",
				});
				await db.insert(users).values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Иванов Иван Иванович",
						role: "doctor",
						isActive: true,
					},
					{
						id: ADMIN_ID,
						organizationId: ORG_ID,
						fullName: "Петрова Анна Сергеевна",
						role: "administrator",
						isActive: true,
					},
				]);
				await db.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Орлова Марина Петровна",
					phone: "+7 916 000-00-02",
				});
				// Время приёма отсчитывается от «сейчас», поэтому строка обязана быть
				// СВОЕЙ: onConflictDoNothing здесь оставил бы приём прошлого прогона с
				// его временем, и окно напоминания считалось бы по чужой дате.
				await db.insert(appointments).values({
					id: APPOINTMENT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					status: "planned",
					startsAt: appointmentStart,
					endsAt: new Date(appointmentStart.getTime() + 60 * 60 * 1000),
				});
			});

			await withFixtureTenant(ORG_OTHER_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_OTHER_ID, name: "Чужая клиника напоминаний" });
				await tx.insert(users).values({
					id: OTHER_OWNER_ID,
					organizationId: ORG_OTHER_ID,
					fullName: "Соколов Игорь Павлович",
					role: "owner",
					isActive: true,
				});
			});

			const adminSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: ADMIN_ID,
					fullName: "Петрова Анна Сергеевна",
					role: "administrator",
				},
			});
			const otherOwnerSession = await issueStaffSession({
				organizationId: ORG_OTHER_ID,
				user: {
					id: OTHER_OWNER_ID,
					fullName: "Соколов Игорь Павлович",
					role: "owner",
				},
			});

			ORG_HEADERS = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: adminSession.staffToken,
			};
			OTHER_ORG_HEADERS = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_OTHER_ID }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: otherOwnerSession.staffToken,
			};
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_OWNER_ID, ORG_OTHER_ID);
		await app.close();
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, ORG_OTHER_ID]);
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	test("обращение к пациенту по имени и отчеству", () => {
		assert.equal(addressableName("Орлова Марина Петровна"), "Марина Петровна");
		assert.equal(addressableName("Орлова Марина"), "Марина");
		assert.equal(addressableName("Орлова"), "Орлова");
	});

	test("врач называется фамилией с инициалами", () => {
		assert.equal(shortDoctorName(""), "");
		assert.equal(shortDoctorName("   "), "");
		assert.equal(shortDoctorName("Иванов"), "Иванов");
		assert.equal(shortDoctorName("Иванов Иван"), "Иванов И.");
		assert.equal(shortDoctorName("Иванов Иван Иванович"), "Иванов И. И.");
		assert.equal(
			shortDoctorName("Салтыков-Щедрин Михаил Евграфович Писатель"),
			"Салтыков-Щедрин М. Е.",
		);
		assert.equal(
			shortDoctorName("  Иванов   Иван    Иванович  "),
			"Иванов И. И.",
		);
		assert.equal(shortDoctorName("иванов иван иванович"), "иванов И. И.");
	});

	test("напоминания нельзя включить без шаблона", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Иначе получилась бы автоматика, которая ничего не отправляет и молчит.
		const response = await app.inject({
			method: "PUT",
			url: "/api/communications/settings",
			headers: ORG_HEADERS,
			payload: { appointmentReminderEnabled: true },
		});

		assert.equal(response.statusCode, 400, response.body);
		assert.ok(
			JSON.parse(response.body).message.includes("Подтверждение приёма"),
		);
	});

	test("после создания шаблона напоминания включаются", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const template = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: ORG_HEADERS,
			payload: {
				title: "Напоминание о приёме",
				channel: "sms",
				intent: "appointment_confirmation",
				body: "{patient}, напоминаем: приём {date} в {time}, {clinic}. Тел. {clinicPhone}.",
			},
		});
		assert.equal(template.statusCode, 201, template.body);

		const settings = await app.inject({
			method: "PUT",
			url: "/api/communications/settings",
			headers: ORG_HEADERS,
			payload: {
				appointmentReminderEnabled: true,
				appointmentReminderLeadHours: [24],
				channelFallback: ["sms"],
				timezone: "Europe/Moscow",
			},
		});
		assert.equal(settings.statusCode, 200, settings.body);
		assert.equal(
			JSON.parse(settings.body).settings.appointmentReminderEnabled,
			true,
		);
	});

	test("приём в окне порождает ровно одно напоминание", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const first = await scheduleAppointmentReminders({
			organizationId: ORG_ID,
			now,
		});
		assert.equal(first.queued, 1, JSON.stringify(first));

		// Чтение тоже под контекстом: без него выборка пуста молча, и «ровно одно
		// напоминание» краснело бы на нуле строк, а не на дефекте планировщика.
		const rows = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(
							communicationOutbox.dedupeKey,
							buildAppointmentReminderDedupeKey(APPOINTMENT_ID, 24, appointmentStart),
						),
					),
				),
		);
		assert.equal(rows.length, 1);

		const reminder = rows[0];
		assert.equal(reminder?.channel, "sms");
		assert.equal(reminder?.intent, "appointment_confirmation");
		assert.equal(reminder?.recipientAddress, "79160000002");
		assert.ok(
			reminder?.body.startsWith("Марина Петровна, напоминаем: приём "),
			reminder?.body ?? "",
		);
		assert.ok(
			reminder?.body.includes("Клиника на Ленина"),
			reminder?.body ?? "",
		);
		assert.ok(
			reminder?.body.includes("+7 495 000-00-00"),
			reminder?.body ?? "",
		);
	});

	test("повторный запуск планировщика не создаёт второе напоминание", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// За повторное сообщение клиника платит дважды, а доверие теряет один раз.
		const second = await scheduleAppointmentReminders({
			organizationId: ORG_ID,
			now,
		});
		assert.equal(second.queued, 0, JSON.stringify(second));
		assert.equal(second.alreadyQueued, 1, JSON.stringify(second));

		const rows = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ id: communicationOutbox.id })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(
							communicationOutbox.dedupeKey,
							buildAppointmentReminderDedupeKey(APPOINTMENT_ID, 24, appointmentStart),
						),
					),
				),
		);
		assert.equal(rows.length, 1);
	});

	test("отменённый приём напоминания не получает", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// DELETE и UPDATE без контекста трогают НОЛЬ строк и молчат об этом:
		// очередь осталась бы непустой, а приём — запланированным.
		await withFixtureTenant(ORG_ID, async () => {
			await db
				.delete(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, ORG_ID));
			await db
				.update(appointments)
				.set({ status: "cancelled" })
				.where(eq(appointments.id, APPOINTMENT_ID));
		});

		const report = await scheduleAppointmentReminders({
			organizationId: ORG_ID,
			now,
		});
		assert.equal(report.queued, 0, JSON.stringify(report));
		assert.equal(report.examined, 0, JSON.stringify(report));

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.update(appointments)
				.set({ status: "planned" })
				.where(eq(appointments.id, APPOINTMENT_ID));
		});
	});

	test("отказ пациента отменяет напоминание по этому каналу", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.delete(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, ORG_ID));
			await db.insert(patientCommunicationConsents).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				channel: "sms",
				scope: "service",
				state: "revoked",
				source: "staff",
			});
		});

		const report = await scheduleAppointmentReminders({
			organizationId: ORG_ID,
			now,
		});
		// Других каналов с шаблоном и контактом нет, поэтому напоминание не уходит.
		assert.equal(report.queued, 0, JSON.stringify(report));
		assert.equal(report.skippedNoChannel, 1, JSON.stringify(report));

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.delete(patientCommunicationConsents)
				.where(eq(patientCommunicationConsents.organizationId, ORG_ID));
		});
	});

	test("приём вне окна не трогается", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.delete(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, ORG_ID));
		});
		// «Сейчас» на трое суток раньше: до приёма ещё далеко, напоминать рано.
		const tooEarly = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);

		const report = await scheduleAppointmentReminders({
			organizationId: ORG_ID,
			now: tooEarly,
		});
		assert.equal(report.examined, 0, JSON.stringify(report));
		assert.equal(report.queued, 0, JSON.stringify(report));
	});

	test("ручной запуск доступен через маршрут", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.delete(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, ORG_ID));
		});
		const response = await app.inject({
			method: "POST",
			url: "/api/communications/reminders/run",
			headers: ORG_HEADERS,
		});

		assert.equal(response.statusCode, 200, response.body);
		const report = JSON.parse(response.body).report;
		assert.equal(report.organizations, 1, JSON.stringify(report));
	});

	test("подмена x-organization-id не обходит 401/RLS и не раскрывает шаблоны или очередь", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		for (const req of [
			{ method: "GET" as const, url: "/api/communications/settings" },
			{
				method: "PUT" as const,
				url: "/api/communications/settings",
				payload: { appointmentReminderEnabled: false },
			},
			{
				method: "POST" as const,
				url: "/api/communications/templates",
				payload: {
					title: "Неавторизованный шаблон",
					channel: "sms",
					intent: "appointment_confirmation",
					body: "{patient}, тест",
				},
			},
			{ method: "POST" as const, url: "/api/communications/reminders/run" },
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: spoofHeaders,
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const foreignSettings = await app.inject({
			method: "GET",
			url: "/api/communications/settings",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignSettings.statusCode, 200, foreignSettings.body);
		assert.equal(
			JSON.parse(foreignSettings.body).settings.appointmentReminderEnabled,
			false,
		);

		const foreignTemplates = await app.inject({
			method: "GET",
			url: "/api/communications/templates",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignTemplates.statusCode, 200, foreignTemplates.body);
		assert.equal(JSON.parse(foreignTemplates.body).templates.length, 0);

		const foreignOutbox = await app.inject({
			method: "GET",
			url: "/api/communications/outbox",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignOutbox.statusCode, 200, foreignOutbox.body);
		assert.equal(foreignOutbox.body.includes(PATIENT_ID), false);
		assert.equal(foreignOutbox.body.includes("79160000002"), false);
		assert.equal(foreignOutbox.body.includes(ORG_ID), false);

		const foreignRun = await app.inject({
			method: "POST",
			url: "/api/communications/reminders/run",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignRun.statusCode, 200, foreignRun.body);
		assert.equal(JSON.parse(foreignRun.body).report.queued, 0);

		const spoofTitle = "Шаблон чужой клиники";
		const spoofCreate = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
			payload: {
				title: spoofTitle,
				channel: "sms",
				intent: "appointment_confirmation",
				body: "{patient}, напоминаем о визите {date}",
			},
		});
		assert.equal(spoofCreate.statusCode, 201, spoofCreate.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_OTHER_ID,
				selectTables: [
					"appointments",
					"communication_outbox",
					"communication_templates",
				],
			},
			async (tx) => {
				const leakedAppointments = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(eq(appointments.id, APPOINTMENT_ID));
				assert.equal(leakedAppointments.length, 0);

				const leakedOutbox = await tx
					.select({ id: communicationOutbox.id })
					.from(communicationOutbox)
					.where(eq(communicationOutbox.organizationId, ORG_ID));
				assert.equal(leakedOutbox.length, 0);

				const leakedTemplates = await tx
					.select({ id: communicationTemplates.id })
					.from(communicationTemplates)
					.where(eq(communicationTemplates.organizationId, ORG_ID));
				assert.equal(leakedTemplates.length, 0);

				const ownSpoofed = await tx
					.select({ organizationId: communicationTemplates.organizationId })
					.from(communicationTemplates)
					.where(eq(communicationTemplates.title, spoofTitle));
				assert.equal(ownSpoofed.length, 1);
				assert.equal(ownSpoofed[0]?.organizationId, ORG_OTHER_ID);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["appointments", "communication_templates"],
			},
			async (tx) => {
				const ownAppointment = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(eq(appointments.id, APPOINTMENT_ID));
				assert.equal(ownAppointment.length, 1);

				const crossTemplates = await tx
					.select({ id: communicationTemplates.id })
					.from(communicationTemplates)
					.where(eq(communicationTemplates.title, spoofTitle));
				assert.equal(crossTemplates.length, 0);
			},
		);
	});
});
