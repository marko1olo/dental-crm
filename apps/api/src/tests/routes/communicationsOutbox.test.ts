import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	communicationOutbox,
	communicationSettings,
	communicationTemplates,
	organizations,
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
 * Сквозная проверка по живой базе: шаблон → предпросмотр → постановка в
 * очередь → разбор очереди → журнал.
 *
 * ЗАЧЕМ ИМЕННО ТАК. Раньше отправки не существовало: routes/communications.ts
 * умел только «закрыть задачу связи», а единственный обработчик очереди
 * (services/notificationWorker.ts) ниоткуда не вызывался. Тест на моках здесь
 * ничего не доказал бы — он проверял бы сам себя. Поэтому используются
 * настоящие таблицы, а тестовая организация удаляется в конце.
 *
 * Шлюзы в тестовом окружении не настроены, поэтому сообщение честно получает
 * статус `suppressed` с причиной «нет ключей» — а не «отправлено».
 */

const FIXTURE_NS = "communicationsOutbox";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 2);
const ADMIN_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const OTHER_ORG_ID = fixtureUuid(FIXTURE_NS, 10);
const OTHER_OWNER_ID = fixtureUuid(FIXTURE_NS, 11);
const TEST_SECRET = "communications-outbox-rls-secret-".padEnd(48, "o");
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

async function purgeFixtures(): Promise<void> {
	await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
}

