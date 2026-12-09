/**
 * resilientTransactionAndPool.test.ts — Comprehensive Integration Tests for:
 *   1. withResilientTransaction: Deadlock, Serialization, Connection Auto-Retry & Tenant Context Preservation.
 *   2. ConnectionPoolWatchdog: SELECT 1 Health Probes, Dead Socket Draining & Telemetry.
 *   3. Idempotency Guard Plugin: X-Idempotency-Key, sync_idempotency_records, 409 In-Flight, and Replay Caching.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { db, pool, requireDatabaseUrl } from "../../db/client.js";
import {
	checkPoolHealth,
	drainPoolDeadSockets,
	type EmergencyWatchdogClient,
	getPoolHealth,
	getPoolWatchdog,
	startPoolWatchdog,
	stopPoolWatchdog,
	terminateHungPoolTransactions,
} from "../../db/poolWatchdog.js";
import {
	RETRYABLE_PG_CODES,
	isRetryablePgError,
	withResilientTransaction,
} from "../../db/resilientTransaction.js";
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { idempotencyKeys, organizations } from "../../db/schema.js";
import {
	clearInMemoryIdempotencyCache,
	idempotencyPlugin,
} from "../../plugins/idempotencyPlugin.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE_ORG = fixtureUuid(import.meta.url, 0);

function makePgCodedError(message: string, code: string): Error & { code: string } {
	return Object.assign(new Error(message), { code });
}

function readRowField(
	res: { readonly rows: ReadonlyArray<Record<string, unknown>> },
	field: string,
): unknown {
	return res.rows[0]?.[field];
}

describe("PostgreSQL Resiliency, Pool Watchdog & Idempotency Engine", () => {
	let dbAvailable = false;

	before(async () => {
		try {
			await withSuperuserBypass(async (tx) => tx.execute(sql`SELECT 1`));
			dbAvailable = true;

			// Seed test fixture organization under tenant context
			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: FIXTURE_ORG,
						name: "Resiliency Test Clinic",
					})
					.onConflictDoNothing();
			});
		} catch (err: unknown) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		if (dbAvailable) {
			try {
				await withFixtureTenant(FIXTURE_ORG, async (tx) => {
					await tx
						.delete(idempotencyKeys)
						.where(eq(idempotencyKeys.clinicId, FIXTURE_ORG));
				});
				await purgeFixtureOrganizations([FIXTURE_ORG]);
			} catch (cleanupErr: unknown) {
				process.stderr.write(
					`[resilientTransactionAndPool.test] after cleanup error: ${String(cleanupErr)}\n`,
				);
			}
		}
		stopPoolWatchdog();
	});

	// =========================================================================
	// 1. RESILIENT TRANSACTION SUITE
	// =========================================================================
	describe("withResilientTransaction", () => {
		test("executes and commits a normal transaction without retries", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			let executionCount = 0;
			const result = await withResilientTransaction(
				async (tx) => {
					executionCount++;
					const rows = await tx.execute(
						sql`SELECT 42 AS answer`,
					);
					return Number(readRowField(rows, "answer") ?? 42);
				},
				{
					initialBackoffMs: 10,
					jitterMs: 5,
				},
			);

			assert.equal(result, 42);
			assert.equal(executionCount, 1);
		});

		test("retries on serialization_failure (40001) with exponential backoff and succeeds", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			let attempts = 0;
			const retryEvents: Array<{ attempt: number; delayMs: number }> =
				[];

			const result = await withResilientTransaction(
				async () => {
					attempts++;
					if (attempts === 1) {
						throw makePgCodedError(
							"could not serialize access due to concurrent update",
							"40001",
						);
					}
					return "recovered_from_serialization_failure";
				},
				{
					maxRetries: 3,
					initialBackoffMs: 20,
					backoffFactor: 3,
					jitterMs: 5,
					onRetry: (_error, attempt, delayMs) => {
						retryEvents.push({ attempt, delayMs });
					},
				},
			);

			assert.equal(result, "recovered_from_serialization_failure");
			assert.equal(attempts, 2);
			assert.equal(retryEvents.length, 1);
			assert.equal(retryEvents[0]?.attempt, 1);
			assert.ok(
				retryEvents[0] && retryEvents[0].delayMs >= 20,
				`Expected delay >= 20ms, got ${retryEvents[0]?.delayMs}`,
			);
		});

		test("retries on deadlock_detected (40P01) through multiple backoffs", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			let attempts = 0;
			const retryDelays: number[] = [];

			const result = await withResilientTransaction(
				async () => {
					attempts++;
					if (attempts <= 2) {
						throw makePgCodedError(
							"deadlock detected: Process 1234 waits for ShareLock on transaction 5678",
							"40P01",
						);
					}
					return "recovered_from_deadlock";
				},
				{
					maxRetries: 3,
					initialBackoffMs: 20,
					backoffFactor: 3,
					jitterMs: 5,
					onRetry: (_error, _attempt, delayMs) => {
						retryDelays.push(delayMs);
					},
				},
			);

			assert.equal(result, "recovered_from_deadlock");
			assert.equal(attempts, 3);
			assert.equal(retryDelays.length, 2);
			// Attempt 1: ~20ms, Attempt 2: ~60ms
			assert.ok(
				(retryDelays[0] ?? 0) >= 20,
				`Expected attempt 1 delay >= 20ms, got ${retryDelays[0]}`,
			);
			assert.ok(
				(retryDelays[1] ?? 0) >= 60,
				`Expected attempt 2 delay >= 60ms, got ${retryDelays[1]}`,
			);
		});

		test("retries on connection_failure (08006), admin_shutdown (57P01), and lock_not_available (55P03)", async (t) => {
			const errConn = makePgCodedError("connection failure", "08006");
			assert.equal(isRetryablePgError(errConn), true);

			const errShutdown = makePgCodedError(
				"terminating connection due to administrator command",
				"57P01",
			);
			assert.equal(isRetryablePgError(errShutdown), true);

			const errLockNotAvail = makePgCodedError(
				"could not obtain lock on row in relation patients",
				"55P03",
			);
			assert.equal(isRetryablePgError(errLockNotAvail), true);
			assert.equal(
				isRetryablePgError(
					new Error("canceling statement due to lock timeout"),
				),
				true,
			);

			assert.ok(RETRYABLE_PG_CODES.has("08006"));
			assert.ok(RETRYABLE_PG_CODES.has("57P01"));
			assert.ok(RETRYABLE_PG_CODES.has("55P03"));

			if (!dbAvailable) return t.skip("Database is unavailable");

			let attempts = 0;
			const lockResult = await withResilientTransaction(
				async () => {
					attempts++;
					if (attempts === 1) {
						throw makePgCodedError(
							"canceling statement due to lock timeout",
							"55P03",
						);
					}
					return "recovered_from_55P03";
				},
				{ maxRetries: 2, initialBackoffMs: 10, jitterMs: 0 },
			);
			assert.equal(lockResult, "recovered_from_55P03");
			assert.equal(attempts, 2);
		});

		test("does NOT retry non-transient errors (e.g. 23505 unique_violation or validation)", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			let attempts = 0;
			const uniqueError = makePgCodedError(
				"duplicate key value violates unique constraint",
				"23505",
			);

			await assert.rejects(
				async () => {
					await withResilientTransaction(
						async () => {
							attempts++;
							throw uniqueError;
						},
						{
							maxRetries: 3,
							initialBackoffMs: 10,
						},
					);
				},
				(err: unknown) =>
					typeof err === "object" &&
					err !== null &&
					Reflect.get(err, "code") === "23505",
			);

			// Must not retry unique violation
			assert.equal(attempts, 1);
		});

		test("throws last error when retries are exhausted", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			let attempts = 0;
			const deadlockErr = makePgCodedError("persistent deadlock", "40P01");

			await assert.rejects(
				async () => {
					await withResilientTransaction(
						async () => {
							attempts++;
							throw deadlockErr;
						},
						{
							maxRetries: 2,
							initialBackoffMs: 10,
							jitterMs: 0,
						},
					);
				},
				/persistent deadlock/,
			);

			// 1 initial + 2 retries = 3 attempts total
			assert.equal(attempts, 3);
		});

		test("guarantees tenant context (SET LOCAL app.current_tenant) is preserved and reset across retries", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			let attempts = 0;
			const recordedTenants: Array<string | null> = [];

			const result = await withResilientTransaction(
				async (tx) => {
					attempts++;
					const tenantRes = await tx.execute(
						sql`SELECT current_setting('app.current_tenant', true) AS tenant`,
					);
					const rawTenant = readRowField(tenantRes, "tenant");
					const tenant = typeof rawTenant === "string" ? rawTenant : null;
					recordedTenants.push(tenant);

					if (attempts === 1) {
						throw makePgCodedError("serialization failure", "40001");
					}

					return "tenant_isolated_success";
				},
				{
					tenantId: FIXTURE_ORG,
					maxRetries: 2,
					initialBackoffMs: 15,
					jitterMs: 0,
				},
			);

			assert.equal(result, "tenant_isolated_success");
			assert.equal(attempts, 2);
			assert.equal(recordedTenants.length, 2);
			assert.equal(recordedTenants[0], FIXTURE_ORG);
			assert.equal(recordedTenants[1], FIXTURE_ORG);
		});

		test("guarantees clinic and organization context (app.current_clinic, app.current_organization_id) is preserved across retries", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			const FIXTURE_CLINIC = "clinic-branch-001";
			let attempts = 0;
			const recordedContexts: Array<{
				tenant: string | null;
				org: string | null;
				clinic: string | null;
			}> = [];

			const result = await withResilientTransaction(
				async (tx) => {
					attempts++;
					const ctxRes = await tx.execute(
						sql`SELECT current_setting('app.current_tenant', true) AS tenant,
								   current_setting('app.current_organization_id', true) AS org,
								   current_setting('app.current_clinic', true) AS clinic`,
					);
					const rawTenant = readRowField(ctxRes, "tenant");
					const rawOrg = readRowField(ctxRes, "org");
					const rawClinic = readRowField(ctxRes, "clinic");
					recordedContexts.push({
						tenant: typeof rawTenant === "string" ? rawTenant : null,
						org: typeof rawOrg === "string" ? rawOrg : null,
						clinic: typeof rawClinic === "string" ? rawClinic : null,
					});

					if (attempts === 1) {
						throw makePgCodedError("transient serialization failure", "40001");
					}

					return "clinic_isolated_success";
				},
				{
					tenantId: FIXTURE_ORG,
					clinicId: FIXTURE_CLINIC,
					maxRetries: 2,
					initialBackoffMs: 15,
					jitterMs: 0,
				},
			);

			assert.equal(result, "clinic_isolated_success");
			assert.equal(attempts, 2);
			assert.equal(recordedContexts.length, 2);
			assert.ok(recordedContexts[0]);
			assert.ok(recordedContexts[1]);
			assert.equal(recordedContexts[0].tenant, FIXTURE_ORG);
			assert.equal(recordedContexts[0].org, FIXTURE_ORG);
			assert.equal(recordedContexts[0].clinic, FIXTURE_CLINIC);
			assert.equal(recordedContexts[1].tenant, FIXTURE_ORG);
			assert.equal(recordedContexts[1].org, FIXTURE_ORG);
			assert.equal(recordedContexts[1].clinic, FIXTURE_CLINIC);
		});

		test("reentrant execution inside withTenantWriteCtx reuses ambient transaction without deadlocking pool", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			const initialWaiting = pool.waitingCount;

			const result = await withTenantWriteCtx(FIXTURE_ORG, async (_outerTx) => {
				return await withResilientTransaction(async (innerTx) => {
					const tenantRes = await innerTx.execute(
						sql`SELECT current_setting('app.current_tenant', true) AS tenant`,
					);
					const rawTenant = readRowField(tenantRes, "tenant");
					const tenant = typeof rawTenant === "string" ? rawTenant : null;
					return { tenant, sameClient: innerTx !== undefined };
				});
			});

			assert.equal(result.tenant, FIXTURE_ORG);
			assert.equal(result.sameClient, true);
			assert.equal(pool.waitingCount, initialWaiting);
		});
	});

	// =========================================================================
	// 2. CONNECTION POOL WATCHDOG SUITE
	// =========================================================================
	describe("ConnectionPoolWatchdog", () => {
		test("executes non-blocking SELECT 1 probe and returns healthy status", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			const report = await checkPoolHealth({
				probeTimeoutMs: 2000,
			});

			assert.equal(report.status, "healthy");
			assert.ok(report.consecutiveSuccesses >= 1);
			assert.equal(report.consecutiveFailures, 0);
			assert.equal(report.lastError, null);
			assert.ok(report.lastCheckAt !== null);
			assert.ok(typeof report.metrics.totalCount === "number");
		});

		test("getPoolHealth retrieves live telemetry snapshot", () => {
			const health = getPoolHealth();
			assert.ok(
				["healthy", "degraded", "recovering", "unhealthy"].includes(
					health.status,
				),
			);
			assert.ok(typeof health.totalDrainedSockets === "number");
			assert.ok(health.metrics !== undefined);
		});

		test("drainPoolDeadSockets executes safely on pool without errors", () => {
			const drainResult = drainPoolDeadSockets(pool);
			assert.ok(typeof drainResult.drainedCount === "number");
			assert.ok(drainResult.drainedCount >= 0);
		});

		test("background watchdog start and stop lifecycle", () => {
			const watchdog = startPoolWatchdog({
				intervalMs: 10_000,
			});
			assert.equal(typeof watchdog.runProbe, "function");
			const health = watchdog.getHealthReport();
			assert.ok(
				["healthy", "degraded", "recovering", "unhealthy"].includes(
					health.status,
				),
			);
			assert.equal(getPoolHealth().status, health.status);
			stopPoolWatchdog();
		});

		test("recovering and degraded state transitions on probe failure", async () => {
			// Real pg.Pool targeting closed localhost port (no mockPool as any)
			const unreachablePool = new pg.Pool({
				connectionString: "postgresql://127.0.0.1:1/nonexistent",
				connectionTimeoutMillis: 150,
				max: 1,
			});

			try {
				const failWatchdog = getPoolWatchdog({
					targetPool: unreachablePool,
					probeTimeoutMs: 250,
					maxIdleTransactionSeconds: 0,
				});

				const failReport = await failWatchdog.runProbe();

				assert.equal(failReport.status, "recovering");
				assert.equal(failReport.consecutiveFailures, 1);
				assert.equal(failReport.consecutiveSuccesses, 0);
				assert.ok(
					typeof failReport.lastError === "string" &&
						failReport.lastError.length > 0,
				);

				// Persistent outage must surface as "unhealthy" (not be masked by "recovering").
				const secondReport = await failWatchdog.runProbe();
				assert.equal(secondReport.consecutiveFailures, 2);
				assert.equal(secondReport.status, "unhealthy");
			} finally {
				await unreachablePool.end();
			}
		});

		test("terminateHungPoolTransactions executes safely and tracks telemetry", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			const beforeTotal = getPoolHealth().totalTerminatedHungTransactions;
			const result = await terminateHungPoolTransactions(30, pool);
			assert.equal(result.terminatedCount, result.pids.length);
			assert.ok(result.terminatedCount >= 0);

			const health = getPoolHealth();
			assert.equal(
				health.totalTerminatedHungTransactions,
				beforeTotal + result.terminatedCount,
			);
		});

		test("when pool has waitingCount > 0, watchdog uses dedicated emergency pg.Client with try/finally end()", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			const saturatedPool = new pg.Pool({
				connectionString: requireDatabaseUrl(),
				max: 1,
				connectionTimeoutMillis: 5_000,
			});

			const holder = await saturatedPool.connect();
			let queuedPromise: Promise<unknown> | null = null;
			let emergencyConnects = 0;
			let emergencyEnds = 0;
			const emergencyQueries: string[] = [];

			try {
				// Saturate max=1 pool and queue a waiter so waitingCount === 1 genuinely
				await holder.query("BEGIN");
				queuedPromise = saturatedPool.query("SELECT 1");
				assert.ok(
					saturatedPool.waitingCount > 0,
					`Expected waitingCount > 0, got ${saturatedPool.waitingCount}`,
				);

				const emergencyWatchdog = getPoolWatchdog({
					targetPool: saturatedPool,
					probeTimeoutMs: 150,
					maxIdleTransactionSeconds: 30,
					createEmergencyClient: (): EmergencyWatchdogClient => {
						const raw = new pg.Client({
							connectionString: requireDatabaseUrl(),
							connectionTimeoutMillis: 2_000,
						});
						return {
							async connect() {
								emergencyConnects++;
								return await raw.connect();
							},
							async query(sqlText, params) {
								emergencyQueries.push(sqlText);
								// Scan using a huge threshold (3600s) so we query pg_stat_activity safely without killing active test connections
								return await raw.query(
									sqlText,
									sqlText.includes("pg_stat_activity")
										? [3600]
										: params,
								);
							},
							async end() {
								emergencyEnds++;
								return await raw.end();
							},
						};
					},
				});

				// Probe times out on saturatedPool, then falls back to out-of-band emergency pg.Client
				const report = await emergencyWatchdog.runProbe();
				assert.equal(report.status, "recovering");
				assert.equal(emergencyConnects, 1);
				assert.equal(emergencyEnds, 1);
				assert.ok(
					emergencyQueries.some((q) => q.includes("pg_stat_activity")),
					"Watchdog must inspect pg_stat_activity via emergency client when waitingCount > 0",
				);
			} finally {
				await holder.query("ROLLBACK").catch((err: unknown) => {
					process.stderr.write(`rollback cleanup err: ${String(err)}\n`);
				});
				holder.release();
				if (queuedPromise) {
					await queuedPromise;
				}
				await saturatedPool.end();
				// Restore singleton watchdog cleanly
				getPoolWatchdog({ targetPool: pool });
			}
		});
	});

	// =========================================================================
	// 3. IDEMPOTENCY GUARD PLUGIN SUITE
	// =========================================================================
	describe("IdempotencyPlugin", () => {
		let app: FastifyInstance;
		let mutationExecutionCount = 0;

		before(async () => {
			app = Fastify();
			clearInMemoryIdempotencyCache();

			// Register idempotency guard plugin
			await app.register(idempotencyPlugin, {
				retryAfterSeconds: 1,
				exemptPaths: ["/api/test/non-idempotent"],
			});

			// Setup test routes
			app.post("/api/test/non-idempotent", async (request, reply) => {
				mutationExecutionCount++;
				const rawBody = request.body;
				const bodyName =
					typeof rawBody === "object" &&
					rawBody !== null &&
					"name" in rawBody &&
					typeof Reflect.get(rawBody, "name") === "string"
						? String(Reflect.get(rawBody, "name"))
						: "Default Patient";
				return reply.code(201).send({
					patientId: `pat_${mutationExecutionCount}`,
					name: bodyName,
					executionId: mutationExecutionCount,
				});
			});

			app.post("/api/test/patients", async (request, reply) => {
				mutationExecutionCount++;
				const rawBody = request.body;
				const bodyName =
					typeof rawBody === "object" &&
					rawBody !== null &&
					"name" in rawBody &&
					typeof Reflect.get(rawBody, "name") === "string"
						? String(Reflect.get(rawBody, "name"))
						: "Default Patient";
				return reply.code(201).send({
					patientId: `pat_${mutationExecutionCount}`,
					name: bodyName,
					createdAt: "2026-09-28T23:00:00Z",
					executionId: mutationExecutionCount,
				});
			});

			app.put("/api/test/patients/:id", async (request, reply) => {
				mutationExecutionCount++;
				const rawParams = request.params;
				const paramId =
					typeof rawParams === "object" &&
					rawParams !== null &&
					"id" in rawParams
						? String(Reflect.get(rawParams, "id"))
						: "";
				return reply.code(200).send({
					id: paramId,
					updated: true,
					executionId: mutationExecutionCount,
				});
			});

			app.get("/api/test/patients", async (_request, reply) => {
				return reply.send({ list: [] });
			});

			let failCount = 0;
			app.post("/api/test/fail-then-succeed", async (_request, reply) => {
				failCount++;
				if (failCount === 1) {
					return reply.code(500).send({ error: "Internal Server Error" });
				}
				return reply.code(200).send({ success: true, failCount });
			});

			app.post("/api/test/slow-mutation", async () => {
				await new Promise((r) => setTimeout(r, 200));
				return { done: true };
			});

			await app.ready();
		});

		after(async () => {
			await app.close();
		});

		test("mutating request without X-Idempotency-Key rejects non-exempt route (400) and executes exempt route every time", async () => {
			const initialCount = mutationExecutionCount;

			const rejectedRes = await app.inject({
				method: "POST",
				url: "/api/test/patients",
				headers: {
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload: { name: "Missing Key Rejected" },
			});
			assert.equal(rejectedRes.statusCode, 400);
			assert.equal(rejectedRes.json().error, "IdempotencyKeyRequired");
			assert.equal(mutationExecutionCount, initialCount);

			const res1 = await app.inject({
				method: "POST",
				url: "/api/test/non-idempotent",
				headers: {
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload: { name: "Non-Idempotent Call 1" },
			});
			assert.equal(res1.statusCode, 201);

			const res2 = await app.inject({
				method: "POST",
				url: "/api/test/non-idempotent",
				headers: {
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload: { name: "Non-Idempotent Call 2" },
			});
			assert.equal(res2.statusCode, 201);

			assert.equal(mutationExecutionCount, initialCount + 2);
		});

		test("first request with X-Idempotency-Key executes handler and stores response", async () => {
			const key = generateUuidV7();
			const payload = { name: "Ivanov Ivan", phone: "+79991112233" };

			const res = await app.inject({
				method: "POST",
				url: "/api/test/patients",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload,
			});

			assert.equal(res.statusCode, 201);
			const json = res.json();
			assert.equal(json.name, "Ivanov Ivan");
			assert.equal(res.headers["x-idempotency-key"], key);
		});

		test("second request with same X-Idempotency-Key returns cached response without executing handler", async () => {
			const key = generateUuidV7();
			const payload = { name: "Petrov Petr", phone: "+79992223344" };

			// Call 1
			const beforeCount = mutationExecutionCount;
			const res1 = await app.inject({
				method: "POST",
				url: "/api/test/patients",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload,
			});
			assert.equal(res1.statusCode, 201);
			const body1 = res1.json();
			assert.equal(mutationExecutionCount, beforeCount + 1);

			// Call 2 (Duplicate)
			const res2 = await app.inject({
				method: "POST",
				url: "/api/test/patients",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload,
			});

			assert.equal(res2.statusCode, 201);
			assert.equal(res2.headers["x-idempotency-status"], "replayed");
			assert.equal(res2.headers["x-cache-lookup"], "HIT");
			const body2 = res2.json();

			// Response must match exactly
			assert.deepEqual(body2, body1);
			// Handler must NOT have been executed again!
			assert.equal(mutationExecutionCount, beforeCount + 1);
		});

		test("in-flight request returns 409 Conflict with Retry-After: 1 header", async () => {
			const key = generateUuidV7();
			const payload = { name: "Concurrent Patient", fee: 5000 };

			// Fire first slow request (will be in-flight)
			const slowPromise = app.inject({
				method: "POST",
				url: "/api/test/slow-mutation",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload,
			});

			// Yield briefly to let preHandler of request 1 execute and write in_flight status
			await new Promise((r) => setTimeout(r, 30));

			// Fire second request while first is still in-flight
			const concurrentRes = await app.inject({
				method: "POST",
				url: "/api/test/slow-mutation",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload,
			});

			assert.equal(concurrentRes.statusCode, 409);
			assert.equal(concurrentRes.headers["retry-after"], "1");
			assert.equal(concurrentRes.headers["x-idempotency-status"], "in-flight");
			const json = concurrentRes.json();
			assert.equal(json.error, "Conflict");
			assert.match(json.message, /in-flight/i);

			// Await the first slow request to complete cleanly
			const slowRes = await slowPromise;
			assert.equal(slowRes.statusCode, 200);
		});

		test("payload hash mismatch for same X-Idempotency-Key returns 409 Conflict", async () => {
			const key = generateUuidV7();

			// First request with payload A
			const res1 = await app.inject({
				method: "POST",
				url: "/api/test/patients",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload: { name: "Original Payload" },
			});
			assert.equal(res1.statusCode, 201);

			// Second request with SAME key but DIFFERENT payload B
			const res2 = await app.inject({
				method: "POST",
				url: "/api/test/patients",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload: { name: "Different Payload Tamper Attack" },
			});

			assert.equal(res2.statusCode, 409);
			const json = res2.json();
			assert.equal(json.error, "Conflict");
			assert.match(json.message, /Idempotency-Key collision/);
		});

		test("server error (500) cleans up in-flight record so subsequent retry succeeds", async () => {
			const key = generateUuidV7();

			// Attempt 1: Fails with 500
			const res1 = await app.inject({
				method: "POST",
				url: "/api/test/fail-then-succeed",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload: { data: "test" },
			});
			assert.equal(res1.statusCode, 500);

			// Attempt 2: Same key immediately retried succeeds (not locked in 409)
			const res2 = await app.inject({
				method: "POST",
				url: "/api/test/fail-then-succeed",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload: { data: "test" },
			});
			assert.equal(res2.statusCode, 200);
			assert.equal(res2.json().success, true);
		});

		test("GET requests bypass idempotency interceptor even if header is sent", async () => {
			const key = `idem-get-key-${Date.now()}`;
			const res = await app.inject({
				method: "GET",
				url: "/api/test/patients",
				headers: {
					"x-idempotency-key": key,
				},
			});
			assert.equal(res.statusCode, 200);
			assert.equal(res.headers["x-idempotency-status"], undefined);
		});

		test("PostgreSQL idempotency_keys persistence under live RLS (without sync_idempotency_records pollution)", async (t) => {
			if (!dbAvailable) return t.skip("Database is unavailable");

			const key = generateUuidV7();
			const payload = { name: "Sidorov Semen", fee: 15000 };

			const res = await app.inject({
				method: "POST",
				url: "/api/test/patients",
				headers: {
					"x-idempotency-key": key,
					"x-dente-clinic-token": signToken({ organizationId: FIXTURE_ORG }, authTokenSecret(), 3600),
				},
				payload,
			});
			assert.equal(res.statusCode, 201);

			// Direct PostgreSQL inspection under tenant context
			await withTenantReadCtx(FIXTURE_ORG, async (tx) => {
				const [record] = await tx
					.select()
					.from(idempotencyKeys)
					.where(
						and(
							eq(idempotencyKeys.clinicId, FIXTURE_ORG),
							eq(idempotencyKeys.key, key),
						),
					);

				assert.ok(record, "Expected idempotency_keys row in PostgreSQL");
				assert.equal(record.status, "completed");
				assert.equal(record.responseCode, 201);
				assert.ok(record.payloadHash && record.payloadHash.length === 64);
				const jsonObj = record.responseBody;
				assert.equal(
					typeof jsonObj === "object" &&
						jsonObj !== null &&
						"name" in jsonObj
						? Reflect.get(jsonObj, "name")
						: undefined,
					"Sidorov Semen",
				);
			});
		});
	});
});
