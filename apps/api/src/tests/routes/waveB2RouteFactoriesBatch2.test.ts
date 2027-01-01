import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { attachments, insuranceContracts, organizations, patients, users } from "../../db/schema.js";
import { registerDicomwebRoutes } from "../../routes/dicomweb.js";
import registerEgiszRoutes from "../../routes/egisz.js";
import { registerFilesRoutes } from "../../routes/files.js";
import { registerInsuranceRoutes } from "../../routes/insurance.js";
import { registerProdoctorovRouteEndpoints } from "../../routes/integrations/prodoctorov/index.js";
import { registerMigrationRoutes } from "../../routes/migration.js";
import { registerMigrationValidationRoutes } from "../../routes/migrationRunRoutes/migrationValidationHandlers.js";
import { registerOmnichannelBotRoutes } from "../../routes/omnichannelBots/index.js";
import { registerOutboxAndCampaignRoutes } from "../../routes/outbox/outboxAndCampaignRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const NAMESPACE = "waveB2Batch2";
const ORG_A_ID = fixtureUuid(NAMESPACE, 1);
const ORG_B_ID = fixtureUuid(NAMESPACE, 2);
const ADMIN_A_ID = fixtureUuid(NAMESPACE, 3);
const ADMIN_B_ID = fixtureUuid(NAMESPACE, 4);
const ASSISTANT_A_ID = fixtureUuid(NAMESPACE, 5);
const DOCTOR_A_ID = fixtureUuid(NAMESPACE, 6);
const SESSION_STAFF_A_ID = fixtureUuid(NAMESPACE, 7);
const PATIENT_A_ID = fixtureUuid(NAMESPACE, 8);
const ATTACHMENT_A_ID = fixtureUuid(NAMESPACE, 9);

const ACTIVE_SESSION_ID = "batch2-active-session-valid";
const REVOKED_SESSION_ID = "batch2-revoked-session-stale";

function makeStaffHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
	return {
		"x-dente-clinic-token": token,
		"x-dente-staff-token": token,
		...extra,
	};
}

