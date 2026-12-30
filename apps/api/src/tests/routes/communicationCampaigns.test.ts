import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import { communicationCampaigns } from "../../db/communicationsSchema.js";
import {
	appointments,
	communicationOutbox,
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
	estimateAudienceCost,
	resolveAudience,
} from "../../services/communications/audience.js";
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
 * Рассылки: отбор получателей, предпросмотр, запуск, отмена.
 *
 * ЗАЧЕМ ПО ЖИВОЙ БАЗЕ. Отбор — это SQL по приёмам, платежам и согласиям; на
 * моках проверялись бы сами моки. Тестовая организация со своими пациентами
 * создаётся здесь же и удаляется в конце.
 *
 * ГЛАВНОЕ, ЧТО ПРОВЕРЯЕТСЯ: рекламная рассылка без согласия пациента не уходит,
 * и это видно в предпросмотре ДО запуска, а не по факту «отправлено 0 из 3».
 */

const FIXTURE_NS = "communicationCampaigns";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const OWNER_ID = fixtureUuid(FIXTURE_NS, 2);
const OTHER_ORG_ID = fixtureUuid(FIXTURE_NS, 3);
const OTHER_OWNER_ID = fixtureUuid(FIXTURE_NS, 4);
const TEST_SECRET = "communication-campaigns-rls-secret-".padEnd(48, "m");
let ORG_HEADERS: Record<string, string> = {};
const OTHER_ORG_HEADERS: Record<string, string> = {};

// Трое пациентов: с согласием, без согласия и без телефона.
const CONSENTED = fixtureUuid(FIXTURE_NS, 11);
const NO_CONSENT = fixtureUuid(FIXTURE_NS, 12);
const NO_PHONE = fixtureUuid(FIXTURE_NS, 13);
const OLD_VISIT_APPOINTMENT = fixtureUuid(FIXTURE_NS, 14);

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

