import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import {
	db,
	runWithStrictUnscopedDbTrap,
	tenantAlsStorage,
	UnscopedTenantDbAccessError,
} from "../../db/client.js";
import {
	CrossTenantContextError,
	TenantCtxModeEscalationError,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import {
	organizations,
	patients,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import registerDiaryRoutes from "../../routes/diary/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	getStaffSessionCacheStatsForTest,
	invalidateStaffSessionCache,
} from "../../security/unifiedAuthPerimeter.js";
import { dispatchDiarySigningSideEffects } from "../../services/clinical/signingModules/diarySideEffectsAsyncDispatcher.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "rlsRouteFactoriesPerimeter";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOCTOR_A = fixtureUuid(NS, 3);
const MARKETER_A = fixtureUuid(NS, 4);
const PATIENT_A = fixtureUuid(NS, 5);
const PATIENT_B = fixtureUuid(NS, 6);
const VISIT_A = fixtureUuid(NS, 7);
const MISSING_USER_FK = fixtureUuid(NS, 99);

function extractPgErrorCode(err: unknown): string | undefined {
	if (typeof err !== "object" || err === null) return undefined;
	if ("code" in err && typeof err.code === "string") return err.code;
	if ("cause" in err && typeof err.cause === "object" && err.cause !== null && "code" in err.cause) {
		return typeof err.cause.code === "string" ? err.cause.code : undefined;
	}
	return undefined;
}

const streamTestResponseSchema = z.object({
	readResult: z.string(),
	alsClosedAfterRead: z.boolean(),
	alsClosedAfterWrite: z.boolean(),
});

const patientCreatedSchema = z.object({
	id: z.string(),
});

describe("PG18 RLS Read/Write Contexts, Route Factories & Unified Auth Perimeter", () => {
	let app: FastifyInstance;
	let doctorSessionId = "";
	let doctorToken = "";
	let marketerToken = "";
	const registeredSelfManagedFlags = new Map<string, boolean>();

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		invalidateStaffSessionCache();

		doctorSessionId = crypto.randomUUID();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Фабрик А",
			});
			await tx.insert(users).values([
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Доктор Тестов А.А.",
					role: "doctor",
					isActive: true,
					currentSessionId: doctorSessionId,
				},
				{
					id: MARKETER_A,
					organizationId: ORG_A,
					fullName: "Маркетолог Тестов М.М.",
					role: "marketer",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент Фабрики А",
			});
			await tx.insert(visits).values({
				id: VISIT_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				status: "draft",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Фабрик Б",
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Пациент Чужой Б",
			});
		});

		const secret = authTokenSecret();
		doctorToken = signToken(
			{
				organizationId: ORG_A,
				userId: DOCTOR_A,
				role: "doctor",
				sessionId: doctorSessionId,
			},
			secret,
			3600,
		);
		marketerToken = signToken(
			{
				organizationId: ORG_A,
				userId: MARKETER_A,
				role: "marketer",
			},
			secret,
			3600,
		);

		app = Fastify({ logger: false });
		app.addHook("onRoute", (routeOptions) => {
			registeredSelfManagedFlags.set(
				`${String(routeOptions.method)} ${routeOptions.url}`,
				routeOptions.config?.tenantTxSelfManaged === true,
			);
		});

		defineTenantQuery(app, {
			path: "/test/patients",
			permission: "patients.read",
			handler: async ({ tx, organizationId }) => {
				const rows = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(eq(patients.organizationId, organizationId));
				return { ok: true, count: rows.length, rows };
			},
		});

		defineTenantMutation(app, {
			method: "POST",
			path: "/test/patients",
			permission: "patients.write",
			bodySchema: z.object({ fullName: z.string().min(1) }).strict(),
			handler: async ({ tx, organizationId, body, idempotencyKey }) => {
				const newId = crypto.randomUUID();
				await tx.insert(patients).values({
					id: newId,
					organizationId,
					fullName: body.fullName,
				});
				return { ok: true, id: newId, idempotencyKey };
			},
		});

		defineStreamRoute(app, {
			method: "POST",
			path: "/test/stream-ai",
			permission: "clinical.read",
			bodySchema: z.object({ triggerBareDb: z.boolean().optional() }).strict(),
			handler: async ({ organizationId, body, runReadTx, runWriteTx }) => {
				if (!organizationId) {
					throw new Error("Expected organizationId in defineStreamRoute handler");
				}
				const readResult = await runReadTx(async (tx) => {
					const [p] = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(eq(patients.organizationId, organizationId))
						.limit(1);
					return p?.id ?? null;
				});

				// Immediately after runReadTx returns, ALS transaction MUST be closed
				const alsAfterRead = tenantAlsStorage.getStore();

				if (body.triggerBareDb) {
					await db.select({ id: patients.id }).from(patients).limit(1);
				}

				await new Promise((resolve) => setTimeout(resolve, 10));

				const written = await runWriteTx(async (tx) => {
					const res = await tx.execute(sql`SELECT current_setting('app.current_tenant', true) AS t`);
					return res.rows[0];
				});

				return {
					ok: true,
					readResult,
					alsClosedAfterRead: alsAfterRead === undefined,
					alsClosedAfterWrite: tenantAlsStorage.getStore() === undefined,
					written,
				};
			},
		});

		definePublicRoute(app, {
			method: "GET",
			path: "/test/public-ping",
			handler: async () => ({ ok: true, public: true }),
		});

		defineWebhookRoute(app, {
			method: "POST",
			path: "/test/webhook",
			verifySignature: (request, reply) => {
				if (request.headers["x-webhook-sig"] !== "valid-hmac") {
					reply.code(401).send({ error: "InvalidWebhookSignature" });
					return false;
				}
				return true;
			},
			bodySchema: z.object({ orgId: z.string().uuid() }).strict(),
			handler: async ({ body, runTenantReadTx }) => {
				const rows = await runTenantReadTx(body.orgId, (tx) =>
					tx
						.select({ id: patients.id })
						.from(patients)
						.where(eq(patients.organizationId, body.orgId)),
				);
				return { ok: true, count: rows.length };
			},
		});

		await registerDiaryRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("all 5 route factories mark tenantTxSelfManaged: true on Fastify onRoute", async () => {
		assert.equal(registeredSelfManagedFlags.get("GET /test/patients"), true);
		assert.equal(registeredSelfManagedFlags.get("POST /test/patients"), true);
		assert.equal(registeredSelfManagedFlags.get("POST /test/stream-ai"), true);
		assert.equal(registeredSelfManagedFlags.get("GET /test/public-ping"), true);
		assert.equal(registeredSelfManagedFlags.get("POST /test/webhook"), true);
		assert.equal(registeredSelfManagedFlags.get("POST /api/diaries"), true);
		assert.equal(registeredSelfManagedFlags.get("GET /api/diaries/visit/:visitId"), true);

		const probeFlags = new Map<string, boolean>();
		const probeApp = Fastify({ logger: false });
		probeApp.addHook("onRoute", (routeOptions) => {
			probeFlags.set(
				`${String(routeOptions.method)} ${routeOptions.url}`,
				routeOptions.config?.tenantTxSelfManaged === true,
			);
		});
		defineTenantQuery(probeApp, {
			path: "/probe/query",
			permission: "patients.read",
			handler: async () => ({ ok: true }),
		});
		definePublicRoute(probeApp, {
			method: "GET",
			path: "/probe/ping",
			handler: async () => ({ ok: true }),
		});
		await probeApp.ready();
		try {
			assert.equal(probeFlags.get("GET /probe/query"), true);
			assert.equal(probeFlags.get("GET /probe/ping"), true);
			const unauthRes = await probeApp.inject({ method: "GET", url: "/probe/query" });
			assert.equal(unauthRes.statusCode, 401);
			const pubRes = await probeApp.inject({ method: "GET", url: "/probe/ping" });
			assert.equal(pubRes.statusCode, 200);
		} finally {
			await probeApp.close();
		}
	});

	test("withTenantReadCtx enforces PostgreSQL READ ONLY (25006), blocks escalation & cross-tenant switch, and reuses ALS in RAM", async () => {
		// 1. PG18 rejects INSERT inside withTenantReadCtx with 25006
		await assert.rejects(
			async () => {
				await withTenantReadCtx(ORG_A, async (tx) => {
					await tx.insert(patients).values({
						id: crypto.randomUUID(),
						organizationId: ORG_A,
						fullName: "Should Fail Readonly",
					});
				});
			},
			(err: unknown) => {
				const code = extractPgErrorCode(err);
				assert.equal(code, "25006", `Expected PostgreSQL 25006 read_only error, got ${String(err)}`);
				return true;
			},
		);

		// 2. withTenantWriteCtx inside withTenantReadCtx throws TenantCtxModeEscalationError
		await assert.rejects(
			async () => {
				await withTenantReadCtx(ORG_A, async () => {
					await withTenantWriteCtx(ORG_A, async () => "blocked");
				});
			},
			(err: unknown) => err instanceof TenantCtxModeEscalationError,
		);

		// 3. Cross-tenant reentrancy inside withTenantReadCtx/WriteCtx throws CrossTenantContextError
		await assert.rejects(
			async () => {
				await withTenantReadCtx(ORG_A, async () => {
					await withTenantReadCtx(ORG_B, async () => "blocked");
				});
			},
			(err: unknown) => err instanceof CrossTenantContextError,
		);

		// 4. Same-tenant nested calls inside withTenantWriteCtx reuse exact outer tx with 0 extra SQL round-trips
		await withTenantWriteCtx(ORG_A, async (outerTx) => {
			let executeCalls = 0;
			const origExecute = outerTx.execute.bind(outerTx);
			const wrappedExecute: typeof outerTx.execute = (...args) => {
				executeCalls += 1;
				return origExecute(...args);
			};
			Object.defineProperty(outerTx, "execute", {
				value: wrappedExecute,
				configurable: true,
			});

			await withTenantReadCtx(ORG_A, async (readTx) => {
				assert.equal(readTx, outerTx);
				assert.equal(tenantAlsStorage.getStore()?.mode, "read_only");
			});
			// Outer mode restored back to read_write after read-only sub-scope exits
			assert.equal(tenantAlsStorage.getStore()?.mode, "read_write");
			await withTenantWriteCtx(ORG_A, async (writeTx) => {
				assert.equal(writeTx, outerTx);
			});

			assert.equal(executeCalls, 0, "Nested same-tenant calls must perform 0 SQL current_setting queries");
		});
	});

	test("defineStreamRoute closes TX before LLM/delay and throws UnscopedTenantDbAccessError on bare db access", async () => {
		await assert.rejects(
			async () => {
				await runWithStrictUnscopedDbTrap(async () => {
					await db.select({ id: patients.id }).from(patients).limit(1);
				});
			},
			(err: unknown) => err instanceof UnscopedTenantDbAccessError,
		);

		const okRes = await app.inject({
			method: "POST",
			url: "/test/stream-ai",
			headers: { "x-dente-staff-token": doctorToken },
			payload: { triggerBareDb: false },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const okJson = streamTestResponseSchema.parse(okRes.json());
		assert.equal(okJson.readResult, PATIENT_A);
		assert.equal(okJson.alsClosedAfterRead, true);
		assert.equal(okJson.alsClosedAfterWrite, true);

		const leakRes = await app.inject({
			method: "POST",
			url: "/test/stream-ai",
			headers: { "x-dente-staff-token": doctorToken },
			payload: { triggerBareDb: true },
		});
		assert.equal(leakRes.statusCode, 500, leakRes.body);
		assert.match(leakRes.body, /Forbidden unscoped db\.select\(\)/);
	});

	test("unifiedAuthPerimeter enforces RBAC, caches active session in BoundedTtlMap, and invalidates immediately on revocation", async () => {
		// Unauthenticated -> 401
		const unauth = await app.inject({ method: "GET", url: "/test/patients" });
		assert.equal(unauth.statusCode, 401);

		// Marketer has patients.read, but lacks patients.write -> 403 fail-closed on mutation
		const marketerReadRes = await app.inject({
			method: "GET",
			url: "/test/patients",
			headers: { "x-dente-staff-token": marketerToken },
		});
		assert.equal(marketerReadRes.statusCode, 200, marketerReadRes.body);

		const marketerWriteRes = await app.inject({
			method: "POST",
			url: "/test/patients",
			headers: {
				"x-dente-staff-token": marketerToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { fullName: "Запрещённый пациент" },
		});
		assert.equal(marketerWriteRes.statusCode, 403, marketerWriteRes.body);
		assert.equal(marketerWriteRes.json().error, "PermissionDenied");

		// Doctor succeeds and populates BoundedTtlMap session cache
		invalidateStaffSessionCache();
		const doctorOk = await app.inject({
			method: "GET",
			url: "/test/patients",
			headers: { "x-dente-staff-token": doctorToken },
		});
		assert.equal(doctorOk.statusCode, 200, doctorOk.body);
		assert.equal(doctorOk.json().count, 1);
		assert.ok(getStaffSessionCacheStatsForTest().size >= 1);

		// Revoke doctor session in DB + invalidate cache -> old token immediately gets 401
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: null })
				.where(and(eq(users.id, DOCTOR_A), eq(users.organizationId, ORG_A)));
		});
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);

		const revokedRes = await app.inject({
			method: "GET",
			url: "/test/patients",
			headers: { "x-dente-staff-token": doctorToken },
		});
		assert.equal(revokedRes.statusCode, 401, revokedRes.body);
		assert.equal(revokedRes.json().error, "invalid_session");

		// Restore sessionId for subsequent tests
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: doctorSessionId })
				.where(and(eq(users.id, DOCTOR_A), eq(users.organizationId, ORG_A)));
		});
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
	});

	test("defineTenantMutation requires valid Idempotency-Key, deduplicates replay, and rejects payload collision with 409", async () => {
		const missingKey = await app.inject({
			method: "POST",
			url: "/test/patients",
			headers: { "x-dente-staff-token": doctorToken },
			payload: { fullName: "Пациент Без Ключа" },
		});
		assert.equal(missingKey.statusCode, 400);
		assert.equal(missingKey.json().error, "IdempotencyKeyRequired");

		const idemKey = crypto.randomUUID();
		const first = await app.inject({
			method: "POST",
			url: "/test/patients",
			headers: {
				"x-dente-staff-token": doctorToken,
				"idempotency-key": idemKey,
			},
			payload: { fullName: "Пациент Идемпотентный" },
		});
		assert.equal(first.statusCode, 200, first.body);
		const createdId = patientCreatedSchema.parse(first.json()).id;

		const replay = await app.inject({
			method: "POST",
			url: "/test/patients",
			headers: {
				"x-dente-staff-token": doctorToken,
				"idempotency-key": idemKey,
			},
			payload: { fullName: "Пациент Идемпотентный" },
		});
		assert.equal(replay.statusCode, 200, replay.body);
		assert.equal(replay.headers["idempotent-replay"], "true");
		assert.equal(replay.json().id, createdId);

		const collision = await app.inject({
			method: "POST",
			url: "/test/patients",
			headers: {
				"x-dente-staff-token": doctorToken,
				"idempotency-key": idemKey,
			},
			payload: { fullName: "Другой Пациент На Тот Же Ключ" },
		});
		assert.equal(collision.statusCode, 409, collision.body);
	});

	test("definePublicRoute and defineWebhookRoute enforce perimeter without holding tenant TX", async () => {
		const pubRes = await app.inject({ method: "GET", url: "/test/public-ping" });
		assert.equal(pubRes.statusCode, 200);
		assert.equal(pubRes.json().public, true);

		const badSig = await app.inject({
			method: "POST",
			url: "/test/webhook",
			payload: { orgId: ORG_B },
		});
		assert.equal(badSig.statusCode, 401);

		const goodSig = await app.inject({
			method: "POST",
			url: "/test/webhook",
			headers: { "x-webhook-sig": "valid-hmac" },
			payload: { orgId: ORG_B },
		});
		assert.equal(goodSig.statusCode, 200);
		assert.equal(goodSig.json().count, 1);
	});

	test("Wave 1.2 diary side-effects use withSavepoint so SQL error in commission insert never poisons PG TX (25P02)", async () => {
		const diaryId = crypto.randomUUID();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(visitDiaries).values({
				id: diaryId,
				organizationId: ORG_A,
				visitId: VISIT_A,
				patientId: PATIENT_A,
				complaint: "Боль при накусывании",
				statusLocalis: "Зуб 26 интактен кроме фиссуры",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "26",
				treatmentDescription: "Препарирование и реставрация",
			});

			// Pass a non-existent userId FK so step 2 (doctorCommissions.insert) triggers PG 23503.
			// Without withSavepoint, PG TX becomes 25P02 aborted and the outer TX rolls back!
			await dispatchDiarySigningSideEffects(tx, {
				organizationId: ORG_A,
				visitId: VISIT_A,
				userId: MISSING_USER_FK,
			});

			// Enclosing TX MUST remain healthy after side-effect failure!
			const [stillAlive] = await tx
				.select({ id: visitDiaries.id })
				.from(visitDiaries)
				.where(and(eq(visitDiaries.id, diaryId), eq(visitDiaries.organizationId, ORG_A)))
				.limit(1);
			assert.equal(stillAlive?.id, diaryId);
		});

		// Verify diary actually committed in PostgreSQL
		const [committed] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: visitDiaries.id, diagnosisTooth: visitDiaries.diagnosisTooth })
				.from(visitDiaries)
				.where(and(eq(visitDiaries.id, diaryId), eq(visitDiaries.organizationId, ORG_A)))
				.limit(1),
		);
		assert.equal(committed?.id, diaryId);
		assert.equal(committed?.diagnosisTooth, "26");
	});

	test("FastifyReply.then inside defineTenantMutation (required/none), defineTenantQuery and defineStreamRoute never deadlocks PG TX", async () => {
		const deadlockProbeApp = Fastify({ logger: false });
		let txExecutedCount = 0;
		const observedBackendPids = new Set<number>();

		const recordTxBackendPid = async (tx: Parameters<Parameters<typeof withTenantReadCtx>[1]>[0]) => {
			const pidRes = await tx.execute(sql`SELECT pg_backend_pid()::int AS pid`);
			const pid = Number(pidRes.rows[0]?.pid ?? 0);
			if (Number.isInteger(pid) && pid > 0) {
				observedBackendPids.add(pid);
			}
		};

		defineTenantQuery(deadlockProbeApp, {
			path: "/probe/reply-then-query",
			permission: "patients.read",
			querySchema: z.object({ mode: z.enum(["bad", "ok"]) }).strict(),
			handler: async ({ tx, organizationId, query, reply }) => {
				await recordTxBackendPid(tx);
				const [row] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, organizationId), eq(patients.id, PATIENT_A)))
					.limit(1);
				txExecutedCount += 1;
				if (query.mode === "bad") {
					return reply.code(400).send({ error: "QueryBadMode", patientId: row?.id ?? null });
				}
				return reply.code(200).send({ ok: true, mode: "query", patientId: row?.id ?? null });
			},
		});

		const mutationBodySchema = z.object({
			mode: z.enum(["bad", "ok", "empty-reply"]),
		}).strict();

		defineTenantMutation(deadlockProbeApp, {
			method: "POST",
			path: "/probe/reply-then-mutation-required",
			permission: "patients.write",
			idempotency: "required_header",
			bodySchema: mutationBodySchema,
			handler: async ({ tx, organizationId, body, reply }) => {
				await recordTxBackendPid(tx);
				const [row] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, organizationId), eq(patients.id, PATIENT_A)))
					.limit(1);
				txExecutedCount += 1;
				if (body.mode === "bad") {
					return reply.code(400).send({ error: "MutationRequiredBad", patientId: row?.id ?? null });
				}
				if (body.mode === "empty-reply") {
					reply.code(204);
					return reply;
				}
				return reply.code(200).send({ ok: true, mode: "required", patientId: row?.id ?? null });
			},
		});

		defineTenantMutation(deadlockProbeApp, {
			method: "POST",
			path: "/probe/reply-then-mutation-none",
			permission: "patients.write",
			idempotency: "optional_header",
			bodySchema: mutationBodySchema,
			handler: async ({ tx, organizationId, body, reply }) => {
				await recordTxBackendPid(tx);
				const [row] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, organizationId), eq(patients.id, PATIENT_A)))
					.limit(1);
				txExecutedCount += 1;
				if (body.mode === "bad") {
					return reply.code(400).send({ error: "MutationNoneBad", patientId: row?.id ?? null });
				}
				return reply.code(200).send({ ok: true, mode: "none", patientId: row?.id ?? null });
			},
		});

		defineStreamRoute(deadlockProbeApp, {
			method: "POST",
			path: "/probe/reply-then-stream",
			permission: "clinical.write",
			bodySchema: z.object({ mode: z.enum(["bad", "ok"]) }).strict(),
			handler: async ({ organizationId, body, runWriteTx, reply }) => {
				if (!organizationId) {
					throw new Error("Expected organizationId");
				}
				return runWriteTx(async (tx) => {
					await recordTxBackendPid(tx);
					const [row] = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(and(eq(patients.organizationId, organizationId), eq(patients.id, PATIENT_A)))
						.limit(1);
					txExecutedCount += 1;
					if (body.mode === "bad") {
						return reply.code(400).send({ error: "StreamBad", patientId: row?.id ?? null });
					}
					return reply.code(200).send({ ok: true, mode: "stream", patientId: row?.id ?? null });
				});
			},
		});

		await deadlockProbeApp.ready();

		const runFastInject = async (opts: {
			method: "GET" | "POST";
			url: string;
			headers?: Record<string, string>;
			payload?: Record<string, unknown>;
		}) => {
			const startedAt = performance.now();
			let timeoutId: ReturnType<typeof setTimeout> | undefined;
			try {
				const res = await Promise.race([
					deadlockProbeApp.inject(opts),
					new Promise<never>((_, reject) => {
						timeoutId = setTimeout(
							() => reject(new Error(`FastifyReply.then deadlock suspected on ${opts.url}`)),
							2000,
						);
					}),
				]);
				const elapsedMs = performance.now() - startedAt;
				assert.ok(
					elapsedMs < 500,
					`Expected ${opts.url} to complete in < 500ms, took ${elapsedMs.toFixed(1)}ms`,
				);
				return res;
			} finally {
				if (timeoutId) clearTimeout(timeoutId);
			}
		};

		try {
			// 1. defineTenantQuery with return reply.code(400/200).send(...)
			const qBad = await runFastInject({
				method: "GET",
				url: "/probe/reply-then-query?mode=bad",
				headers: { "x-dente-staff-token": doctorToken },
			});
			assert.equal(qBad.statusCode, 400);
			assert.deepEqual(qBad.json(), { error: "QueryBadMode", patientId: PATIENT_A });

			const qOk = await runFastInject({
				method: "GET",
				url: "/probe/reply-then-query?mode=ok",
				headers: { "x-dente-staff-token": doctorToken },
			});
			assert.equal(qOk.statusCode, 200);
			assert.deepEqual(qOk.json(), { ok: true, mode: "query", patientId: PATIENT_A });

			// 2. defineTenantMutation (idempotency: required_header) with 400, 204 (raw reply), 200 + replay
			const mReqBad = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-mutation-required",
				headers: {
					"x-dente-staff-token": doctorToken,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: { mode: "bad" },
			});
			assert.equal(mReqBad.statusCode, 400);
			assert.deepEqual(mReqBad.json(), { error: "MutationRequiredBad", patientId: PATIENT_A });

			const mReqEmpty = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-mutation-required",
				headers: {
					"x-dente-staff-token": doctorToken,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: { mode: "empty-reply" },
			});
			assert.equal(mReqEmpty.statusCode, 204);

			const okIdemKey = crypto.randomUUID();
			const mReqOk = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-mutation-required",
				headers: {
					"x-dente-staff-token": doctorToken,
					"idempotency-key": okIdemKey,
				},
				payload: { mode: "ok" },
			});
			assert.equal(mReqOk.statusCode, 200);
			assert.deepEqual(mReqOk.json(), { ok: true, mode: "required", patientId: PATIENT_A });

			const mReqReplay = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-mutation-required",
				headers: {
					"x-dente-staff-token": doctorToken,
					"idempotency-key": okIdemKey,
				},
				payload: { mode: "ok" },
			});
			assert.equal(mReqReplay.statusCode, 200);
			assert.equal(mReqReplay.headers["idempotent-replay"], "true");
			assert.deepEqual(mReqReplay.json(), { ok: true, mode: "required", patientId: PATIENT_A });

			// 3. defineTenantMutation (idempotency: optional_header without key -> direct TX path)
			const mNoneBad = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-mutation-none",
				headers: { "x-dente-staff-token": doctorToken },
				payload: { mode: "bad" },
			});
			assert.equal(mNoneBad.statusCode, 400);
			assert.deepEqual(mNoneBad.json(), { error: "MutationNoneBad", patientId: PATIENT_A });

			const mNoneOk = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-mutation-none",
				headers: { "x-dente-staff-token": doctorToken },
				payload: { mode: "ok" },
			});
			assert.equal(mNoneOk.statusCode, 200);
			assert.deepEqual(mNoneOk.json(), { ok: true, mode: "none", patientId: PATIENT_A });

			// 4. defineStreamRoute runWriteTx with return reply.code(400/200).send(...)
			const sBad = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-stream",
				headers: { "x-dente-staff-token": doctorToken },
				payload: { mode: "bad" },
			});
			assert.equal(sBad.statusCode, 400);
			assert.deepEqual(sBad.json(), { error: "StreamBad", patientId: PATIENT_A });

			const sOk = await runFastInject({
				method: "POST",
				url: "/probe/reply-then-stream",
				headers: { "x-dente-staff-token": doctorToken },
				payload: { mode: "ok" },
			});
			assert.equal(sOk.statusCode, 200);
			assert.deepEqual(sOk.json(), { ok: true, mode: "stream", patientId: PATIENT_A });

			assert.equal(txExecutedCount, 9);
			assert.equal(tenantAlsStorage.getStore(), undefined);

			// 5. Verify 0 dangling idle-in-transaction sessions on backends used by this test (scoped to avoid CI/PG18 sibling races)
			assert.ok(observedBackendPids.size > 0, "Expected at least one observed PG backend PID");
			const observedPidSqlList = sql.join(
				Array.from(observedBackendPids).map((pid) => sql`${pid}`),
				sql`, `,
			);
			const danglingRes = await withTenantReadCtx(ORG_A, (tx) =>
				tx.execute(sql`
					SELECT count(*)::int AS cnt
					FROM pg_stat_activity
					WHERE datname = current_database()
					  AND pid <> pg_backend_pid()
					  AND pid IN (${observedPidSqlList})
					  AND state = 'idle in transaction'
				`),
			);
			const cnt = Number(danglingRes.rows[0]?.cnt ?? 0);
			assert.equal(cnt, 0, `Expected 0 dangling idle-in-transaction tenant connections, got ${cnt}`);
		} finally {
			await deadlockProbeApp.close();
		}
	});
});
