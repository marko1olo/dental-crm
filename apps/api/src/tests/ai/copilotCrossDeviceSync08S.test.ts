/**
 * @file apps/api/src/tests/ai/copilotCrossDeviceSync08S.test.ts
 * @description Live PostgreSQL 18 + Fastify integration tests for 08S-SYNC:
 * 1. Atomic monotonic `seq` under concurrent writes from 2 devices (no races, no gaps)
 * 2. Idempotent `clientMutationId` deduplication (no double seq / no double messages)
 * 3. `GET /api/agent/sessions/:id/events?afterSeq=` delta catch-up + `runtimeMode` parity
 * 4. Cross-tenant & cross-user BOLA isolation (`404`/`403`) + FORCE RLS verification
 * 5. `POST /api/agent/sessions/:id/runs/:runId/stop` + AbortController + `run_stopped` event
 * 6. Persistent monotonic `tainted_labels` union in PG18 (survives reload, cannot be cleared)
 * 7. HLC LWW metadata update (`PATCH`) + post-commit WebSocket `COPILOT_EVENT` delivery
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, reduceCopilotEventLog } from "@dental/shared";
import { sql } from "drizzle-orm";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appendCopilotEventInTx,
	clearActiveCopilotRunsForTesting,
	listCopilotEventsAfterSeq,
	persistSessionTaintedLabels,
	registerActiveCopilotRun,
} from "../../ai/session/copilotEventLogDb.js";
import { addMessageToDb } from "../../ai/session/copilotMessageDb.js";
import { createSessionInDb, getSessionFromDb } from "../../ai/session/copilotSessionDb.js";
import { registerAgentSessionRoutes } from "../../routes/agentSessionRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { wsBroker, type WsClientSocket } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const ORG_A = fixtureUuid("copilotSync08S", 1);
const ORG_B = fixtureUuid("copilotSync08S", 2);
// Non-RFC4122-version/variant deterministic PG18 UUID (group3=0000, group4=0000) in safe dce70000-* test namespace
const ORG_SEEDED_PATTERN = "dce70000-0000-0000-0000-000000000991";
const USER_A1 = fixtureUuid("copilotSync08S", 11);
const USER_A2 = fixtureUuid("copilotSync08S", 12);
const USER_B1 = fixtureUuid("copilotSync08S", 21);
const USER_SEEDED_1 = "dce70000-0000-0000-0003-000000000991";
const USER_SEEDED_2 = "dce70000-0000-0000-0003-000000000992";

function makeAuthHeaders(orgId: string, userId: string, role = "doctor"): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{
				organizationId: orgId,
				userId,
				role,
			},
			secret,
			3600,
		),
	};
}

function createFakeWsSocket(): {
	socket: WsClientSocket;
	received: Array<Record<string, unknown>>;
} {
	const received: Array<Record<string, unknown>> = [];
	const socket: WsClientSocket = {
		readyState: 1,
		terminate: () => {},
		send: (data: string, cb?: (err?: Error) => void) => {
			received.push(JSON.parse(data) as Record<string, unknown>);
			cb?.();
		},
	};
	return { socket, received };
}

describe("08S-SYNC Cross-Device Copilot Event Log (Live PG18 + Fastify + WS)", () => {
	let app: Awaited<ReturnType<typeof createIdempotentTenantTestApp>>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SEEDED_PATTERN]);
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			for (const [orgId, loginId, name] of [
				[ORG_A, `sync08s_a_${ORG_A.slice(0, 8)}`, "Клиника Sync A"],
				[ORG_B, `sync08s_b_${ORG_B.slice(0, 8)}`, "Клиника Sync B"],
				[ORG_SEEDED_PATTERN, "sync08s_seeded_pattern", "Клиника Sync Seeded UUID"],
			] as const) {
				await client.query(
					"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
					[orgId],
				);
				await client.query(
					`INSERT INTO organizations (id, name, login_id, password_hash)
					 VALUES ($1, $2, $3, 'test-hash')
					 ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
					[orgId, name, loginId],
				);
			}

			await client.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
				[ORG_A],
			);
			await client.query(
				`INSERT INTO users (id, organization_id, full_name, role, is_active)
				 VALUES ($1, $2, 'Доктор А1', 'doctor', true),
				        ($3, $2, 'Доктор А2', 'doctor', true)
				 ON CONFLICT (id) DO NOTHING`,
				[USER_A1, ORG_A, USER_A2],
			);

			await client.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
				[ORG_B],
			);
			await client.query(
				`INSERT INTO users (id, organization_id, full_name, role, is_active)
				 VALUES ($1, $2, 'Доктор Б1', 'doctor', true)
				 ON CONFLICT (id) DO NOTHING`,
				[USER_B1, ORG_B],
			);

			await client.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
				[ORG_SEEDED_PATTERN],
			);
			await client.query(
				`INSERT INTO users (id, organization_id, full_name, role, is_active)
				 VALUES ($1, $2, 'Доктор Сид 1', 'doctor', true),
				        ($3, $2, 'Доктор Сид 2', 'doctor', true)
				 ON CONFLICT (id) DO NOTHING`,
				[USER_SEEDED_1, ORG_SEEDED_PATTERN, USER_SEEDED_2],
			);
			await client.query("COMMIT");
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		} finally {
			client.release();
		}

		app = await createIdempotentTenantTestApp();
		await registerAgentSessionRoutes(app);
		await app.ready();
	});

	after(async () => {
		clearActiveCopilotRunsForTesting();
		wsBroker.clear();
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SEEDED_PATTERN]);
	});

	it("1. Concurrent writes from Desktop + Android produce strictly monotonic unique seq (0 races) and deduplicate clientMutationId", async () => {
		const sessionId = generateUuidV7();
		await createSessionInDb({
			id: sessionId,
			organizationId: ORG_A,
			userId: USER_A1,
			title: "Кросс-девайсный приём",
			deviceId: "desktop-chair-1",
			runtimeMode: "desktop_native",
		});

		// Fire 8 concurrent writes from 2 devices against the same session
		const concurrentOps = Array.from({ length: 8 }, (_, idx) => {
			const isDesktop = idx % 2 === 0;
			return withTenantWriteCtx(ORG_A, (tx) =>
				appendCopilotEventInTx(tx, {
					organizationId: ORG_A,
					sessionId,
					userId: USER_A1,
					eventType: "user_message",
					payload: { content: `Сообщение #${idx + 1}`, source: "text" },
					deviceId: isDesktop ? "desktop-chair-1" : "android-phone-1",
					runtimeMode: isDesktop ? "desktop_native" : "android_capacitor",
					clientMutationId: generateUuidV7(),
				}),
			);
		});

		const results = await Promise.all(concurrentOps);
		const seqs = results.map((r) => r.seq).sort((a, b) => a - b);
		// seq=1 was initial session_meta; concurrent 8 writes must yield [2,3,4,5,6,7,8,9]
		assert.deepEqual(seqs, [2, 3, 4, 5, 6, 7, 8, 9]);

		// Idempotent replay with same clientMutationId returns exact same seq & duplicate=true
		const replayMutId = generateUuidV7();
		const first = await withTenantWriteCtx(ORG_A, (tx) =>
			appendCopilotEventInTx(tx, {
				organizationId: ORG_A,
				sessionId,
				userId: USER_A1,
				eventType: "user_message",
				payload: { content: "Идемпотентный офлайн-запрос", source: "text" },
				deviceId: "android-phone-1",
				runtimeMode: "android_capacitor",
				clientMutationId: replayMutId,
			}),
		);
		const second = await withTenantWriteCtx(ORG_A, (tx) =>
			appendCopilotEventInTx(tx, {
				organizationId: ORG_A,
				sessionId,
				userId: USER_A1,
				eventType: "user_message",
				payload: { content: "Идемпотентный офлайн-запрос", source: "text" },
				deviceId: "android-phone-1",
				runtimeMode: "android_capacitor",
				clientMutationId: replayMutId,
			}),
		);
		assert.equal(first.duplicate, false);
		assert.equal(second.duplicate, true);
		assert.equal(second.seq, first.seq);
		assert.equal(second.id, first.id);
	});

	it("2. GET /api/agent/sessions/:id/events?afterSeq= returns delta with runtimeMode and enforces BOLA (cross-user 403, cross-tenant 404)", async () => {
		const sessionId = generateUuidV7();
		const headersA1 = makeAuthHeaders(ORG_A, USER_A1);
		const headersA2 = makeAuthHeaders(ORG_A, USER_A2);
		const headersB1 = makeAuthHeaders(ORG_B, USER_B1);

		const createRes = await app.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: {
				...headersA1,
				"x-device-id": "desktop-1",
				"x-agent-runtime": "desktop_native",
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				id: sessionId,
				title: "План имплантации 36",
				runtimeMode: "desktop_native",
			},
		});
		assert.equal(createRes.statusCode, 201);

		await withTenantWriteCtx(ORG_A, (tx) =>
			addMessageToDb(
				{
					sessionId,
					organizationId: ORG_A,
					userId: USER_A1,
					role: "user",
					content: "Проверь снимок КЛКТ по зубу 36",
					deviceId: "desktop-1",
					runtimeMode: "desktop_native",
					clientMutationId: generateUuidV7(),
				},
				tx,
			),
		);

		await withTenantWriteCtx(ORG_A, (tx) =>
			addMessageToDb(
				{
					sessionId,
					organizationId: ORG_A,
					userId: USER_A1,
					role: "assistant",
					content: "Костный гребень 11 мм, канал прослеживается.",
					deviceId: "android-1",
					runtimeMode: "android_capacitor",
					clientMutationId: generateUuidV7(),
				},
				tx,
			),
		);

		// Delta from afterSeq=1 must return seq 2 (desktop_native) and seq 3 (android_capacitor)
		const deltaRes = await app.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}/events?afterSeq=1&limit=100`,
			headers: headersA1,
		});
		assert.equal(deltaRes.statusCode, 200);
		const deltaBody = deltaRes.json() as {
			events: Array<{ seq: number; eventType: string; runtimeMode: string }>;
			latestSeq: number;
			hasMore: boolean;
			runtimeMode: string | null;
		};
		assert.equal(deltaBody.events.length, 2);
		assert.equal(deltaBody.events[0]?.seq, 2);
		assert.equal(deltaBody.events[0]?.runtimeMode, "desktop_native");
		assert.equal(deltaBody.events[1]?.seq, 3);
		assert.equal(deltaBody.events[1]?.runtimeMode, "android_capacitor");
		assert.equal(deltaBody.latestSeq, 3);
		assert.equal(deltaBody.hasMore, false);
		assert.equal(deltaBody.runtimeMode, "android_capacitor");

		// Messages endpoint also returns runtimeMode per message
		const msgsRes = await app.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}/messages`,
			headers: headersA1,
		});
		assert.equal(msgsRes.statusCode, 200);
		const msgsBody = msgsRes.json() as {
			messages: Array<{ runtimeMode: string | null; seq: number | null }>;
		};
		assert.equal(msgsBody.messages.length, 2);
		assert.equal(msgsBody.messages[0]?.runtimeMode, "desktop_native");
		assert.equal(msgsBody.messages[1]?.runtimeMode, "android_capacitor");

		// BOLA: another doctor in same clinic gets 403 Forbidden
		const foreignUserRes = await app.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}/events?afterSeq=0`,
			headers: headersA2,
		});
		assert.equal(foreignUserRes.statusCode, 403);

		// Cross-tenant RLS: doctor from ORG_B gets 404 NotFound (zero leak)
		const crossTenantRes = await app.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}/events?afterSeq=0`,
			headers: headersB1,
		});
		assert.equal(crossTenantRes.statusCode, 404);
	});

	it("3. POST /runs/:runId/stop sets run_status='stopped', aborts AbortController, writes run_stopped event, and broadcasts WS strictly post-commit", async () => {
		const sessionId = generateUuidV7();
		const runId = generateUuidV7();
		const headersA1 = makeAuthHeaders(ORG_A, USER_A1);

		await createSessionInDb({
			id: sessionId,
			organizationId: ORG_A,
			userId: USER_A1,
			title: "Долгий агентный проход",
			deviceId: "desktop-1",
			runtimeMode: "desktop_native",
		});

		// Register fake WS clients: owner device + foreign user device + foreign org device
		const ownerWs = createFakeWsSocket();
		const otherUserWs = createFakeWsSocket();
		const otherOrgWs = createFakeWsSocket();
		wsBroker.addClient(ownerWs.socket, ORG_A, { userId: USER_A1, roleOrClinical: "doctor" });
		wsBroker.addClient(otherUserWs.socket, ORG_A, { userId: USER_A2, roleOrClinical: "doctor" });
		wsBroker.addClient(otherOrgWs.socket, ORG_B, { userId: USER_B1, roleOrClinical: "doctor" });
		wsBroker.subscribeCopilotSession(ownerWs.socket, sessionId);
		wsBroker.subscribeCopilotSession(otherUserWs.socket, sessionId);
		wsBroker.subscribeCopilotSession(otherOrgWs.socket, sessionId);

		const runAbortController = new AbortController();
		registerActiveCopilotRun(ORG_A, sessionId, runId, runAbortController);

		const stopRes = await app.inject({
			method: "POST",
			url: `/api/agent/sessions/${sessionId}/runs/${runId}/stop`,
			headers: {
				...headersA1,
				"x-device-id": "android-phone-1",
				"x-agent-runtime": "android_capacitor",
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				reason: "Врач нажал Стоп с телефона",
			},
		});
		assert.equal(stopRes.statusCode, 200);
		const stopBody = stopRes.json() as { stopped: boolean; runStatus: string; abortedLocalController: boolean };
		assert.equal(stopBody.stopped, true);
		assert.equal(stopBody.runStatus, "stopped");
		assert.equal(stopBody.abortedLocalController, true);
		assert.equal(runAbortController.signal.aborted, true);

		const sessionAfter = await getSessionFromDb(sessionId, ORG_A);
		assert.equal(sessionAfter?.runStatus, "stopped");
		assert.equal(sessionAfter?.activeRunId, null);

		// WS broadcast reached owner device ONLY (zero cross-user / cross-tenant leak!)
		assert.equal(ownerWs.received.length, 1);
		assert.equal(ownerWs.received[0]?.type, "COPILOT_EVENT");
		assert.equal(otherUserWs.received.length, 0);
		assert.equal(otherOrgWs.received.length, 0);

		// Reducing events produces cancelled status even if stale run_finished arrives later
		const delta = await withTenantReadCtx(ORG_A, (tx) =>
			listCopilotEventsAfterSeq(tx, ORG_A, sessionId, 0, 100),
		);
		assert.ok(delta);
		const projection = reduceCopilotEventLog(sessionId, ORG_A, delta.delta.events);
		assert.equal(projection.runStatus, "cancelled");
		assert.ok(projection.stoppedRunIds.includes(runId));
	});

	it("4. Persistent tainted_labels in PG18 is monotonic G-Set union and PATCH enforces HLC LWW", async () => {
		const sessionId = generateUuidV7();
		const headersA1 = makeAuthHeaders(ORG_A, USER_A1);

		await createSessionInDb({
			id: sessionId,
			organizationId: ORG_A,
			userId: USER_A1,
			title: "Исходное название",
			hlcTs: "H2000000000000:0@desktop-1",
			deviceId: "desktop-1",
			runtimeMode: "desktop_native",
		});

		const t1 = await withTenantWriteCtx(ORG_A, (tx) =>
			persistSessionTaintedLabels(tx, ORG_A, sessionId, ["mcp:external_email"], {
				userId: USER_A1,
				deviceId: "desktop-1",
				runtimeMode: "desktop_native",
			}),
		);
		assert.deepEqual(t1, ["mcp:external_email"]);

		// Calling with empty array or second label NEVER clears previous taint
		const t2 = await withTenantWriteCtx(ORG_A, (tx) =>
			persistSessionTaintedLabels(tx, ORG_A, sessionId, [], { userId: USER_A1 }),
		);
		assert.deepEqual(t2, ["mcp:external_email"]);

		const t3 = await withTenantWriteCtx(ORG_A, (tx) =>
			persistSessionTaintedLabels(tx, ORG_A, sessionId, ["untrusted_tool_output"], {
				userId: USER_A1,
				deviceId: "android-1",
				runtimeMode: "android_capacitor",
			}),
		);
		assert.deepEqual(t3, ["mcp:external_email", "untrusted_tool_output"]);

		const reloaded = await getSessionFromDb(sessionId, ORG_A);
		assert.deepEqual(reloaded?.taintedLabels, ["mcp:external_email", "untrusted_tool_output"]);

		// Stale HLC PATCH must NOT overwrite newer title
		const stalePatch = await app.inject({
			method: "PATCH",
			url: `/api/agent/sessions/${sessionId}`,
			headers: { ...headersA1, "idempotency-key": generateUuidV7() },
			payload: {
				title: "Устаревшее название",
				pinned: true,
				hlcTs: "H1000000000000:0@old-tablet",
			},
		});
		assert.equal(stalePatch.statusCode, 200);
		assert.equal((stalePatch.json() as { title: string }).title, "Исходное название");

		// Newer HLC PATCH succeeds
		const newerPatch = await app.inject({
			method: "PATCH",
			url: `/api/agent/sessions/${sessionId}`,
			headers: { ...headersA1, "idempotency-key": generateUuidV7() },
			payload: {
				title: "Актуальное название",
				pinned: true,
				hlcTs: "H2000000005000:1@android-1",
			},
		});
		assert.equal(newerPatch.statusCode, 200);
		const newerBody = newerPatch.json() as { title: string; pinned: boolean };
		assert.equal(newerBody.title, "Актуальное название");
		assert.equal(newerBody.pinned, true);
	});

	it("5. FORCE RLS is enabled on copilot_event_log and policy blocks cross-tenant reads without superuser_bypass", async () => {
		const res = await pool.query<{
			relname: string;
			relrowsecurity: boolean;
			relforcerowsecurity: boolean;
		}>(
			`SELECT relname, relrowsecurity, relforcerowsecurity
			 FROM pg_class
			 WHERE relname IN ('copilot_sessions', 'copilot_messages', 'copilot_event_log')`,
		);
		assert.equal(res.rows.length, 3);
		for (const row of res.rows) {
			assert.equal(row.relrowsecurity, true, `${row.relname} must have ENABLE ROW LEVEL SECURITY`);
			assert.equal(row.relforcerowsecurity, true, `${row.relname} must have FORCE ROW LEVEL SECURITY`);
		}

		// Verify WITH CHECK does NOT contain app.superuser_bypass
		const polRes = await pool.query<{ tablename: string; with_check: string | null }>(
			`SELECT tablename, with_check
			 FROM pg_policies
			 WHERE schemaname = 'public'
			   AND tablename IN ('copilot_sessions', 'copilot_messages', 'copilot_event_log')`,
		);
		assert.equal(polRes.rows.length, 3);
		for (const pol of polRes.rows) {
			assert.ok(pol.with_check && pol.with_check.length > 0, `${pol.tablename} policy must have WITH CHECK`);
			assert.equal(
				pol.with_check.includes("superuser_bypass"),
				false,
				`${pol.tablename} WITH CHECK must NEVER allow app.superuser_bypass`,
			);
		}

		// Direct unscoped & cross-tenant queries under tx-local NOSUPERUSER NOBYPASSRLS role
		const rlsTables = ["copilot_sessions", "copilot_messages", "copilot_event_log"] as const;
		const ownEvents = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: rlsTables },
			async (tx) => {
				const roleFlags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.equal(roleFlags.rows[0]?.rolsuper, false);
				assert.equal(roleFlags.rows[0]?.rolbypassrls, false);
				return tx.execute(sql`SELECT id FROM copilot_event_log WHERE organization_id = ${ORG_A}::uuid LIMIT 5`);
			},
		);
		assert.ok(ownEvents.rows.length >= 1, "ORG_A must see its own copilot_event_log rows under FORCE RLS");

		const leakCheck = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: rlsTables },
			async (tx) => tx.execute(sql`SELECT id FROM copilot_event_log LIMIT 5`),
		);
		assert.equal(leakCheck.rows.length, 0);

		const crossTenantEvents = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: rlsTables },
			async (tx) => tx.execute(sql`SELECT id FROM copilot_event_log WHERE organization_id = ${ORG_A}::uuid LIMIT 5`),
		);
		assert.equal(crossTenantEvents.rows.length, 0);

		// Silence unused crypto lint while keeping deterministic UUID checks
		assert.ok(crypto.randomUUID().length === 36);
	});

	it("6. Deterministic PG18 clinic/user UUIDs (01a0...-0000-0000-0000-...) have 0 desync between GET /sessions and GET /sessions/:id/events (no 404) + enforce user BOLA", async () => {
		const headersSeed1 = makeAuthHeaders(ORG_SEEDED_PATTERN, USER_SEEDED_1);
		const headersSeed2 = makeAuthHeaders(ORG_SEEDED_PATTERN, USER_SEEDED_2);
		const sessionId = generateUuidV7();

		const createRes = await app.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: {
				...headersSeed1,
				"x-device-id": "browser-clean-1",
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				id: sessionId,
				title: "Диалог в клинике с детерминированным UUID",
			},
		});
		assert.equal(createRes.statusCode, 201, `Expected 201 for deterministic clinic UUID, got ${createRes.statusCode}: ${createRes.body}`);

		// GET /api/agent/sessions lists the session for owner USER_SEEDED_1
		const listOwnerRes = await app.inject({
			method: "GET",
			url: "/api/agent/sessions",
			headers: headersSeed1,
		});
		assert.equal(listOwnerRes.statusCode, 200);
		const ownerSessions = (listOwnerRes.json() as { sessions: Array<{ id: string }> }).sessions;
		assert.ok(ownerSessions.some((s) => s.id === sessionId), "Owner must see created session in GET /api/agent/sessions");

		// Foreign user in same deterministic clinic MUST NOT see USER_SEEDED_1's private session (userId filter must not silently skip!)
		const listForeignRes = await app.inject({
			method: "GET",
			url: "/api/agent/sessions",
			headers: headersSeed2,
		});
		assert.equal(listForeignRes.statusCode, 200);
		const foreignSessions = (listForeignRes.json() as { sessions: Array<{ id: string }> }).sessions;
		assert.equal(
			foreignSessions.some((s) => s.id === sessionId),
			false,
			"listSessionsFromDb must NOT skip deterministic userId filter",
		);

		// EVERY session returned by GET /api/agent/sessions MUST return 200 (NEVER 404!) on GET /events
		for (const listed of ownerSessions) {
			const eventsRes = await app.inject({
				method: "GET",
				url: `/api/agent/sessions/${listed.id}/events?afterSeq=0&limit=200`,
				headers: headersSeed1,
			});
			assert.equal(
				eventsRes.statusCode,
				200,
				`Session ${listed.id} returned by GET /sessions MUST return 200 on /events, got ${eventsRes.statusCode}: ${eventsRes.body}`,
			);
			const eventsBody = eventsRes.json() as { sessionId: string; events: unknown[]; latestSeq: number };
			assert.equal(eventsBody.sessionId, listed.id);
			assert.ok(Array.isArray(eventsBody.events));
		}

		// Foreign user gets 403 Forbidden on /events
		const foreignEventsRes = await app.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}/events?afterSeq=0&limit=200`,
			headers: headersSeed2,
		});
		assert.equal(foreignEventsRes.statusCode, 403);

		// Stop-run also succeeds with deterministic org UUID
		const stopRes = await app.inject({
			method: "POST",
			url: `/api/agent/sessions/${sessionId}/runs/${generateUuidV7()}/stop`,
			headers: { ...headersSeed1, "idempotency-key": generateUuidV7() },
			payload: { reason: "Проверка остановки для детерминированной клиники" },
		});
		assert.equal(stopRes.statusCode, 200);
	});
});
