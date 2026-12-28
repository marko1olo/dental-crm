import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	idempotencyKeys,
	organizations,
	patientPhotoProtocols,
	patients,
	toothStateHistory,
	toothStates,
	users,
	yandexCalendarSyncs,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerEndoRoutes } from "../../routes/odontogram/endoRoutes.js";
import { registerPatientPhotoRoutes } from "../../routes/patients/photoRoutes.js";
import { registerYandexCalendarRoutes } from "../../routes/yandexCalendar.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `tenantMutationRollbackCatch3-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 10);
const DOCTOR_ID = fixtureUuid(NS, 20);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 30);
const PATIENT_ID = fixtureUuid(NS, 40);

function headers(token: string, idempotencyKey: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		"idempotency-key": idempotencyKey,
	};
}

function readJsonRecord(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return {};
	}
	return Object.fromEntries(Object.entries(parsed));
}

function extractSqlText(arg: unknown): string {
	if (typeof arg === "string") return arg;
	if (typeof arg === "object" && arg !== null && "text" in arg) {
		return String(Reflect.get(arg, "text"));
	}
	return "";
}

/**
 * Intercepts queries on real PG18 PoolClients without mocking ORM/DB layers.
 * Supports rejecting after real SQL execution (`mode: "reject_after_exec"`)
 * or forcing a genuine PG18 `22012` aborted TX (`mode: "pg_abort"`).
 */
async function withRealPoolQueryFault<T>(
	options: {
		match: RegExp;
		mode: "reject_before_exec" | "reject_after_exec" | "pg_abort";
		error: Error;
		once?: boolean;
	},
	fn: () => Promise<T>,
): Promise<{ result: T; triggeredCount: number }> {
	let triggeredCount = 0;
	const origConnect = pool.connect.bind(pool);
	const origQueryByClient = new WeakMap<object, (...qArgs: unknown[]) => unknown>();
	const patchedClients: object[] = [];

	Reflect.set(pool, "connect", async (...args: unknown[]) => {
		const client = await Reflect.apply(origConnect, pool, args);
		if (
			client &&
			typeof client === "object" &&
			"query" in client &&
			typeof Reflect.get(client, "query") === "function" &&
			!origQueryByClient.has(client)
		) {
			const origQuery = Reflect.get(client, "query") as (...qArgs: unknown[]) => unknown;
			origQueryByClient.set(client, origQuery);
			patchedClients.push(client);
			Reflect.set(client, "query", (...qArgs: unknown[]) => {
				const sqlText = extractSqlText(qArgs[0]);
				const shouldTrigger =
					options.match.test(sqlText) && (!options.once || triggeredCount === 0);
				if (shouldTrigger) {
					triggeredCount += 1;
					if (options.mode === "reject_before_exec") {
						return Promise.reject(options.error);
					}
					if (options.mode === "pg_abort") {
						return Reflect.apply(origQuery, client, ["SELECT 1/0"]);
					}
					const execResult = Reflect.apply(origQuery, client, qArgs);
					return Promise.resolve(execResult).then(() => {
						throw options.error;
					});
				}
				return Reflect.apply(origQuery, client, qArgs);
			});
		}
		return client;
	});

	try {
		const result = await fn();
		return { result, triggeredCount };
	} finally {
		for (const client of patchedClients) {
			const origQuery = origQueryByClient.get(client);
			if (origQuery) {
				Reflect.set(client, "query", origQuery);
			}
		}
		Reflect.set(pool, "connect", origConnect);
	}
}

async function countIdempotencyKeyRows(key: string): Promise<number> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, ORG_ID),
					eq(idempotencyKeys.key, key),
				),
			);
		return rows.length;
	});
}