describe("рассылки пациентам", { concurrency: 1 }, () => {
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
	};
	const now = new Date();

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		for (const key of [
			"DENTE_SMS_PROVIDER",
			"DENTE_SMS_API_ID",
			"DENTE_SMS_LOGIN",
			"DENTE_SMS_PASSWORD",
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
					.values({ id: ORG_ID, name: "Клиника рассылок" });
				await tx.insert(users).values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец рассылок",
					role: "owner",
					isActive: true,
				});
				await tx.insert(patients).values([
					{
						id: CONSENTED,
						organizationId: ORG_ID,
						fullName: "Согласный Пётр Иванович",
						phone: "+7 916 000-01-01",
					},
					{
						id: NO_CONSENT,
						organizationId: ORG_ID,
						fullName: "Отказной Иван Петрович",
						phone: "+7 916 000-01-02",
					},
					{
						id: NO_PHONE,
						organizationId: ORG_ID,
						fullName: "Безномера Сергей Сергеевич",
						phone: null,
					},
				]);

				const yearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
				await tx.insert(appointments).values({
					id: OLD_VISIT_APPOINTMENT,
					organizationId: ORG_ID,
					patientId: CONSENTED,
					status: "completed",
					startsAt: yearAgo,
					endsAt: new Date(yearAgo.getTime() + 3_600_000),
				});

				await tx.insert(patientCommunicationConsents).values({
					organizationId: ORG_ID,
					patientId: CONSENTED,
					channel: "sms",
					scope: "marketing",
					state: "granted",
					source: "contract",
				});
			});
			await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: OTHER_ORG_ID, name: "Чужая клиника рассылок" });
				await tx.insert(users).values({
					id: OTHER_OWNER_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Владелец чужой клиники",
					role: "owner",
					isActive: true,
				});
			});
			const ownerSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец рассылок", role: "owner" },
			});
			ORG_HEADERS = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: ownerSession.staffToken,
			};
			const otherOwnerSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_OWNER_ID,
					fullName: "Владелец чужой клиники",
					role: "owner",
				},
			});
			Object.assign(OTHER_ORG_HEADERS, {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600),
				[STAFF_TOKEN_HEADER]: otherOwnerSession.staffToken,
			});
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_OWNER_ID, OTHER_ORG_ID);
		await app.close();
		if (databaseAvailable) {
			await purgeFixtures();
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	test("стоимость SMS считается по сегментам, а не по числу получателей", () => {
		// 400 символов кириллицы — шесть сегментов, и оператор берёт за каждый.
		const long = estimateAudienceCost({
			channel: "sms",
			recipients: 100,
			body: "я".repeat(400),
		});
		assert.equal(long.segmentsPerMessage, 6);
		assert.equal(long.billableUnits, 600);

		const short = estimateAudienceCost({
			channel: "sms",
			recipients: 100,
			body: "Короткий текст.",
		});
		assert.equal(short.segmentsPerMessage, 1);
		assert.equal(short.billableUnits, 100);

		// У мессенджеров сегментов нет — единица тарификации это сообщение.
		const telegram = estimateAudienceCost({
			channel: "telegram",
			recipients: 100,
			body: "я".repeat(400),
		});
		assert.equal(telegram.segmentsPerMessage, null);
		assert.equal(telegram.billableUnits, 100);
	});

	test("рекламная рассылка отбирает только тех, кто дал согласие", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// В бою отбор вызывается из previewCampaign/launchCampaign, а те — из
		// маршрута под `withTenantReadCtx`. Прямой вызов без контекста читал бы ноль
		// пациентов, и «отобран один» краснело бы на пустой выборке.
		const audience = await withFixtureTenant(ORG_ID, async () =>
			resolveAudience({
				organizationId: ORG_ID,
				channel: "sms",
				scope: "marketing",
				criteria: { status: "active" },
				now,
			}),
		);

		// Пациент без телефона отсеивается запросом, поэтому в matched его нет.
		assert.equal(audience.matched, 2, JSON.stringify(audience));
		assert.equal(audience.deliverable, 1, JSON.stringify(audience));
		assert.equal(audience.excluded.no_consent, 1);
		assert.equal(audience.candidates[0]?.patientId, CONSENTED);
		assert.ok(
			audience.notes.some((note) => note.includes("согласия")),
			audience.notes.join(" "),
		);
	});

	test("сервисная рассылка не требует согласия по умолчанию", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Напоминание о приёме — сервисное сообщение в рамках договора.
		const audience = await withFixtureTenant(ORG_ID, async () =>
			resolveAudience({
				organizationId: ORG_ID,
				channel: "sms",
				scope: "service",
				criteria: { status: "active" },
				now,
			}),
		);
		assert.equal(audience.deliverable, 2, JSON.stringify(audience));
	});

	test("отбор «давно не были» опирается на завершённые приёмы", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const halfYearAgo = new Date(
			now.getTime() - 182 * 24 * 60 * 60 * 1000,
		).toISOString();
		const audience = await withFixtureTenant(ORG_ID, async () =>
			resolveAudience({
				organizationId: ORG_ID,
				channel: "sms",
				scope: "service",
				criteria: { status: "active", lastVisitBefore: halfYearAgo },
				now,
			}),
		);

		// Только у одного пациента есть приём, и он годичной давности.
		assert.equal(audience.matched, 1, JSON.stringify(audience));
		assert.equal(audience.candidates[0]?.patientId, CONSENTED);
	});

	test("отбор «ни разу не были» исключает того, у кого приём есть", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const audience = await withFixtureTenant(ORG_ID, async () =>
			resolveAudience({
				organizationId: ORG_ID,
				channel: "sms",
				scope: "service",
				criteria: { status: "active", neverVisited: true },
				now,
			}),
		);
		assert.equal(audience.matched, 1, JSON.stringify(audience));
		assert.equal(audience.candidates[0]?.patientId, NO_CONSENT);
	});

	let templateId = "";
	let campaignId = "";

	test("шаблон рассылки не принимает переменные конкретного приёма", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const template = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: ORG_HEADERS,
			payload: {
				title: "Плохая рассылка",
				channel: "sms",
				intent: "general",
				body: "{patient}, ждём вас {date} в {time}.",
			},
		});
		assert.equal(template.statusCode, 201, template.body);

		// Шаблон сохранён, но кампанию на нём построить нельзя: у массовой
		// отправки нет данных приёма, подставить {date} и {time} нечем.
		const campaign = await app.inject({
			method: "POST",
			url: "/api/communications/campaigns",
			headers: ORG_HEADERS,
			payload: {
				title: "Рассылка",
				templateId: JSON.parse(template.body).template.id,
				criteria: {},
			},
		});
		assert.equal(campaign.statusCode, 400, campaign.body);
		assert.ok(
			JSON.parse(campaign.body).message.includes("{date}"),
			campaign.body,
		);
	});

	test("рассылка создаётся на пригодном шаблоне", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const template = await app.inject({
			method: "POST",
			url: "/api/communications/templates",
			headers: ORG_HEADERS,
			payload: {
				title: "Приглашение на осмотр",
				channel: "sms",
				intent: "recall",
				body: "{patient}, приглашаем на профилактический осмотр. {clinic}.",
			},
		});
		assert.equal(template.statusCode, 201, template.body);
		templateId = JSON.parse(template.body).template.id;

		const campaign = await app.inject({
			method: "POST",
			url: "/api/communications/campaigns",
			headers: ORG_HEADERS,
			payload: {
				title: "Осмотр для давно не приходивших",
				templateId,
				scope: "marketing",
				criteria: { status: "active" },
			},
		});
		assert.equal(campaign.statusCode, 201, campaign.body);
		campaignId = JSON.parse(campaign.body).campaign.id;
		assert.equal(JSON.parse(campaign.body).campaign.status, "draft");
	});

	test("предпросмотр показывает отсев и стоимость до запуска", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "GET",
			url: `/api/communications/campaigns/${campaignId}/preview`,
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 200, response.body);
		const preview = JSON.parse(response.body);

		assert.equal(preview.audience.matched, 2);
		assert.equal(preview.audience.deliverable, 1);
		assert.equal(preview.audience.excluded.no_consent, 1);
		assert.equal(preview.cost.recipients, 1);
		// Текст «Марина Петровна, приглашаем на профилактический осмотр. Клиника
		// на Ленина.» — 74 символа кириллицы, то есть УЖЕ два сегмента UCS-2, а
		// не один. Ровно это администратор и должен увидеть до запуска: на вид
		// короткое сообщение стоит вдвое дороже, чем кажется.
		assert.equal(preview.cost.segmentsPerMessage, 2);
		assert.equal(preview.cost.billableUnits, 2);
		assert.ok(
			typeof preview.sampleText === "string" && preview.sampleText.length > 0,
		);
		assert.ok(
			preview.criteria.includes("активные пациенты"),
			JSON.stringify(preview.criteria),
		);
	});

	test("запуск ставит в очередь только получателей с согласием", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: `/api/communications/campaigns/${campaignId}/launch`,
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 200, response.body);
		assert.equal(JSON.parse(response.body).queued, 1);

		const rows = await withFixtureTenant(ORG_ID, async () =>
			db
				.select()
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.campaignId, campaignId),
					),
				),
		);
		assert.equal(rows.length, 1);
		assert.equal(rows[0]?.patientId, CONSENTED);
		assert.equal(rows[0]?.scope, "marketing");
		// Имя подставлено каждому своё: «Здравствуйте!» без имени читается как спам.
		assert.ok(
			rows[0]?.body.startsWith("Пётр Иванович, приглашаем"),
			rows[0]?.body ?? "",
		);
	});

	/*
	 * Раньше здесь проверялось, что повторный запуск ПРОХОДИТ и не создаёт второго
	 * сообщения: от дублей защищал ключ повтора. Защита работает, но правило было
	 * слишком мягким. Повторный запуск идущей рассылки заново снимает аудиторию и
	 * переписывает счётчики и время старта — журнал перестаёт отвечать на вопрос
	 * «скольким и когда ушло». Найдено просмотром снимка экрана: у рассылки в
	 * состоянии «Выполняется» кнопка «Запустить» была самой заметной в строке, то
	 * есть один лишний щелчок портил журнал рассылки по всей базе.
	 *
	 * Теперь идущая рассылка второй раз не запускается вовсе, и проверяются оба
	 * следствия: понятный отказ и по-прежнему ровно одно сообщение в очереди.
	 */
	test("идущая рассылка второй раз не запускается", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: `/api/communications/campaigns/${campaignId}/launch`,
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 400, response.body);
		const body = JSON.parse(response.body);
		// Отказ обязан объяснять, что делать дальше, а не просто запрещать.
		assert.ok(body.message.includes("уже выполняется"), body.message);
		assert.ok(body.message.includes("отмените"), body.message);

		const rows = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ id: communicationOutbox.id })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.campaignId, campaignId),
					),
				),
		);
		assert.equal(rows.length, 1);
	});

	test("ход рассылки содержит снимок аудитории на момент запуска", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "GET",
			url: `/api/communications/campaigns/${campaignId}/progress`,
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 200, response.body);
		const progress = JSON.parse(response.body);

		assert.equal(progress.total, 1);
		assert.equal(progress.campaign.status, "running");
		// Снимок нужен для разбора жалобы: пересчитать выборку позже нельзя,
		// пациенты успеют отозвать согласие и оплатить долг.
		assert.equal(progress.snapshot.matched, 2);
		assert.equal(progress.snapshot.deliverable, 1);
		assert.equal(progress.snapshot.excluded.no_consent, 1);
		assert.ok(typeof progress.snapshot.takenAt === "string");
	});

	test("отмена снимает неотправленное с очереди", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: `/api/communications/campaigns/${campaignId}/cancel`,
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 200, response.body);
		assert.equal(JSON.parse(response.body).cancelledMessages, 1);

		const [row] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ status: communicationOutbox.status })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.campaignId, campaignId),
					),
				),
		);
		assert.equal(row?.status, "cancelled");

		const [campaign] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ status: communicationCampaigns.status })
				.from(communicationCampaigns)
				.where(eq(communicationCampaigns.id, campaignId)),
		);
		assert.equal(campaign?.status, "cancelled");
	});

	test("отменённую рассылку запустить нельзя", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const response = await app.inject({
			method: "POST",
			url: `/api/communications/campaigns/${campaignId}/launch`,
			headers: ORG_HEADERS,
		});
		assert.equal(response.statusCode, 400, response.body);
		assert.ok(JSON.parse(response.body).message.includes("Отменённую"));
	});

	test("неизвестный признак отбора отклоняется", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// Схема строгая: «гибкий конструктор запросов» по медицинской базе рано
		// или поздно выгрузил бы всю картотеку одним условием.
		const response = await app.inject({
			method: "POST",
			url: "/api/communications/campaigns",
			headers: ORG_HEADERS,
			payload: { title: "Хитрая", templateId, criteria: { rawSql: "1=1" } },
		});
		assert.equal(response.statusCode, 400, response.body);
	});

	test("рассылка чужой организации не видна и не запускается", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const preview = await app.inject({
			method: "GET",
			url: `/api/communications/campaigns/${campaignId}/preview`,
			headers: OTHER_ORG_HEADERS,
		});
		assert.equal(preview.statusCode, 404, preview.body);

		const launch = await app.inject({
			method: "POST",
			url: `/api/communications/campaigns/${campaignId}/launch`,
			headers: OTHER_ORG_HEADERS,
		});
		assert.equal(launch.statusCode, 400, launch.body);
		assert.ok(JSON.parse(launch.body).message.includes("не найдена"));
	});

	test("подмена x-organization-id не обходит 401/RLS и не раскрывает рассылки", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		for (const req of [
			{ method: "GET" as const, url: "/api/communications/campaigns" },
			{ method: "GET" as const, url: `/api/communications/campaigns/${campaignId}/preview` },
			{ method: "POST" as const, url: `/api/communications/campaigns/${campaignId}/launch` },
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: spoofHeaders,
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const foreignList = await app.inject({
			method: "GET",
			url: "/api/communications/campaigns",
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignList.statusCode, 200, foreignList.body);
		assert.equal(foreignList.body.includes(campaignId), false);
		assert.equal(foreignList.body.includes(ORG_ID), false);

		const foreignPreview = await app.inject({
			method: "GET",
			url: `/api/communications/campaigns/${campaignId}/preview`,
			headers: { ...OTHER_ORG_HEADERS, ...spoofHeaders },
		});
		assert.equal(foreignPreview.statusCode, 404, foreignPreview.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: ["communication_campaigns", "communication_outbox", "patients"],
			},
			async (tx) => {
				const leakedCampaigns = await tx
					.select({ id: communicationCampaigns.id })
					.from(communicationCampaigns)
					.where(eq(communicationCampaigns.organizationId, ORG_ID));
				assert.equal(leakedCampaigns.length, 0);

				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, CONSENTED));
				assert.equal(leakedPatients.length, 0);

				const leakedOutbox = await tx
					.select({ id: communicationOutbox.id })
					.from(communicationOutbox)
					.where(eq(communicationOutbox.organizationId, ORG_ID));
				assert.equal(leakedOutbox.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["communication_campaigns"],
			},
			async (tx) => {
				const ownCampaign = await tx
					.select({ id: communicationCampaigns.id })
					.from(communicationCampaigns)
					.where(eq(communicationCampaigns.id, campaignId));
				assert.equal(ownCampaign.length, 1);
			},
		);
	});
});