function parseJsonBody(body: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(body);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object response, got: ${body}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

describe("Wave B2 Phase 2 Batch 2 + D-14 — routeFactories, PG18 FORCE RLS, RBAC & Session Revocation", () => {
	let app: FastifyInstance;
	let orgAAdminToken = "";
	let orgBAdminToken = "";
	let assistantToken = "";
	let doctorToken = "";
	let activeSessionToken = "";
	let revokedSessionToken = "";
	let createdContractId = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: `Клиника Batch2 A ${Date.now()}`,
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: ADMIN_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Владелец Клиники А",
						role: "admin",
						currentSessionId: ACTIVE_SESSION_ID,
					},
					{
						id: ASSISTANT_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Ассистент Клиники А",
						role: "assistant",
						currentSessionId: ACTIVE_SESSION_ID,
					},
					{
						id: DOCTOR_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Врач Клиники А",
						role: "doctor",
						currentSessionId: ACTIVE_SESSION_ID,
					},
					{
						id: SESSION_STAFF_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Админ Отзыва Сессии",
						role: "admin",
						currentSessionId: ACTIVE_SESSION_ID,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент Изоляции А",
					phone: "+79990001122",
				})
				.onConflictDoNothing();

			await tx
				.insert(attachments)
				.values({
					id: ATTACHMENT_A_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					fileName: "panoramic.png",
					mimeType: "image/png",
					storagePath: "uploads/test-panoramic.png",
					sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: `Клиника Batch2 B ${Date.now()}`,
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: ADMIN_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Админ Клиники Б",
					role: "admin",
					currentSessionId: ACTIVE_SESSION_ID,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		orgAAdminToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: ADMIN_A_ID,
				role: "admin",
				sessionId: ACTIVE_SESSION_ID,
			},
			secret,
		);
		orgBAdminToken = signToken(
			{
				organizationId: ORG_B_ID,
				userId: ADMIN_B_ID,
				role: "admin",
				sessionId: ACTIVE_SESSION_ID,
			},
			secret,
		);
		assistantToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: ASSISTANT_A_ID,
				role: "assistant",
				sessionId: ACTIVE_SESSION_ID,
			},
			secret,
		);
		doctorToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: DOCTOR_A_ID,
				role: "doctor",
				sessionId: ACTIVE_SESSION_ID,
			},
			secret,
		);
		activeSessionToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: SESSION_STAFF_A_ID,
				role: "admin",
				sessionId: ACTIVE_SESSION_ID,
			},
			secret,
		);
		revokedSessionToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: SESSION_STAFF_A_ID,
				role: "admin",
				sessionId: REVOKED_SESSION_ID,
			},
			secret,
		);

		app = await createIdempotentTenantTestApp();
		await registerMigrationRoutes(app);
		registerMigrationValidationRoutes(app);
		await registerDicomwebRoutes(app);
		await app.register(registerEgiszRoutes);
		await registerFilesRoutes(app);
		await app.register(registerInsuranceRoutes);
		await registerProdoctorovRouteEndpoints(app);
		await registerOmnichannelBotRoutes(app);
		await registerOutboxAndCampaignRoutes(app);
		await app.ready();
	});

	after(async () => {
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. Unauthenticated requests are rejected with 401 across all 6 Batch 2 domains", async () => {
		const checks: Array<{ method: "GET" | "POST"; url: string; payload?: Record<string, unknown> }> = [
			{
				method: "POST",
				url: "/api/migration/rollback",
				payload: { runId: ORG_A_ID, confirm: true },
			},
			{
				method: "POST",
				url: "/api/migration/discover",
				payload: { path: "C:\\Windows" },
			},
			{ method: "GET", url: "/api/dicomweb/studies" },
			{ method: "GET", url: "/api/egisz/n3health/status" },
			{ method: "GET", url: `/api/patients/${PATIENT_A_ID}/attachments` },
			{ method: "GET", url: "/api/insurance/registry" },
			{ method: "GET", url: "/api/integrations/medflex/settings" },
			{ method: "GET", url: "/api/bots/configs" },
			{ method: "GET", url: "/api/communications/outbox" },
		];

		for (const item of checks) {
			const headers = item.method === "POST" ? { "idempotency-key": randomUUID() } : undefined;
			const res = await app.inject({
				method: item.method,
				url: item.url,
				...(headers ? { headers } : {}),
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`Expected 401 for unauthenticated ${item.method} ${item.url}, got ${res.statusCode}: ${res.body}`,
			);
		}
	});

	test("2. Granular RBAC blocks unauthorized staff roles (403) and permits authorized roles", async () => {
		const assistantDenied: Array<{
			method: "GET" | "POST";
			url: string;
			payload?: Record<string, unknown>;
		}> = [
			{
				method: "POST",
				url: "/api/migration/rollback",
				payload: { runId: ORG_A_ID, confirm: true },
			},
			{
				method: "POST",
				url: "/api/migration/discover",
				payload: { path: "C:\\Windows" },
			},
			{
				method: "POST",
				url: "/api/egisz/n3health/config",
				payload: { isVipnetChannelActive: false },
			},
			{ method: "GET", url: "/api/insurance/registry" },
			{
				method: "POST",
				url: "/api/insurance/contracts",
				payload: { companyName: "ДМС-Тест" },
			},
			{ method: "GET", url: "/api/integrations/medflex/settings" },
			{
				method: "POST",
				url: "/api/bots/configs",
				payload: { channel: "telegram", enabled: false },
			},
			{
				method: "POST",
				url: "/api/communications/outbox",
				payload: { channel: "sms", recipientAddress: "+79990001122", body: "Тест" },
			},
		];

		for (const item of assistantDenied) {
			const res = await app.inject({
				method: item.method,
				url: item.url,
				headers: makeStaffHeaders(
					assistantToken,
					item.method === "POST" ? { "idempotency-key": randomUUID() } : undefined,
				),
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				403,
				`Expected 403 for assistant ${item.method} ${item.url}, got ${res.statusCode}: ${res.body}`,
			);
			const json = parseJsonBody(res.body);
			assert.equal(json.error, "PermissionDenied");
		}

		// Doctor lacks settings.write and communications.write, so both return 403
		const doctorRunRes = await app.inject({
			method: "POST",
			url: "/api/migration/rollback",
			headers: makeStaffHeaders(doctorToken, { "idempotency-key": randomUUID() }),
			payload: { runId: ORG_A_ID, confirm: true },
		});
		assert.equal(doctorRunRes.statusCode, 403);

		const doctorOutboxRes = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: makeStaffHeaders(doctorToken, { "idempotency-key": randomUUID() }),
			payload: { channel: "sms", recipientAddress: "+79990001122", body: "Тест" },
		});
		assert.equal(doctorOutboxRes.statusCode, 403);

		// Doctor in non-solo clinic DOES have egisz.submit -> reaches PG18 runReadTx on GET /api/egisz/n3health/status (200),
		// while MEDLEGAL_PERMISSIONS.egiszSlaRead excludes non-solo doctor on outbox receipt (403, Mandate 8n); admin receives 404.
		const doctorEgiszStatusRes = await app.inject({
			method: "GET",
			url: "/api/egisz/n3health/status",
			headers: makeStaffHeaders(doctorToken),
		});
		assert.equal(
			doctorEgiszStatusRes.statusCode,
			200,
			`Expected 200 for doctor with egisz.submit on n3health/status, got ${doctorEgiszStatusRes.statusCode}: ${doctorEgiszStatusRes.body}`,
		);
		const doctorEgiszRes = await app.inject({
			method: "GET",
			url: "/api/egisz/outbox/00000000-0000-4000-8000-000000000999/receipt",
			headers: makeStaffHeaders(doctorToken),
		});
		assert.equal(
			doctorEgiszRes.statusCode,
			403,
			`Expected 403 for non-solo doctor on outbox receipt (egiszSlaRead), got ${doctorEgiszRes.statusCode}: ${doctorEgiszRes.body}`,
		);
		const adminEgiszRes = await app.inject({
			method: "GET",
			url: "/api/egisz/outbox/00000000-0000-4000-8000-000000000999/receipt",
			headers: makeStaffHeaders(orgAAdminToken),
		});
		assert.equal(
			adminEgiszRes.statusCode,
			404,
			`Expected 404 for admin with egiszSlaRead on missing outbox receipt, got ${adminEgiszRes.statusCode}: ${adminEgiszRes.body}`,
		);
	});

	test("3. verifyActiveStaffSession rejects revoked staff sessions with 401 and accepts active session", async () => {
		const revokedEndpoints = [
			"/api/insurance/registry",
			"/api/communications/outbox",
			"/api/egisz/n3health/status",
		];

		for (const url of revokedEndpoints) {
			const denied = await app.inject({
				method: "GET",
				url,
				headers: makeStaffHeaders(revokedSessionToken),
			});
			assert.equal(
				denied.statusCode,
				401,
				`Expected revoked session 401 on GET ${url}, got ${denied.statusCode}: ${denied.body}`,
			);
		}

		const allowedRegistry = await app.inject({
			method: "GET",
			url: "/api/insurance/registry",
			headers: makeStaffHeaders(activeSessionToken),
		});
		assert.equal(allowedRegistry.statusCode, 200);
	});

	test("4. defineTenantMutation + Idempotency-Key + buffered 400 validation avoid reply deadlock", async () => {
		// Invalid insurance contract body must return 400 cleanly (never hang waiting on reply thenable)
		const invalidContractRes = await app.inject({
			method: "POST",
			url: "/api/insurance/contracts",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": randomUUID() }),
			payload: { companyName: "   " },
		});
		assert.equal(invalidContractRes.statusCode, 400);
		assert.equal(parseJsonBody(invalidContractRes.body).error, "CompanyNameRequired");

		// Invalid N3 config body must return 400 cleanly
		const invalidN3Res = await app.inject({
			method: "POST",
			url: "/api/egisz/n3health/config",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": randomUUID() }),
			payload: { timeoutMs: "not-a-number" },
		});
		assert.equal(invalidN3Res.statusCode, 400);
		assert.equal(parseJsonBody(invalidN3Res.body).error, "ValidationError");

		// Invalid outbox body must return 400 cleanly
		const invalidOutboxRes = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": randomUUID() }),
			payload: { channel: "sms" },
		});
		assert.equal(invalidOutboxRes.statusCode, 400);
		assert.equal(parseJsonBody(invalidOutboxRes.body).error, "CommunicationValidationError");

		// Valid insurance contract mutation + Idempotency-Key replay
		const idemKey = randomUUID();
		const createPayload = {
			companyName: "СОГАЗ-Дент-Batch2",
			policyNumberMask: "SOG-####",
			coverageTherapyPct: 80,
			annualLimitKopecks: 500_000,
		};

		const firstRes = await app.inject({
			method: "POST",
			url: "/api/insurance/contracts",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": idemKey }),
			payload: createPayload,
		});
		assert.equal(firstRes.statusCode, 201, `Create failed: ${firstRes.body}`);
		const firstBody = parseJsonBody(firstRes.body);
		assert.equal(typeof firstBody.id, "string");
		createdContractId = String(firstBody.id);

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/insurance/contracts",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": idemKey }),
			payload: createPayload,
		});
		assert.equal(replayRes.statusCode, 201, `Idempotent replay failed: ${replayRes.body}`);
		const replayBody = parseJsonBody(replayRes.body);
		assert.equal(replayBody.id, createdContractId);

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			const rows = await tx
				.select({ id: insuranceContracts.id })
				.from(insuranceContracts)
				.where(eq(insuranceContracts.organizationId, ORG_A_ID));
			assert.equal(rows.length, 1);
			assert.equal(rows[0]?.id, createdContractId);
		});
	});

	test("5. Cross-tenant PG18 FORCE RLS prevents Org B from reading or mutating Org A records", async () => {
		// 152-ФЗ / ФЗ-38 ст. 18 (PR #822): unconsented intent="general" MUST fail with 422 MarketingConsentRequired
		const marketingDeniedRes = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": randomUUID() }),
			payload: {
				patientId: PATIENT_A_ID,
				channel: "sms",
				intent: "general",
				recipientAddress: "+79990001122",
				body: "Информационная рассылка для Org A",
			},
		});
		assert.equal(
			marketingDeniedRes.statusCode,
			422,
			`Expected 422 MarketingConsentRequired for unconsented general intent, got ${marketingDeniedRes.statusCode}: ${marketingDeniedRes.body}`,
		);
		assert.equal(parseJsonBody(marketingDeniedRes.body).error, "MarketingConsentRequired");

		// Genuine service appointment reminder passes without marketing consent
		const enqueueRes = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": randomUUID() }),
			payload: {
				patientId: PATIENT_A_ID,
				channel: "sms",
				intent: "appointment_confirmation",
				scope: "service",
				recipientAddress: "+79990001122",
				body: "Напоминание о приёме для Org A",
			},
		});
		assert.equal(enqueueRes.statusCode, 201, `Outbox enqueue failed: ${enqueueRes.body}`);

		// Org A sees its own patient attachment and outbox item
		const orgAAttachRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A_ID}/attachments`,
			headers: makeStaffHeaders(orgAAdminToken),
		});
		assert.equal(orgAAttachRes.statusCode, 200);
		const orgAAttachBody = parseJsonBody(orgAAttachRes.body);
		assert.ok(Array.isArray(orgAAttachBody.files));
		assert.equal(orgAAttachBody.files.length, 1);

		const orgAOutboxRes = await app.inject({
			method: "GET",
			url: "/api/communications/outbox",
			headers: makeStaffHeaders(orgAAdminToken),
		});
		assert.equal(orgAOutboxRes.statusCode, 200);
		const orgAOutboxBody = parseJsonBody(orgAOutboxRes.body);
		assert.ok(Array.isArray(orgAOutboxBody.items));
		assert.ok(orgAOutboxBody.items.length >= 1);

		// Org B cannot see Org A's attachment, insurance contract, or outbox entries
		const orgBAttachRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A_ID}/attachments`,
			headers: makeStaffHeaders(orgBAdminToken),
		});
		assert.equal(orgBAttachRes.statusCode, 404);

		if (createdContractId) {
			const orgBContractPutRes = await app.inject({
				method: "PUT",
				url: `/api/insurance/contracts/${createdContractId}`,
				headers: makeStaffHeaders(orgBAdminToken, { "idempotency-key": randomUUID() }),
				payload: { companyName: "Чужая подмена" },
			});
			assert.equal(orgBContractPutRes.statusCode, 404);
		}

		const orgBOutboxRes = await app.inject({
			method: "GET",
			url: "/api/communications/outbox",
			headers: makeStaffHeaders(orgBAdminToken),
		});
		assert.equal(orgBOutboxRes.statusCode, 200);
		const orgBOutboxBody = parseJsonBody(orgBOutboxRes.body);
		assert.ok(Array.isArray(orgBOutboxBody.items));
		assert.equal(orgBOutboxBody.items.length, 0);
	});

	test("6. D-14 migration defineStreamRoute + defineWebhookRoute + bots config operate cleanly", async () => {
		const runsRes = await app.inject({
			method: "GET",
			url: "/api/migration/runs",
			headers: makeStaffHeaders(orgAAdminToken),
		});
		assert.equal(runsRes.statusCode, 200, `Migration runs failed: ${runsRes.body}`);

		// Blocked system root check runs cleanly after RBAC inside defineStreamRoute
		const discoverBlockedRes = await app.inject({
			method: "POST",
			url: "/api/migration/discover",
			headers: makeStaffHeaders(orgAAdminToken, { "idempotency-key": randomUUID() }),
			payload: { path: "C:\\Windows" },
		});
		assert.equal(discoverBlockedRes.statusCode, 400);

		// ProDoctorov webhook route resolves unknown clinicExternalId cleanly via dbRaw
		const webhookMissingRes = await app.inject({
			method: "GET",
			url: "/api/integrations/prodoctorov/slots?clinicExternalId=missing-batch2-clinic",
		});
		assert.equal(webhookMissingRes.statusCode, 404);
		assert.equal(parseJsonBody(webhookMissingRes.body).error, "ClinicIntegrationNotFound");

		// Omnichannel bots config route works with valid communications.read token
		const botsConfigsRes = await app.inject({
			method: "GET",
			url: "/api/bots/configs",
			headers: makeStaffHeaders(orgAAdminToken),
		});
		assert.equal(botsConfigsRes.statusCode, 200);
	});
});