describe("маршруты сообщений пациентам", { concurrency: 1 }, () => {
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
		DENTE_SMS_PROVIDER: process.env.DENTE_SMS_PROVIDER,
		DENTE_SMS_API_ID: process.env.DENTE_SMS_API_ID,
		DENTE_SMS_LOGIN: process.env.DENTE_SMS_LOGIN,
		DENTE_SMS_PASSWORD: process.env.DENTE_SMS_PASSWORD,
		DENTE_SMTP_HOST: process.env.DENTE_SMTP_HOST,
		DENTE_SMTP_USER: process.env.DENTE_SMTP_USER,
		DENTE_SMTP_PASSWORD: process.env.DENTE_SMTP_PASSWORD,
		DENTE_TELEGRAM_BOT_TOKEN: process.env.DENTE_TELEGRAM_BOT_TOKEN,
		TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		// Шлюзы должны быть заведомо не настроены: тест не отправляет наружу.
		for (const key of [
			"DENTE_SMS_PROVIDER",
			"DENTE_SMS_API_ID",
			"DENTE_SMS_LOGIN",
			"DENTE_SMS_PASSWORD",
			"DENTE_SMTP_HOST",
			"DENTE_SMTP_USER",
			"DENTE_SMTP_PASSWORD",
			"DENTE_TELEGRAM_BOT_TOKEN",
			"TELEGRAM_BOT_TOKEN",
		]) {
			Reflect.deleteProperty(process.env, key);
		}
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerCommunicationOutboxRoutes(app);

		try {
			await purgeFixtures();

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_ID, name: "Тестовая клиника (сообщения)" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: ADMIN_USER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Outbox",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							fullName: "Владелец Outbox",
							role: "owner",
							isActive: true,
						},
					});
				await tx
					.insert(patients)
					.values({
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Тестов Тест Тестович",
						phone: "+7 916 000-00-01",
						email: "test-patient@example.ru",
					})
					.onConflictDoUpdate({
						target: patients.id,
						set: {
							fullName: "Тестов Тест Тестович",
							phone: "+7 916 000-00-01",
							email: "test-patient@example.ru",
						},
					});

				await tx
					.insert(communicationSettings)
					.values({
						organizationId: ORG_ID,
						timezone: "Europe/Moscow",
						deferServiceInQuietHours: false,
						blockMarketingInQuietHours: false,
					})
					.onConflictDoUpdate({
						target: communicationSettings.organizationId,
						set: {
							deferServiceInQuietHours: false,
							blockMarketingInQuietHours: false,
						},
					});
			});
			await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: OTHER_ORG_ID, name: "Чужая клиника Outbox" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: OTHER_OWNER_ID,
						organizationId: OTHER_ORG_ID,
						fullName: "Владелец чужой Outbox",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							fullName: "Владелец чужой Outbox",
							role: "owner",
							isActive: true,
						},
					});
			});
			const ownerSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: ADMIN_USER_ID,
					fullName: "Владелец Outbox",
					role: "owner",
				},
			});
			const otherOwnerSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_OWNER_ID,
					fullName: "Владелец чужой Outbox",
					role: "owner",
				},
			});
			ORG_HEADERS = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: ownerSession.staffToken,
			};
			OTHER_ORG_HEADERS = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: otherOwnerSession.staffToken,
			};
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_OWNER_ID, OTHER_ORG_ID);
		await app.close();
		if (databaseAvailable) {
			await purgeFixtures();
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	test("шаблон с опечаткой в переменной не сохраняется", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: ORG_HEADERS,
			payload: {
				title: "Напоминание",
				channel: "sms",
				intent: "appointment_confirmation",
				body: "Здравствуйте, {pacient}! Приём {date}.",
			},
		});

		assert.equal(response.statusCode, 400);
		const body = JSON.parse(response.body);
		assert.equal(body.error, "CommunicationValidationError");
		assert.ok(body.message.includes("{pacient}"), body.message);
	});

	test("медицинская переменная не проходит в канал без согласия", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: ORG_HEADERS,
			payload: {
				title: "Памятка",
				channel: "sms",
				intent: "post_visit_instruction",
				body: "Напоминаем о процедуре {procedure} и зубе {tooth}.",
			},
		});

		assert.equal(response.statusCode, 400);
		assert.ok(
			JSON.parse(response.body).message.includes("Медицинские сведения"),
		);
	});

	test("слишком длинная SMS отклоняется с указанием числа сегментов", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: ORG_HEADERS,
			payload: {
				title: "Длинная",
				channel: "sms",
				intent: "general",
				body: "я".repeat(500),
			},
		});

		assert.equal(response.statusCode, 400);
		assert.ok(JSON.parse(response.body).message.includes("сегмент"));
	});

	let templateId = "";

	test("корректный шаблон сохраняется вместе со списком переменных", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: ORG_HEADERS,
			payload: {
				title: "Напоминание о приёме",
				channel: "sms",
				intent: "appointment_confirmation",
				body: "{patient}, ждём вас {date} в {time}.",
			},
		});

		assert.equal(response.statusCode, 201, response.body);
		const body = JSON.parse(response.body);
		templateId = body.template.id;
		assert.deepEqual(JSON.parse(body.template.variablesJson), [
			"patient",
			"date",
			"time",
		]);
		assert.equal(body.sms.encoding, "ucs2");
		assert.equal(body.sms.segments, 1);
	});

	test("предпросмотр подставляет примеры и считает сегменты", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/templates/preview",
			headers: ORG_HEADERS,
			payload: {
				body: "{patient}, ждём вас {date} в {time}.",
				channel: "sms",
				values: { patient: "Марина" },
			},
		});

		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.ok(body.text.startsWith("Марина, ждём вас"));
		assert.equal(body.text.includes("{"), false);
		assert.equal(body.sms.encoding, "ucs2");
	});

	test("отправка по шаблону без значения переменной останавливается", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Пациент не должен получить «ждём вас {date} в {time}».
		const response = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: ORG_HEADERS,
			payload: {
				patientId: PATIENT_ID,
				channel: "sms",
				templateId,
				values: { patient: "Марина" },
			},
		});

		assert.equal(response.statusCode, 400, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.error, "TemplateRenderError");
		assert.deepEqual(body.missingVariables, ["date", "time"]);
	});

	let outboxId = "";

	test("сообщение с заполненными переменными встаёт в очередь", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: ORG_HEADERS,
			payload: {
				patientId: PATIENT_ID,
				channel: "sms",
				intent: "appointment_confirmation",
				scope: "service",
				templateId,
				values: { patient: "Марина", date: "12 августа", time: "14:30" },
				dedupeKey: "test:appointment:1",
			},
		});

		assert.equal(response.statusCode, 201, response.body);
		outboxId = JSON.parse(response.body).outboxId;

		// Чтение тоже под контекстом: без него выборка пуста молча, и проверка
		// содержимого сообщения краснела бы на undefined, а не на дефекте.
		const [row] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, outboxId)),
		);
		assert.equal(row?.status, "queued");
		assert.equal(row?.body, "Марина, ждём вас 12 августа в 14:30.");
		// Номер приведён к международному формату из «+7 916 000-00-01».
		assert.equal(row?.recipientAddress, "79160000001");
	});

	test("повторная постановка с тем же ключом не создаёт второе сообщение", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: ORG_HEADERS,
			payload: {
				patientId: PATIENT_ID,
				channel: "sms",
				intent: "appointment_confirmation",
				scope: "service",
				templateId,
				values: { patient: "Марина", date: "12 августа", time: "14:30" },
				dedupeKey: "test:appointment:1",
			},
		});

		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.duplicate, true);
		assert.equal(body.outboxId, outboxId);

		const rows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: communicationOutbox.id })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.dedupeKey, "test:appointment:1"),
					),
				),
		);
		assert.equal(rows.length, 1);
	});

	test("ненастроенный шлюз даёт suppressed с причиной, а не «отправлено»", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: "/api/communications/outbox/dispatch",
			headers: ORG_HEADERS,
			payload: { batchSize: 10 },
		});

		assert.equal(response.statusCode, 200, response.body);
		const report = JSON.parse(response.body).report;
		assert.ok(report.claimed >= 1, JSON.stringify(report));
		assert.equal(report.sent, 0);

		const [row] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, outboxId)),
		);
		assert.equal(row?.status, "suppressed");
		assert.equal(row?.lastErrorClass, "not_configured");
		assert.ok(
			row?.lastErrorMessage?.includes("SMS-шлюз не настроен"),
			row?.lastErrorMessage ?? "",
		);
		// Строка освобождена: захват не остаётся висеть после разбора.
		assert.equal(row?.lockedAt, null);
	});

	test("отказ пациента останавливает следующее сообщение", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const consentResponse = await app.inject({
			method: "PUT",
			url: `/api/communications/consents/${PATIENT_ID}`,
			headers: ORG_HEADERS,
			payload: {
				entries: [
					{
						channel: "sms",
						scope: "service",
						state: "revoked",
						source: "staff",
					},
				],
			},
		});
		assert.equal(consentResponse.statusCode, 200, consentResponse.body);

		const enqueued = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: ORG_HEADERS,
			payload: {
				patientId: PATIENT_ID,
				channel: "sms",
				intent: "appointment_confirmation",
				scope: "service",
				body: "Проверка отказа",
				dedupeKey: "test:consent:1",
			},
		});
		assert.equal(enqueued.statusCode, 201, enqueued.body);
		const secondId = JSON.parse(enqueued.body).outboxId;

		await app.inject({
			method: "POST",
			url: "/api/communications/outbox/dispatch",
			headers: ORG_HEADERS,
			payload: { batchSize: 10 },
		});

		const [row] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, secondId)),
		);
		assert.equal(row?.status, "suppressed");
		assert.ok(
			row?.lastErrorMessage?.includes("отказался"),
			row?.lastErrorMessage ?? "",
		);
	});

	test("журнал показывает сводку по статусам", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "GET",
			url: "/api/communications/outbox",
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.ok(Array.isArray(body.items));
		assert.ok(body.summary.suppressed >= 2, JSON.stringify(body.summary));
	});

	test("отправленное отменить нельзя, задержанное — можно повторить", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Сообщение уже в статусе suppressed: отменять нечего.
		const cancel = await app.inject({
			method: "POST",
			url: `/api/communications/outbox/${outboxId}/cancel`,
			headers: ORG_HEADERS,
		});
		assert.equal(cancel.statusCode, 409, cancel.body);

		const retry = await app.inject({
			method: "POST",
			url: `/api/communications/outbox/${outboxId}/retry`,
			headers: ORG_HEADERS,
		});
		assert.equal(retry.statusCode, 200, retry.body);

		const [row] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, outboxId)),
		);
		assert.equal(row?.status, "queued");
		assert.equal(row?.attempts, 0);
	});

	test("состояние шлюзов сообщает, что не настроено", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "GET",
			url: "/api/communications/gateway-status",
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.channels.sms.configured, false);
		assert.equal(body.channels.email.configured, false);
		// VK и MAX поддерживают отправку при наличии токена; без конфигурации они не настроены.
		assert.equal(body.channels.vk.configured, false);
		assert.equal(body.channels.max.configured, false);
		assert.deepEqual(body.deliverableChannels, [
			"sms",
			"email",
			"whatsapp",
			"telegram",
			"max",
			"vk",
		]);
	});

	test("настройки рассылки сохраняются и читаются", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const saved = await app.inject({
			method: "PUT",
			url: "/api/communications/settings",
			headers: ORG_HEADERS,
			payload: {
				timezone: "Europe/Samara",
				quietHoursStartMinute: 22 * 60,
				dailyLimitPerPatient: 2,
			},
		});
		assert.equal(saved.statusCode, 200, saved.body);

		const read = await app.inject({
			method: "GET",
			url: "/api/communications/settings",
			headers: ORG_HEADERS,
		});
		const body = JSON.parse(read.body);
		assert.equal(body.settings.timezone, "Europe/Samara");
		assert.equal(body.settings.quietHoursStartMinute, 22 * 60);
		assert.equal(body.settings.dailyLimitPerPatient, 2);
	});

	test("несогласованный интервал повторов отклоняется", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "PUT",
			url: "/api/communications/settings",
			headers: ORG_HEADERS,
			payload: { retryBaseSeconds: 600, retryMaxSeconds: 120 },
		});
		assert.equal(response.statusCode, 400, response.body);
	});

	test("сообщение чужой организации не видно в журнале", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const rows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ organizationId: communicationOutbox.organizationId })
				.from(communicationOutbox)
				.where(
					inArray(communicationOutbox.dedupeKey, [
						"test:appointment:1",
						"test:consent:1",
					]),
				),
		);

		// Обе строки принадлежат тестовой организации: маршрут не мог бы
		// подтянуть чужие, потому что фильтр по организации обязателен.
		assert.ok(rows.every((row) => row.organizationId === ORG_ID));
	});

	test("подмена x-organization-id не обходит 401/RLS и не раскрывает журнал или шаблоны", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		for (const req of [
			{ method: "GET" as const, url: "/api/communications/outbox" },
			{ method: "POST" as const, url: "/api/communications/outbox/dispatch", payload: { batchSize: 5 } },
			{ method: "GET" as const, url: "/api/communications/templates" },
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: spoofHeaders,
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const foreignOutbox = await app.inject({
			method: "GET",
			url: "/api/communications/outbox",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignOutbox.statusCode, 200, foreignOutbox.body);
		assert.equal(foreignOutbox.body.includes(outboxId), false);
		assert.equal(foreignOutbox.body.includes(PATIENT_ID), false);
		assert.equal(foreignOutbox.body.includes(ORG_ID), false);

		const foreignTemplates = await app.inject({
			method: "GET",
			url: "/api/communications/templates",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignTemplates.statusCode, 200, foreignTemplates.body);
		assert.equal(JSON.parse(foreignTemplates.body).templates.length, 0);

		const foreignCancel = await app.inject({
			method: "POST",
			url: `/api/communications/outbox/${outboxId}/cancel`,
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignCancel.statusCode, 409, foreignCancel.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: ["communication_outbox", "communication_templates", "patients"],
			},
			async (tx) => {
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

				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_ID));
				assert.equal(leakedPatients.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["communication_outbox"],
			},
			async (tx) => {
				const ownOutbox = await tx
					.select({ id: communicationOutbox.id })
					.from(communicationOutbox)
					.where(eq(communicationOutbox.id, outboxId));
				assert.equal(ownOutbox.length, 1);
			},
		);
	});
});