describe("3 real V31 catch-without-rollback fixes (endoRoutes, photoRoutes, yandexCalendar) on live PG18", () => {
	let app: FastifyInstance;
	let doctorToken = "";
	const origBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
	let odontogramBroadcasts = 0;

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);

		wsBroker.broadcastToOrganization = (orgId, message, branchId) => {
			if (Reflect.get(message, "type") === "UPDATE_ODONTOGRAM") {
				odontogramBroadcasts += 1;
			}
			return origBroadcast(orgId, message, branchId);
		};

		app = await createIdempotentTenantTestApp();
		registerEndoRoutes(app);
		registerPatientPhotoRoutes(app);
		await registerYandexCalendarRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Отката Catch3",
				inn: "7701234580",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Основной Catch3",
				legalInn: "7701234580",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				email: `doc-${ORG_ID.slice(0, 8)}@dente.local`,
				fullName: "Врач Тестовый Catch3",
				role: "head_doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
				yandexCalendarId: "cal-catch3-main",
				yandexCalendarToken: {
					oauthToken: "synthetic-valid-oauth-token",
					tokenVersion: 1,
					expiresAt: "2099-01-01T00:00:00.000Z",
				},
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Откат Catch3",
				phone: "+79005550901",
				status: "active",
			});
		});

		doctorToken = (
			await issueStaffSession({
				sessionId: SESSION_DOCTOR_ID,
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач Тестовый Catch3",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		wsBroker.broadcastToOrganization = origBroadcast;
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. endoRoutes POST /endo rolls back tooth_state_history & idempotency_keys on mid-TX ETIMEDOUT and replays cleanly", async () => {
		const payload = {
			canals: [
				{
					canalName: "MB",
					workingLengthMm: 21.5,
					apexLocatorReading: "0.0 (Apex)",
				},
			],
			irrigation: "NaOCl 3%",
			stageStamp: "COMPLETED",
		};

		const missingPatKey = crypto.randomUUID();
		const missingPatRes = await app.inject({
			method: "POST",
			url: `/api/patients/${crypto.randomUUID()}/tooth-states/16/endo`,
			headers: headers(doctorToken, missingPatKey),
			payload,
		});
		assert.equal(missingPatRes.statusCode, 404, missingPatRes.body);
		assert.equal(readJsonRecord(missingPatRes.body).error, "PatientNotFound");
		assert.equal(await countIdempotencyKeyRows(missingPatKey), 0, "404 PatientNotFound MUST NOT poison idempotency_keys");

		const key = crypto.randomUUID();
		odontogramBroadcasts = 0;

		const { result: failRes, triggeredCount } = await withRealPoolQueryFault(
			{
				match: /INSERT\s+INTO\s+"?tooth_states"?/i,
				mode: "reject_before_exec",
				error: new Error("ETIMEDOUT simulated mid-transaction drop"),
				once: true,
			},
			() =>
				app.inject({
					method: "POST",
					url: `/api/patients/${PATIENT_ID}/tooth-states/16/endo`,
					headers: headers(doctorToken, key),
					payload,
				}),
		);

		assert.equal(triggeredCount, 1, "Fault must trigger on tooth_states upsert after tooth_state_history insert");
		assert.equal(failRes.statusCode, 503, failRes.body);
		const failBody = readJsonRecord(failRes.body);
		assert.equal(failBody.error, "ServiceUnavailable");
		assert.equal(
			failBody.message,
			"База данных временно недоступна. Параметры корневых каналов не сохранены.",
		);
		assert.equal(odontogramBroadcasts, 0, "WS broadcast MUST NOT fire on rolled-back endo mutation");
		assert.equal(await countIdempotencyKeyRows(key), 0, "idempotency_keys MUST roll back on 503");

		const [historyRows, stateRows] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx
				.select({ id: toothStateHistory.id })
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, ORG_ID),
						eq(toothStateHistory.patientId, PATIENT_ID),
					),
				),
			await tx
				.select({ id: toothStates.id })
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_ID),
						eq(toothStates.patientId, PATIENT_ID),
					),
				),
		]);
		assert.equal(historyRows.length, 0, "tooth_state_history MUST roll back when tooth_states upsert fails");
		assert.equal(stateRows.length, 0, "tooth_states MUST remain empty after rollback");

		const retryRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/tooth-states/16/endo`,
			headers: headers(doctorToken, key),
			payload,
		});
		assert.equal(retryRes.statusCode, 200, retryRes.body);
		assert.equal(odontogramBroadcasts, 1);
		assert.equal(await countIdempotencyKeyRows(key), 1);

		const [historyAfterRetry, stateAfterRetry] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx
				.select({ id: toothStateHistory.id })
				.from(toothStateHistory)
				.where(eq(toothStateHistory.organizationId, ORG_ID)),
			await tx
				.select({ id: toothStates.id })
				.from(toothStates)
				.where(eq(toothStates.organizationId, ORG_ID)),
		]);
		assert.equal(historyAfterRetry.length, 1);
		assert.equal(stateAfterRetry.length, 1);
	});

	it("2. photoRoutes POST /photo-protocol rolls back post-write errors, avoids 25P02 on PG errors, and replays cleanly", async () => {
		const keyPostWrite = crypto.randomUUID();
		const payload = {
			presetId: "express_6_slots",
			stage: "before",
			slots: {
				portrait_smile: {
					imageUrl: `/api/files/patients/${PATIENT_ID}/attachments/photo-catch3.webp`,
					slotId: "portrait_smile",
					label: "Улыбка",
				},
			},
		};

		// 2a: Error thrown AFTER SQL INSERT executed -> must ROLLBACK (not partial-commit)
		const postWriteFault = await withRealPoolQueryFault(
			{
				match: /INSERT\s+INTO\s+"?patient_photo_protocols"?/i,
				mode: "reject_after_exec",
				error: new Error("Simulated post-insert driver drop"),
				once: true,
			},
			() =>
				app.inject({
					method: "POST",
					url: `/api/patients/${PATIENT_ID}/photo-protocol`,
					headers: headers(doctorToken, keyPostWrite),
					payload,
				}),
		);
		assert.equal(postWriteFault.triggeredCount, 1);
		assert.equal(postWriteFault.result.statusCode, 500, postWriteFault.result.body);
		const postWriteBody = readJsonRecord(postWriteFault.result.body);
		assert.equal(postWriteBody.error, "InternalServerError");
		assert.equal(postWriteBody.message, "Не удалось сохранить клинический фотопротокол.");
		assert.equal(await countIdempotencyKeyRows(keyPostWrite), 0);

		const protocolsAfterPostWrite = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: patientPhotoProtocols.id })
				.from(patientPhotoProtocols)
				.where(eq(patientPhotoProtocols.organizationId, ORG_ID)),
		);
		assert.equal(
			protocolsAfterPostWrite.length,
			0,
			"patient_photo_protocols MUST roll back on post-insert failure",
		);

		// 2b: Genuine PG18 aborted transaction (22012) -> must NOT leak 25P02 during finalizeIdempotencyInTx
		const keyPgAbort = crypto.randomUUID();
		const pgAbortFault = await withRealPoolQueryFault(
			{
				match: /INSERT\s+INTO\s+"?patient_photo_protocols"?/i,
				mode: "pg_abort",
				error: new Error("unused"),
				once: true,
			},
			() =>
				app.inject({
					method: "POST",
					url: `/api/patients/${PATIENT_ID}/photo-protocol`,
					headers: headers(doctorToken, keyPgAbort),
					payload,
				}),
		);
		assert.equal(pgAbortFault.triggeredCount, 1);
		assert.equal(pgAbortFault.result.statusCode, 500, pgAbortFault.result.body);
		assert.ok(
			!pgAbortFault.result.body.includes("25P02"),
			`Must NOT leak aborted-TX 25P02 error: ${pgAbortFault.result.body}`,
		);
		const pgAbortBody = readJsonRecord(pgAbortFault.result.body);
		assert.equal(pgAbortBody.error, "InternalServerError");
		assert.equal(pgAbortBody.message, "Не удалось сохранить клинический фотопротокол.");
		assert.equal(await countIdempotencyKeyRows(keyPgAbort), 0);

		// Retry with same key succeeds
		const retryRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/photo-protocol`,
			headers: headers(doctorToken, keyPostWrite),
			payload,
		});
		assert.equal(retryRes.statusCode, 200, retryRes.body);
		assert.equal(await countIdempotencyKeyRows(keyPostWrite), 1);

		const protocolsAfterRetry = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: patientPhotoProtocols.id })
				.from(patientPhotoProtocols)
				.where(eq(patientPhotoProtocols.organizationId, ORG_ID)),
		);
		assert.equal(protocolsAfterRetry.length, 1);
	});

	it("3. yandexCalendar POST /sync rolls back mid-TX failures (no 25P02), yet preserves intentional 501/401 syncStatus persistence", async () => {
		const keyPostWrite = crypto.randomUUID();

		// 3a: Post-write failure after INSERT INTO yandex_calendar_syncs -> MUST roll back
		const postWriteFault = await withRealPoolQueryFault(
			{
				match: /INSERT\s+INTO\s+"?yandex_calendar_syncs"?/i,
				mode: "reject_after_exec",
				error: new Error("Simulated post-insert yandex failure"),
				once: true,
			},
			() =>
				app.inject({
					method: "POST",
					url: "/api/integrations/yandex-calendar/sync",
					headers: headers(doctorToken, keyPostWrite),
					payload: {},
				}),
		);
		assert.equal(postWriteFault.triggeredCount, 1);
		assert.equal(postWriteFault.result.statusCode, 500, postWriteFault.result.body);
		const postWriteBody = readJsonRecord(postWriteFault.result.body);
		assert.equal(postWriteBody.error, "InternalServerError");
		assert.equal(
			postWriteBody.message,
			"Ошибка при синхронизации с Яндекс.Календарем.",
		);
		assert.equal(await countIdempotencyKeyRows(keyPostWrite), 0);

		const syncsAfterPostWrite = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: yandexCalendarSyncs.id })
				.from(yandexCalendarSyncs)
				.where(eq(yandexCalendarSyncs.organizationId, ORG_ID)),
		);
		assert.equal(
			syncsAfterPostWrite.length,
			0,
			"yandex_calendar_syncs MUST roll back on post-insert failure",
		);

		// 3b: Genuine PG18 aborted transaction (22012) -> must NOT leak 25P02
		const keyPgAbort = crypto.randomUUID();
		const pgAbortFault = await withRealPoolQueryFault(
			{
				match: /INSERT\s+INTO\s+"?yandex_calendar_syncs"?/i,
				mode: "pg_abort",
				error: new Error("unused"),
				once: true,
			},
			() =>
				app.inject({
					method: "POST",
					url: "/api/integrations/yandex-calendar/sync",
					headers: headers(doctorToken, keyPgAbort),
					payload: {},
				}),
		);
		assert.equal(pgAbortFault.triggeredCount, 1);
		assert.equal(pgAbortFault.result.statusCode, 500, pgAbortFault.result.body);
		assert.ok(
			!pgAbortFault.result.body.includes("25P02"),
			`Must NOT leak aborted-TX 25P02 error: ${pgAbortFault.result.body}`,
		);
		assert.equal(
			readJsonRecord(pgAbortFault.result.body).message,
			"Ошибка при синхронизации с Яндекс.Календарем.",
		);
		assert.equal(await countIdempotencyKeyRows(keyPgAbort), 0);

		// 3c: Retry with same key -> intentional 501 persists syncStatus="not_configured" and evicts idempotency_keys
		const res501 = await app.inject({
			method: "POST",
			url: "/api/integrations/yandex-calendar/sync",
			headers: headers(doctorToken, keyPostWrite),
			payload: {},
		});
		assert.equal(res501.statusCode, 501, res501.body);
		const body501 = readJsonRecord(res501.body);
		assert.equal(body501.error, "YandexCalendarSyncNotConfigured");
		assert.equal(body501.status, "not_configured");
		assert.equal(typeof body501.icsFeedUrl, "string");
		assert.equal(await countIdempotencyKeyRows(keyPostWrite), 0, "501 MUST evict idempotency_keys");

		const syncsAfter501 = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ syncStatus: yandexCalendarSyncs.syncStatus })
				.from(yandexCalendarSyncs)
				.where(eq(yandexCalendarSyncs.organizationId, ORG_ID)),
		);
		assert.equal(syncsAfter501.length, 1);
		assert.equal(syncsAfter501[0]?.syncStatus, "not_configured");

		// 3d: Expired token -> intentional 401 persists syncStatus="expired" and evicts idempotency_keys
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.update(users)
				.set({
					yandexCalendarToken: {
						oauthToken: "synthetic-expired-oauth-token",
						tokenVersion: 1,
						expiresAt: "2020-01-01T00:00:00.000Z",
					},
				})
				.where(and(eq(users.id, DOCTOR_ID), eq(users.organizationId, ORG_ID)));
		});

		const keyExpired = crypto.randomUUID();
		const res401 = await app.inject({
			method: "POST",
			url: "/api/integrations/yandex-calendar/sync",
			headers: headers(doctorToken, keyExpired),
			payload: {},
		});
		assert.equal(res401.statusCode, 401, res401.body);
		const body401 = readJsonRecord(res401.body);
		assert.equal(body401.error, "YandexCalendarReauthRequired");
		assert.equal(body401.status, "expired");
		assert.equal(await countIdempotencyKeyRows(keyExpired), 0, "401 MUST evict idempotency_keys");

		const syncsAfter401 = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ syncStatus: yandexCalendarSyncs.syncStatus })
				.from(yandexCalendarSyncs)
				.where(eq(yandexCalendarSyncs.organizationId, ORG_ID)),
		);
		assert.equal(syncsAfter401.length, 1);
		assert.equal(syncsAfter401[0]?.syncStatus, "expired");
	});
});
