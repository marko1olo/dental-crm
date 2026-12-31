/**
 * agentSessionRoutes.test.ts — Unit & Integration Test Suite for Copilot Sessions & Dialogue History
 *
 * Verifies:
 * 1. Authentication & Organization Tenant Isolation
 * 2. Session Lifecycle (Create -> List -> Get -> Patch -> Delete)
 * 3. Message Persistence within Session (Add message -> List messages)
 * 4. Fast execution <= 5s
 */

import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { addMessageToDb } from "../../ai/session/copilotMessageDb.js";
import { withSuperuserBypass, withTenantWriteCtx } from "../../db/rls.js";
import { organizations, users } from "../../db/schema.js";
import { registerAgentRoutes } from "../../routes/agentRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

describe("Agent Session & Dialogue History Routes", () => {
	let server: FastifyInstance;
	const orgIdA = "11111111-1111-4111-8111-111111111111";
	const orgIdB = "22222222-2222-4222-8222-222222222222";
	const unknownOrgId = "33333333-3333-4333-8333-333333333333";
	const userIdA = "11111111-1111-4111-8111-111111111112";
	const userIdB = "22222222-2222-4222-8222-222222222223";
	let tokenA: string;
	let tokenB: string;
	let staffTokenA: string;
	let staffTokenB: string;
	let unknownToken: string;
	let unknownStaffToken: string;

	function authHeadersA(): Record<string, string> {
		return { [CLINIC_TOKEN_HEADER]: tokenA, [STAFF_TOKEN_HEADER]: staffTokenA };
	}

	function authHeadersB(): Record<string, string> {
		return { [CLINIC_TOKEN_HEADER]: tokenB, [STAFF_TOKEN_HEADER]: staffTokenB };
	}

	before(async () => {
		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values([
					{ id: orgIdA, name: "Agent Session Test Clinic A" },
					{ id: orgIdB, name: "Agent Session Test Clinic B" },
				])
				.onConflictDoNothing({ target: organizations.id });
			await tx
				.insert(users)
				.values([
					{
						id: userIdA,
						organizationId: orgIdA,
						fullName: "Врач Агент Сессия A",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: userIdB,
						organizationId: orgIdB,
						fullName: "Врач Агент Сессия B",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing({ target: users.id });
		});

		server = Fastify({ logger: false });
		await server.register(registerAgentRoutes);
		await server.ready();

		tokenA = signToken({ organizationId: orgIdA, role: "clinic" }, authTokenSecret(), 3600);
		tokenB = signToken({ organizationId: orgIdB, role: "clinic" }, authTokenSecret(), 3600);
		unknownToken = signToken({ organizationId: unknownOrgId, role: "clinic" }, authTokenSecret(), 3600);
		unknownStaffToken = signToken(
			{
				organizationId: unknownOrgId,
				userId: "33333333-3333-4333-8333-333333333334",
				role: "doctor",
				type: "staff",
			},
			authTokenSecret(),
			3600,
		);
		staffTokenA = (
			await issueStaffSession({
				organizationId: orgIdA,
				user: {
					id: userIdA,
					fullName: "Врач Агент Сессия A",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		staffTokenB = (
			await issueStaffSession({
				organizationId: orgIdB,
				user: {
					id: userIdB,
					fullName: "Врач Агент Сессия B",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(userIdA, orgIdA);
		invalidateStaffSessionCache(userIdB, orgIdB);
		await server.close();
		await purgeFixtureOrganizations([orgIdA, orgIdB]);
	});

	it("1. Rejects unauthenticated requests to /api/agent/sessions with 401", async () => {
		const res = await server.inject({
			method: "GET",
			url: "/api/agent/sessions",
		});
		assert.equal(res.statusCode, 401);
	});

	it("2. Creates a new session for Organization A via POST /api/agent/sessions", async () => {
		const res = await server.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: authHeadersA(),
			payload: {
				title: "Осмотр зуба 36 и дифдиагноз пульпита",
				activeView: "Одонтограмма",
			},
		});

		assert.equal(res.statusCode, 201);
		const body = res.json();
		assert.ok(body.id, "Session ID should be generated");
		assert.equal(body.organizationId, orgIdA);
		assert.equal(body.summary, "Осмотр зуба 36 и дифдиагноз пульпита");
		assert.equal(body.activeView, "Одонтограмма");
	});

	it("3. Lists sessions for Organization A and isolates from Organization B", async () => {
		// Org A listing
		const resA = await server.inject({
			method: "GET",
			url: "/api/agent/sessions",
			headers: authHeadersA(),
		});
		assert.equal(resA.statusCode, 200);
		const dataA = resA.json();
		assert.ok(Array.isArray(dataA.sessions));
		assert.ok(dataA.sessions.length >= 1);
		assert.ok(dataA.sessions.every((s: { organizationId: string }) => s.organizationId === orgIdA));

		// Org B listing should not see Org A sessions
		const resB = await server.inject({
			method: "GET",
			url: "/api/agent/sessions",
			headers: authHeadersB(),
		});
		assert.equal(resB.statusCode, 200);
		const dataB = resB.json();
		assert.ok(dataB.sessions.every((s: { organizationId: string }) => s.organizationId === orgIdB));
	});

	it("4. Retrieves messages persisted via chat pipeline and rejects removed POST /messages route", async () => {
		// Create session
		const createRes = await server.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: authHeadersA(),
			payload: { title: "Диалог по санации полости рта" },
		});
		const session = createRes.json();
		const sessionId = session.id;

		// Removed orphan POST /api/agent/sessions/:id/messages route returns 404
		const removedPostRes = await server.inject({
			method: "POST",
			url: `/api/agent/sessions/${sessionId}/messages`,
			headers: authHeadersA(),
			payload: {
				role: "user",
				content: "Должно отклониться",
			},
		});
		assert.equal(removedPostRes.statusCode, 404);

		// Persist messages via canonical DB layer (used by POST /api/agent/chat)
		const msg1 = await withTenantWriteCtx(orgIdA, (tx) =>
			addMessageToDb(
				{
					sessionId,
					organizationId: orgIdA,
					userId: null,
					role: "user",
					content: "Пациент жалуется на ноющие боли в зубе 46",
				},
				tx,
			),
		);
		assert.equal(msg1.sessionId, sessionId);
		assert.equal(msg1.content, "Пациент жалуется на ноющие боли в зубе 46");

		await withTenantWriteCtx(orgIdA, (tx) =>
			addMessageToDb(
				{
					sessionId,
					organizationId: orgIdA,
					userId: null,
					role: "assistant",
					content: "Рекомендуется термодиагностика и прицельный снимок зуба 46.",
				},
				tx,
			),
		);

		// Get all messages
		const getMsgsRes = await server.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}/messages`,
			headers: authHeadersA(),
		});
		assert.equal(getMsgsRes.statusCode, 200);
		const msgsBody = getMsgsRes.json();
		assert.equal(msgsBody.total, 2);
		assert.equal(msgsBody.messages[0].role, "user");
		assert.equal(msgsBody.messages[1].role, "assistant");
	});

	it("5. Updates session metadata via PATCH and deletes via DELETE", async () => {
		const createRes = await server.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: authHeadersA(),
			payload: { title: "Сессия для обновления" },
		});
		const sessionId = createRes.json().id;

		// Patch session
		const patchRes = await server.inject({
			method: "PATCH",
			url: `/api/agent/sessions/${sessionId}`,
			headers: authHeadersA(),
			payload: {
				summary: "Обновленный клинический план",
				activeView: "Расписание",
			},
		});
		assert.equal(patchRes.statusCode, 200);
		const patched = patchRes.json();
		assert.equal(patched.summary, "Обновленный клинический план");
		assert.equal(patched.activeView, "Расписание");

		// Empty existing session still returns 200 []
		const emptyCreateRes = await server.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: authHeadersA(),
			payload: { title: "Пустая сессия" },
		});
		assert.equal(emptyCreateRes.statusCode, 201);
		const emptySessionId = emptyCreateRes.json().id;
		const emptyMsgsRes = await server.inject({
			method: "GET",
			url: `/api/agent/sessions/${emptySessionId}/messages`,
			headers: authHeadersA(),
		});
		assert.equal(emptyMsgsRes.statusCode, 200);
		assert.equal(emptyMsgsRes.json().total, 0);
		assert.deepEqual(emptyMsgsRes.json().messages, []);

		// Missing session UUID returns 404 NotFound (consistent with GET /sessions/:id and /events)
		const missingMsgsRes = await server.inject({
			method: "GET",
			url: "/api/agent/sessions/99999999-9999-4999-8999-999999999999/messages",
			headers: authHeadersA(),
		});
		assert.equal(missingMsgsRes.statusCode, 404);
		assert.equal(missingMsgsRes.json().error, "NotFound");

		// Delete session
		const delRes = await server.inject({
			method: "DELETE",
			url: `/api/agent/sessions/${sessionId}`,
			headers: authHeadersA(),
		});
		assert.equal(delRes.statusCode, 200);
		assert.equal(delRes.json().success, true);

		// Soft-deleted session returns 404 NotFound on GET /messages
		const deletedMsgsRes = await server.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}/messages`,
			headers: authHeadersA(),
		});
		assert.equal(deletedMsgsRes.statusCode, 404);
		assert.equal(deletedMsgsRes.json().error, "NotFound");
	});

	it("6. Enforces .strict() validation and isolates memory fallback messages across tenants (BOLA) + searches ?q=", async () => {
		const unknownCreateRes = await server.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: authHeadersA(),
			payload: { title: "Valid", unexpectedKey: "rejected" },
		});
		assert.equal(unknownCreateRes.statusCode, 400);

		const unknownQueryRes = await server.inject({
			method: "GET",
			url: "/api/agent/sessions?bogusParam=1",
			headers: authHeadersA(),
		});
		assert.equal(unknownQueryRes.statusCode, 400);

		const createRes = await server.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: authHeadersA(),
			payload: { title: "Изолированная сессия клиники А" },
		});
		assert.equal(createRes.statusCode, 201);
		const sessionAId = createRes.json().id;

		await withTenantWriteCtx(orgIdA, (tx) =>
			addMessageToDb(
				{
					sessionId: sessionAId,
					organizationId: orgIdA,
					userId: null,
					role: "user",
					content: "УникальныйТокенПоиска9842 жалоба на зуб 36",
				},
				tx,
			),
		);

		const searchRes = await server.inject({
			method: "GET",
			url: "/api/agent/sessions?q=%D0%A3%D0%BD%D0%B8%D0%BA%D0%B0%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9%D0%A2%D0%BE%D0%BA%D0%B5%D0%BD%D0%9F%D0%BE%D0%B8%D1%81%D0%BA%D0%B09842",
			headers: authHeadersA(),
		});
		assert.equal(searchRes.statusCode, 200);
		assert.ok(
			searchRes.json().sessions.some((s: { id: string }) => s.id === sessionAId),
			"Search ?q= must match message content",
		);

		// Tenant B must receive 404 NotFound (consistent with GET /sessions/:id and /events)
		const crossMsgsRes = await server.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionAId}/messages`,
			headers: authHeadersB(),
		});
		assert.equal(
			crossMsgsRes.statusCode,
			404,
			`Tenant B must receive 404 for Tenant A messages, got ${crossMsgsRes.statusCode}: ${crossMsgsRes.body}`,
		);
		assert.equal(crossMsgsRes.json().error, "NotFound");

		const crossDelRes = await server.inject({
			method: "DELETE",
			url: `/api/agent/sessions/${sessionAId}`,
			headers: authHeadersB(),
		});
		assert.equal(crossDelRes.statusCode, 200);
		assert.equal(crossDelRes.json().deleted, false);
	});

	it("7. Fails closed (no fake 201 ok:true RAM fallback) when PG18 persistence fails", async () => {
		const failedCreateRes = await server.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: { [CLINIC_TOKEN_HEADER]: unknownToken, [STAFF_TOKEN_HEADER]: unknownStaffToken },
			payload: { title: "Несуществующая клиника" },
		});
		assert.ok(
			failedCreateRes.statusCode === 401 || failedCreateRes.statusCode >= 500,
			`Expected fail-closed 401/500 on unknown org/unverified session instead of fake 201 fallback, got ${failedCreateRes.statusCode}: ${failedCreateRes.body}`,
		);
	});
});
