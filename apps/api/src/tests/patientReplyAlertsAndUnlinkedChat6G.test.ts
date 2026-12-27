import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { and, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	organizations,
	patientCommunicationConsents,
	patients,
	proactiveClinicalAlerts,
	messengerInboundEvents,
	users,
} from "../db/schema.js";
import { registerRevenueAutopilotRoutes } from "../routes/revenueAutopilotRoutes.js";
import { registerInboxOverviewHandlers } from "../routes/communicationRoutes/messagingRoutes/inboxOverviewHandlers.js";
import { registerOmnichannelBotRoutes } from "../routes/omnichannelBots/index.js";
import registerTemplateRoutes from "../routes/templates.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

describe("Patient reply alerts & unlinked chat link-patient API (real PG18)", () => {
	const runTag = randomUUID().slice(0, 8);
	const NS = `patientReplyAlertsAndUnlinkedChat6G-${runTag}`;
	const orgA = fixtureUuid(NS, 1);
	const orgB = fixtureUuid(NS, 2);
	const patientA = fixtureUuid(NS, 11);
	const userAdminA = fixtureUuid(NS, 21);
	const userMarketerA = fixtureUuid(NS, 22);
	const userDoctorA = fixtureUuid(NS, 23);
	const alertPainA = fixtureUuid(NS, 101);
	const alertOptOutReviewA = fixtureUuid(NS, 102);
	const alertNonReplyA = fixtureUuid(NS, 103);
	const alertPainB = fixtureUuid(NS, 201);
	const unlinkedSenderId = `tg-unlinked-${runTag}`;
	const app = Fastify({ logger: false });

	function makeAuthHeader(orgId: string, role: string, userId = userAdminA): Record<string, string> {
		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: orgId, role: "clinic" }, secret, 3600);
		const staffToken = signToken(
			{ organizationId: orgId, userId, role, clinicalRole: role },
			secret,
			3600,
		);
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
		};
	}

	before(async () => {
		await purgeFixtureOrganizations([orgA, orgB]);
		await registerRevenueAutopilotRoutes(app);
		registerInboxOverviewHandlers(app);
		await registerOmnichannelBotRoutes(app);
		await registerTemplateRoutes(app);
		await app.ready();

		await withFixtureTenant(orgA, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: orgA,
					name: "Clinic Alerts A",
				})
				.onConflictDoNothing();
		});
		await withFixtureTenant(orgB, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: orgB,
					name: "Clinic Alerts B",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(orgA, async (tx) => {
			await tx
				.insert(users)
				.values([
					{
						id: userAdminA,
						organizationId: orgA,
						fullName: "Администратор Тест",
						role: "administrator",
						isActive: true,
					},
					{
						id: userMarketerA,
						organizationId: orgA,
						fullName: "Маркетолог Тест",
						role: "marketer",
						isActive: true,
					},
					{
						id: userDoctorA,
						organizationId: orgA,
						fullName: "Врач Тест",
						role: "doctor",
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: patientA,
					organizationId: orgA,
					fullName: "Тестовый Иван Сергеевич",
					phone: "+79995551234",
					status: "active",
				})
				.onConflictDoNothing();

			await tx
				.insert(proactiveClinicalAlerts)
				.values([
					{
						id: alertPainA,
						organizationId: orgA,
						alertDomain: "patient_reply_urgent_pain",
						dedupeKey: `test-pain:${alertPainA}`,
						patientId: patientA,
						severity: "critical",
						title: "Срочное обращение",
						message: "Сильная боль после удаления",
						payloadJson: { channel: "whatsapp", eventId: "evt-1" },
						status: "active",
					},
					{
						id: alertOptOutReviewA,
						organizationId: orgA,
						alertDomain: "patient_reply_opt_out_review",
						dedupeKey: `test-optout-review:${alertOptOutReviewA}`,
						patientId: patientA,
						severity: "info",
						title: "Уточнить отписку",
						message: "Не пишите пока",
						payloadJson: { channel: "telegram", eventId: "evt-2" },
						status: "active",
					},
					{
						id: alertNonReplyA,
						organizationId: orgA,
						alertDomain: "ztl_lookahead",
						dedupeKey: `test-ztl:${alertNonReplyA}`,
						patientId: patientA,
						severity: "warning",
						title: "ЗТЛ",
						message: "Работа готова",
						payloadJson: {},
						status: "active",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(messengerInboundEvents)
				.values({
					organizationId: orgA,
					channel: "telegram",
					externalId: `ext-${unlinkedSenderId}`,
					externalChatId: unlinkedSenderId,
					messageText: "Здравствуйте, хочу записаться",
					eventKind: "message",
					rawPayload: { user_name: "Неизвестный Пациент" },
					patientId: null,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(orgB, async (tx) => {
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					id: alertPainB,
					organizationId: orgB,
					alertDomain: "patient_reply_urgent_pain",
					dedupeKey: `test-pain-b:${alertPainB}`,
					patientId: null,
					severity: "critical",
					title: "Чужой алерт",
					message: "Не должен быть виден в orgA",
					payloadJson: { channel: "whatsapp" },
					status: "active",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([orgA, orgB]);
	});

	it("returns only current tenant patient_reply alerts and blocks marketer with 403", async () => {
		const denied = await app.inject({
			method: "GET",
			url: "/api/revenue/alerts/patient-replies",
			headers: makeAuthHeader(orgA, "marketer", userMarketerA),
		});
		assert.equal(denied.statusCode, 403);

		const res = await app.inject({
			method: "GET",
			url: "/api/revenue/alerts/patient-replies?status=active",
			headers: makeAuthHeader(orgA, "administrator"),
		});
		assert.equal(res.statusCode, 200);
		const body = res.json() as {
			items: Array<{ id: string; alertDomain: string }>;
			activeCount: number;
		};
		assert.deepEqual(
			body.items.map((i) => i.id).sort(),
			[alertOptOutReviewA, alertPainA].sort(),
		);
		assert.equal(body.activeCount, 2);
		assert.equal(body.items.some((i) => i.id === alertPainB), false);
		assert.equal(body.items.some((i) => i.id === alertNonReplyA), false);
	});

	it("rejects cross-tenant acknowledge, non-reply domain acknowledge, and persists opt-out confirm", async () => {
		const crossTenant = await app.inject({
			method: "POST",
			url: `/api/revenue/alerts/${alertPainB}/acknowledge`,
			headers: makeAuthHeader(orgA, "administrator"),
			payload: { resolution: "acknowledged" },
		});
		assert.equal(crossTenant.statusCode, 404);

		const nonReply = await app.inject({
			method: "POST",
			url: `/api/revenue/alerts/${alertNonReplyA}/acknowledge`,
			headers: makeAuthHeader(orgA, "administrator"),
			payload: { resolution: "acknowledged" },
		});
		assert.equal(nonReply.statusCode, 404);

		const confirm = await app.inject({
			method: "POST",
			url: `/api/revenue/alerts/${alertOptOutReviewA}/acknowledge`,
			headers: {
				...makeAuthHeader(orgA, "administrator"),
				"idempotency-key": "11111111-1111-7111-8111-000000000001",
			},
			payload: { resolution: "confirm_opt_out" },
		});
		assert.equal(confirm.statusCode, 200);
		assert.equal((confirm.json() as { status: string }).status, "acknowledged");

		const consents = await withTenantWriteCtx(orgA, async (tx) =>
			tx
				.select()
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, orgA),
						eq(patientCommunicationConsents.patientId, patientA),
						eq(patientCommunicationConsents.channel, "telegram"),
					),
				),
		);
		assert.equal(consents.length, 2);
		assert.ok(consents.every((c) => c.state === "revoked"));

		// Negative: consent actions rejected on non-opt-out alert (400)
		const badResolution = await app.inject({
			method: "POST",
			url: `/api/revenue/alerts/${alertPainA}/acknowledge`,
			headers: makeAuthHeader(orgA, "administrator"),
			payload: { resolution: "confirm_opt_out" },
		});
		assert.equal(badResolution.statusCode, 400);

		// 38-ФЗ: restore_consent on auto opt-out restores ONLY rows previously revoked by inbound_stop_decisions
		const alertAutoOptOutA = fixtureUuid(NS, 104);
		await withFixtureTenant(orgA, async (tx) => {
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					id: alertAutoOptOutA,
					organizationId: orgA,
					alertDomain: "patient_reply_opt_out",
					dedupeKey: `test-auto-optout:${alertAutoOptOutA}`,
					patientId: patientA,
					severity: "warning",
					title: "Автоотписка",
					message: "Пациент отказался от рассылок",
					payloadJson: { channel: "telegram", eventId: "evt-4" },
					status: "active",
				})
				.onConflictDoNothing();
		});
		const restoreRes = await app.inject({
			method: "POST",
			url: `/api/revenue/alerts/${alertAutoOptOutA}/acknowledge`,
			headers: {
				...makeAuthHeader(orgA, "administrator"),
				"idempotency-key": "11111111-1111-7111-8111-000000000003",
			},
			payload: { resolution: "restore_consent" },
		});
		assert.equal(restoreRes.statusCode, 200);
		const restoredConsents = await withTenantWriteCtx(orgA, async (tx) =>
			tx
				.select()
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, orgA),
						eq(patientCommunicationConsents.patientId, patientA),
						eq(patientCommunicationConsents.channel, "telegram"),
					),
				),
		);
		assert.equal(restoredConsents.length, 2);
		assert.ok(restoredConsents.every((c) => c.state === "granted" && c.source === "staff_alert_review"));

		// 38-ФЗ: restore_consent on opt_out_review MUST NOT fabricate new granted marketing consent
		const freshPatientA = fixtureUuid(NS, 12);
		const alertReviewFreshA = fixtureUuid(NS, 105);
		await withFixtureTenant(orgA, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: freshPatientA,
					organizationId: orgA,
					fullName: "Новый Пациент Проверки",
					phone: "+79995559876",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					id: alertReviewFreshA,
					organizationId: orgA,
					alertDomain: "patient_reply_opt_out_review",
					dedupeKey: `test-review-fresh:${alertReviewFreshA}`,
					patientId: freshPatientA,
					severity: "info",
					title: "Уточнить отписку",
					message: "Не пишите пока на работе",
					payloadJson: { channel: "whatsapp", eventId: "evt-5" },
					status: "active",
				})
				.onConflictDoNothing();
		});
		const keepRes = await app.inject({
			method: "POST",
			url: `/api/revenue/alerts/${alertReviewFreshA}/acknowledge`,
			headers: {
				...makeAuthHeader(orgA, "administrator"),
				"idempotency-key": "11111111-1111-7111-8111-000000000004",
			},
			payload: { resolution: "restore_consent" },
		});
		assert.equal(keepRes.statusCode, 200);
		const fabricatedConsents = await withTenantWriteCtx(orgA, async (tx) =>
			tx
				.select()
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, orgA),
						eq(patientCommunicationConsents.patientId, freshPatientA),
					),
				),
		);
		assert.equal(fabricatedConsents.length, 0, "opt_out_review must never fabricate marketing consent");
	});

	it("lists unlinked inbox conversations with needsPatientLink=true, supports phone search, and links to existing patient", async () => {
		const searchRes = await app.inject({
			method: "GET",
			url: "/api/communications/patients/search?q=5551234",
			headers: makeAuthHeader(orgA, "administrator"),
		});
		assert.equal(searchRes.statusCode, 200);
		const found = searchRes.json() as Array<{ id: string }>;
		assert.ok(found.some((p) => p.id === patientA));

		// SQL LIKE wildcard escape check (`%`, `_`, `\` must be matched literally via apps/api/src/lib/sqlLike.ts)
		const literalPatientId = fixtureUuid(NS, 13);
		const decoyPatientId = fixtureUuid(NS, 14);
		await withFixtureTenant(orgA, async (tx) => {
			await tx
				.insert(patients)
				.values([
					{
						id: literalPatientId,
						organizationId: orgA,
						fullName: "Пациент 100%_test\\a",
						phone: "+79990001122",
						status: "active",
					},
					{
						id: decoyPatientId,
						organizationId: orgA,
						fullName: "Пациент 100XYtestZa",
						phone: "+79990001123",
						status: "active",
					},
				])
				.onConflictDoNothing();
		});
		const literalRes = await app.inject({
			method: "GET",
			url: `/api/communications/patients/search?q=${encodeURIComponent("100%_test\\a")}`,
			headers: makeAuthHeader(orgA, "administrator"),
		});
		assert.equal(literalRes.statusCode, 200);
		const literalFound = literalRes.json() as Array<{ id: string }>;
		assert.deepEqual(
			literalFound.map((p) => p.id),
			[literalPatientId],
		);
		const wildcardRes = await app.inject({
			method: "GET",
			url: "/api/communications/patients/search?q=%25%25%5F%5F",
			headers: makeAuthHeader(orgA, "administrator"),
		});
		assert.equal(wildcardRes.statusCode, 200);
		assert.equal((wildcardRes.json() as Array<{ id: string }>).length, 0);

		// Empty org (Day 1 Zero-Seed) returns clean empty arrays, never errors
		const orgC = fixtureUuid(NS, 3);
		await withFixtureTenant(orgC, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: orgC, name: "Clinic Empty C" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: fixtureUuid(NS, 24),
					organizationId: orgC,
					fullName: "Пустая Клиника Админ",
					role: "administrator",
					isActive: true,
				})
				.onConflictDoNothing();
		});
		const zeroAlerts = await app.inject({
			method: "GET",
			url: "/api/revenue/alerts/patient-replies?status=active",
			headers: makeAuthHeader(orgC, "administrator", fixtureUuid(NS, 24)),
		});
		assert.equal(zeroAlerts.statusCode, 200);
		assert.deepEqual(zeroAlerts.json().items, []);
		assert.equal(zeroAlerts.json().activeCount, 0);
		const zeroInbox = await app.inject({
			method: "GET",
			url: "/api/bots/inbox",
			headers: makeAuthHeader(orgC, "administrator", fixtureUuid(NS, 24)),
		});
		assert.equal(zeroInbox.statusCode, 200);
		assert.deepEqual(zeroInbox.json().conversations, []);
		await purgeFixtureOrganizations([orgC]);

		const inboxBefore = await app.inject({
			method: "GET",
			url: "/api/bots/inbox",
			headers: makeAuthHeader(orgA, "administrator"),
		});
		assert.equal(inboxBefore.statusCode, 200);
		const beforeConv = (
			inboxBefore.json() as {
				conversations: Array<{
					senderId: string;
					patientId: string | null;
					needsPatientLink?: boolean;
				}>;
			}
		).conversations.find((c) => c.senderId === unlinkedSenderId);
		assert.ok(beforeConv, "unlinked conversation must appear in inbox");
		assert.equal(beforeConv.patientId, null);
		assert.equal(beforeConv.needsPatientLink, true);

		const linkRes = await app.inject({
			method: "POST",
			url: `/api/bots/chats/${unlinkedSenderId}/link-patient`,
			headers: {
				...makeAuthHeader(orgA, "administrator"),
				"idempotency-key": "11111111-1111-7111-8111-000000000002",
			},
			payload: {
				channel: "telegram",
				patientId: patientA,
			},
		});
		assert.equal(linkRes.statusCode, 200);

		// Repeat with same Idempotency-Key must remain safe and return 200
		const linkReplayRes = await app.inject({
			method: "POST",
			url: `/api/bots/chats/${unlinkedSenderId}/link-patient`,
			headers: {
				...makeAuthHeader(orgA, "administrator"),
				"idempotency-key": "11111111-1111-7111-8111-000000000002",
			},
			payload: {
				channel: "telegram",
				patientId: patientA,
			},
		});
		assert.equal(linkReplayRes.statusCode, 200);

		const inboxAfter = await app.inject({
			method: "GET",
			url: "/api/bots/inbox",
			headers: makeAuthHeader(orgA, "administrator"),
		});
		assert.equal(inboxAfter.statusCode, 200);
		const afterConv = (
			inboxAfter.json() as {
				conversations: Array<{
					senderId: string;
					patientId: string | null;
					needsPatientLink?: boolean;
				}>;
			}
		).conversations.find((c) => c.senderId === unlinkedSenderId);
		assert.equal(afterConv?.patientId, patientA);
		assert.equal(afterConv?.needsPatientLink, false);
	});

	it("keeps GET /api/templates closed (403) for administrator under 152-FZ and open (200) for doctor", async () => {
		const adminRes = await app.inject({
			method: "GET",
			url: "/api/templates",
			headers: makeAuthHeader(orgA, "administrator", userAdminA),
		});
		assert.equal(adminRes.statusCode, 403);

		const doctorRes = await app.inject({
			method: "GET",
			url: "/api/templates",
			headers: makeAuthHeader(orgA, "doctor", userDoctorA),
		});
		assert.equal(doctorRes.statusCode, 200);
		const body = doctorRes.json() as { templates: unknown[] };
		assert.ok(Array.isArray(body.templates));
	});
});
